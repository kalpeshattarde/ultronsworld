"""Unit tests for the pure-Python parts of the body and the web export: Loft, layout, budget, glb.

Run from the repository root (no Blender needed)::

    python3 -m unittest discover -s tools/blender/tests -v
"""

from __future__ import annotations

import math
import os
import struct
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from prime_unit import budget, glb, layout  # noqa: E402
from prime_unit import geometry as g  # noqa: E402


def close(a, b, tol=1e-9):
    return all(abs(x - y) <= tol for x, y in zip(a, b))


class LoftTests(unittest.TestCase):
    def setUp(self):
        self.loft = g.Loft([g.Section(0.0, 0.0, 0.0, 0.2, 0.1, 2.0), g.Section(1.0, 0.0, 0.0, 0.2, 0.1, 2.0)])

    def test_phi_runs_from_plus_x_to_the_front(self):
        self.assertTrue(close(self.loft.point(0.5, 0.0), (0.2, 0.0, 0.5)))
        self.assertTrue(close(self.loft.point(0.5, math.pi / 2), (0.0, -0.1, 0.5)))  # front is -Y
        self.assertTrue(close(self.loft.point(0.5, -math.pi / 2), (0.0, 0.1, 0.5)))  # back is +Y

    def test_panels_at_half_pi_meet_their_mirror_on_the_centreline(self):
        p = self.loft.point(0.3, math.pi / 2, 0.01)
        self.assertAlmostEqual(p[0], 0.0, places=12)

    def test_offset_moves_along_the_outward_normal(self):
        for phi in (0.0, 0.4, 1.2, 2.5, -2.0):
            base = self.loft.point(0.5, phi)
            moved = self.loft.point(0.5, phi, 0.02)
            step = g.sub(moved, base)
            self.assertAlmostEqual(g.length(step), 0.02, places=9)
            self.assertTrue(close(g.normalize(step), self.loft.normal(0.5, phi), 1e-9))

    def test_sections_interpolate_between_the_ends(self):
        loft = g.Loft([g.Section(0.0, 0.0, 0.0, 0.1, 0.1), g.Section(2.0, 0.0, 0.0, 0.3, 0.1)])
        a = loft.section(1.0)[2]
        self.assertGreater(a, 0.1)
        self.assertLess(a, 0.3)

    def test_phi_at_u_inverts_the_section(self):
        loft = g.Loft([g.Section(0.0, 0.05, 0.0, 0.2, 0.1, 3.0), g.Section(1.0, 0.05, 0.0, 0.2, 0.1, 3.0)])
        for pu in (0.06, 0.12, 0.2, 0.24):
            phi = loft.phi_at_u(0.5, pu)
            self.assertAlmostEqual(loft.local(0.5, phi)[0], pu, places=9)

    def test_a_loft_needs_two_sections(self):
        with self.assertRaises(ValueError):
            g.Loft([g.Section(0.0, 0.0, 0.0, 0.1, 0.1)])


class LayoutTests(unittest.TestCase):
    def test_the_neck_lands_on_part_one(self):
        self.assertAlmostEqual(layout.joint_positions()["neck"][2], layout.NECK_BASE_M, places=9)

    def test_village_axes_map_onto_blender_axes(self):
        # three.js +Y up and +Z front become Blender +Z up and -Y front; +X stays the unit's left.
        s = layout.SCALE
        self.assertTrue(close(layout.village_to_unit((1.0, 0.0, 0.0)), (s, 0.0, 0.0)))
        self.assertTrue(close(layout.village_to_unit((0.0, 1.0, 0.0)), (0.0, 0.0, s)))
        self.assertTrue(close(layout.village_to_unit((0.0, 0.0, 1.0)), (0.0, -s, 0.0)))

    def test_the_rig_is_mirrored(self):
        for name, (parent, p) in layout.VILLAGE_JOINTS.items():
            if not name.endswith("L"):
                continue
            right_parent, q = layout.VILLAGE_JOINTS[name[:-1] + "R"]
            self.assertEqual(q, (-p[0], p[1], p[2]))
            self.assertEqual(right_parent, parent[:-1] + "R" if parent.endswith("L") else parent)

    def test_parents_come_first(self):
        order = layout.ordered()
        self.assertEqual(sorted(order), sorted(layout.VILLAGE_JOINTS))
        par = layout.parents()
        for i, name in enumerate(order):
            if par[name]:
                self.assertLess(order.index(par[name]), i)

    def test_only_the_shoulders_raise_the_arms(self):
        self.assertLess(layout.a_pose_y_rotation("shL"), 0.0)
        self.assertAlmostEqual(layout.a_pose_y_rotation("shR"), -layout.a_pose_y_rotation("shL"))
        for name in layout.VILLAGE_JOINTS:
            if name not in ("shL", "shR"):
                self.assertEqual(layout.a_pose_y_rotation(name), 0.0)


