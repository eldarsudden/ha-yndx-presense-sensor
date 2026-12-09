"""Read live target positions and manage temporary sessions on a Matter radar."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
import logging
from math import ceil
from time import monotonic

import probatio

from homeassistant.auth.permissions.const import POLICY_CONTROL
from homeassistant.components import websocket_api
from homeassistant.components.matter.helpers import get_matter
from homeassistant.exceptions import HomeAssistantError

from .alice import radar_serial_for_user
from .protocol import (
    RADAR_BOUNDS,
    TRACKED_TARGETS,
    TRACKING_INTERVAL,
    decode_tracking,
    is_yndx_00525,
)

CACHE_KEY = "yndx_presence_tracking"
TRACK_DURATION = 300
INTERVAL_MS = 1000
RETRY_DELAY = 10
LOGGER = logging.getLogger(__name__)


@dataclass
class TrackingState:
    """Share sampling and one locally started session per physical radar."""

    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    sample_at: float = 0
    sample: dict | None = None
    deadline: float = 0
    expiry: asyncio.Task | None = None


def tracking_state(hass, serial):
    states = hass.data.setdefault(CACHE_KEY, {})
    if serial not in states:
        states[serial] = TrackingState()
    return states[serial]


def available_radar(hass, serial):
    """Resolve the current Matter client and node, including after reconnects."""
    if not hass.config_entries.async_loaded_entries("matter"):
        return None
    client = get_matter(hass).matter_client
    for node in client.get_nodes():
        attributes = node.node_data.attributes
        if node.available and attributes.get("0/40/15") == serial and is_yndx_00525(attributes):
            return client, node
    return None


def session_status(state):
    return {
        "managed": state.expiry is not None,
        "seconds_left": max(0, ceil(state.deadline - monotonic())),
    }


async def read_tracking(hass, serial):
    """Share one direct sample per radar across open dashboards."""
    state = tracking_state(hass, serial)
    async with state.lock:
        radar = available_radar(hass, serial)
        if radar is None:
            return {"available": False, **session_status(state)}
        if monotonic() - state.sample_at < 0.9:
            return {**(state.sample or {"available": False}), **session_status(state)}
        client, node = radar
        attributes = node.node_data.attributes
        paths = [TRACKING_INTERVAL, TRACKED_TARGETS]
        if not isinstance(attributes.get(RADAR_BOUNDS), dict):
            paths.append(RADAR_BOUNDS)
        try:
            values = await asyncio.wait_for(client.read_attribute(node.node_id, paths), 3)
        except Exception:
            values = None
        state.sample = {"available": False}
        if isinstance(values, dict):
            state.sample = {
                "available": True,
                **decode_tracking(values, values.get(RADAR_BOUNDS, attributes.get(RADAR_BOUNDS))),
            }
            interval = values.get(TRACKING_INTERVAL)
            if state.expiry is not None and type(interval) is int and interval != INTERVAL_MS:
                state.expiry.cancel()
                state.expiry = None
                state.deadline = 0
        state.sample_at = monotonic()
        return {**state.sample, **session_status(state)}


async def read_interval(client, node):
    values = await asyncio.wait_for(client.read_attribute(node.node_id, TRACKING_INTERVAL), 3)
    interval = values.get(TRACKING_INTERVAL) if isinstance(values, dict) else None
    if type(interval) is not int or interval < 0:
        raise HomeAssistantError("The radar did not report a tracking interval")
    return interval


async def write_interval(client, node, value):
    statuses = await asyncio.wait_for(client.write_attribute(node.node_id, TRACKING_INTERVAL, value), 3)
    if (
        not isinstance(statuses, list)
        or len(statuses) != 1
        or not isinstance(statuses[0], dict)
        or statuses[0].get("Status") != 0
    ):
        raise HomeAssistantError("The radar refused to change the tracking interval")


async def stop_owned_session(hass, serial, state):
    """Restore the stopped state only when the interval is still ours."""
    radar = available_radar(hass, serial)
    if radar is None:
        raise HomeAssistantError("The Matter radar is unavailable")
    client, node = radar
    if await read_interval(client, node) == INTERVAL_MS:
        await write_interval(client, node, 0)
        if await read_interval(client, node) == INTERVAL_MS:
            raise HomeAssistantError("The tracking interval did not stop")
    state.sample_at = 0
    state.deadline = 0


async def expire_session(hass, serial, state):
    """Stop after the deadline, retrying if the radar is temporarily offline."""
    await asyncio.sleep(max(0, state.deadline - monotonic()))
    while True:
        async with state.lock:
            try:
                await stop_owned_session(hass, serial, state)
            except Exception:
                state.sample_at = 0
            else:
                state.expiry = None
                return
        await asyncio.sleep(RETRY_DELAY)


async def set_tracking(hass, serial, enabled):
    """Start or stop the single five-minute session owned by Home Assistant."""
    state = tracking_state(hass, serial)
    async with state.lock:
        if enabled and state.expiry is not None:
            return session_status(state)
        if not enabled:
            if state.expiry is not None:
                await stop_owned_session(hass, serial, state)
                state.expiry.cancel()
                state.expiry = None
            return session_status(state)

        radar = available_radar(hass, serial)
        if radar is None:
            raise HomeAssistantError("The Matter radar is unavailable")
        client, node = radar
        if await read_interval(client, node) != 0:
            raise HomeAssistantError("The radar already has a tracking stream from another application")

        state.deadline = monotonic() + TRACK_DURATION
        state.expiry = hass.async_create_background_task(
            expire_session(hass, serial, state), "YNDX-00525 tracking expiry"
        )
        try:
            await write_interval(client, node, INTERVAL_MS)
            if await read_interval(client, node) != INTERVAL_MS:
                raise HomeAssistantError("The radar did not start tracking")
        except Exception:
            try:
                await stop_owned_session(hass, serial, state)
            except Exception:
                LOGGER.debug("Could not verify tracking rollback; expiry will retry", exc_info=True)
            else:
                state.expiry.cancel()
                state.expiry = None
            raise
        finally:
            state.sample_at = 0
        return session_status(state)


async def stop_all_tracking(hass):
    """Try to restore local sessions before unloading the integration."""
    async def stop(serial):
        try:
            await set_tracking(hass, serial, False)
        except Exception:
            LOGGER.warning("Could not stop a local radar tracking session; expiry will retry")

    states = hass.data.get(CACHE_KEY, {})
    await asyncio.gather(*(stop(serial) for serial, state in states.items() if state.expiry is not None))


@websocket_api.websocket_command({
    probatio.Required("type"): "yndx_presence/live_targets",
    probatio.Required("device_id"): str,
})
@websocket_api.async_response
async def websocket_live_targets(hass, connection, message):
    """Return coordinates only to users who can read the selected radar."""
    device_id = message["device_id"]
    serial = radar_serial_for_user(hass, connection.user, device_id)
    result = None
    if serial:
        result = await read_tracking(hass, serial)
        result["can_control"] = bool(radar_serial_for_user(hass, connection.user, device_id, POLICY_CONTROL))
    connection.send_result(message["id"], result)


@websocket_api.websocket_command({
    probatio.Required("type"): "yndx_presence/set_tracking",
    probatio.Required("device_id"): str,
    probatio.Required("enabled"): bool,
})
@websocket_api.async_response
async def websocket_set_tracking(hass, connection, message):
    """Allow controllers of the selected radar to change a local session."""
    serial = radar_serial_for_user(hass, connection.user, message["device_id"], POLICY_CONTROL)
    if not serial:
        connection.send_error(message["id"], "unauthorized", "No permission to control this Matter radar")
        return
    try:
        result = await set_tracking(hass, serial, message["enabled"])
    except Exception as error:
        connection.send_error(message["id"], "tracking_failed", str(error) or "The Matter radar did not respond")
    else:
        connection.send_result(message["id"], result)
