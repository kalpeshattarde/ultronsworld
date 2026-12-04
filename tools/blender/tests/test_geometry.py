"""Unit tests for the pure-Python geometry behind the Prime unit builder.

Run from the repository root (no Blender needed)::

    python3 -m unittest discover -s tools/blender/tests -v
"""

from __future__ import annotations

import math
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from prime_unit import geometry as g  # noqa: E402

EPS = 1e-9


def close(a, b, tol=EPS):
    return all(abs(x - y) <= tol for x, y in zip(a, b))


class VectorTests(unittest.TestCase):
    def test_cross_follows_the_right_hand_rule(self):
        self.assertEqual(g.cross((1, 0, 0), (0, 1, 0)), (0, 0, 1))
        self.assertEqual(g.cross((0, 1, 0), (1, 0, 0)), (0, 0, -1))

    def test_normalize_gives_unit_length_and_rejects_zero(self):
        self.assertAlmostEqual(g.length(g.normalize((3.0, -4.0, 12.0))), 1.0)
        with self.assertRaises(ValueError):
            g.normalize((0.0, 0.0, 0.0))

    def test_mix_and_lerp_hit_both_ends(self):
        self.assertEqual(g.mix((0, 0, 0), (2, 4, 6), 0.5), (1, 2, 3))
        self.assertEqual(g.lerp(-1.0, 3.0, 1.0), 3.0)


class ScalarTests(unittest.TestCase):
    def test_smoothstep_edges_and_midpoint(self):
        self.assertEqual(g.smoothstep(0.0, 1.0, -0.5), 0.0)
        self.assertEqual(g.smoothstep(0.0, 1.0, 1.5), 1.0)
        self.assertAlmostEqual(g.smoothstep(0.0, 1.0, 0.5), 0.5)

    def test_smoothstep_with_reversed_or_equal_edges(self):
        self.assertAlmostEqual(g.smoothstep(1.0, 0.0, 0.0), 1.0)
        self.assertAlmostEqual(g.smoothstep(1.0, 0.0, 1.0), 0.0)
        self.assertEqual(g.smoothstep(0.5, 0.5, 0.4), 0.0)
        self.assertEqual(g.smoothstep(0.5, 0.5, 0.6), 1.0)

    def test_band_is_one_inside_and_zero_well_outside(self):
        self.assertAlmostEqual(g.band(0.5, 0.2, 0.8, 0.05), 1.0)
        self.assertEqual(g.band(0.0, 0.2, 0.8, 0.05), 0.0)
        self.assertEqual(g.band(1.0, 0.2, 0.8, 0.05), 0.0)

    def test_monotone_curve_passes_through_points_without_overshoot(self):
        pts = [(0.0, 0.0), (1.0, 0.1), (2.0, 0.9), (3.0, 1.0)]
        curve = g.monotone_curve(pts)
        for x, y in pts:
            self.assertAlmostEqual(curve(x), y)
        samples = [curve(i / 100 * 3.0) for i in range(101)]
        self.assertTrue(all(b >= a - EPS for a, b in zip(samples, samples[1:])))
        self.assertTrue(all(-EPS <= y <= 1.0 + EPS for y in samples))
        self.assertEqual(curve(-5.0), 0.0)
        self.assertEqual(curve(9.0), 1.0)

    def test_monotone_curve_holds_a_flat_peak(self):
        curve = g.monotone_curve([(0.0, 0.0), (1.0, 1.0), (2.0, 0.0)])
        self.assertTrue(all(curve(i / 50 * 2.0) <= 1.0 + EPS for i in range(51)))

    def test_monotone_curve_rejects_bad_input(self):
        with self.assertRaises(ValueError):
            g.monotone_curve([(0.0, 1.0)])
        with self.assertRaises(ValueError):
            g.monotone_curve([(0.0, 0.0), (0.0, 1.0)])


class SkullFrameTests(unittest.TestCase):
    def test_xpolar_dir_landmarks(self):
        self.assertTrue(close(g.xpolar_dir(0.0, 1.234), (1.0, 0.0, 0.0)))
        self.assertTrue(close(g.xpolar_dir(g.HALF_PI, 0.0), (0.0, -1.0, 0.0)))  # front
        self.assertTrue(close(g.xpolar_dir(g.HALF_PI, g.HALF_PI), (0.0, 0.0, 1.0)))  # top
        self.assertTrue(close(g.xpolar_dir(g.HALF_PI, math.pi), (0.0, 1.0, 0.0)))  # back
        self.assertTrue(close(g.xpolar_dir(g.HALF_PI, -g.HALF_PI), (0.0, 0.0, -1.0)))  # down

    def test_xpolar_dir_is_unit_and_the_midline_has_x_zero(self):
        for i in range(12):
            theta = i / 11 * g.HALF_PI
            for j in range(16):
                psi = j / 16 * g.TAU - math.pi
                self.assertAlmostEqual(g.length(g.xpolar_dir(theta, psi)), 1.0)
                if i == 11:
                    self.assertAlmostEqual(g.xpolar_dir(theta, psi)[0], 0.0)

    def test_ellipsoid_radius_matches_each_half_axis(self):
        e = g.Ellipsoid((0.0, 0.0, 2.0), side=0.1, front=0.12, back=0.13, top=0.128, bottom=0.12, exponent=3.0)
        self.assertAlmostEqual(e.radius((1.0, 0.0, 0.0)), 0.1)
        self.assertAlmostEqual(e.radius((-1.0, 0.0, 0.0)), 0.1)
        self.assertAlmostEqual(e.radius((0.0, -1.0, 0.0)), 0.12)
        self.assertAlmostEqual(e.radius((0.0, 1.0, 0.0)), 0.13)
        self.assertAlmostEqual(e.radius((0.0, 0.0, 1.0)), 0.128)
        self.assertAlmostEqual(e.radius((0.0, 0.0, -1.0)), 0.12)

    def test_ellipsoid_points_lie_on_the_surface_and_offsets_push_out(self):
        e = g.Ellipsoid((0.1, -0.2, 2.0), side=0.1, front=0.12, back=0.13, top=0.128, bottom=0.12, exponent=3.0)
        for theta, psi in ((0.3, 0.2), (0.9, 2.0), (1.4, -1.0), (0.6, 3.5)):
            d = g.xpolar_dir(theta, psi)
            p = g.sub(e.point(d), e.center)
            ay = e.front if d[1] < 0 else e.back
            az = e.top if d[2] > 0 else e.bottom
            implicit = (abs(p[0]) / e.side) ** 3 + (abs(p[1]) / ay) ** 3 + (abs(p[2]) / az) ** 3
            self.assertAlmostEqual(implicit, 1.0)
            pushed = g.sub(e.point(d, 0.01), e.point(d))
            self.assertTrue(close(pushed, g.mul(d, 0.01)))

    def test_exponent_two_with_equal_axes_is_a_sphere(self):
        e = g.Ellipsoid((0.0, 0.0, 0.0), 0.5, 0.5, 0.5, 0.5, 0.5, exponent=2.0)
        for theta, psi in ((0.2, 0.4), (1.0, 2.5), (1.5, -2.0)):
            self.assertAlmostEqual(e.radius(g.xpolar_dir(theta, psi)), 0.5)


