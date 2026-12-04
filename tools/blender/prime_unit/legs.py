"""Part 4: pelvis, legs and feet of the Prime unit (an original design).

* the pelvis on the hips joint: an iron block with a belt, a shield-shaped
  front plate with a running light, hip plates over each joint and two rear
  plates;
* each thigh on its hip joint: a ball joint, a radiator-vent hip actuator,
  two shingled front plates, an outer plate with a glowing seam and a
  hamstring plate;
* each shin on its knee joint: a knee drum, a two-layer knee cap, a keeled
  greave, a split calf plate with a glowing channel, a fixed calf piston, an
  ankle drum and the foot: sole, instep plate, heel counter and two toe caps.

The feet stand on Z = 0. Legs are built on the left and mirrored.
"""

from __future__ import annotations

import math

import bmesh

from . import body as b
from . import geometry as g
from . import meshkit as mk

HALF = g.HALF_PI
S = g.Section

PELVIS = g.Loft([
    S(0.925, 0.0, -0.005, 0.030, 0.025, 2.0),
    S(0.945, 0.0, -0.005, 0.105, 0.080, 2.2),
    S(1.000, 0.0, -0.010, 0.160, 0.104, 2.5),
    S(1.060, 0.0, -0.012, 0.188, 0.114, 2.8),
    S(1.120, 0.0, -0.012, 0.182, 0.112, 2.8),
    S(1.180, 0.0, -0.010, 0.152, 0.100, 2.6),
    S(1.230, 0.0, -0.010, 0.130, 0.092, 2.4),
])
THIGH = g.Loft([
    S(0.565, 0.131, -0.003, 0.068, 0.072, 2.2),
    S(0.620, 0.131, 0.000, 0.080, 0.084, 2.3),
    S(0.730, 0.135, 0.004, 0.098, 0.101, 2.5),
    S(0.860, 0.138, 0.006, 0.112, 0.112, 2.6),
    S(0.990, 0.137, 0.000, 0.110, 0.106, 2.5),
    S(1.070, 0.131, -0.005, 0.092, 0.090, 2.2),
])
SHIN = g.Loft([
    S(0.100, 0.131, -0.010, 0.050, 0.052, 2.2),
    S(0.160, 0.131, -0.010, 0.055, 0.060, 2.3),
    S(0.280, 0.131, -0.008, 0.068, 0.077, 2.5),
    S(0.420, 0.131, -0.004, 0.080, 0.090, 2.6),
    S(0.550, 0.131, 0.000, 0.078, 0.084, 2.5),
    S(0.640, 0.131, 0.000, 0.070, 0.074, 2.3),
])
# The foot runs forward along -Y: u = +X, v = up, t = distance ahead of the ankle.
FOOT = g.Loft([
    S(-0.108, 0.0, 0.045, 0.012, 0.012, 2.0),
    S(-0.090, 0.0, 0.050, 0.044, 0.040, 2.4),
    S(-0.050, 0.0, 0.066, 0.054, 0.054, 2.6),
    S(0.010, 0.0, 0.070, 0.058, 0.058, 2.8),
    S(0.090, 0.0, 0.052, 0.060, 0.040, 3.0),
    S(0.150, 0.0, 0.040, 0.060, 0.030, 3.0),
    S(0.200, 0.0, 0.033, 0.055, 0.025, 2.8),
    S(0.236, 0.0, 0.027, 0.032, 0.013, 2.4),
    S(0.250, 0.0, 0.024, 0.010, 0.006, 2.0),
], g.Frame((0.131, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 0.0, 1.0), (0.0, -1.0, 0.0)))
PELVIS_INSIDE = (0.0, 0.01, 1.07)
THIGH_INSIDE = (0.134, 0.0, 0.82)
SHIN_INSIDE = (0.131, 0.005, 0.36)
FOOT_INSIDE = (0.131, -0.03, 0.045)


def _bulge(s: float, r: float, amount: float) -> float:
    return amount * math.sin(math.pi * g.clamp(s)) * math.sin(math.pi * g.clamp(r))


