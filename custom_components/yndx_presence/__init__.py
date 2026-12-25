"""Read YNDX-00525 radar data through Home Assistant's Matter integration."""

import asyncio
from pathlib import Path

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.components.http import StaticPathConfig
from homeassistant.components.lovelace import LOVELACE_DATA, MODE_STORAGE
from homeassistant.components.matter.helpers import get_matter
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import HomeAssistant, ServiceCall, SupportsResponse
from homeassistant.exceptions import ConfigEntryNotReady, HomeAssistantError
from homeassistant.helpers.service import async_register_admin_service
from homeassistant.loader import async_get_integration

from .alice import websocket_alice_map
from .panel import async_setup_panel, remove_panel
from .protocol import ZONE_PATHS, is_yndx_00525, radar_snapshot
from .tracking import stop_all_tracking, websocket_live_targets, websocket_set_tracking
from .zones import websocket_zones

DOMAIN = "yndx_presence"
CARD_URL = f"/{DOMAIN}/yndx-presence-card.js"
SERVICE_SNAPSHOT = "radar_snapshot"
SNAPSHOT_SCHEMA = vol.Schema(
    {
        vol.Optional("node_id"): vol.All(vol.Coerce(int), vol.Range(min=1)),
        vol.Optional("read_device", default=False): bool,
    }
)

async def async_setup(hass: HomeAssistant, config: dict) -> bool:
    """Register dashboard, zone and tracking commands."""
    websocket_api.async_register_command(hass, websocket_alice_map)
    websocket_api.async_register_command(hass, websocket_live_targets)
    websocket_api.async_register_command(hass, websocket_set_tracking)
    websocket_api.async_register_command(hass, websocket_zones)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Expose the card module and an admin-only Matter snapshot."""
    if not hass.config_entries.async_loaded_entries("matter"):
        raise ConfigEntryNotReady("Matter integration is not loaded")

    if hass.http is not None and DOMAIN not in hass.data:
        card = Path(__file__).parent / "www" / "yndx-presence-card.js"
        await hass.http.async_register_static_paths(
            [StaticPathConfig(CARD_URL, str(card), cache_headers=False)]
        )
        hass.data[DOMAIN] = True
    await _register_dashboard_resource(hass)
    if hass.http is not None:
        integration = await async_get_integration(hass, DOMAIN)
        await async_setup_panel(hass, f"{CARD_URL}?v={integration.version}")

    async def stop_tracking_on_shutdown(event):
        await stop_all_tracking(hass)

    entry.async_on_unload(hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, stop_tracking_on_shutdown))

    async def snapshot(call: ServiceCall) -> dict:
        if not hass.config_entries.async_loaded_entries("matter"):
            raise HomeAssistantError("Matter integration is not loaded")
        client = get_matter(hass).matter_client
        requested_id = call.data.get("node_id")
        candidates = [
            node
            for node in client.get_nodes()
            if (requested_id is None or node.node_id == requested_id)
            and is_yndx_00525(node.node_data.attributes)
        ]
        if not candidates:
            raise HomeAssistantError("No matching YNDX-00525 Matter node")
        if len(candidates) != 1:
            raise HomeAssistantError(
                f"Specify node_id. Matching nodes: {', '.join(str(node.node_id) for node in candidates)}"
            )
        node = candidates[0]
        attributes = radar_snapshot(node.node_data.attributes)
        result = {
            "node_id": node.node_id,
            "available": node.available,
            "source": "matter_server_cache",
            "attributes": attributes,
        }
        if call.data["read_device"]:
            if not node.available:
                raise HomeAssistantError("The Matter node is unavailable")
            result["device_reads"] = await _read_radar_attributes(
                client, node.node_id, attributes
            )
        return result

    async_register_admin_service(
        hass,
        DOMAIN,
        SERVICE_SNAPSHOT,
        snapshot,
        schema=SNAPSHOT_SCHEMA,
        supports_response=SupportsResponse.ONLY,
    )
    return True


async def _register_dashboard_resource(hass: HomeAssistant) -> None:
    """Register or update this module in the UI-managed resource collection."""
    lovelace = hass.data.get(LOVELACE_DATA)
    if hass.http is None or lovelace is None or lovelace.resource_mode != MODE_STORAGE:
        return
    integration = await async_get_integration(hass, DOMAIN)
    url = f"{CARD_URL}?v={integration.version}"
    resources = lovelace.resources
    await resources.async_get_info()
    for item in resources.async_items():
        if item["url"].partition("?")[0] != CARD_URL:
            continue
        if item["url"] != url or item["type"] != "module":
            await resources.async_update_item(
                item["id"], {"url": url, "res_type": "module"}
            )
        return
    await resources.async_create_item({"url": url, "res_type": "module"})


async def _read_radar_attributes(client, node_id: int, attributes: dict) -> dict:
    """Read vendor data on the main endpoint and every dedicated zone list."""
    concurrency = asyncio.Semaphore(4)

    async def read(path):
        async with concurrency:
            try:
                values = await asyncio.wait_for(client.read_attribute(node_id, path), 4)
            except asyncio.TimeoutError:
                return path, {"status": "timeout"}
            except Exception as error:
                return path, {"status": "error", "error": str(error)}
        if isinstance(values, dict) and path in values:
            return path, {"status": "ok", "value": values[path]}
        return path, {"status": "no_value"}

    paths = {
        path
        for path in attributes
        if path.startswith("1/") and int(path.rsplit("/", 1)[1]) >= 0x132F0000
    }
    paths.update(ZONE_PATHS.values())
    return dict(await asyncio.gather(*(read(path) for path in sorted(paths))))


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Remove the panel and action when the integration is unloaded."""
    await stop_all_tracking(hass)
    remove_panel(hass)
    hass.services.async_remove(DOMAIN, SERVICE_SNAPSHOT)
    return True
