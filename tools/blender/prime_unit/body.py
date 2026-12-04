"""Shared builders for the body parts (Parts 2-4).

Body plates are panels on a ``geometry.Loft`` (the body's answer to the
skull frame), finished with the same stack as the head. Parts on the
centreline get a Mirror X modifier. Limbs are built once on the unit's left
(+X) and mirrored into a separate right-hand object, because each side hangs
from its own joint and has to move on its own.
"""

from __future__ import annotations

import math
from typing import Sequence

import bmesh
import bpy

from . import geometry as g
from . import meshkit as mk

TAG = "pu_tag"  # custom property read by the web export: "eye", "core" or unset
SIDES = (1, -1)  # left (+X), then right


def side_name(name: str, side: int) -> str:
    return f"{name}_{'L' if side > 0 else 'R'}"


def mirror_bmesh(bm: bmesh.types.BMesh) -> None:
    """Reflect a bmesh across X = 0 and keep its faces pointing outwards."""
    bmesh.ops.scale(bm, vec=(-1.0, 1.0, 1.0), verts=bm.verts)
    bmesh.ops.reverse_faces(bm, faces=list(bm.faces))


def scale_about(bm: bmesh.types.BMesh, centre: g.Vec, factor: float) -> None:
    """Scale a whole bmesh uniformly about ``centre``."""
    from mathutils import Matrix

    bmesh.ops.scale(bm, vec=(factor, factor, factor), space=Matrix.Translation((-centre[0], -centre[1], -centre[2])),
                    verts=bm.verts)


class BodyCtx:
    """What every body builder needs: materials, the collection and the joints."""

    def __init__(self, mats: dict, collection: bpy.types.Collection, joints: dict):
        self.mats = mats
        self.col = collection
        self.j = joints

    def joint(self, name: str, side: int = 1) -> bpy.types.Object:
        """A joint by its village name; ``side`` picks L or R for limb joints."""
        if name[-1] in "LR" and side < 0:
            name = name[:-1] + "R"
        return self.j[name]

    def obj(self, bm, name: str, material: str, *, parent, side: int = 1, tag: str | None = None):
        """Make an object from a bmesh built on the left; ``side = -1`` mirrors it to the right."""
        if side < 0:
            mirror_bmesh(bm)
        obj = mk.to_object(bm, name, collection=self.col, materials=[self.mats[material]],
                           origin=tuple(mk.world_location(parent)), parent=parent)
        if tag:
            obj[TAG] = tag
        return obj


def plate(ctx: BodyCtx, name: str, grids, material: str, *, parent, thickness: float, inside: g.Vec,
          mirror: str | None = None, side: int = 1, levels: int = 2, bevel: float = 0.0011,
          closed: bool = False, tag: str | None = None) -> bpy.types.Object:
    """Armour from panel grids with the standard stack.

    ``mirror`` is "merge" (one plate across the centreline), "split" (a
    separate mirror image) or None. ``closed`` joins each grid's first and
    last columns, for sleeves that wrap all the way round a limb.
    """
    bm = bmesh.new()
    faces = []
    for rows in grids:
        faces += mk.grid(bm, rows, closed_v=closed)[1]
    mk.orient(bm, faces, inside)
    obj = ctx.obj(bm, name, material, parent=parent, side=side, tag=tag)
    if mirror:
        mk.mirror_x(obj, merge=mirror == "merge")
    if levels:
        mk.subdivide(obj, levels)
    if thickness:
        mk.solidify(obj, thickness)
    if bevel:
        mk.bevel(obj, bevel)
    return obj


def ribbed(loft: g.Loft, t0: float, t1: float, *, pitch: float, depth: float, phi=(-math.pi, math.pi),
           nv: int = 33, closed: bool = True, offset: float = 0.0) -> list[list[g.Vec]]:
    """Rows for a corrugated column: the surface sinks ``depth`` between ribs every ``pitch``."""
    n = max(4, int(abs(t1 - t0) / pitch * 4) + 1)
    rows = []
    count = nv - 1 if closed else nv
    for i in range(n):
        t = g.lerp(t0, t1, i / (n - 1))
        sink = depth * (0.5 - 0.5 * math.cos(g.TAU * (t - t0) / pitch))
        rows.append([loft.point(t, g.lerp(phi[0], phi[1], j / (nv - 1)), offset - sink) for j in range(count)])
    return rows


def bar(bm: bmesh.types.BMesh, end0: Sequence[g.Vec], end1: Sequence[g.Vec], *, cap0: bool = True,
        cap1: bool = True, inside: g.Vec | None = None) -> list:
    """A four-sided bar between two quads of corners (an open end merges with its mirror)."""
    verts, faces = mk.grid(bm, [list(end0), list(end1)], closed_v=True)
    if cap0:
        faces.append(bm.faces.new(verts[0]))
    if cap1:
        faces.append(bm.faces.new(list(reversed(verts[1]))))
    centre = inside or tuple(sum(p[i] for p in list(end0) + list(end1)) / 8 for i in range(3))
    mk.orient(bm, faces, centre)
    return faces


def louvers(loft: g.Loft, bm: bmesh.types.BMesh, centres: Sequence[float], *, height: float, u0: float,
            u1: float, inner: float, outer: float, tilt: float = 0.0, cap0: bool = True) -> None:
    """Horizontal slats across a loft between ``u = u0`` and ``u1`` (an upright frame's x).

    Each slat stands from ``inner`` to ``outer`` off the surface; ``tilt``
    pushes its lower edge further out, like a louver.
    """
    for tc in centres:
        ends = []
        for pu in (u0, u1):
            corners = []
            for dt, off in ((-height / 2, inner), (-height / 2, outer + tilt), (height / 2, outer),
                            (height / 2, inner)):
                t = tc + dt
                corners.append(loft.point(t, loft.phi_at_u(t, pu), off))
            ends.append(corners)
        bar(bm, ends[0], ends[1], cap0=cap0)


