"""Read radar maps through Matter or an existing Yandex Station session."""

import asyncio
from math import isfinite
import re
from time import monotonic

import probatio

from homeassistant.auth.permissions.const import POLICY_READ
from homeassistant.components import websocket_api
from homeassistant.helpers import device_registry as dr, entity_registry as er

from .matter import available_radar
from .protocol import MAP_PATHS, ZONE_PATHS, decode_matter_map, merge_radar_maps

YANDEX = "yandex_station"
CAP_ZONE = "devices.capabilities.presence_zone"
CAP_PLAN = "devices.capabilities.planar_view"
POLYGON = "presence.zone_shapes.types.polygon"
CACHE_KEY = "yndx_presence_radar_maps"
ENDPOINT = re.compile(r"(.+)_([1-6])$")


def capability(device, kind):
    """Return one capability state from a Quasar device record."""
    for item in device.get("capabilities", []):
        if item.get("type") == kind:
            return item.get("state") or {}
    return {}


def radar_records(devices, serial):
    """Find one radar and its virtual zones by serial and external endpoint ID."""
    matches = [
        item for item in devices
        if item.get("parameters", {}).get("device_info", {}).get("serial_number") == serial
    ]
    for root in matches:
        parent = ENDPOINT.fullmatch(root.get("external_id", ""))
        if not parent or parent[2] != "1" or not capability(root, CAP_PLAN):
            continue
        children = {}
        for item in matches:
            child = ENDPOINT.fullmatch(item.get("external_id", ""))
            if child and child[1] == parent[1] and child[2] != "1":
                children[int(child[2])] = item
        return root, children
    return None, {}


def coordinate(value):
    """Accept only finite numeric values."""
    return type(value) in (float, int) and abs(value) < 1_000_000_000 and isfinite(value)


def points_on_map(shape, plan):
    """Convert a Quasar polygon to percentages of the reported planar view."""
    if not isinstance(shape, dict) or shape.get("type") != POLYGON:
        return []
    bounds = plan.get("bounds") or {}
    lo, hi = bounds.get("lower") or {}, bounds.get("upper") or {}
    x0, y0, x1, y1 = lo.get("x"), lo.get("y"), hi.get("x"), hi.get("y")
    if not all(map(coordinate, (x0, y0, x1, y1))) or x1 <= x0 or y1 <= y0:
        return []
    vertices = (shape.get("value") or {}).get("vertices") or []
    if not 3 <= len(vertices) <= 1024:
        return []
    points = []
    for point in vertices:
        if not isinstance(point, dict):
            return []
        x, y = point.get("x"), point.get("y")
        if not coordinate(x) or not coordinate(y):
            return []
        points.append([
            round(100 * (x - x0) / (x1 - x0), 2),
            round(100 * (y - y0) / (y1 - y0), 2),
        ])
    return points


def map_data(root, children, empty_endpoints=frozenset()):
    """Expose names and coordinates, with only known endpoint bindings."""
    plan = capability(root, CAP_PLAN)
    boundary = []
    zones = []
    for item in capability(root, CAP_ZONE).get("zones", []):
        points = points_on_map(item.get("shape"), plan)
        if item.get("id") == 0 and item.get("mutable") is False:
            boundary = points
        elif points:
            zones.append({
                "name": item.get("name"),
                "points": points,
                "enabled": item.get("enabled", True),
                "type": item.get("type"),
            })

    for endpoint, child in sorted(children.items()):
        records = capability(child, CAP_ZONE).get("zones", [])
        configured = any(
            item.get("type") == "occupancy_zones"
            for item in child.get("render_info", {}).get("custom_settings", [])
        )
        if not records and not configured:
            continue
        for item in records or [{}]:
            points = points_on_map(item.get("shape"), plan)
            if endpoint in empty_endpoints and not points:
                # Alice may keep the slot's name and color after the radar clears its zone.
                continue
            zones.append({
                "endpoint": endpoint,
                "name": item.get("name") or child.get("name"),
                "points": points,
                "enabled": item.get("enabled", True),
                "type": item.get("type"),
            })
    bounds = plan.get("bounds") or {}
    low, high = bounds.get("lower") or {}, bounds.get("upper") or {}
    grid = (plan.get("grid") or {}).get("cell_size")
    origin = (plan.get("point_of_view") or {}).get("origin") or {}
    scale = {}
    if all(map(coordinate, (low.get("x"), low.get("y"), high.get("x"), high.get("y")))):
        width, depth = high["x"] - low["x"], high["y"] - low["y"]
        if width > 0 and depth > 0:
            scale = {"depth_m": depth / 1000}
            if coordinate(grid) and grid > 0:
                scale["cell_x"] = 100 * grid / width
                scale["cell_y"] = 100 * grid / depth
            if coordinate(origin.get("x")) and coordinate(origin.get("y")):
                scale["radar"] = [
                    100 * (origin["x"] - low["x"]) / width,
                    100 * (origin["y"] - low["y"]) / depth,
                ]
    return {"boundary": boundary, "zones": zones, "scale": scale}


