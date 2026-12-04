"""Part 1: the head and neck of the Prime unit (an original design).

Face layout, front to back:

* a level, heavy brow shelf over one wraparound visor slot, with a crimson
  lens strip behind vertical louvers;
* a vented prow muzzle (four slats over a crimson heat glow) and a U-shaped
  chin guard that hinges at the sides, opened by ``jaw_open`` on the head root;
* one sliding hydraulic piston on each cheek, linking skull and chin guard;
* a three-blade dorsal crest in a glowing channel, radiator vane stacks on the
  sides of the head, and split occipital plates with a heat vent between them;
* a ribbed neck column with overlapping vertebra lames at the back, throat
  bands at the front, corrugated conduits and a clamped heat pipe.

Every panel is drawn on one skull frame (see ``geometry.xpolar_dir``), built
as a bmesh cage for the right half, and finished by Mirror X -> Subdivision ->
Solidify -> Bevel.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import bmesh
import bpy

from . import geometry as g
from . import meshkit as mk
from . import rig

HALF = g.HALF_PI


@dataclass(frozen=True)
class HeadSpec:
    """Dimensions in metres for a 2.31 m unit standing on Z = 0, facing -Y."""

    center: g.Vec = (0.0, 0.006, 2.160)
    side: float = 0.095
    front: float = 0.120
    back: float = 0.130
    top: float = 0.128
    bottom: float = 0.120
    exponent: float = 3.0
    crown_limit: float = 2.31
    neck_base_z: float = 1.885
    neck_axis_y: float = 0.016
    neck_radius: tuple[float, float] = (0.047, 0.042)
    head_pivot: g.Vec = (0.0, 0.012, 2.085)
    hinge_theta: float = 0.42
    hinge_psi: float = -1.25
    jaw_open_deg: float = 16.0
    nod_deg: float = 22.0
    turn_deg: float = 40.0
    plate: float = 0.009

    def ellipsoid(self) -> g.Ellipsoid:
        return g.Ellipsoid(self.center, self.side, self.front, self.back, self.top, self.bottom,
                           self.exponent)


class Skull:
    """Points and panel grids on the skull frame."""

    def __init__(self, spec: HeadSpec):
        self.spec = spec
        self.shape = spec.ellipsoid()

    def at(self, theta: float, psi: float, offset: float = 0.0) -> g.Vec:
        return self.shape.point(g.xpolar_dir(theta, psi), offset)

    def rows(self, th0: float, th1: float, nu: int, psi, nv: int, offset=0.0) -> list[list[g.Vec]]:
        """A panel grid: theta from ``th0`` to ``th1``; ``psi`` is (lo, hi) or f(theta) -> (lo, hi).

        ``offset`` is metres above the skull, a number or f(theta, psi).
        """
        out = []
        for i in range(nu):
            th = g.lerp(th0, th1, i / (nu - 1))
            lo, hi = psi(th) if callable(psi) else psi
            row = []
            for j in range(nv):
                ps = g.lerp(lo, hi, j / (nv - 1))
                off = offset(th, ps) if callable(offset) else offset
                row.append(self.at(th, ps, off))
            out.append(row)
        return out

    # The chin guard's outline, shared by the jaw, cheeks and pistons.
    def jaw_band(self, theta: float) -> tuple[float, float]:
        s = g.smoothstep(0.36, 0.70, theta)
        centre = g.lerp(-1.25, -0.815, s)
        half = g.lerp(0.10, 0.285, s)
        return centre - half, centre + half


class _Ctx:
    def __init__(self, spec, mats, collection, nodes):
        self.spec = spec
        self.skull = Skull(spec)
        self.mats = mats
        self.col = collection
        self.n = nodes  # pivots and anchors by name

    def obj(self, bm, name, material, *, parent, origin=None):
        origin = origin if origin is not None else mk.world_location(parent)
        return mk.to_object(bm, name, collection=self.col, materials=[self.mats[material]],
                            origin=tuple(origin), parent=parent)


def _surface(ctx, name, rows, material, *, parent, thickness, merge, levels=2, bevel=0.0011,
             inside=None):
    """One plate (or set of plates) from panel grids, with the standard stack."""
    bm = bmesh.new()
    faces = []
    for r in rows:
        faces += mk.grid(bm, r)[1]
    mk.orient(bm, faces, inside or ctx.spec.center)
    obj = ctx.obj(bm, name, material, parent=parent)
    mk.plate_stack(obj, thickness, merge=merge, levels=levels, bevel_width=bevel)
    return obj


# --- skull -----------------------------------------------------------------------------


def _underskull(ctx):
    sk, spec = ctx.skull, ctx.spec

    def offset(th, ps):
        visor = g.band(ps, 0.095, 0.205, 0.012) * g.smoothstep(0.60, 0.70, th)
        vents = g.band(ps, -0.47, 0.06, 0.02) * g.smoothstep(1.02, 1.10, th)
        return -0.003 - 0.010 * visor - 0.004 * vents

    th0, nu, nv = 0.06, 22, 64
    rows = []
    for i in range(nu):
        th = g.lerp(th0, HALF, i / (nu - 1))
        rows.append([sk.at(th, -math.pi + g.TAU * j / nv, offset(th, -math.pi + g.TAU * j / nv))
                     for j in range(nv)])
    bm = bmesh.new()
    verts, faces = mk.grid(bm, rows, closed_v=True)
    faces += mk.fan_cap(bm, verts[0], sk.at(0.0, 0.0, -0.003))
    mk.orient(bm, faces, spec.center)
    obj = ctx.obj(bm, "PU_Head_Underskull", "iron", parent=ctx.n["head"])
    mk.mirror_x(obj)
    mk.subdivide(obj, 2)
    return obj


def _brow(ctx):
    sk = ctx.skull

    def psi(th):
        return 0.205 + 0.06 * (1.0 - g.smoothstep(0.58, 0.95, th)), 0.43

    def offset(th, ps):
        overhang = 0.015 * (1.0 - g.smoothstep(0.205, 0.34, ps))
        return 0.010 + overhang * (0.55 + 0.45 * g.smoothstep(0.62, 1.35, th))

    rows = sk.rows(0.58, HALF, 18, psi, 9, offset)
    return _surface(ctx, "PU_Head_Brow", [rows], "steel", parent=ctx.n["head"], thickness=0.006,
                    merge=True)


def _visor(ctx):
    sk = ctx.skull

    def lens_psi(th):
        half = 0.034 * (0.35 + 0.65 * g.smoothstep(0.72, 0.88, th))
        return 0.15 - half, 0.15 + half

    lens = _surface(ctx, "PU_Head_VisorLens", [sk.rows(0.72, HALF, 16, lens_psi, 4, -0.008)],
                    "crimson", parent=ctx.n["head"], thickness=0.0015, merge=True, levels=1, bevel=0)

    bm = bmesh.new()
    w = 0.006
    for th in (HALF - 0.12, HALF - 0.31, HALF - 0.50, HALF - 0.68):
        ends = []
        for t in (th - w, th + w):
            ends += [sk.at(t, 0.086, -0.014), sk.at(t, 0.214, -0.014), sk.at(t, 0.214, -0.002),
                     sk.at(t, 0.086, -0.002)]
        mk.box(bm, ends)
    louvers = ctx.obj(bm, "PU_Head_VisorLouvers", "steel", parent=ctx.n["head"])
    mk.mirror_x(louvers, merge=False)
    mk.bevel(louvers, 0.0006, segments=1)
    return lens, louvers


def _crown(ctx):
    sk = ctx.skull
    channel = 0.085  # radians each side of the midline, left open for the crest

    def front_psi(th):
        return 0.45 + 0.14 * (1.0 - g.smoothstep(0.62, 0.88, th)), 1.50

    def rim(lift):
        # a raised lip along the crest channel; the rear plate rides a little higher
        return lambda th, ps: ctx.spec.plate + lift + 0.0028 * g.smoothstep(HALF - 0.17, HALF - channel, th)

    crown = _surface(ctx, "PU_Head_Crown",
                     [sk.rows(0.615, HALF - channel, 11, front_psi, 14, rim(0.0)),
                      sk.rows(0.615, HALF - channel, 11, (1.55, 2.62), 14, rim(0.0022))],
                     "steel", parent=ctx.n["head"], thickness=0.0045, merge=False)
    temple = _surface(ctx, "PU_Head_Temple", [sk.rows(0.30, 0.545, 7, (0.38, 2.55), 24, 0.008)],
                      "steel", parent=ctx.n["head"], thickness=0.0045, merge=False)
    upper = sk.rows(0.30, HALF, 16, (2.66, 3.18), 8, ctx.spec.plate)
    lower = sk.rows(0.34, HALF, 16, (3.24, 3.82), 9, ctx.spec.plate + 0.002)
    occipital = _surface(ctx, "PU_Head_Occipital", [upper, lower], "steel", parent=ctx.n["head"],
                         thickness=0.0045, merge=True)
    jowl = _surface(ctx, "PU_Head_Jowl", [sk.rows(0.29, 0.66, 9, (3.90, 4.78), 12, ctx.spec.plate)],
                    "steel", parent=ctx.n["head"], thickness=0.0045, merge=False)
    vent = _surface(ctx, "PU_Head_OccipitalVent", [sk.rows(0.50, HALF, 10, (3.15, 3.27), 3, 0.002)],
                    "crimson", parent=ctx.n["head"], thickness=0.001, merge=True, levels=1, bevel=0)
    return crown, temple, occipital, jowl, vent


def _crest(ctx):
    sk, spec = ctx.skull, ctx.spec
    top_base = sk.at(HALF, HALF, 0.004)[2]
    tip = 0.0015  # the rounded ridge rises this far above the blade's shoulder
    peak = spec.crown_limit - top_base - tip  # so the crest's cage tops out at the unit height
    bm = bmesh.new()
    for lo, hi, scale in ((0.58, 1.30, 0.78), (1.22, 2.00, 1.0), (1.92, 2.52, 0.7)):
        rows = []
        n = 16
        for i in range(n):
            s = i / (n - 1)
            ps = g.lerp(lo, hi, s)
            base = sk.at(HALF, ps, 0.004)
            up = (0.0, -math.cos(ps), math.sin(ps))
            h = peak * scale * (0.55 + 0.45 * g.smoothstep(0.0, 0.4, s)) * (0.85 + 0.15 * math.sin(ps))
            t = 0.0075
            prof = [(0.0, -0.003), (t, -0.003), (t, 0.3 * h), (0.78 * t, 0.75 * h), (0.42 * t, h),
                    (0.0, h + tip)]
            rows.append([g.add(base, (x, up[1] * z, up[2] * z)) for x, z in prof])
        verts, faces = mk.grid(bm, rows)
        # End caps wind opposite to the grid edges they share (the x = 0 edge closes each half).
        faces.append(bm.faces.new(verts[0]))
        faces.append(bm.faces.new(list(reversed(verts[-1]))))
        mk.orient(bm, faces, spec.center)
    crest = ctx.obj(bm, "PU_Head_Crest", "steel", parent=ctx.n["head"])
    mk.mirror_x(crest)
    mk.subdivide(crest, 1)
    mk.bevel(crest, 0.0008)
    glow = _surface(ctx, "PU_Head_CrestGlow",
                    [sk.rows(HALF - 0.078, HALF - 0.05, 3, (0.62, 2.5), 24, 0.001)], "crimson",
                    parent=ctx.n["head"], thickness=0.001, merge=False, levels=1, bevel=0)
    return crest, glow


def _cables(ctx):
    """Bundles of thin cables running in the open seam between temple and crown plates."""
    sk = ctx.skull
    bm = bmesh.new()
    for th, r in ((0.556, 0.0016), (0.58, 0.0019), (0.604, 0.0016)):
        path = []
        for k in range(48):
            ps = g.lerp(0.62, 2.48, k / 47)
            dive = 0.007 * (1.0 - g.smoothstep(0.0, 0.08, min(ps - 0.62, 2.48 - ps)))
            path.append(sk.at(th, ps, 0.0005 + r - dive))
        mk.tube(bm, path, r, up=(1.0, 0.0, 0.0), segments=8)
    cables = ctx.obj(bm, "PU_Head_Cables", "iron", parent=ctx.n["head"])
    mk.mirror_x(cables, merge=False)
    return cables


def _radiators(ctx):
    sk = ctx.skull
    o = sk.at(0.0, 0.0, 0.0)
    axis, u, v = (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)
    head = ctx.n["head"]

    bm = bmesh.new()
    ring_prof = [(0.020, -0.006), (0.027, -0.006), (0.029, 0.0), (0.028, 0.006), (0.025, 0.0095),
                 (0.021, 0.0085), (0.0195, 0.003)]
    mk.lathe(bm, ring_prof, origin=o, axis=axis, ref=v, segments=40, cap_start=False, cap_end=False,
             closed_profile=True)
    for zk in (-0.014, -0.007, 0.0, 0.007, 0.014):
        w = math.sqrt(max(0.0195 ** 2 - zk ** 2, 0.0)) * 0.97
        tilt = -0.003
        outline = [g.frame_to_world(o, (axis, u, v), p) for p in (
            (0.001, -w, zk), (0.001, w, zk), (0.013, 0.92 * w, zk + tilt), (0.013, -0.92 * w, zk + tilt))]
        mk.extrude_outline(bm, outline, (0.0, 0.0, 0.0018))
    vanes = ctx.obj(bm, "PU_Head_Radiator", "steel", parent=head, origin=o)
    mk.mirror_x(vanes, merge=False, mirror_object=head)
    mk.bevel(vanes, 0.0006, segments=1)

    bm = bmesh.new()
    mk.lathe(bm, [(0.0195, -0.004), (0.0195, 0.002)], origin=o, axis=axis, ref=v, segments=32,
             cap_start=False, cap_end=True)
    core = ctx.obj(bm, "PU_Head_RadiatorCore", "crimson", parent=head, origin=o)
    mk.mirror_x(core, merge=False, mirror_object=head)
    return vanes, core


# --- face -------------------------------------------------------------------------------


def _cheeks(ctx):
    sk = ctx.skull

    def psi(th):
        lower = sk.jaw_band(max(th, 0.36))[1] + 0.035
        top = 0.085 + 0.225 * (1.0 - g.smoothstep(0.45, 0.66, th))
        return lower, top

    def offset(th, ps):
        lower = psi(th)[0]
        return 0.010 + 0.005 * (1.0 - g.smoothstep(lower + 0.05, lower + 0.25, ps))

    return _surface(ctx, "PU_Head_Cheeks", [sk.rows(0.30, 1.02, 16, psi, 14, offset)], "steel",
                    parent=ctx.n["head"], thickness=0.0045, merge=False)


def _muzzle(ctx):
    sk = ctx.skull

    def offset(th, ps):
        return 0.013 + 0.010 * g.smoothstep(1.06, HALF, th) ** 2

    slats = [sk.rows(1.06, HALF - 0.05, 9, band, 4, offset)
             for band in ((-0.50, -0.36), (-0.342, -0.20), (-0.182, -0.04), (-0.022, 0.085))]
    muzzle = _surface(ctx, "PU_Head_Muzzle", slats, "steel", parent=ctx.n["head"], thickness=0.005,
                      merge=False)
    keel = _surface(ctx, "PU_Head_MuzzleKeel",
                    [sk.rows(HALF - 0.07, HALF, 4, (-0.53, 0.09), 12,
                             lambda th, ps: 0.027 - 0.004 * g.smoothstep(0.0, 0.09, ps))],
                    "steel", parent=ctx.n["head"], thickness=0.008, merge=True)
    glow = _surface(ctx, "PU_Head_VentGlow", [sk.rows(1.10, HALF, 8, (-0.47, 0.06), 10, -0.001)],
                    "crimson", parent=ctx.n["head"], thickness=0.001, merge=True, levels=1, bevel=0)
    throat = _surface(ctx, "PU_Head_ThroatGlow", [sk.rows(1.22, HALF, 6, (-0.84, -0.68), 4, -0.007)],
                      "crimson", parent=ctx.n["head"], thickness=0.001, merge=True, levels=1, bevel=0)
    return muzzle, keel, glow, throat


def _jaw(ctx):
    sk, spec = ctx.skull, ctx.spec

    def offset(th, ps):
        chin = 0.012 * g.smoothstep(0.95, HALF, th) * g.band(ps, -0.97, -0.62, 0.08)
        return 0.013 + chin

    def band(th):
        lo, hi = sk.jaw_band(th)
        return lo - 0.2 * g.smoothstep(0.85, HALF, th), hi

    jaw = _surface(ctx, "PU_Jaw_Guard", [sk.rows(0.36, HALF, 22, band, 14, offset)], "steel",
                   parent=ctx.n["jaw"], thickness=0.005, merge=True)

    hinge = sk.at(spec.hinge_theta, spec.hinge_psi, 0.018)
    bm = bmesh.new()
    mk.lathe(bm, [(0.011, -0.006), (0.0125, -0.003), (0.0125, 0.002), (0.0105, 0.0042),
                  (0.0062, 0.0052), (0.0025, 0.0056)], origin=hinge, axis=(1.0, 0.0, 0.0),
             ref=(0.0, 0.0, 1.0), segments=28, cap_start=True, cap_end=True)
    boss = ctx.obj(bm, "PU_Head_HingeBoss", "steel", parent=ctx.n["head"], origin=hinge)
    mk.mirror_x(boss, merge=False, mirror_object=ctx.n["head"])
    mk.bevel(boss, 0.0006, segments=1)
    return jaw, boss


def _pistons(ctx):
    sk = ctx.skull
    head, jaw = ctx.n["head"], ctx.n["jaw"]
    a = sk.at(0.60, -0.18, 0.024)
    b = sk.at(0.58, -0.98, 0.024)
    span = g.length(g.sub(b, a))
    sleeve_len, rod_len = 0.55 * span, 0.8 * span

    anchor_a = mk.empty("PU_Head_PistonAnchor", a, collection=ctx.col, parent=head, size=0.006)
    anchor_b = mk.empty("PU_Jaw_PistonAnchor", b, collection=ctx.col, parent=jaw, size=0.006)

    bm = bmesh.new()
    mk.lathe(bm, [(0.0048, -0.004), (0.0074, -0.0025), (0.0074, 0.002), (0.0069, 0.004),
                  (0.0069, sleeve_len - 0.004), (0.0076, sleeve_len - 0.003), (0.0076, sleeve_len),
                  (0.0046, sleeve_len + 0.0006)],
             origin=(0.0, 0.0, 0.0), axis=(0.0, 0.0, -1.0), ref=(1.0, 0.0, 0.0), segments=20)
    mk.lathe(bm, [(0.0068, -0.0048), (0.0068, 0.0048)], origin=(0.0, 0.0, 0.0), axis=(1.0, 0.0, 0.0),
             ref=(0.0, 0.0, 1.0), segments=16)  # the clevis lug the sleeve swings on
    bmesh.ops.translate(bm, vec=a, verts=bm.verts)
    sleeve = ctx.obj(bm, "PU_Head_PistonSleeve", "iron", parent=head, origin=a)

    bm = bmesh.new()
    mk.lathe(bm, [(0.0077, sleeve_len - 0.010), (0.0077, sleeve_len - 0.0065)], origin=a,
             axis=(0.0, 0.0, -1.0), ref=(1.0, 0.0, 0.0), segments=20, cap_start=False, cap_end=False)
    band = ctx.obj(bm, "PU_Head_PistonGlow", "crimson", parent=sleeve, origin=a)

    bm = bmesh.new()
    mk.lathe(bm, [(0.0041, 0.0), (0.0041, rod_len - 0.002), (0.0034, rod_len)], origin=(0.0, 0.0, 0.0),
             axis=(0.0, 0.0, 1.0), ref=(1.0, 0.0, 0.0), segments=16)
    mk.lathe(bm, [(0.0062, -0.0044), (0.0062, 0.0044)], origin=(0.0, 0.0, 0.0), axis=(1.0, 0.0, 0.0),
             ref=(0.0, 0.0, 1.0), segments=16)
    bmesh.ops.translate(bm, vec=b, verts=bm.verts)
    rod = ctx.obj(bm, "PU_Jaw_PistonRod", "steel", parent=jaw, origin=b)

    rig.aim(sleeve, anchor_b, "TRACK_NEGATIVE_Z")
    rig.aim(rod, anchor_a, "TRACK_Z")
    for obj, mirror in ((sleeve, head), (band, head), (rod, jaw)):
        mk.mirror_x(obj, merge=False, mirror_object=mirror)
    return sleeve, band, rod, sleeve_len, rod_len


# --- neck --------------------------------------------------------------------------------


def _neck(ctx):
    spec = ctx.spec
    root = ctx.n["root"]
    rx, ry = spec.neck_radius
    cy = spec.neck_axis_y
    z0, z1 = spec.neck_base_z, 2.115
    pitch = 0.014

    rows = []
    n = int((z1 - z0) / pitch * 4) + 1
    for i in range(n):
        z = g.lerp(z0, z1, i / (n - 1))
        k = 1.0 - 0.07 * (0.5 + 0.5 * math.cos(g.TAU * (z - z0) / pitch))
        rows.append([(rx * k * math.sin(a), cy - ry * k * math.cos(a), z)
                     for a in (math.pi * j / 12 for j in range(13))])
    bm = bmesh.new()
    _, faces = mk.grid(bm, rows)
    mk.orient(bm, faces, (0.0, cy, 2.0))
    core = ctx.obj(bm, "PU_Neck_Core", "iron", parent=root)
    mk.mirror_x(core)
    mk.subdivide(core, 1)

    lames = []
    for k in range(6):
        zb = 1.900 + 0.035 * k
        h = 0.044
        grid_rows = []
        for i in range(5):
            z = zb + h * i / 4
            flare = 0.006 * (1.0 - i / 4)
            row = []
            for j in range(9):
                a = math.pi - 1.05 * (1.0 - j / 8)
                ridge = 0.0045 * (1.0 - g.smoothstep(0.0, 0.30, math.pi - a))
                r = 0.060 - 0.0012 * k + flare + ridge
                row.append((r * math.sin(a), cy - r * math.cos(a) * (ry / rx), z))
            grid_rows.append(row)
        lames.append(grid_rows)
    vertebrae = _surface(ctx, "PU_Neck_Vertebrae", lames, "steel", parent=root, thickness=0.003,
                         merge=True, inside=(0.0, cy, 2.0))

    bands = []
    for zc in (1.935, 1.985, 2.035):
        grid_rows = []
        for i in range(4):
            z = zc - 0.007 + 0.014 * i / 3
            row = []
            for j in range(8):
                a = 1.15 * j / 7
                r = 1.12 + 0.03 * (1.0 - abs(i - 1.5) / 1.5)
                row.append((rx * r * math.sin(a), cy - ry * r * math.cos(a), z))
            grid_rows.append(row)
        bands.append(grid_rows)
    throat = _surface(ctx, "PU_Neck_ThroatBands", bands, "steel", parent=root, thickness=0.0025,
                      merge=True, inside=(0.0, cy, 2.0))

    bm = bmesh.new()
    for ctrl, r0 in ((((0.040, -0.012, 2.10), (0.074, -0.022, 2.06), (0.080, 0.0, 1.95),
                       (0.066, 0.012, 1.885)), 0.0075),
                     (((0.046, 0.022, 2.095), (0.077, 0.032, 2.05), (0.071, 0.042, 1.95),
                       (0.058, 0.046, 1.885)), 0.0058)):
        rough = g.bezier_path(ctrl, 24)
        length = g.path_length(rough)
        path = g.bezier_path(ctrl, max(24, int(length / 0.0022)))
        mk.tube(bm, path, lambda s, r0=r0, L=length: r0 * (1.0 + 0.07 * math.sin(g.TAU * s * L / 0.0105)),
                up=(0.0, 1.0, 0.0), segments=12)
    conduits = ctx.obj(bm, "PU_Neck_Conduits", "iron", parent=root)
    mk.mirror_x(conduits, merge=False)

    pipe_ctrl = ((0.040, -0.004, 2.095), (0.055, -0.008, 2.03), (0.057, 0.0, 1.95), (0.053, 0.006, 1.885))
    path = g.bezier_path(pipe_ctrl, 40)
    bm = bmesh.new()
    mk.tube(bm, path, 0.0022, up=(1.0, 0.0, 0.0), segments=10)
    pipe = ctx.obj(bm, "PU_Neck_HeatPipe", "crimson", parent=root)
    mk.mirror_x(pipe, merge=False)

    bm = bmesh.new()
    frames = g.rotation_minimizing_frames(path, (1.0, 0.0, 0.0))
    for s in (0.22, 0.5, 0.78):
        k = int(s * (len(path) - 1))
        tangent = frames[k][0]
        mk.lathe(bm, [(0.0040, -0.0035), (0.0048, -0.0022), (0.0048, 0.0022), (0.0040, 0.0035)],
                 origin=path[k], axis=tangent, ref=frames[k][1], segments=14, cap_start=False,
                 cap_end=False)
    clamps = ctx.obj(bm, "PU_Neck_PipeClamps", "steel", parent=root)
    mk.mirror_x(clamps, merge=False)
    return core, vertebrae, throat, conduits, pipe, clamps


# --- assembly ------------------------------------------------------------------------------


def build(spec: HeadSpec, mats: dict, collection: bpy.types.Collection,
          parent: bpy.types.Object) -> dict:
    """Build Part 1 into ``collection`` under ``parent`` (the neck joint). Returns pivots and parts."""
    sk = Skull(spec)
    hinge = sk.at(spec.hinge_theta, spec.hinge_psi, 0.0)
    nodes = {}
    nodes["root"] = mk.empty("PU_Head_Root", (0.0, spec.neck_axis_y, spec.neck_base_z),
                             collection=collection, parent=parent, size=0.08, shape="CIRCLE")
    nodes["head"] = mk.empty("PU_Head_Pivot", spec.head_pivot, collection=collection,
                             parent=nodes["root"], size=0.05)
    nodes["jaw"] = mk.empty("PU_Jaw_Pivot", (0.0, hinge[1], hinge[2]), collection=collection,
                            parent=nodes["head"], size=0.04, shape="ARROWS")
    root = nodes["root"]
    rig.control_property(root, "jaw_open", 0.0, lo=0.0, hi=1.0,
                         description="Open the chin guard (0 shut, 1 fully open)")
    rig.control_property(root, "head_nod", 0.0, lo=-1.0, hi=1.0, description="Look down (+) or up (-)")
    rig.control_property(root, "head_turn", 0.0, lo=-1.0, hi=1.0, description="Turn left (+) or right (-)")
    rig.drive_rotation(nodes["jaw"], 0, root, "jaw_open", spec.jaw_open_deg)
    rig.drive_rotation(nodes["head"], 0, root, "head_nod", spec.nod_deg)
    rig.drive_rotation(nodes["head"], 2, root, "head_turn", spec.turn_deg)

    ctx = _Ctx(spec, mats, collection, nodes)
    parts = {"underskull": _underskull(ctx), "brow": _brow(ctx)}
    parts["visor_lens"], parts["visor_louvers"] = _visor(ctx)
    (parts["crown"], parts["temple"], parts["occipital"], parts["jowl"],
     parts["occipital_vent"]) = _crown(ctx)
    parts["crest"], parts["crest_glow"] = _crest(ctx)
    parts["cables"] = _cables(ctx)
    parts["radiator"], parts["radiator_core"] = _radiators(ctx)
    parts["cheeks"] = _cheeks(ctx)
    parts["muzzle"], parts["muzzle_keel"], parts["vent_glow"], parts["throat_glow"] = _muzzle(ctx)
    parts["jaw"], parts["hinge"] = _jaw(ctx)
    (parts["piston_sleeve"], parts["piston_glow"], parts["piston_rod"], sleeve_len,
     rod_len) = _pistons(ctx)
    (parts["neck_core"], parts["vertebrae"], parts["throat_bands"], parts["conduits"],
     parts["heat_pipe"], parts["pipe_clamps"]) = _neck(ctx)
    parts["visor_lens"]["pu_tag"] = "eye"  # the web export gives it the village's eye glow
    parts["radiator_core"]["pu_tag"] = "core"  # and these the unit's role colour
    root["piston_sleeve_len"] = sleeve_len
    root["piston_rod_len"] = rod_len
    return {"nodes": nodes, "parts": parts}


def piston_check(result: dict) -> list[dict]:
    """Measure the right-hand piston at shut and open jaw: alignment and rod overlap.

    ``misalign`` is how far the rod's axis passes from the sleeve's anchor (it
    should stay ~0) and ``overlap`` is how much rod is still inside the sleeve
    (it should stay > 0 while changing as the jaw moves).
    """
    root = result["nodes"]["root"]
    sleeve = result["parts"]["piston_sleeve"]
    rod = result["parts"]["piston_rod"]
    before = float(root["jaw_open"])
    out = []
    for value in (0.0, 1.0):
        rig.set_control(root, "jaw_open", value)
        a = sleeve.matrix_world.translation
        b = rod.matrix_world.translation
        rod_axis = rod.matrix_world.col[2].xyz.normalized()
        to_a = a - b
        misalign = (to_a - rod_axis * to_a.dot(rod_axis)).length
        span = to_a.length
        overlap = root["piston_sleeve_len"] + root["piston_rod_len"] - span
        out.append({"jaw_open": value, "span": span, "overlap": overlap, "misalign": misalign})
    rig.set_control(root, "jaw_open", before)
    return out
