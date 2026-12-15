"""Local YNDX-00525 zone operations, using the Matter Server model in tools/."""

from __future__ import annotations

import asyncio
import hashlib
import json

from .protocol import (
    MAP_PATHS, RADAR_BOUNDS, RADAR_GRID, ZONE_PATHS, decode_matter_map,
    matter_cell_spans, struct_ints,
)

COMMANDS = {"create": 2, "delete": 4, "enable": 5, "disable": 6, "update": 7}
CLUSTER = 0x132FFC08
SIDE = 16


class ZoneError(Exception):
    """Stable error code for the localized card."""


def tlv(kind, tag=None, **extra):
    item = {"typeLength": {"type": kind, **extra}}
    if tag is not None:
        item["tag"] = {"id": tag}
    return item


def number(value, tag=None, *, signed=False):
    # Grid offsets are int16 even when positive. Use the shortest Matter width.
    length = 0 if value <= 255 else 1 if value <= 65535 else 2
    return {**tlv(0 if signed else 4, tag, length=length), "value": value}


def encode_cells(cells):
    """Encode row-major cells into four bytes per right-to-left column."""
    if (not isinstance(cells, list) or not 1 <= len(cells) <= SIDE**2
            or any(type(c) is not int or not 0 <= c < SIDE**2 for c in cells)
            or len(set(cells)) != len(cells)):
        raise ZoneError("invalid_cells")
    right = max(c % SIDE for c in cells)
    top = min(c // SIDE for c in cells)
    data = bytearray(128)
    for cell in cells:
        bit = cell // SIDE - top
        data[(right - cell % SIDE) * 4 + bit // 8] |= 1 << (bit % 8)
    return [
        tlv(21), number(2, 0), tlv(20, 1), tlv(20, 2), tlv(21, 3),
        number(32, 0), number(4, 1),
        number(SIDE - 1 - right, 2, signed=True), number(top, 3, signed=True),
        tlv(22, 4), *(number(byte) for byte in data), tlv(24), tlv(24), tlv(24),
    ]


def slot_state(endpoint, records):
    """Only allow editing a single mutable detection grid or an empty slot."""
    slot = {"endpoint": endpoint, "empty": not records, "cells": [], "editable": not records}
    if len(records) != 1 or not isinstance(records[0], dict):
        return slot
    record = records[0]
    zone_id = record.get("0")
    spans = matter_cell_spans(record.get("4"), SIDE, SIDE)
    slot["cells"] = sorted(y * SIDE + x for x, start, _, end in spans for y in range(start, end))
    slot["enabled"] = record.get("2") is True
    slot["editable"] = bool(
        spans and record.get("1") is True and type(record.get("2")) is bool
        and record.get("3") == 0 and type(zone_id) is int and 0 <= zone_id <= 0xFFFFFFFF
    )
    return slot


def editor_state(values):
    """Require a complete, fresh radar map. Never infer vacancy from missing data."""
    if not isinstance(values, dict) or any(
        not isinstance(values.get(path), list) for path in ZONE_PATHS.values()
    ):
        raise ZoneError("incomplete")
    bounds = struct_ints(values.get(RADAR_BOUNDS), 4)
    grid = struct_ints(values.get(RADAR_GRID), 2)
    if not bounds or not grid or min(grid) <= 0 or (
        bounds[1] - bounds[0], bounds[3] - bounds[2]
    ) != (grid[0] * SIDE, grid[1] * SIDE):
        raise ZoneError("grid")
    snapshot = {p: values.get(p) for p in MAP_PATHS}
    return {
        "revision": hashlib.sha256(json.dumps(snapshot, sort_keys=True).encode()).hexdigest(),
        "slots": [slot_state(ep, values[ZONE_PATHS[ep]]) for ep in range(2, 7)],
        "map": decode_matter_map(snapshot),
    }


def command_args(values, endpoint, operation, cells):
    if type(endpoint) is not int or endpoint not in range(2, 7) or operation not in COMMANDS:
        raise ZoneError("invalid_zone")
    records = values[ZONE_PATHS[endpoint]]
    slot = slot_state(endpoint, records)
    if not slot["editable"] or slot["empty"] != (operation == "create"):
        raise ZoneError("conflict")
    if operation == "create":
        payload = {"argument0": [number(0)], "argument1": [tlv(8, value=True)],
                   "argument2": encode_cells(cells)}
    else:
        payload = {"argument0": [number(records[0]["0"])]}
        if operation == "update":
            payload["argument1"] = encode_cells(cells)
        elif cells is not None:
            raise ZoneError("invalid_cells")
    code = COMMANDS[operation]
    return {
        "endpoint_id": endpoint, "cluster_id": CLUSTER,
        "command_name": "probeCreateZoneNested" if code == 2 else f"probeZoneCommand{code:02d}",
        "payload": payload,
    }


def verified(before, after, endpoint, operation, cells):
    path = ZONE_PATHS[endpoint]
    if any(before.get(p) != after.get(p) for p in MAP_PATHS if p != path):
        return False
    if operation == "delete":
        return after[path] == []
    slot = slot_state(endpoint, after[path])
    if not slot["editable"] or slot["empty"]:
        return False
    if operation == "create":
        return slot["cells"] == sorted(cells) and slot["enabled"]
    previous = before[path][0]
    current = after[path][0]
    if operation == "update":
        return slot["cells"] == sorted(cells) and current == {**previous, "4": current["4"]}
    return current == {**previous, "2": operation == "enable"}


async def transact(client, node_id, message):
    """Caller holds a per-radar lock. Retry reads only, never replay a write."""
    async def read():
        values = await asyncio.wait_for(client.read_attribute(node_id, MAP_PATHS), 6)
        return values, editor_state(values)

    before, state = await read()
    operation = message.get("operation")
    if operation is None:
        return state
    if message.get("revision") != state["revision"]:
        raise ZoneError("conflict")
    endpoint, cells = message.get("endpoint"), message.get("cells")
    args = command_args(before, endpoint, operation, cells)
    error = None
    try:
        await asyncio.wait_for(client.send_command("device_command", node_id=node_id, **args), 10)
    except Exception as exc:
        # A lost reply does not establish that the write failed.
        error = exc
    for delay in (0, 0.4, 0.9):
        if delay:
            await asyncio.sleep(delay)
        try:
            after, result = await read()
        except Exception:
            continue
        if verified(before, after, endpoint, operation, cells):
            return result
    if error and any(s in str(error).lower() for s in ("does not exist", "unknown cluster", "cluster id")):
        raise ZoneError("preload") from error
    raise ZoneError("unverified") from error
