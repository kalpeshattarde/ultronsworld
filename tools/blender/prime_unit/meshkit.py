"""bmesh construction and modifier helpers shared by every part of the unit.

Parts are built as low-density control cages with bmesh, then given their final
shape by a non-destructive modifier stack: Mirror (X) -> Subdivision ->
Solidify -> Bevel. Nothing starts from a stock primitive.
"""

from __future__ import annotations

import math
from typing import Sequence

import bmesh
import bpy
from mathutils import Vector

from . import compat
from . import geometry as g

Rows = Sequence[Sequence[g.Vec]]


# --- bmesh building ------------------------------------------------------------------


def grid(bm: bmesh.types.BMesh, rows: Rows, *, closed_u: bool = False, closed_v: bool = False,
         material_index: int = 0) -> tuple[list[list], list]:
    """Quad faces between rows of points; ``rows[i][j]`` runs i along u and j along v."""
    if len(rows) < 2 or len(rows[0]) < 2:
        raise ValueError("a grid needs at least 2 x 2 points")
    width = len(rows[0])
    if any(len(r) != width for r in rows):
        raise ValueError("every grid row needs the same number of points")
    verts = [[bm.verts.new(p) for p in row] for row in rows]
    nu, nv = len(rows), width
    faces = []
    for i in range(nu if closed_u else nu - 1):
        a, b = verts[i], verts[(i + 1) % nu]
        for j in range(nv if closed_v else nv - 1):
            j2 = (j + 1) % nv
            face = bm.faces.new((a[j], b[j], b[j2], a[j2]))
            face.material_index = material_index
            faces.append(face)
    return verts, faces


def fan_cap(bm: bmesh.types.BMesh, ring_verts: Sequence, apex: g.Vec, *, reverse: bool = False,
            material_index: int = 0) -> list:
    """Close a ring of verts with triangles meeting at ``apex``."""
    tip = bm.verts.new(apex)
    faces = []
    n = len(ring_verts)
    for k in range(n):
        a, b = ring_verts[k], ring_verts[(k + 1) % n]
        face = bm.faces.new((a, b, tip) if not reverse else (b, a, tip))
        face.material_index = material_index
        faces.append(face)
    return faces


def orient(bm: bmesh.types.BMesh, faces: Sequence, inside: g.Vec) -> None:
    """Flip ``faces`` together so that, on balance, they face away from ``inside``."""
    bm.normal_update()
    centre = Vector(inside)
    score = 0.0
    for f in faces:
        score += f.normal.dot(f.calc_center_median() - centre) * f.calc_area()
    if score < 0.0:
        bmesh.ops.reverse_faces(bm, faces=list(faces))
        bm.normal_update()


def lathe(bm: bmesh.types.BMesh, profile: Sequence[tuple[float, float]], *, origin: g.Vec,
          axis: g.Vec, ref: g.Vec, segments: int = 24, cap_start: bool = True,
          cap_end: bool = True, closed_profile: bool = False, material_index: int = 0) -> list:
    """Revolve a (radius, height) profile around ``axis`` through ``origin``.

    ``ref`` is any vector not parallel to the axis; it fixes where the seam
    lies. Open profiles are closed at each end with a fan to the axis; a
    ``closed_profile`` (a ring cross-section) needs no caps.
    """
    w = g.normalize(axis)
    u = g.normalize(g.sub(ref, g.mul(w, g.dot(ref, w))))
    v = g.cross(w, u)
    rings = []
    for radius, height in profile:
        c = g.add(origin, g.mul(w, height))
        rings.append(g.ring(c, u, v, radius, radius, segments))
    verts, faces = grid(bm, rings, closed_u=closed_profile, closed_v=True,
                        material_index=material_index)
    if closed_profile:
        return faces
    if cap_start:
        faces += fan_cap(bm, verts[0], g.add(origin, g.mul(w, profile[0][1])), reverse=True,
                         material_index=material_index)
    if cap_end:
        faces += fan_cap(bm, verts[-1], g.add(origin, g.mul(w, profile[-1][1])),
                         material_index=material_index)
    return faces


def tube(bm: bmesh.types.BMesh, path: Sequence[g.Vec], radius, *, up: g.Vec = (0.0, 0.0, 1.0),
         segments: int = 12, cap: bool = True, material_index: int = 0) -> list:
    """Sweep a circle along ``path``. ``radius`` is a number or f(s) with s in [0, 1]."""
    frames = g.rotation_minimizing_frames(path, up)
    rings = []
    count = len(path)
    for k, (p, (_, nrm, bin_)) in enumerate(zip(path, frames)):
        r = radius(k / (count - 1)) if callable(radius) else radius
        rings.append(g.ring(p, nrm, bin_, r, r, segments))
    verts, faces = grid(bm, rings, closed_v=True, material_index=material_index)
    if cap:
        faces += fan_cap(bm, verts[0], path[0], reverse=True, material_index=material_index)
        faces += fan_cap(bm, verts[-1], path[-1], material_index=material_index)
    return faces


def box(bm: bmesh.types.BMesh, corners: Sequence[g.Vec], material_index: int = 0) -> list:
    """A hexahedron from 8 corners: the first four make one end, the last four the other."""
    vs = [bm.verts.new(c) for c in corners]
    quads = ((0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0))
    faces = []
    for q in quads:
        face = bm.faces.new([vs[i] for i in q])
        face.material_index = material_index
        faces.append(face)
    bm.normal_update()
    centre = Vector(tuple(sum(c[i] for c in corners) / 8 for i in range(3)))
    if faces[0].normal.dot(faces[0].calc_center_median() - centre) < 0:
        bmesh.ops.reverse_faces(bm, faces=faces)
    return faces