def _pelvis(ctx):
    lo = PELVIS
    hips = ctx.j["hips"]
    frame = b.plate(ctx, "PU_Pelvis_Underframe", [lo.rows(0.925, 1.23, 14, (-HALF, HALF), 25, -0.003)], "iron",
                    parent=hips, thickness=0.006, inside=PELVIS_INSIDE, mirror="merge", levels=1, bevel=0)
    belt = b.plate(ctx, "PU_Pelvis_Belt", [lo.rows(1.125, 1.180, 4, (-HALF, HALF), 25, 0.012)], "steel",
                   parent=hips, thickness=0.010, inside=PELVIS_INSIDE, mirror="merge")

    def front(s, r):
        z = g.lerp(0.965, 1.122, s)
        x_side = g.lerp(0.045, 0.118, g.smoothstep(0.965, 1.10, z))
        return z, g.lerp(lo.phi_at_u(z, x_side), HALF, r), 0.014 + _bulge(s, 0.5 + 0.5 * r, 0.006)

    fauld = b.plate(ctx, "PU_Pelvis_Front", [lo.patch(10, 8, front)], "steel", parent=hips, thickness=0.011,
                    inside=PELVIS_INSIDE, mirror="merge")
    light = b.plate(ctx, "PU_Pelvis_Light",
                    [lo.patch(3, 5, lambda s, r: (g.lerp(1.072, 1.084, s),
                                                  g.lerp(lo.phi_at_u(1.078, 0.052), HALF, r), 0.0215))],
                    "crimson", parent=hips, thickness=0.002, inside=PELVIS_INSIDE, mirror="merge", levels=0,
                    bevel=0)

    def hip_plate(s, r):
        return g.lerp(0.975, 1.122, s), g.lerp(-0.42, 0.56, r), 0.016 + _bulge(s, r, 0.008)

    def rear(s, r):
        return g.lerp(0.975, 1.122, s), g.lerp(-HALF + 0.05, -0.44, r), 0.012 + _bulge(s, r, 0.010)

    plates = b.plate(ctx, "PU_Pelvis_Plates", [lo.patch(8, 12, hip_plate), lo.patch(8, 10, rear)], "steel",
                     parent=hips, thickness=0.011, inside=PELVIS_INSIDE, mirror="split")
    seam = b.plate(ctx, "PU_Pelvis_Seam", [lo.rows(1.104, 1.122, 2, (-HALF, HALF), 25, 0.006)], "crimson",
                   parent=hips, thickness=0.002, inside=PELVIS_INSIDE, mirror="merge", levels=1, bevel=0)
    return frame, belt, fauld, light, plates, seam


def _thigh(ctx, side):
    hip = ctx.joint("hipL", side)
    j = mk.world_location(ctx.j["hipL"])
    lo = THIGH
    bm = bmesh.new()
    b.ball(bm, tuple(j), 0.072)
    ball = ctx.obj(bm, b.side_name("PU_Leg_HipBall", side), "iron", parent=hip, side=side)
    mk.subdivide(ball, 1)

    ring, core = bmesh.new(), bmesh.new()
    b.radiator(ring, core, (0.252, j.y, j.z), (1.0, 0.0, 0.0), (0.0, 0.0, 1.0), 0.034)
    bm = bmesh.new()
    mk.lathe(bm, [(0.050, 0.0), (0.054, 0.006), (0.054, 0.020), (0.050, 0.026)], origin=(0.226, j.y, j.z),
             axis=(1.0, 0.0, 0.0), ref=(0.0, 0.0, 1.0), segments=32)
    housing = ctx.obj(bm, b.side_name("PU_Leg_HipHousing", side), "iron", parent=hip, side=side)
    mk.subdivide(housing, 1)
    vent = ctx.obj(ring, b.side_name("PU_Leg_HipVent", side), "steel", parent=hip, side=side)
    mk.bevel(vent, 0.0006, segments=1)
    vent_core = ctx.obj(core, b.side_name("PU_Leg_HipVentCore", side), "crimson", parent=hip, side=side,
                        tag="core")

    core_obj = b.plate(ctx, b.side_name("PU_Leg_ThighCore", side),
                       [lo.rows(0.565, 1.07, 18, (-math.pi, math.pi), 25)], "iron", parent=hip, thickness=0.006,
                       inside=THIGH_INSIDE, side=side, levels=1, bevel=0, closed=True)

    def plate_fn(z0, z1, p0, p1, off, bulge):
        return lambda s, r: (g.lerp(z0, z1, s), g.lerp(p0, p1, r), off + _bulge(s, r, bulge))

    plates = b.plate(ctx, b.side_name("PU_Leg_ThighPlates", side), [
        lo.patch(9, 14, plate_fn(0.800, 0.990, 0.42, 2.62, 0.014, 0.007)),
        lo.patch(9, 14, plate_fn(0.630, 0.815, 0.55, 2.50, 0.010, 0.006)),
        lo.patch(10, 10, plate_fn(0.670, 0.980, -0.80, 0.36, 0.012, 0.007)),
        lo.patch(9, 10, plate_fn(0.690, 0.950, -2.35, -0.95, 0.010, 0.006)),
    ], "steel", parent=hip, thickness=0.011, inside=THIGH_INSIDE, side=side)
    seam = b.plate(ctx, b.side_name("PU_Leg_ThighSeam", side), [lo.rows(0.68, 0.97, 8, (0.37, 0.41), 3, 0.004)],
                   "crimson", parent=hip, thickness=0.002, inside=THIGH_INSIDE, side=side, levels=1, bevel=0)
    return ball, housing, vent, vent_core, core_obj, plates, seam