class BudgetTests(unittest.TestCase):
    def test_a_unit_under_budget_keeps_everything(self):
        self.assertEqual(budget.allocate({"a": 500, "b": 900}, 2000), {"a": 1.0, "b": 1.0})

    def test_the_total_meets_the_budget_and_dense_parts_give_up_most(self):
        counts = {"small": 300, "mid": 4000, "dense": 40000}
        ratios = budget.allocate(counts, 12000)
        kept = sum(counts[k] * r for k, r in ratios.items())
        self.assertAlmostEqual(kept, 12000, delta=12)
        self.assertEqual(ratios["small"], 1.0)
        self.assertLess(ratios["dense"], ratios["mid"])

    def test_no_part_drops_below_the_floor(self):
        ratios = budget.allocate({"a": 10000, "b": 10000}, 100, floor=0.1)
        self.assertEqual(ratios, {"a": 0.1, "b": 0.1})

    def test_the_budget_must_be_positive(self):
        with self.assertRaises(ValueError):
            budget.allocate({"a": 10}, 0)


def _triangle_doc(quantize: bool):
    nodes = [glb.Node("Root", children=[1]), glb.Node("J_a", translation=(0.0, 0.5, 0.0), children=[2]),
             glb.Node("M_a_steel", mesh=0)]
    mesh = glb.Mesh("M_a_steel", 0, [(0.0, 0.0, 0.0), (0.2, 0.0, 0.0), (0.0, 0.1, -0.05)],
                    [(0.0, 0.0, 1.0)] * 3, [0, 1, 2])
    mats = [glb.Material("Steel", (0.07, 0.073, 0.08), 0.95, 0.28),
            glb.Material("Glow", (0.05, 0.0, 0.0), 0.0, 0.32, (1.0, 0.0, 0.0), 12.0)]
    return glb.build(nodes, [mesh], mats, roots=[0], quantize=quantize)


class GlbTests(unittest.TestCase):
    def test_round_trip(self):
        for quantize in (True, False):
            blob = _triangle_doc(quantize)
            self.assertEqual(blob[:4], b"glTF")
            self.assertEqual(struct.unpack_from("<I", blob, 8)[0], len(blob))
            self.assertEqual(len(blob) % 4, 0)
            doc, data = glb.read(blob)
            self.assertEqual(doc["asset"]["version"], "2.0")
            self.assertEqual(glb.triangle_count(doc), 1)
            self.assertEqual([n["name"] for n in doc["nodes"]], ["Root", "J_a", "M_a_steel"])
            self.assertEqual(doc["nodes"][1]["translation"], [0, 0.5, 0])
            self.assertGreaterEqual(len(data), doc["buffers"][0]["byteLength"])
            for view in doc["bufferViews"]:
                self.assertEqual(view["byteOffset"] % 4, 0)
            glow = doc["materials"][1]
            self.assertEqual(glow["extensions"]["KHR_materials_emissive_strength"]["emissiveStrength"], 12)
            self.assertIn("KHR_materials_emissive_strength", doc["extensionsUsed"])

    def test_quantized_positions_decode_to_the_originals(self):
        doc, data = glb.read(_triangle_doc(True))
        self.assertEqual(doc["extensionsRequired"], ["KHR_mesh_quantization"])
        node = doc["nodes"][2]
        acc = doc["accessors"][doc["meshes"][0]["primitives"][0]["attributes"]["POSITION"]]
        view = doc["bufferViews"][acc["bufferView"]]
        self.assertEqual((acc["componentType"], acc["normalized"], view["byteStride"]), (glb.SHORT, True, 8))
        want = [(0.0, 0.0, 0.0), (0.2, 0.0, 0.0), (0.0, 0.1, -0.05)]
        for i, p in enumerate(want):
            q = struct.unpack_from("<hhh", data, view["byteOffset"] + 8 * i)
            got = [node["translation"][k] + node["scale"][k] * q[k] / 32767 for k in range(3)]
            self.assertTrue(close(got, p, 1e-5), (got, p))

    def test_the_same_input_gives_the_same_bytes(self):
        self.assertEqual(_triangle_doc(True), _triangle_doc(True))

    def test_bad_meshes_are_refused(self):
        nodes = [glb.Node("M", mesh=0)]
        mats = [glb.Material("Steel", (0.1, 0.1, 0.1), 1.0, 0.3)]
        broken = [
            glb.Mesh("M", 0, [(0, 0, 0)] * 3, [(0, 0, 1)] * 3, [0, 1]),  # not whole triangles
            glb.Mesh("M", 0, [(0, 0, 0)] * 3, [(0, 0, 1)] * 2, [0, 1, 2]),  # normals missing
            glb.Mesh("M", 0, [(0, 0, 0)] * 3, [(0, 0, 1)] * 3, [0, 1, 3]),  # index out of range
            glb.Mesh("M", 1, [(0, 0, 0)] * 3, [(0, 0, 1)] * 3, [0, 1, 2]),  # no such material
        ]
        for mesh in broken:
            with self.assertRaises(ValueError):
                glb.build(nodes, [mesh], mats, roots=[0])


if __name__ == "__main__":
    unittest.main()
