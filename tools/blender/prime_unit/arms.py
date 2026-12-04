"""Part 3: arms and hands of the Prime unit (an original design).

Each arm is modelled hanging straight down from its shoulder joint, on the
unit's left, then mirrored into a separate right arm. The A-pose comes from
the shoulder joints' rest rotation (see ``layout``):

* a ball joint seated in the torso's socket, under a three-band shoulder guard
  whose outer face carries a radiator vent (its core takes the role colour);
* an upper arm of iron with bicep, outer and tricep plates and a glowing seam;
* an elbow drum with a guard plate, and a gauntlet forearm with a louvered
  vent on its outer face;
* a wrist ring and a hand: palm block, back plate, knuckle guards, four
  three-segment fingers and a thumb, all slightly curled.
"""

from __future__ import annotations

import math

import bmesh

from . import body as b
from . import geometry as g
from . import meshkit as mk

HALF = g.HALF_PI
S = g.Section

UPPER = g.Loft([
    S(1.330, 0.328, 0.006, 0.052, 0.054, 2.2),
    S(1.370, 0.328, 0.004, 0.056, 0.058, 2.3),
    S(1.460, 0.330, 0.000, 0.065, 0.069, 2.4),
    S(1.580, 0.331, 0.004, 0.073, 0.079, 2.5),
    S(1.700, 0.330, 0.000, 0.074, 0.076, 2.4),
    S(1.800, 0.328, 0.000, 0.068, 0.070, 2.2),
])
FORE = g.Loft([
    S(0.925, 0.328, 0.000, 0.048, 0.046, 2.2),
    S(0.960, 0.329, 0.000, 0.054, 0.052, 2.3),
    S(1.040, 0.330, 0.002, 0.066, 0.064, 2.5),
    S(1.160, 0.331, 0.003, 0.070, 0.070, 2.6),
    S(1.280, 0.329, 0.000, 0.062, 0.064, 2.4),
    S(1.360, 0.328, -0.004, 0.054, 0.056, 2.2),
])
PAULDRON = g.Ellipsoid((0.352, 0.004, 1.772), side=0.128, front=0.118, back=0.126, top=0.108, bottom=0.105,
                       exponent=2.6)
HAND_SCALE = 1.2  # hands are drawn at human proportions, then enlarged about the wrist
UPPER_INSIDE = (0.330, 0.0, 1.56)
FORE_INSIDE = (0.330, 0.0, 1.13)


def _bulge(s: float, r: float, amount: float) -> float:
    return amount * math.sin(math.pi * g.clamp(s)) * math.sin(math.pi * g.clamp(r))


def _shell_rows(th0, th1, nu, psi, nv, offset):
    """Panel grid on the shoulder guard's shell (the skull frame, centred on the shoulder)."""
    out = []
    for i in range(nu):
        th = g.lerp(th0, th1, i / (nu - 1))
        lo, hi = psi(th) if callable(psi) else psi
        out.append([PAULDRON.point(g.xpolar_dir(th, g.lerp(lo, hi, j / (nv - 1))),
                                   offset(th) if callable(offset) else offset) for j in range(nv)])
    return out


def _shoulder(ctx, side):
    sh = ctx.joint("shL", side)
    joint = mk.world_location(ctx.j["shL"])
    bm = bmesh.new()
    b.ball(bm, tuple(joint), 0.074)
    ball = ctx.obj(bm, b.side_name("PU_Arm_ShoulderBall", side), "iron", parent=sh, side=side)
    mk.subdivide(ball, 1)

    bands = [
        _shell_rows(0.40, 0.74, 6, (-0.95, 4.09), 30, lambda th: 0.020 + 0.004 * g.smoothstep(0.74, 0.40, th)),
        _shell_rows(0.68, 1.06, 6, (-0.62, 3.76), 28, 0.013),
        _shell_rows(1.00, 1.42, 6, (-0.22, 3.36), 24, 0.006),
    ]
    guard = b.plate(ctx, b.side_name("PU_Arm_ShoulderGuard", side), bands, "steel", parent=sh,
                    thickness=0.011, inside=PAULDRON.center, side=side)
    bm = bmesh.new()
    rows = _shell_rows(0.05, 0.44, 5, (-math.pi, math.pi), 25, 0.012)
    verts, faces = mk.grid(bm, [r[:-1] for r in rows], closed_v=True)
    faces += mk.fan_cap(bm, verts[0], PAULDRON.point((1.0, 0.0, 0.0), 0.012))  # wound like the grid
    mk.orient(bm, faces, PAULDRON.center)
    cap = ctx.obj(bm, b.side_name("PU_Arm_ShoulderCap", side), "steel", parent=sh, side=side)
    mk.subdivide(cap, 1)
    mk.solidify(cap, 0.008)
    seam = b.plate(ctx, b.side_name("PU_Arm_ShoulderSeam", side),
                   [_shell_rows(0.72, 0.76, 2, (-0.80, 3.94), 24, 0.008)], "crimson", parent=sh, thickness=0.002,
                   inside=PAULDRON.center, side=side, levels=1, bevel=0)

    ring, core = bmesh.new(), bmesh.new()
    b.radiator(ring, core, PAULDRON.point((1.0, 0.0, 0.0), 0.016), (1.0, 0.0, 0.0), (0.0, 0.0, 1.0), 0.040)
    vent = ctx.obj(ring, b.side_name("PU_Arm_ShoulderVent", side), "steel", parent=sh, side=side)
    mk.bevel(vent, 0.0006, segments=1)
    vent_core = ctx.obj(core, b.side_name("PU_Arm_ShoulderVentCore", side), "crimson", parent=sh, side=side,
                        tag="core")
    return ball, guard, cap, seam, vent, vent_core