def _shin(ctx, side):
    knee = ctx.joint("kneeL", side)
    k = mk.world_location(ctx.j["kneeL"])
    lo = SHIN
    bm = bmesh.new()
    mk.lathe(bm, [(0.040, 0.0), (0.066, 0.008), (0.071, 0.024), (0.071, 0.146), (0.066, 0.162),
                  (0.040, 0.170)], origin=(k.x - 0.085, k.y, k.z), axis=(1.0, 0.0, 0.0), ref=(0.0, 0.0, 1.0),
             segments=28)
    mk.lathe(bm, [(0.034, 0.0), (0.040, 0.006), (0.042, 0.016), (0.042, 0.074), (0.040, 0.084), (0.034, 0.090)],
             origin=(k.x - 0.045, -0.012, 0.098), axis=(1.0, 0.0, 0.0), ref=(0.0, 0.0, 1.0), segments=24)
    drums = ctx.obj(bm, b.side_name("PU_Leg_KneeAnkleDrums", side), "iron", parent=knee, side=side)
    mk.subdivide(drums, 1)

    core = b.plate(ctx, b.side_name("PU_Leg_ShinCore", side), [lo.rows(0.10, 0.64, 18, (-math.pi, math.pi), 25)],
                   "iron", parent=knee, thickness=0.006, inside=SHIN_INSIDE, side=side, levels=1, bevel=0,
                   closed=True)

    def cap(z0, z1, p0, p1, off, bulge):
        return lambda s, r: (g.lerp(z0, z1, s), g.lerp(p0, p1, r), off + _bulge(s, r, bulge))

    def greave(s, r):
        ph = g.lerp(0.52, 2.62, r)
        keel = 0.010 * g.band(ph, HALF - 0.10, HALF + 0.10, 0.07)
        return g.lerp(0.160, 0.475, s), ph, 0.014 + keel + _bulge(s, r, 0.004)

    plates = b.plate(ctx, b.side_name("PU_Leg_ShinPlates", side), [
        lo.patch(7, 12, cap(0.535, 0.640, 0.70, 2.44, 0.030, 0.010)),
        lo.patch(6, 12, cap(0.465, 0.560, 0.82, 2.32, 0.021, 0.008)),
        lo.patch(12, 16, greave),
        lo.patch(6, 12, cap(0.362, 0.462, -2.55, -0.62, 0.012, 0.006)),
        lo.patch(6, 12, cap(0.240, 0.344, -2.55, -0.62, 0.012, 0.006)),
    ], "steel", parent=knee, thickness=0.012, inside=SHIN_INSIDE, side=side)
    glow = b.plate(ctx, b.side_name("PU_Leg_ShinGlow", side), [
        lo.rows(0.344, 0.362, 2, (-2.45, -0.72), 10, 0.006),
        lo.rows(0.18, 0.45, 8, (0.42, 0.50), 3, 0.004),
    ], "crimson", parent=knee, thickness=0.002, inside=SHIN_INSIDE, side=side, levels=1, bevel=0)
    piston = b.static_piston(ctx, "PU_Leg_CalfPiston", lo.point(0.45, -0.95, 0.024), lo.point(0.19, -0.95, 0.020),
                             parent=knee, side=side, radius=0.010)
    return (drums, core, plates, glow, *piston)