class CurveTests(unittest.TestCase):
    def test_resample_spaces_points_evenly_and_keeps_the_ends(self):
        poly = [(0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (1.0, 3.0, 0.0)]
        pts = g.resample(poly, 9)
        self.assertEqual(len(pts), 9)
        self.assertTrue(close(pts[0], poly[0]))
        self.assertTrue(close(pts[-1], poly[-1]))
        gaps = [g.length(g.sub(b, a)) for a, b in zip(pts, pts[1:])]
        self.assertAlmostEqual(sum(gaps), 4.0)
        self.assertAlmostEqual(max(gaps), 0.5)

    def test_resample_rejects_degenerate_input(self):
        with self.assertRaises(ValueError):
            g.resample([(0.0, 0.0, 0.0)], 4)
        with self.assertRaises(ValueError):
            g.resample([(1.0, 1.0, 1.0), (1.0, 1.0, 1.0)], 4)

    def test_bezier_path_runs_end_to_end_at_even_steps(self):
        ctrl = [(0.0, 0.0, 0.0), (0.0, 1.0, 0.0), (1.0, 1.0, 0.0), (1.0, 0.0, 0.0)]
        pts = g.bezier_path(ctrl, 20)
        self.assertTrue(close(pts[0], ctrl[0]))
        self.assertTrue(close(pts[-1], ctrl[-1]))
        gaps = [g.length(g.sub(b, a)) for a, b in zip(pts, pts[1:])]
        self.assertLess(max(gaps) - min(gaps), 1e-3)
        self.assertAlmostEqual(g.path_length(pts), sum(gaps))
        with self.assertRaises(ValueError):
            g.bezier_path(ctrl[:3], 8)

    def test_frames_stay_orthonormal_along_a_helix(self):
        helix = [(math.cos(t * 0.3), math.sin(t * 0.3), t * 0.05) for t in range(40)]
        for tangent, normal, binormal in g.rotation_minimizing_frames(helix, (0.0, 0.0, 1.0)):
            for axis in (tangent, normal, binormal):
                self.assertAlmostEqual(g.length(axis), 1.0)
            self.assertAlmostEqual(g.dot(tangent, normal), 0.0)
            self.assertAlmostEqual(g.dot(tangent, binormal), 0.0)
            self.assertAlmostEqual(g.dot(normal, binormal), 0.0)

    def test_frames_do_not_twist_on_a_planar_curve(self):
        arc = g.bezier_path([(0.0, 0.0, 0.0), (0.3, 0.0, 0.0), (0.5, 0.4, 0.0), (0.5, 0.8, 0.0)], 24)
        frames = g.rotation_minimizing_frames(arc, (0.0, 0.0, 1.0))
        for _, normal, _ in frames:
            self.assertTrue(close(normal, (0.0, 0.0, 1.0), 1e-6))

    def test_frames_reject_an_up_vector_along_the_path(self):
        with self.assertRaises(ValueError):
            g.rotation_minimizing_frames([(0.0, 0.0, 0.0), (0.0, 0.0, 1.0)], (0.0, 0.0, 1.0))

    def test_ring_counts_and_radii(self):
        closed = g.ring((0.0, 0.0, 1.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), 0.2, 0.1, 16)
        self.assertEqual(len(closed), 16)
        for p in closed:
            x, y = p[0] / 0.2, p[1] / 0.1
            self.assertAlmostEqual(x * x + y * y, 1.0)
            self.assertAlmostEqual(p[2], 1.0)
        arc = g.ring((0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), 1.0, 1.0, 4, 0.0, math.pi, closed=False)
        self.assertEqual(len(arc), 5)
        self.assertTrue(close(arc[-1], (-1.0, 0.0, 0.0)))

    def test_frame_to_world_uses_the_given_axes(self):
        axes = ((0.0, 1.0, 0.0), (-1.0, 0.0, 0.0), (0.0, 0.0, 1.0))  # a quarter turn about Z
        self.assertTrue(close(g.frame_to_world((1.0, 2.0, 3.0), axes, (1.0, 0.0, 0.5)), (1.0, 3.0, 3.5)))


if __name__ == "__main__":
    unittest.main()
