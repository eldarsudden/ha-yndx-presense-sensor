"""Identify the Yandex model and select its Matter radar attributes."""

VENDOR_ID = 0x132F
PRODUCT_ID = 0x020D
RADAR_CLUSTERS = {0x132FFC07, 0x132FFC08, 0x132FFC09, 0x132FFC0D}
OCCUPANCY = 0x0406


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