def _upper_arm(ctx, side):
    sh = ctx.joint("shL", side)
    lo = UPPER
    core = b.plate(ctx, b.side_name("PU_Arm_UpperCore", side),
                   [b.ribbed(lo, 1.33, 1.80, pitch=0.03, depth=0.004, nv=25)], "iron", parent=sh,
                   thickness=0.006, inside=UPPER_INSIDE, side=side, levels=1, bevel=0, closed=True)

    def bicep(s, r):
        return g.lerp(1.420, 1.680, s), g.lerp(0.56, 2.70, r), 0.010 + _bulge(s, r, 0.010)

    def outer(s, r):
        return g.lerp(1.400, 1.660, s), g.lerp(-0.86, 0.47, r), 0.012 + _bulge(s, r, 0.006)

    def tricep(s, r):
        return g.lerp(1.440, 1.700, s), g.lerp(-2.62, -0.96, r), 0.009 + _bulge(s, r, 0.008)

    plates = b.plate(ctx, b.side_name("PU_Arm_UpperPlates", side),
                     [lo.patch(9, 14, bicep), lo.patch(9, 12, outer), lo.patch(9, 12, tricep)], "steel",
                     parent=sh, thickness=0.010, inside=UPPER_INSIDE, side=side)
    seam = b.plate(ctx, b.side_name("PU_Arm_UpperSeam", side), [lo.rows(1.41, 1.65, 6, (0.48, 0.545), 3, 0.004)],
                   "crimson", parent=sh, thickness=0.002, inside=UPPER_INSIDE, side=side, levels=1, bevel=0)
    return core, plates, seam


