"""Identify the Yandex model and select its Matter radar attributes."""

VENDOR_ID = 0x132F
PRODUCT_ID = 0x020D
RADAR_CLUSTERS = {0x132FFC07, 0x132FFC08, 0x132FFC09, 0x132FFC0D}
OCCUPANCY = 0x0406
TRACKED_TARGETS = f"1/{0x132FFC07}/{0x132F0000}"
TRACKING_INTERVAL = f"1/{0x132FFC07}/{0x132F0001}"
RADAR_BOUNDS = f"1/{0x132FFC09}/{0x132F0002}"


def decode_tracking(values, bounds):
    """Convert the radar's relative millimeter readings to dashboard percentages."""
    interval = values.get(TRACKING_INTERVAL)
    if type(interval) is not int or interval <= 0:
        return {"active": False, "targets": []}

    targets = values.get(TRACKED_TARGETS)
    if not isinstance(bounds, dict) or not isinstance(targets, list):
        return {"active": True, "targets": []}
    x_min, x_max, y_min, y_max = (bounds.get(str(index)) for index in range(4))
    if not all(type(limit) is int for limit in (x_min, x_max, y_min, y_max)):
        return {"active": True, "targets": []}
    if x_min >= x_max or y_min >= y_max:
        return {"active": True, "targets": []}

    positions = {}
    for item in targets:
        if not isinstance(item, dict):
            continue
        target_id, x, y = (item.get(str(index)) for index in range(3))
        if not all(type(value) is int for value in (target_id, x, y)):
            continue
        if x_min <= x <= x_max and y_min <= y <= y_max:
            positions[target_id] = {
                "id": target_id,
                "x": round(100 * (x - x_min) / (x_max - x_min), 2),
                "y": round(100 * (y - y_min) / (y_max - y_min), 2),
            }
    return {"active": True, "targets": list(positions.values())}


def is_yndx_00525(attributes):
    """Match the certified model using Matter Basic Information."""
    return (
        attributes.get("0/40/2") == VENDOR_ID
        and attributes.get("0/40/4") == PRODUCT_ID
    )


def radar_snapshot(attributes):
    """Select radar attributes while excluding device and network identifiers."""
    selected = {}
    for path, value in attributes.items():
        parts = path.split("/")
        if len(parts) != 3 or not all(part.isdecimal() for part in parts):
            continue
        endpoint, cluster, attribute = map(int, parts)
        if cluster in RADAR_CLUSTERS or (
            1 <= endpoint <= 6
            and cluster == OCCUPANCY
            and attribute in (0, VENDOR_ID << 16)
        ):
            selected[path] = value
    return selected
