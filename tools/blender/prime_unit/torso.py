"""Part 2: torso and shoulders of the Prime unit (an original design).

Front to back, top to bottom:

* a collar ring round the neck base and a shoulder yoke over each shoulder;
* two chest plates meeting at a raised sternum keel (the same keel as the
  muzzle), with a louvered core window below them. Its glow takes the unit's
  role colour in the village;
* three shingled rib bands, side plates under the arms, and two dorsal plates
  carrying round radiator vents (the head's side vents, scaled up);
* a dorsal heat channel crossed by stacked vanes, and ball sockets for the arms;
* the waist on the spine joint: a ribbed iron column, three stacked abdominal
  plates, side plates, lumbar lames and corrugated conduits.

Everything sits on two lofts (``CHEST`` and ``WAIST``) and is mirrored on X.
"""

from __future__ import annotations

import math

import bmesh

from . import body as b
from . import geometry as g
from . import meshkit as mk

HALF = g.HALF_PI
S = g.Section

# Sections: (z, centre x, centre toward the front, half-width, half-depth, exponent).
CHEST = g.Loft([
    S(1.300, 0.0, -0.010, 0.150, 0.100, 2.5),
    S(1.400, 0.0, -0.008, 0.196, 0.112, 2.8),
    S(1.500, 0.0, -0.004, 0.242, 0.126, 3.2),
    S(1.600, 0.0, 0.000, 0.270, 0.134, 3.5),
    S(1.700, 0.0, -0.002, 0.282, 0.134, 3.5),
    S(1.780, 0.0, -0.008, 0.268, 0.126, 3.2),
    S(1.840, 0.0, -0.014, 0.214, 0.110, 2.8),
    S(1.890, 0.0, -0.016, 0.130, 0.090, 2.4),
    S(1.925, 0.0, -0.016, 0.078, 0.074, 2.2),
])
WAIST = g.Loft([
    S(1.070, 0.0, -0.010, 0.118, 0.088, 2.2),
    S(1.160, 0.0, -0.010, 0.124, 0.090, 2.3),
    S(1.260, 0.0, -0.010, 0.130, 0.094, 2.4),
    S(1.360, 0.0, -0.008, 0.140, 0.100, 2.4),
    S(1.450, 0.0, -0.006, 0.150, 0.104, 2.4),
])
CHEST_INSIDE = (0.0, 0.01, 1.62)
WAIST_INSIDE = (0.0, 0.01, 1.26)
CORE_Z = (1.488, 1.637)  # the core window, bottom and top
CORE_X = 0.060  # its half-width


def _bulge(s: float, r: float, amount: float) -> float:
    return amount * math.sin(math.pi * g.clamp(s)) * math.sin(math.pi * g.clamp(r))


def _underframe(ctx):
    rows = CHEST.rows(1.300, 1.925, 26, (-HALF, HALF), 33, -0.004)
    return b.plate(ctx, "PU_Torso_Underframe", [rows], "iron", parent=ctx.j["chest"], thickness=0.006,
                   inside=CHEST_INSIDE, mirror="merge", levels=1, bevel=0)


def _chest_plates(ctx):
    """Two chest plates a side: an upper pectoral over a lower plate, with a glowing seam between."""
    lo = CHEST

    def x_inner(z):
        return g.lerp(CORE_X + 0.008, 0.030, g.smoothstep(1.625, 1.665, z))

    def z_mid(r):
        return g.lerp(1.648, 1.668, r)

    def lower(s, r):
        z = g.lerp(g.lerp(1.560, 1.470, g.smoothstep(0.0, 1.0, r) ** 1.4), z_mid(r) - 0.006, s)
        return z, g.lerp(0.30, lo.phi_at_u(z, x_inner(z)), r), 0.010 + _bulge(s, min(1.0, r * 1.6), 0.006)

    def upper(s, r):
        z = g.lerp(z_mid(r) + 0.006, g.lerp(1.770, 1.815, r), s)
        return z, g.lerp(0.28, lo.phi_at_u(z, x_inner(z)), r), 0.013 + _bulge(s, min(1.0, r * 1.5), 0.010)

    pecs = b.plate(ctx, "PU_Torso_ChestPlates", [lo.patch(8, 16, lower), lo.patch(9, 16, upper)], "steel",
                   parent=ctx.j["chest"], thickness=0.012, inside=CHEST_INSIDE, mirror="split")

    def seam(s, r):
        z = z_mid(r) + g.lerp(-0.008, 0.008, s)
        return z, g.lerp(0.29, lo.phi_at_u(z, x_inner(z)), r), 0.004

    seam_obj = b.plate(ctx, "PU_Torso_ChestSeams", [lo.patch(3, 12, seam)], "crimson", parent=ctx.j["chest"],
                       thickness=0.002, inside=CHEST_INSIDE, mirror="split", levels=1, bevel=0)

    def keel(s, r):
        z = g.lerp(CORE_Z[1] + 0.010, 1.832, s)
        ph = g.lerp(lo.phi_at_u(z, 0.032), HALF, r)
        return z, ph, 0.024 - 0.008 * s + 0.006 * g.smoothstep(0.0, 0.7, r)

    keel_obj = b.plate(ctx, "PU_Torso_SternumKeel", [lo.patch(10, 6, keel)], "steel", parent=ctx.j["chest"],
                       thickness=0.012, inside=CHEST_INSIDE, mirror="merge")
    return pecs, seam_obj, keel_obj