async def detailed_device(quasar, record):
    """Read details without changing the radar or duplicating credentials."""
    try:
        details = await asyncio.wait_for(quasar.get_device(record), timeout=8)
    except Exception:
        return record
    nested = details.get("device", details) if isinstance(details, dict) else None
    if not isinstance(nested, dict) or not nested.get("capabilities"):
        return record
    by_type = {item["type"]: item for item in record.get("capabilities", [])}
    by_type.update({item["type"]: item for item in nested["capabilities"]})
    return {**record, **nested, "capabilities": list(by_type.values())}


async def read_matter_geometry(hass, serial):
    """Refresh geometry for the selected radar, with a fallback to node data."""
    radar = available_radar(hass, serial)
    if radar is None:
        return {}
    client, node = radar
    attributes = {path: node.node_data.attributes[path] for path in MAP_PATHS if path in node.node_data.attributes}
    try:
        values = await asyncio.wait_for(client.read_attribute(node.node_id, MAP_PATHS), 4)
    except Exception:
        return attributes
    if isinstance(values, dict):
        attributes.update(values)
    return attributes


async def read_alice_map(hass, serial, matter_geometry):
    """Use the loaded Yandex Station integration for the matching physical radar."""
    for entry in hass.config_entries.async_loaded_entries(YANDEX):
        quasar = hass.data.get(YANDEX, {}).get(entry.unique_id)
        if quasar is None:
            continue
        root, children = radar_records(quasar.devices or [], serial)
        if root is None:
            continue
        root, *results = await asyncio.gather(
            detailed_device(quasar, root),
            *(detailed_device(quasar, child) for child in children.values()),
        )
        empty_endpoints = {
            endpoint for endpoint, path in ZONE_PATHS.items()
            if endpoint != 1 and matter_geometry.get(path) == []
        }
        return map_data(root, dict(zip(children, results, strict=True)), empty_endpoints)
    return None


async def read_map(hass, device_id, serial, use_alice=True):
    """Combine local geometry with the optional Alice map for the same radar."""
    cache = hass.data.setdefault(CACHE_KEY, {})
    key = (device_id, use_alice)
    if (cached := cache.get(key)) and monotonic() - cached[0] < 60:
        return cached[1]
    geometry = await read_matter_geometry(hass, serial)
    alice = await read_alice_map(hass, serial, geometry) if use_alice else None
    result = merge_radar_maps(decode_matter_map(geometry), alice)
    cache[key] = (monotonic(), result)
    return result


@websocket_api.websocket_command({
    probatio.Required("type"): "yndx_presence/alice_map",
    probatio.Required("device_id"): str,
    probatio.Optional("use_alice", default=True): bool,
})
@websocket_api.async_response
async def websocket_alice_map(hass, connection, message):
    """Return map data only to users who can read the selected Matter radar."""
    device_id = message["device_id"]
    serial = radar_serial_for_user(hass, connection.user, device_id)
    result = await read_map(hass, device_id, serial, message["use_alice"]) if serial else None
    connection.send_result(message["id"], result)


def radar_serial_for_user(hass, user, device_id, permission=POLICY_READ):
    """Find the radar only if the caller has the requested sensor permission."""
    device = dr.async_get(hass).async_get(device_id)
    if device is None or device.model != "YNDX-00525" or not device.serial_number:
        return None
    if any(
        entry.platform == "matter" and entry.unique_id.endswith("-1-OccupancySensor-1030-0")
        and user.permissions.check_entity(entry.entity_id, permission)
        for entry in er.async_entries_for_device(er.async_get(hass), device_id)
    ):
        return device.serial_number
    return None