def radiator(ring_bm: bmesh.types.BMesh, core_bm: bmesh.types.BMesh, centre: g.Vec, axis: g.Vec,
             up: g.Vec, inner_radius: float, vanes: int = 5) -> None:
    """A round heat vent: a lathed rim, horizontal vanes and a glowing core disc.

    The same vent as the head's (Part 1), scaled to ``inner_radius`` and
    facing ``axis``. Ring and vanes go into ``ring_bm``, the core into ``core_bm``.
    """
    k = inner_radius / 0.0195
    w = g.normalize(axis)
    v = g.normalize(g.sub(up, g.mul(w, g.dot(up, w))))
    u = g.cross(v, w)
    prof = [(0.020, -0.006), (0.027, -0.006), (0.029, 0.0), (0.028, 0.006), (0.025, 0.0095),
            (0.021, 0.0085), (0.0195, 0.003)]
    mk.lathe(ring_bm, [(r * k, h * k) for r, h in prof], origin=centre, axis=w, ref=v, segments=40,
             cap_start=False, cap_end=False, closed_profile=True)
    span = 0.014 * k
    for i in range(vanes):
        zk = -span + 2 * span * i / (vanes - 1)
        half = math.sqrt(max((0.0195 * k) ** 2 - zk ** 2, 0.0)) * 0.97
        outline = [g.frame_to_world(centre, (w, u, v), p) for p in (
            (0.001 * k, -half, zk), (0.001 * k, half, zk), (0.013 * k, 0.92 * half, zk - 0.003 * k),
            (0.013 * k, -0.92 * half, zk - 0.003 * k))]
        mk.extrude_outline(ring_bm, outline, g.mul(v, 0.0018 * k))
    mk.lathe(core_bm, [(0.0195 * k, -0.004 * k), (0.0195 * k, 0.002 * k)], origin=centre, axis=w, ref=v,
             segments=32, cap_start=False, cap_end=True)


def ball(bm: bmesh.types.BMesh, centre: g.Vec, radius: float, axis: g.Vec = (1.0, 0.0, 0.0),
         rings: int = 9, segments: int = 24) -> None:
    """A lathed ball joint (closed at both poles)."""
    prof = []
    for i in range(1, rings):
        a = math.pi * i / rings
        prof.append((radius * math.sin(a), -radius * math.cos(a)))
    ref = (0.0, 0.0, 1.0) if abs(axis[2]) < 0.9 else (1.0, 0.0, 0.0)
    mk.lathe(bm, prof, origin=centre, axis=axis, ref=ref, segments=segments)  # fans close both poles


def static_piston(ctx: BodyCtx, name: str, a: g.Vec, b: g.Vec, *, parent, side: int, radius: float,
                  glow: bool = True) -> list[bpy.types.Object]:
    """A sleeve from ``a`` and a rod from ``b`` that slide into each other, fixed on one part."""
    axis = g.normalize(g.sub(b, a))
    span = g.length(g.sub(b, a))
    ref = (1.0, 0.0, 0.0) if abs(axis[0]) < 0.9 else (0.0, 1.0, 0.0)
    sleeve_len, rod_len = 0.6 * span, 0.55 * span
    r = radius
    bm = bmesh.new()
    mk.lathe(bm, [(0.65 * r, -0.5 * r), (r, -0.3 * r), (r, sleeve_len - 0.4 * r), (1.08 * r, sleeve_len - 0.3 * r),
                  (1.08 * r, sleeve_len), (0.6 * r, sleeve_len + 0.1 * r)],
             origin=a, axis=axis, ref=ref, segments=18)
    out = [ctx.obj(bm, side_name(name + "Sleeve", side), "iron", parent=parent, side=side)]
    bm = bmesh.new()
    mk.lathe(bm, [(0.55 * r, 0.0), (0.55 * r, rod_len - 0.2 * r), (0.45 * r, rod_len)], origin=b,
             axis=g.mul(axis, -1.0), ref=ref, segments=14)
    mk.lathe(bm, [(0.9 * r, -0.6 * r), (0.9 * r, 0.6 * r)], origin=b, axis=g.cross(axis, ref), ref=axis,
             segments=14)  # the eye the rod pins through
    out.append(ctx.obj(bm, side_name(name + "Rod", side), "steel", parent=parent, side=side))
    if glow:
        bm = bmesh.new()
        mk.lathe(bm, [(1.1 * r, sleeve_len - 1.6 * r), (1.1 * r, sleeve_len - 1.1 * r)], origin=a, axis=axis,
                 ref=ref, segments=18, cap_start=False, cap_end=False)
        out.append(ctx.obj(bm, side_name(name + "Glow", side), "crimson", parent=parent, side=side))
    for obj in out:
        mk.bevel(obj, 0.0006, segments=1)
    return out


def conduit(bm: bmesh.types.BMesh, ctrl: Sequence[g.Vec], radius: float, *, up: g.Vec = (0.0, 1.0, 0.0),
            pitch: float = 0.012) -> None:
    """A corrugated hose along a cubic Bezier, like the neck conduits."""
    rough = g.bezier_path(ctrl, 24)
    length = g.path_length(rough)
    path = g.bezier_path(ctrl, max(24, int(length / (pitch / 4.5))))
    mk.tube(bm, path, lambda s: radius * (1.0 + 0.08 * math.sin(g.TAU * s * length / pitch)), up=up,
            segments=12)