def _core(ctx):
    """The louvered core window: a steel bezel, a glowing panel and five slats."""
    lo = CHEST
    z0, z1 = CORE_Z

    def strip(t0, t1, u0, u1):
        return lo.patch(4, 6, lambda s, r: (g.lerp(t0, t1, s),
                                             g.lerp(lo.phi_at_u(g.lerp(t0, t1, s), u0),
                                                    lo.phi_at_u(g.lerp(t0, t1, s), u1), r), 0.015))

    bezel = b.plate(ctx, "PU_Torso_CoreBezel",
                    [strip(z0 - 0.014, z0, 0.0, CORE_X + 0.018), strip(z1, z1 + 0.014, 0.0, CORE_X + 0.018),
                     strip(z0 - 0.014, z1 + 0.014, CORE_X - 0.002, CORE_X + 0.018)],
                    "steel", parent=ctx.j["chest"], thickness=0.012, inside=CHEST_INSIDE, mirror="merge",
                    levels=1)
    glow = b.plate(ctx, "PU_Torso_CoreGlow",
                   [lo.patch(6, 6, lambda s, r: (g.lerp(z0, z1, s),
                                                 g.lerp(lo.phi_at_u(g.lerp(z0, z1, s), CORE_X), HALF, r), 0.0))],
                   "crimson", parent=ctx.j["chest"], thickness=0.002, inside=CHEST_INSIDE, mirror="merge",
                   levels=1, bevel=0, tag="core")
    bm = bmesh.new()
    b.louvers(lo, bm, [z0 + 0.016 + 0.0293 * k for k in range(5)], height=0.013, u0=0.0, u1=CORE_X - 0.002,
              inner=0.002, outer=0.011, tilt=0.004, cap0=False)
    slats = ctx.obj(bm, "PU_Torso_CoreSlats", "steel", parent=ctx.j["chest"])
    mk.mirror_x(slats, merge=True)
    mk.bevel(slats, 0.0008, segments=1)
    return bezel, glow, slats


def _ribs(ctx):
    lo = CHEST
    bands = []
    for k, (z0, z1) in enumerate(((1.330, 1.392), (1.382, 1.444), (1.434, 1.476))):
        def band(s, r, z0=z0, z1=z1, k=k):
            z = g.lerp(z0, z1, s)
            return z, g.lerp(-0.36, HALF, r), 0.006 + 0.003 * k + _bulge(s, 1.0 - r, 0.004)
        bands.append(lo.patch(5, 20, band))
    ribs = b.plate(ctx, "PU_Torso_RibBands", bands, "steel", parent=ctx.j["chest"], thickness=0.009,
                   inside=CHEST_INSIDE, mirror="merge")

    def lat(s, r):
        return g.lerp(1.440, 1.630, s), g.lerp(-0.56, 0.27, r), 0.008 + _bulge(s, r, 0.006)

    sides = b.plate(ctx, "PU_Torso_SidePlates", [lo.patch(9, 12, lat)], "steel", parent=ctx.j["chest"],
                    thickness=0.010, inside=CHEST_INSIDE, mirror="split")
    seam = b.plate(ctx, "PU_Torso_SideSeams",
                   [lo.rows(1.45, 1.62, 6, (0.272, 0.298), 3, 0.003),
                    lo.rows(1.45, 1.62, 6, (-0.585, -0.565), 3, 0.003)],
                   "crimson", parent=ctx.j["chest"], thickness=0.002, inside=CHEST_INSIDE, mirror="split",
                   levels=1, bevel=0)
    return ribs, sides, seam