def _forearm(ctx, side):
    el = ctx.joint("elL", side)
    elbow = mk.world_location(ctx.j["elL"])
    lo = FORE
    bm = bmesh.new()
    mk.lathe(bm, [(0.036, 0.0), (0.052, 0.008), (0.055, 0.030), (0.053, 0.106), (0.055, 0.128),
                  (0.038, 0.138)], origin=(elbow.x - 0.069, elbow.y, elbow.z), axis=(1.0, 0.0, 0.0),
             ref=(0.0, 0.0, 1.0), segments=28)
    drum = ctx.obj(bm, b.side_name("PU_Arm_ElbowDrum", side), "iron", parent=el, side=side)
    mk.subdivide(drum, 1)
    bm = bmesh.new()
    mk.lathe(bm, [(0.040, 0.0), (0.040, 0.006), (0.030, 0.012), (0.0, 0.0135)],
             origin=(elbow.x + 0.066, elbow.y, elbow.z), axis=(1.0, 0.0, 0.0), ref=(0.0, 0.0, 1.0),
             segments=28, cap_end=False)
    elbow_cap = ctx.obj(bm, b.side_name("PU_Arm_ElbowCap", side), "steel", parent=el, side=side)
    mk.bevel(elbow_cap, 0.0008, segments=1)

    core = b.plate(ctx, b.side_name("PU_Arm_ForeCore", side), [lo.rows(0.925, 1.36, 16, (-math.pi, math.pi), 24)],
                   "iron", parent=el, thickness=0.006, inside=FORE_INSIDE, side=side, levels=1, bevel=0,
                   closed=True)

    def piece(t0, t1, p0, p1, off=0.012, bulge=0.008):
        return lo.patch(6, 8, lambda s, r: (g.lerp(t0, t1, s), g.lerp(p0, p1, r),
                                            off + _bulge(s, r, bulge)))

    vent_lo, vent_hi = 1.035, 1.175
    gauntlet = b.plate(ctx, b.side_name("PU_Arm_Gauntlet", side), [
        piece(vent_hi, 1.290, -1.95, 1.15),
        piece(0.975, vent_lo, -1.95, 1.15, bulge=0.004),
        piece(vent_lo - 0.004, vent_hi + 0.004, -1.95, -0.46, bulge=0.005),
        piece(vent_lo - 0.004, vent_hi + 0.004, 0.46, 1.15, bulge=0.004),
        piece(0.985, 1.262, 1.30, 2.95, off=0.010, bulge=0.006),
    ], "steel", parent=el, thickness=0.011, inside=FORE_INSIDE, side=side)
    guard = b.plate(ctx, b.side_name("PU_Arm_ElbowGuard", side),
                    [lo.patch(6, 10, lambda s, r: (g.lerp(1.298, 1.372, s), g.lerp(-2.55, -0.62, r),
                                                   0.017 + _bulge(s, r, 0.006)))],
                    "steel", parent=el, thickness=0.010, inside=FORE_INSIDE, side=side)
    glow = b.plate(ctx, b.side_name("PU_Arm_GauntletGlow", side), [
        lo.rows(vent_lo, vent_hi, 6, (-0.46, 0.46), 8, 0.004),
        lo.rows(0.995, 1.255, 8, (1.17, 1.28), 3, 0.004),
    ], "crimson", parent=el, thickness=0.002, inside=FORE_INSIDE, side=side, levels=1, bevel=0)

    bm = bmesh.new()
    for k in range(4):
        tc = vent_lo + 0.022 + 0.032 * k
        ends = []
        for ph in (-0.44, 0.44):
            ends.append([lo.point(tc + dt, ph, off) for dt, off in
                         ((-0.008, 0.004), (-0.008, 0.019), (0.008, 0.015), (0.008, 0.004))])
        b.bar(bm, ends[0], ends[1])
    slats = ctx.obj(bm, b.side_name("PU_Arm_GauntletSlats", side), "steel", parent=el, side=side)
    mk.bevel(slats, 0.0007, segments=1)
    return drum, elbow_cap, core, gauntlet, guard, glow, slats


def _finger_boxes(bm_steel, bm_iron, root, direction_angles, lengths, width, depth):
    """One finger: phalanges curling toward -X (the palm side), knuckle pins between them."""
    p = root
    alpha = 0.0
    for k, (angle, length) in enumerate(zip(direction_angles, lengths)):
        alpha += math.radians(angle)
        d = (-math.sin(alpha), 0.0, -math.cos(alpha))
        back = (math.cos(alpha), 0.0, -math.sin(alpha))
        q = g.add(p, g.mul(d, length))
        taper = 1.0 - 0.08 * k
        w0, w1 = width * taper, width * (taper - 0.06)
        t0, t1 = depth * taper, depth * (taper - 0.06)
        corners = []
        for c, w, t in ((p, w0, t0), (q, w1, t1)):
            for sy, sb in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                corners.append(g.add(c, g.add(g.mul((0.0, 1.0, 0.0), sy * w / 2), g.mul(back, sb * t / 2))))
        mk.box(bm_steel, corners)
        pin_c = g.add(p, g.mul(back, -0.001))
        mk.lathe(bm_iron, [(0.0085 * taper, -w0 / 2 - 0.0012), (0.0085 * taper, w0 / 2 + 0.0012)],
                 origin=pin_c, axis=(0.0, 1.0, 0.0), ref=(1.0, 0.0, 0.0), segments=12)
        p = g.add(q, g.mul(d, 0.0035))


