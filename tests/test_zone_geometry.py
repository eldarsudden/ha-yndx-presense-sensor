"""Verify Matter zone coordinates against two radar captures."""

from pathlib import Path
from runpy import run_path
import unittest


PROTOCOL = run_path(
    str(Path(__file__).resolve().parents[1] / "custom_components" / "yndx_presence" / "protocol.py")
)


def bitmap_zone(x, y, masks):
    """Build the decoded Matter attribute structure with its original padding."""
    data = b"".join(mask.to_bytes(4, "little") for mask in masks).ljust(128, b"\x00")
    return {
        "0": 0,
        "1": True,
        "2": True,
        "3": 0,
        "4": {"0": 2, "1": None, "2": None, "3": {
            "0": 32, "1": 4, "2": x, "3": y, "4": list(data),
        }},
    }


class ZoneGeometryTest(unittest.TestCase):
    def decode(self, zone):
        zone_paths = PROTOCOL["ZONE_PATHS"]
        attributes = {
            PROTOCOL["RADAR_BOUNDS"]: {"0": 0, "1": 8000, "2": 0, "3": 8000},
            PROTOCOL["RADAR_GRID"]: {"0": 500, "1": 500},
            zone_paths[2]: [zone],
            zone_paths[3]: [],
        }
        geometry = PROTOCOL["decode_matter_map"](attributes)
        self.assertEqual(geometry["empty_endpoints"], [3])
        self.assertEqual(geometry["zones"][0]["endpoint"], 2)
        return geometry["zones"][0]["rects"]

    def test_painted_zone_matches_alice_grid(self):
        rects = self.decode(bitmap_zone(6, 3, [0b111, 0b1111, 0b1111, 0b1111, 0b111]))
        self.assertEqual(
            sorted(rects),
            [
                [31.25, 18.75, 37.5, 37.5],
                [37.5, 18.75, 43.75, 43.75],
                [43.75, 18.75, 50.0, 43.75],
                [50.0, 18.75, 56.25, 43.75],
                [56.25, 18.75, 62.5, 37.5],
            ],
        )

    def test_single_cell_counts_from_right_edge(self):
        self.assertEqual(self.decode(bitmap_zone(10, 3, [1])), [[31.25, 18.75, 37.5, 25.0]])

    def test_alice_names_with_matter_cells(self):
        cells = self.decode(bitmap_zone(10, 3, [1]))
        local_zone = {"endpoint": 2, "points": [], "rects": cells, "enabled": True}
        other_zone = {**local_zone, "endpoint": 4}
        alice_zone = {"endpoint": 2, "name": "Test zone", "points": [], "enabled": False}
        alice_polygon = {"endpoint": 3, "points": [[0, 0], [1, 0], [1, 1]]}
        matter = {"boundary": [[0, 0]], "scale": {"depth_m": 8}, "zones": [local_zone, other_zone]}
        alice = {"boundary": [], "scale": {}, "zones": [alice_zone, alice_polygon]}

        result = PROTOCOL["merge_radar_maps"](matter, alice)

        self.assertEqual(result["boundary"], matter["boundary"])
        self.assertEqual(result["scale"], matter["scale"])
        self.assertEqual(result["zones"], [{**alice_zone, "rects": cells}, alice_polygon, other_zone])
        self.assertNotIn("rects", alice_zone)

    def test_tracking_uses_the_same_horizontal_axis_as_zone_cells(self):
        bounds = {"0": 0, "1": 8000, "2": 0, "3": 8000}
        values = {
            PROTOCOL["TRACKING_INTERVAL"]: 1000,
            PROTOCOL["TRACKED_TARGETS"]: [{"0": 7, "1": 5250, "2": 1750}],
        }

        sample = PROTOCOL["decode_tracking"](values, bounds)
        self.assertEqual(sample, {"active": True, "targets": [{"id": 7, "x": 34.38, "y": 21.88}]})
        [[left, top, right, bottom]] = self.decode(bitmap_zone(10, 3, [1]))
        target = sample["targets"][0]
        self.assertTrue(left < target["x"] < right)
        self.assertTrue(top < target["y"] < bottom)