def _foot(ctx, side):
    knee = ctx.joint("kneeL", side)
    lo = FOOT
    x0 = 0.131
    sole_outline = [(x0 + dx, y, 0.0) for dx, y in (
        (-0.045, 0.105), (0.045, 0.105), (0.058, 0.070), (0.062, -0.060), (0.066, -0.160), (0.058, -0.225),
        (0.035, -0.247), (-0.035, -0.247), (-0.058, -0.225), (-0.064, -0.160), (-0.060, -0.060), (-0.056, 0.070))]
    bm = bmesh.new()
    mk.extrude_outline(bm, sole_outline, (0.0, 0.0, 0.026))
    sole = ctx.obj(bm, b.side_name("PU_Foot_Sole", side), "iron", parent=knee, side=side)
    mk.bevel(sole, 0.004, segments=2, angle_deg=40)

    core = b.plate(ctx, b.side_name("PU_Foot_Core", side), [lo.rows(-0.108, 0.25, 16, (-math.pi, math.pi), 25)],
                   "iron", parent=knee, thickness=0.006, inside=FOOT_INSIDE, side=side, levels=1, bevel=0,
                   closed=True)

    def piece(t0, t1, p0, p1, off, bulge):
        return lo.patch(7, 14, lambda s, r: (g.lerp(t0, t1, s), g.lerp(p0, p1, r), off + _bulge(s, r, bulge)))

    plates = b.plate(ctx, b.side_name("PU_Foot_Plates", side), [
        piece(-0.030, 0.155, 0.30, 2.84, 0.010, 0.008),  # instep
        piece(-0.108, -0.035, -0.55, 3.69, 0.011, 0.004),  # heel counter
        piece(0.140, 0.205, 0.12, 3.02, 0.012, 0.004),  # toe caps
        piece(0.195, 0.250, 0.18, 2.96, 0.009, 0.003),
    ], "steel", parent=knee, thickness=0.010, inside=FOOT_INSIDE, side=side)
    glow = b.plate(ctx, b.side_name("PU_Foot_Glow", side), [lo.rows(0.150, 0.158, 2, (0.40, 2.74), 12, 0.006)],
                   "crimson", parent=knee, thickness=0.002, inside=FOOT_INSIDE, side=side, levels=1, bevel=0)
    return sole, core, plates, glow


def build(ctx: b.BodyCtx) -> dict:
    """Build Part 4 onto the hips, hip and knee joints. Returns the parts by name."""
    parts = dict(zip(("pelvis_frame", "belt", "pelvis_front", "pelvis_light", "pelvis_plates", "pelvis_seam"),
                     _pelvis(ctx)))
    for side in b.SIDES:
        tag = "L" if side > 0 else "R"
        names = ("hip_ball", "hip_housing", "hip_vent", "hip_vent_core", "thigh_core", "thigh_plates",
                 "thigh_seam")
        parts.update({f"{n}_{tag}": o for n, o in zip(names, _thigh(ctx, side))})
        names = ("knee_ankle_drums", "shin_core", "shin_plates", "shin_glow", "calf_sleeve", "calf_rod",
                 "calf_glow")
        parts.update({f"{n}_{tag}": o for n, o in zip(names, _shin(ctx, side))})
        parts.update({f"{n}_{tag}": o for n, o in zip(("sole", "foot_core", "foot_plates", "foot_glow"),
                                                      _foot(ctx, side))})
    return parts
