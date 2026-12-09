"""Identify the Yandex model and select its Matter radar attributes."""

VENDOR_ID = 0x132F
PRODUCT_ID = 0x020D
RADAR_CLUSTERS = {0x132FFC07, 0x132FFC08, 0x132FFC09, 0x132FFC0D}
OCCUPANCY = 0x0406
TRACKED_TARGETS = f"1/{0x132FFC07}/{0x132F0000}"
TRACKING_INTERVAL = f"1/{0x132FFC07}/{0x132F0001}"
RADAR_BOUNDS = f"1/{0x132FFC09}/{0x132F0002}"
RADAR_ORIGIN = f"1/{0x132FFC09}/{0x132F0001}"
RADAR_GRID = f"1/{0x132FFC09}/{0x132F0003}"
ZONE_PATHS = {endpoint: f"{endpoint}/{0x132FFC08}/{0x132F0003}" for endpoint in range(1, 7)}
MAP_PATHS = [RADAR_BOUNDS, RADAR_ORIGIN, RADAR_GRID, *ZONE_PATHS.values()]


def struct_ints(value, count):
    """Read consecutive numeric tags from a decoded Matter struct."""
    if not isinstance(value, dict):
        return None
    fields = tuple(value.get(str(index)) for index in range(count))
    return fields if all(type(field) is int for field in fields) else None


def matter_polygon(shape, project):
    """Project the vertices of a Matter polygon onto the dashboard."""
    if not isinstance(shape, dict) or shape.get("0") != 0:
        return []
    vertices = shape.get("1")
    if not isinstance(vertices, list) or not 3 <= len(vertices) <= 1024:
        return []
    points = [struct_ints(vertex, 2) for vertex in vertices]
    return [project(*point) for point in points] if all(points) else []


def decode_matter_map(attributes):
    """Decode the planar view and zone records reported by a YNDX-00525."""
    bounds = struct_ints(attributes.get(RADAR_BOUNDS), 4)
    if bounds is None:
        return None
    x_min, x_max, y_min, y_max = bounds
    width, depth = x_max - x_min, y_max - y_min
    if width <= 0 or depth <= 0:
        return None

    def project(x, y):
        return [round(100 * (x - x_min) / width, 2), round(100 * (y - y_min) / depth, 2)]

    scale = {"depth_m": depth / 1000}
    if (origin := struct_ints(attributes.get(RADAR_ORIGIN), 2)) is not None:
        scale["radar"] = project(*origin)
    if (grid := struct_ints(attributes.get(RADAR_GRID), 2)) is not None and min(grid) > 0:
        scale.update(cell_x=100 * grid[0] / width, cell_y=100 * grid[1] / depth)

    boundary = []
    zones = []
    empty_endpoints = []
    for endpoint, path in ZONE_PATHS.items():
        records = attributes.get(path)
        if not isinstance(records, list):
            continue
        if endpoint != 1 and not records:
            empty_endpoints.append(endpoint)
        for record in records:
            if not isinstance(record, dict):
                continue
            points = matter_polygon(record.get("4"), project)
            enabled = record.get("2") is not False
            if endpoint == 1 and record.get("0") == 0 and record.get("1") is False:
                boundary = points
            elif endpoint == 1 and points:
                zones.append({"points": points, "enabled": enabled})
            elif endpoint != 1:
                zones.append({"endpoint": endpoint, "points": points, "enabled": enabled})
    bound_points = [zone["points"] for zone in zones if "endpoint" in zone]
    return {
        "boundary": boundary,
        "scale": scale,
        "zones": [zone for zone in zones if "endpoint" in zone or zone["points"] not in bound_points],
        "empty_endpoints": empty_endpoints,
    }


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