def _back(ctx):
    lo = CHEST

    def dorsal(s, r):
        z = g.lerp(g.lerp(1.400, 1.470, r), 1.860, s)
        return z, g.lerp(-HALF + 0.068, -0.53, r), 0.010 + _bulge(s, r, 0.012)

    plates = b.plate(ctx, "PU_Torso_DorsalPlates", [lo.patch(14, 12, dorsal)], "steel",
                     parent=ctx.j["chest"], thickness=0.012, inside=CHEST_INSIDE, mirror="split")
    channel = b.plate(ctx, "PU_Torso_HeatChannel", [lo.rows(1.42, 1.85, 10, (-HALF, -HALF + 0.07), 3, -0.002)],
                      "crimson", parent=ctx.j["chest"], thickness=0.002, inside=CHEST_INSIDE, mirror="merge",
                      levels=1, bevel=0)
    bm = bmesh.new()
    for k in range(8):
        zc = 1.450 + 0.0525 * k
        ends = []
        for pu in (0.0, 0.040):
            corners = []
            for dz, off in ((-0.006, -0.001), (-0.006, 0.024), (0.006, 0.020), (0.006, -0.001)):
                z = zc + dz
                # The back is phi in [-pi/2, 0]: mirror phi_at_u's front-facing angle.
                corners.append(lo.point(z, -lo.phi_at_u(z, pu), off))
            ends.append(corners)
        b.bar(bm, ends[0], ends[1], cap0=False)
    vanes = ctx.obj(bm, "PU_Torso_HeatVanes", "steel", parent=ctx.j["chest"])
    mk.mirror_x(vanes, merge=True)
    mk.bevel(vanes, 0.0008, segments=1)

    ring, core = bmesh.new(), bmesh.new()
    t, ph = 1.700, -1.02
    b.radiator(ring, core, lo.point(t, ph, 0.024), lo.normal(t, ph), (0.0, 0.0, 1.0), 0.034)
    vents = ctx.obj(ring, "PU_Torso_BackVents", "steel", parent=ctx.j["chest"])
    mk.mirror_x(vents, merge=False)
    mk.bevel(vents, 0.0006, segments=1)
    vent_cores = ctx.obj(core, "PU_Torso_BackVentCores", "crimson", parent=ctx.j["chest"], tag="core")
    mk.mirror_x(vent_cores, merge=False)
    return plates, channel, vanes, vents, vent_cores


def _yoke_and_collar(ctx):
    lo = CHEST

    def yoke(s, r):
        z = g.lerp(1.772, 1.905, s)
        return z, g.lerp(-1.28, 1.26, r), 0.016 + _bulge(s, r, 0.006)

    yoke_obj = b.plate(ctx, "PU_Torso_Yoke", [lo.patch(8, 22, yoke)], "steel", parent=ctx.j["chest"],
                       thickness=0.012, inside=CHEST_INSIDE, mirror="split")
    cy = 0.016
    bm = bmesh.new()
    mk.lathe(bm, [(0.057, -0.034), (0.084, -0.030), (0.099, -0.012), (0.101, 0.010), (0.091, 0.027),
                  (0.073, 0.034), (0.061, 0.029), (0.057, 0.0)],
             origin=(0.0, cy, 1.885), axis=(0.0, 0.0, 1.0), ref=(1.0, 0.0, 0.0), segments=40,
             cap_start=False, cap_end=False, closed_profile=True)
    collar = ctx.obj(bm, "PU_Torso_Collar", "iron", parent=ctx.j["chest"])
    mk.subdivide(collar, 1)
    bm = bmesh.new()
    mk.lathe(bm, [(0.060, 0.030), (0.067, 0.030), (0.067, 0.0345), (0.060, 0.0345)],
             origin=(0.0, cy, 1.885), axis=(0.0, 0.0, 1.0), ref=(1.0, 0.0, 0.0), segments=40,
             cap_start=False, cap_end=False, closed_profile=True)
    collar_glow = ctx.obj(bm, "PU_Torso_CollarGlow", "crimson", parent=ctx.j["chest"])
    return yoke_obj, collar, collar_glow