def extrude_outline(bm: bmesh.types.BMesh, outline: Sequence[g.Vec], offset: g.Vec,
                    material_index: int = 0) -> list:
    """Fill a closed outline with one face and extrude it by ``offset`` (a solid slab)."""
    vs = [bm.verts.new(p) for p in outline]
    base = bm.faces.new(vs)
    base.material_index = material_index
    res = bmesh.ops.extrude_face_region(bm, geom=[base])
    moved = [e for e in res["geom"] if isinstance(e, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, vec=Vector(offset), verts=moved)
    bm.normal_update()
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return list(bm.faces)


# --- objects ------------------------------------------------------------------------------


def world_location(obj: bpy.types.Object) -> Vector:
    """World position of an unrotated, unscaled build-time hierarchy."""
    loc = Vector(obj.location)
    parent = obj.parent
    while parent is not None:
        loc += Vector(parent.location)
        parent = parent.parent
    return loc


def place(obj: bpy.types.Object, origin: g.Vec, parent: bpy.types.Object | None) -> None:
    obj.parent = parent
    obj.location = Vector(origin) - (world_location(parent) if parent else Vector())


def empty(name: str, origin: g.Vec, *, collection: bpy.types.Collection,
          parent: bpy.types.Object | None = None, size: float = 0.03,
          shape: str = "PLAIN_AXES") -> bpy.types.Object:
    obj = bpy.data.objects.get(name)
    if obj is not None:
        bpy.data.objects.remove(obj, do_unlink=True)
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_type = shape
    obj.empty_display_size = size
    collection.objects.link(obj)
    place(obj, origin, parent)
    return obj


def to_object(bm: bmesh.types.BMesh, name: str, *, collection: bpy.types.Collection,
              materials: Sequence[bpy.types.Material], origin: g.Vec = (0.0, 0.0, 0.0),
              parent: bpy.types.Object | None = None, smooth_angle: float = 35.0) -> bpy.types.Object:
    """Turn a bmesh built in world space into an object whose origin sits at ``origin``."""
    if any(origin):
        bmesh.ops.translate(bm, vec=-Vector(origin), verts=bm.verts)
    old = bpy.data.objects.get(name)
    if old is not None:
        mesh = old.data
        bpy.data.objects.remove(old, do_unlink=True)
        if mesh is not None and mesh.users == 0:
            bpy.data.meshes.remove(mesh)
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    for mat in materials:
        mesh.materials.append(mat)
    compat.shade_smooth(mesh, smooth_angle)
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    place(obj, origin, parent)
    return obj


# --- modifiers ------------------------------------------------------------------------------


def mirror_x(obj: bpy.types.Object, *, merge: bool = True, mirror_object: bpy.types.Object | None = None,
             threshold: float = 1e-4) -> bpy.types.Modifier:
    """Bilateral symmetry across the X = 0 plane (of ``mirror_object`` when given)."""
    mod = obj.modifiers.new("Mirror X", "MIRROR")
    mod.use_axis = (True, False, False)
    mod.use_clip = merge
    mod.use_mirror_merge = merge
    mod.merge_threshold = threshold
    if mirror_object is not None:
        mod.mirror_object = mirror_object
    return mod


def subdivide(obj: bpy.types.Object, levels: int = 2, viewport: int | None = None) -> bpy.types.Modifier:
    """Catmull-Clark smoothing: ``levels`` for renders, one level in the viewport and exports.

    Exports evaluate the viewport level, so the .glb stays about a quarter of
    the render density.
    """
    mod = obj.modifiers.new("Subdivision", "SUBSURF")
    mod.render_levels = levels
    mod.levels = min(levels, 1) if viewport is None else viewport
    mod.quality = 3
    return mod


def solidify(obj: bpy.types.Object, thickness: float, *, offset: float = -1.0,
             rim: bool = True) -> bpy.types.Modifier:
    """Give a surface plate real thickness, growing inward by default."""
    mod = obj.modifiers.new("Solidify", "SOLIDIFY")
    mod.thickness = thickness
    mod.offset = offset
    mod.use_even_offset = True
    mod.use_quality_normals = True
    mod.use_rim = rim
    return mod


def bevel(obj: bpy.types.Object, width: float, *, segments: int = 2, angle_deg: float = 30.0,
          harden: bool = True) -> bpy.types.Modifier:
    """Round off hard plate edges so they catch a highlight."""
    mod = obj.modifiers.new("Bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(angle_deg)
    mod.profile = 0.6
    mod.use_clamp_overlap = True
    mod.miter_outer = "MITER_ARC"
    mod.harden_normals = harden
    return mod


def plate_stack(obj: bpy.types.Object, thickness: float, *, merge: bool, levels: int = 2,
                bevel_width: float = 0.0011, mirror_object: bpy.types.Object | None = None) -> None:
    """The armour-plate stack: Mirror X -> Subdivision -> Solidify -> Bevel."""
    mirror_x(obj, merge=merge, mirror_object=mirror_object)
    if levels:
        subdivide(obj, levels)
    solidify(obj, thickness)
    if bevel_width:
        bevel(obj, bevel_width)


def triangle_count(obj: bpy.types.Object, depsgraph) -> int:
    """Triangles in the evaluated (modified) mesh, for budgets and reports."""
    if obj.type != "MESH":
        return 0
    ev = obj.evaluated_get(depsgraph)
    mesh = ev.to_mesh()
    try:
        return sum(len(p.vertices) - 2 for p in mesh.polygons)
    finally:
        ev.to_mesh_clear()
