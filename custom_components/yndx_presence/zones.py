"""Dashboard endpoint for direct, verified Matter zone edits."""

import asyncio
import logging

import probatio

from homeassistant.auth.permissions.const import POLICY_CONTROL
from homeassistant.components import websocket_api

from .alice import CACHE_KEY, radar_serial_for_user
from .matter import available_radar
from .zone_commands import ZoneError, transact

LOGGER = logging.getLogger(__name__)


@websocket_api.websocket_command({
    probatio.Required("type"): "yndx_presence/zones",
    probatio.Required("device_id"): str,
    probatio.Optional("operation"): str,
    probatio.Optional("revision"): str,
    probatio.Optional("endpoint"): int,
    probatio.Optional("cells"): [int],
})
@websocket_api.async_response
async def websocket_zones(hass, connection, message):
    """Only controllers of the selected Matter radar may open its editor."""
    device = message["device_id"]
    serial = radar_serial_for_user(hass, connection.user, device, POLICY_CONTROL)
    if not serial:
        connection.send_error(message["id"], "unauthorized", "Radar control permission required")
        return
    locks = hass.data.setdefault("yndx_presence_zone_locks", {})
    async with locks.setdefault(serial, asyncio.Lock()):
        radar = available_radar(hass, serial)
        if radar is None:
            connection.send_error(message["id"], "offline", "Matter radar unavailable")
            return
        client, node = radar
        try:
            result = await transact(client, node.node_id, message)
        except ZoneError as error:
            LOGGER.debug("Radar zone operation failed", exc_info=True)
            connection.send_error(message["id"], str(error), "Radar zone operation failed")
        except Exception:
            LOGGER.debug("Could not read radar zones", exc_info=True)
            connection.send_error(message["id"], "offline", "Could not read the Matter radar")
        else:
            connection.send_result(message["id"], result)
        finally:
            if "operation" in message:
                cache = hass.data.get(CACHE_KEY, {})
                for source in (False, True):
                    cache.pop((device, source), None)