def _sockets(ctx):
    shoulder = mk.world_location(ctx.j["shL"])
    bm = bmesh.new()
    mk.lathe(bm, [(0.050, 0.0), (0.078, 0.020), (0.089, 0.050), (0.087, 0.076), (0.076, 0.095),
                  (0.066, 0.100)],
             origin=(0.200, shoulder.y, shoulder.z), axis=(1.0, 0.0, 0.0), ref=(0.0, 0.0, 1.0),
             segments=32, cap_start=True, cap_end=False)
    sockets = ctx.obj(bm, "PU_Torso_ShoulderSockets", "iron", parent=ctx.j["chest"])
    mk.mirror_x(sockets, merge=False)
    mk.subdivide(sockets, 1)
    mk.solidify(sockets, 0.006)
    return sockets


def _waist(ctx):
    lo = WAIST
    spine = ctx.j["spine"]
    core = b.plate(ctx, "PU_Waist_Core", [b.ribbed(lo, 1.07, 1.45, pitch=0.026, depth=0.007,
                                                   phi=(-HALF, HALF), nv=25, closed=False)],
                   "iron", parent=spine, thickness=0.006, inside=WAIST_INSIDE, mirror="merge", levels=1,
                   bevel=0)

    abs_grids = []
    for k, (z0, z1) in enumerate(((1.165, 1.240), (1.232, 1.307), (1.299, 1.374))):
        def ab(s, r, z0=z0, z1=z1, k=k):
            z = g.lerp(z0, z1, s)
            return z, g.lerp(0.60 + 0.04 * k, HALF, r), 0.016 + 0.003 * k + _bulge(s, 0.5 + 0.5 * r, 0.004)
        abs_grids.append(lo.patch(5, 10, ab))
    abdomen = b.plate(ctx, "PU_Waist_Abdomen", abs_grids, "steel", parent=spine, thickness=0.010,
                      inside=WAIST_INSIDE, mirror="merge")

    def oblique(s, r):
        return g.lerp(1.150, 1.330, s), g.lerp(-0.32, 0.56, r), 0.012 + _bulge(s, r, 0.005)

    sides = b.plate(ctx, "PU_Waist_SidePlates", [lo.patch(8, 10, oblique)], "steel", parent=spine,
                    thickness=0.010, inside=WAIST_INSIDE, mirror="split")
    lames = []
    for k in range(4):
        z0 = 1.168 + 0.047 * k
        lames.append(lo.rows(z0, z0 + 0.056, 4, (-HALF, -1.02), 7,
                             lambda t, ph, k=k: 0.012 + 0.003 * k + 0.004 * g.smoothstep(-1.2, -HALF, -ph)))
    lumbar = b.plate(ctx, "PU_Waist_Lumbar", lames, "steel", parent=spine, thickness=0.008,
                     inside=WAIST_INSIDE, mirror="merge")
    bm = bmesh.new()
    for y, r0 in ((0.030, 0.0105), (-0.022, 0.0085)):
        b.conduit(bm, ((0.118, y, 1.110), (0.172, y, 1.200), (0.178, y, 1.330), (0.150, y * 0.6, 1.425)), r0)
    conduits = ctx.obj(bm, "PU_Waist_Conduits", "iron", parent=spine)
    mk.mirror_x(conduits, merge=False)
    return core, abdomen, sides, lumbar, conduits


def build(ctx: b.BodyCtx) -> dict:
    """Build Part 2 onto the chest and spine joints. Returns the parts by name."""
    parts = {"underframe": _underframe(ctx)}
    parts["chest_plates"], parts["chest_seams"], parts["sternum_keel"] = _chest_plates(ctx)
    parts["core_bezel"], parts["core_glow"], parts["core_slats"] = _core(ctx)
    parts["rib_bands"], parts["side_plates"], parts["side_seams"] = _ribs(ctx)
    (parts["dorsal_plates"], parts["heat_channel"], parts["heat_vanes"], parts["back_vents"],
     parts["back_vent_cores"]) = _back(ctx)
    parts["yoke"], parts["collar"], parts["collar_glow"] = _yoke_and_collar(ctx)
    parts["shoulder_sockets"] = _sockets(ctx)
    (parts["waist_core"], parts["abdomen"], parts["waist_sides"], parts["lumbar"],
     parts["waist_conduits"]) = _waist(ctx)
    return parts
