"""Offline checks for grid encoding and the Matter read/write/read sequence."""

from pathlib import Path
import sys
import types
import unittest
from unittest.mock import AsyncMock, patch

# Import just the pure modules, without starting Home Assistant.
package = types.ModuleType("radar_test")
package.__path__ = [str(Path(__file__).resolve().parents[1] / "custom_components" / "yndx_presence")]
sys.modules[package.__name__] = package
from radar_test import zone_commands as zones
from radar_test.protocol import RADAR_BOUNDS, RADAR_GRID, ZONE_PATHS


def snapshot(mask=1, enabled=True):
    values = {path: [] for path in ZONE_PATHS.values()}
    values[RADAR_BOUNDS] = {"0": 0, "1": 8000, "2": 0, "3": 8000}
    values[RADAR_GRID] = {"0": 500, "1": 500}
    if mask:
        bitmap = {"0": 32, "1": 4, "2": 7, "3": 5, "4": [mask] + [0] * 127}
        values[ZONE_PATHS[6]] = [{"0": 0, "1": True, "2": enabled, "3": 0,
                                  "4": {"0": 2, "1": None, "2": None, "3": bitmap}}]
    return values


def request(op, before, **kwargs):
    return {"operation": op, "endpoint": 6,
            "revision": zones.editor_state(before)["revision"], **kwargs}


class ZoneTest(unittest.IsolatedAsyncioTestCase):
    def test_grid(self):
        shape = zones.encode_cells([88, 104])
        for i, value in [(7, 7), (8, 5)]:
            self.assertEqual(shape[i]["value"], value)
            self.assertEqual(shape[i]["typeLength"], {"type": 0, "length": 0})
        self.assertEqual([x["value"] for x in shape[10:-3]], [3] + [0] * 127)
        corners = zones.encode_cells([0, 255])
        self.assertEqual(corners[10 + 60]["value"], 1)
        self.assertEqual(corners[10 + 1]["value"], 128)
        for bad in [None, [], [True], [-1], [256], [1, 1], ["9"]]:
            with self.assertRaises(zones.ZoneError):
                zones.encode_cells(bad)

    async def test_commands(self):
        for op, before, after, code, params in [
            ("create", snapshot(0), snapshot(), 2, {"cells": [88]}),
            ("update", snapshot(), snapshot(3), 7, {"cells": [88, 104]}),
            ("disable", snapshot(), snapshot(enabled=False), 6, {}),
            ("enable", snapshot(enabled=False), snapshot(), 5, {}),
            ("delete", snapshot(), snapshot(0), 4, {}),
        ]:
            with self.subTest(operation=op):
                client = AsyncMock()
                client.read_attribute.side_effect = [before, after]
                result = await zones.transact(client, 18, request(op, before, **params))
                self.assertEqual(result, zones.editor_state(after))
                client.send_command.assert_awaited_once()
                args, payload = client.send_command.await_args
                self.assertEqual(args, ("device_command",))
                self.assertEqual(payload["endpoint_id"], 6)
                self.assertEqual(payload["node_id"], 18)
                self.assertEqual(payload["cluster_id"], 0x132FFC08)
                self.assertEqual(payload["command_name"], "probeCreateZoneNested" if code == 2
                                 else f"probeZoneCommand{code:02d}")
                self.assertEqual(len(payload["payload"]), 1 + len(params) + (code == 2))

    async def test_reject_stale_incomplete_or_wrong_slot(self):
        original = snapshot()
        msg = request("delete", original)
        incomplete = snapshot()
        del incomplete[ZONE_PATHS[2]]
        immutable = snapshot()
        immutable[ZONE_PATHS[6]][0]["1"] = False
        for data, change in [(snapshot(3), msg), (incomplete, msg),
                             (original, {**msg, "endpoint": 1}),
                             (immutable, request("delete", immutable)),
                             (original, request("create", original, cells=[88])),
                             (original, request("update", original, cells=[]))]:
            client = AsyncMock()
            client.read_attribute.return_value = data
            with self.assertRaises(zones.ZoneError):
                await zones.transact(client, 18, change)
            client.send_command.assert_not_called()

    async def test_lost_reply_is_not_replayed(self):
        client = AsyncMock()
        client.read_attribute.side_effect = [snapshot(), snapshot(0)]
        client.send_command.side_effect = TimeoutError()
        result = await zones.transact(client, 18, request("delete", snapshot()))
        self.assertTrue(result["slots"][-1]["empty"])
        client.send_command.assert_awaited_once()

    async def test_success_reply_without_change_is_not_success(self):
        client = AsyncMock()
        client.read_attribute.return_value = snapshot()
        with patch.object(zones.asyncio, "sleep", AsyncMock()):
            with self.assertRaisesRegex(zones.ZoneError, "unverified"):
                await zones.transact(client, 18, request("delete", snapshot()))
        client.send_command.assert_awaited_once()
