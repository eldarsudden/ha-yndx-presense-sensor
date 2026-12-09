"""Provide read-only live target positions from the Matter radar."""

import asyncio
from time import monotonic

import probatio

from homeassistant.components import websocket_api
from homeassistant.components.matter.helpers import get_matter

from .alice import radar_serial_for_user
from .protocol import (
    RADAR_BOUNDS,
    TRACKED_TARGETS,
    TRACKING_INTERVAL,
    decode_tracking,
    is_yndx_00525,
)

CACHE_KEY = "yndx_presence_tracking"


async def read_tracking(hass, serial):
    """Share one direct sample per radar across open dashboards."""
    if not hass.config_entries.async_loaded_entries("matter"):
        return None
    client = get_matter(hass).matter_client
    for node in client.get_nodes():
        attributes = node.node_data.attributes
        if node.available and attributes.get("0/40/15") == serial and is_yndx_00525(attributes):
            break
    else:
        return None

    cache = hass.data.setdefault(CACHE_KEY, {})
    if serial not in cache:
        cache[serial] = (asyncio.Lock(), 0, None)
    lock = cache[serial][0]
    async with lock:
        _, previous, result = cache[serial]
        if monotonic() - previous < 0.9:
            return result
        paths = [TRACKING_INTERVAL, TRACKED_TARGETS]
        if not isinstance(attributes.get(RADAR_BOUNDS), dict):
            paths.append(RADAR_BOUNDS)
        try:
            values = await asyncio.wait_for(client.read_attribute(node.node_id, paths), 3)
        except Exception:
            values = None
        result = (
            decode_tracking(values, values.get(RADAR_BOUNDS, attributes.get(RADAR_BOUNDS)))
            if isinstance(values, dict)
            else None
        )
        cache[serial] = (lock, monotonic(), result)
        return result


@websocket_api.websocket_command({
    probatio.Required("type"): "yndx_presence/live_targets",
    probatio.Required("device_id"): str,
})
@websocket_api.async_response
async def websocket_live_targets(hass, connection, message):
    """Return coordinates only to users who can read the selected radar."""
    serial = radar_serial_for_user(hass, connection.user, message["device_id"])
    result = await read_tracking(hass, serial) if serial else None
    connection.send_result(message["id"], result)