def _hand(ctx, side):
    wr = ctx.joint("wristL", side)
    w = mk.world_location(ctx.j["wristL"])
    x0, y0, z0 = w.x, w.y, w.z
    bm = bmesh.new()
    mk.lathe(bm, [(0.040, 0.016), (0.052, 0.012), (0.054, -0.004), (0.046, -0.016), (0.038, -0.016)],
             origin=(x0, y0, z0), axis=(0.0, 0.0, 1.0), ref=(1.0, 0.0, 0.0), segments=28)
    wrist = ctx.obj(bm, b.side_name("PU_Hand_Wrist", side), "iron", parent=wr, side=side)
    mk.subdivide(wrist, 1)

    def outline(x, inset=0.0):
        y_f, y_b = y0 - 0.074 + inset, y0 + 0.040 - inset
        z_t, z_b = z0 - 0.012 - inset, z0 - 0.128 + inset
        c = 0.016
        return [(x, y_f + c, z_t), (x, y_b - c, z_t), (x, y_b, z_t - c), (x, y_b, z_b + c * 0.6),
                (x, y_b - c * 0.6, z_b), (x, y_f + c * 0.6, z_b), (x, y_f, z_b + c * 0.6), (x, y_f, z_t - c)]

    bm = bmesh.new()
    mk.extrude_outline(bm, outline(x0 - 0.019), (0.036, 0.0, 0.0))
    b.scale_about(bm, (x0, y0, z0), HAND_SCALE)
    palm = ctx.obj(bm, b.side_name("PU_Hand_Palm", side), "iron", parent=wr, side=side)
    mk.bevel(palm, 0.004, segments=2, angle_deg=40)
    bm = bmesh.new()
    mk.extrude_outline(bm, outline(x0 + 0.016, inset=0.007), (0.009, 0.0, 0.0))
    for k in range(4):
        yk = y0 - 0.053 + 0.027 * k
        mk.extrude_outline(bm, [(x0 + 0.017, yk - 0.010, z0 - 0.112), (x0 + 0.017, yk + 0.010, z0 - 0.112),
                                (x0 + 0.017, yk + 0.009, z0 - 0.132), (x0 + 0.017, yk - 0.009, z0 - 0.132)],
                           (0.012, 0.0, 0.0))
    b.scale_about(bm, (x0, y0, z0), HAND_SCALE)
    back = ctx.obj(bm, b.side_name("PU_Hand_BackPlate", side), "steel", parent=wr, side=side)
    mk.bevel(back, 0.0018, segments=2, angle_deg=40)

    steel, iron = bmesh.new(), bmesh.new()
    scales = (1.0, 1.08, 1.0, 0.84)
    for k, sc in enumerate(scales):
        root = (x0 + 0.0, y0 - 0.053 + 0.027 * k, z0 - 0.134)
        _finger_boxes(steel, iron, root, (10 + 2 * k, 22, 18), [0.046 * sc, 0.033 * sc, 0.026 * sc], 0.0205,
                      0.022)
    # The thumb leaves the front of the palm, pointing forward and down, and curls in.
    p = (x0 - 0.010, y0 - 0.074, z0 - 0.050)
    for k, (d, length) in enumerate((((-0.25, -0.55, -0.80), 0.040), ((-0.45, -0.42, -0.79), 0.031),
                                     ((-0.62, -0.25, -0.74), 0.025))):
        d = g.normalize(d)
        side_ax = g.normalize(g.cross(d, (1.0, 0.0, 0.0)))
        back_ax = g.cross(side_ax, d)
        q = g.add(p, g.mul(d, length))
        wdt, dep = 0.022 - 0.002 * k, 0.023 - 0.002 * k
        corners = []
        for c in (p, q):
            for sy, sb in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                corners.append(g.add(c, g.add(g.mul(side_ax, sy * wdt / 2), g.mul(back_ax, sb * dep / 2))))
        mk.box(steel, corners)
        mk.lathe(iron, [(0.009, -wdt / 2 - 0.001), (0.009, wdt / 2 + 0.001)], origin=p, axis=side_ax,
                 ref=d, segments=12)
        p = g.add(q, g.mul(d, 0.003))
    for bmx in (steel, iron):
        b.scale_about(bmx, (x0, y0, z0), HAND_SCALE)
    fingers = ctx.obj(steel, b.side_name("PU_Hand_Fingers", side), "steel", parent=wr, side=side)
    mk.subdivide(fingers, 1)
    mk.bevel(fingers, 0.0008, segments=1)
    knuckles = ctx.obj(iron, b.side_name("PU_Hand_Knuckles", side), "iron", parent=wr, side=side)
    return wrist, palm, back, fingers, knuckles


def build(ctx: b.BodyCtx) -> dict:
    """Build Part 3 (both arms) onto the shoulder, elbow and wrist joints. Returns the parts by name."""
    parts = {}
    for side in b.SIDES:
        tag = "L" if side > 0 else "R"
        names = ("shoulder_ball", "shoulder_guard", "shoulder_cap", "shoulder_seam", "shoulder_vent",
                 "shoulder_vent_core")
        parts.update({f"{n}_{tag}": o for n, o in zip(names, _shoulder(ctx, side))})
        parts.update({f"{n}_{tag}": o for n, o in zip(("upper_core", "upper_plates", "upper_seam"),
                                                      _upper_arm(ctx, side))})
        names = ("elbow_drum", "elbow_cap", "fore_core", "gauntlet", "elbow_guard", "gauntlet_glow",
                 "gauntlet_slats")
        parts.update({f"{n}_{tag}": o for n, o in zip(names, _forearm(ctx, side))})
        names = ("wrist", "palm", "back_plate", "fingers", "knuckles")
        parts.update({f"{n}_{tag}": o for n, o in zip(names, _hand(ctx, side))})
    return parts
