"""Export a light binary glTF of the unit for the village's 3D scene.

The village (``public/scene3d.mjs``) poses its robots by turning named joint
groups. This file gives it that rig exactly: one node per joint, ``J_<joint>``,
placed in village units and three.js axes (+Y up, the unit faces +Z), with the
arms hanging. Each joint holds one mesh per kind of surface,
``M_<joint>_<kind>``, where the kind is ``steel``, ``iron``, ``seam`` (the
crimson heat glow), ``eye`` or ``core``. The geometry is joint-local, so
turning a joint node moves its meshes, and the village can recolour each kind
per robot.

To stay light, every part is evaluated at subdivision level 0 without bevels,
the dense parts are decimated until the unit fits the triangle budget
(``budget.allocate``), and positions and normals are written quantized
(``glb``). The .blend file is left as it was.
"""

from __future__ import annotations

import os
from contextlib import contextmanager

import bpy
from mathutils import Matrix, Vector

from . import body, budget, glb, layout, materials, rig
from . import meshkit as mk

WEB_TRIANGLES = 56_000
MESH_COLLECTIONS = ("PU_Head", "PU_Torso", "PU_Arms", "PU_Legs")
KINDS = ("steel", "iron", "seam", "eye", "core")
MATERIAL_KIND = {materials.STEEL: "steel", materials.IRON: "iron", materials.CRIMSON: "seam"}
HEAD_CONTROLS = ("jaw_open", "head_nod", "head_turn")
ROOT_NAME = "PrimeUnit"


def mesh_objects() -> list[bpy.types.Object]:
    """Every mesh of the built parts."""
    out = []
    for name in MESH_COLLECTIONS:
        col = bpy.data.collections.get(name)
        if col is not None:
            out += [o for o in col.objects if o.type == "MESH"]
    return out


def joint_of(obj: bpy.types.Object) -> str:
    """The village joint an object moves with: its nearest ``J_`` ancestor."""
    parent = obj.parent
    while parent is not None:
        if parent.name.startswith("J_"):
            return parent.name[2:]
        parent = parent.parent
    raise ValueError(f"{obj.name} does not hang from a J_ joint")


@contextmanager
def rest_pose():
    """Arms hanging and the head controls at zero, for as long as the block runs."""
    joints = [o for o in bpy.data.objects if o.name.startswith("J_")]
    saved = [(o, tuple(o.rotation_euler)) for o in joints]
    head = bpy.data.objects.get("PU_Head_Root")
    controls = [(name, float(head[name])) for name in HEAD_CONTROLS if head is not None and name in head]
    try:
        for o in joints:
            o.rotation_euler = (0.0, 0.0, 0.0)
        for name, _ in controls:
            rig.set_control(head, name, 0.0)
        bpy.context.view_layer.update()
        yield
    finally:
        for o, rotation in saved:
            o.rotation_euler = rotation
        for name, value in controls:
            rig.set_control(head, name, value)
        bpy.context.view_layer.update()


@contextmanager
def web_weight(objs: list[bpy.types.Object], triangles: int):
    """Subdivision 0, no bevels, and a Decimate on the dense parts, for as long as the block runs.

    Yields the decimation ratio given to each object.
    """
    saved, added = [], []
    try:
        for obj in objs:
            for mod in obj.modifiers:
                if mod.type == "SUBSURF":
                    saved.append((mod, "levels", mod.levels))
                    mod.levels = 0
                elif mod.type == "BEVEL":
                    saved.append((mod, "show_viewport", mod.show_viewport))
                    mod.show_viewport = False
        bpy.context.view_layer.update()
        depsgraph = bpy.context.evaluated_depsgraph_get()
        ratios = budget.allocate({o.name: mk.triangle_count(o, depsgraph) for o in objs}, triangles)
        for obj in objs:
            ratio = ratios[obj.name]
            if ratio >= 0.999:
                continue
            mod = obj.modifiers.new("Web Decimate", "DECIMATE")
            mod.decimate_type = "COLLAPSE"
            mod.ratio = ratio
            mod.use_symmetry = any(m.type == "MIRROR" for m in obj.modifiers)
            mod.symmetry_axis = "X"
            kinds = [m.type for m in obj.modifiers]
            if "SOLIDIFY" in kinds:  # thin the surface first, then give it its thickness
                obj.modifiers.move(len(kinds) - 1, kinds.index("SOLIDIFY"))
            added.append((obj, mod.name))
        bpy.context.view_layer.update()
        yield ratios
    finally:
        for mod, attr, value in saved:
            setattr(mod, attr, value)
        for obj, name in added:
            obj.modifiers.remove(obj.modifiers[name])
        bpy.context.view_layer.update()


class _Bucket:
    """One output mesh: the triangles of one kind of surface on one joint."""

    def __init__(self) -> None:
        self.positions: list[glb.Vec] = []
        self.normals: list[glb.Vec] = []
        self.indices: list[int] = []
        self.lookup: dict[tuple, int] = {}


def _kind(material: bpy.types.Material | None, tag: str | None) -> str:
    kind = MATERIAL_KIND.get(material.name if material else "", "steel")
    return tag if kind == "seam" and tag in ("eye", "core") else kind


def gather(objs: list[bpy.types.Object]) -> dict[tuple[str, str], _Bucket]:
    """Evaluate every object and sort its triangles into (joint, kind) buckets, in village space."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    joints = {name: p for name, (_, p) in layout.VILLAGE_JOINTS.items()}
    inv = 1.0 / layout.SCALE
    buckets: dict[tuple[str, str], _Bucket] = {}
    for serial, obj in enumerate(objs):
        joint = joint_of(obj)
        ox, oy, oz = joints[joint]
        tag = obj.get(body.TAG)
        ev = obj.evaluated_get(depsgraph)
        mesh = ev.to_mesh()
        try:
            if hasattr(mesh, "calc_normals_split"):
                mesh.calc_normals_split()  # Blender < 4.1; later versions keep corner normals current
            mesh.calc_loop_triangles()
            world: Matrix = ev.matrix_world.copy()
            normal_matrix = world.to_3x3().inverted_safe().transposed()
            co = [0.0] * (3 * len(mesh.vertices))
            mesh.vertices.foreach_get("co", co)
            count = len(mesh.loop_triangles)
            verts = [0] * (3 * count)
            mesh.loop_triangles.foreach_get("vertices", verts)
            split = [0.0] * (9 * count)
            mesh.loop_triangles.foreach_get("split_normals", split)
            mats = [0] * count
            mesh.loop_triangles.foreach_get("material_index", mats)
            slots = [s.material for s in ev.material_slots] or [None]
            kinds = [_kind(m, tag) for m in slots]
            placed: dict[int, glb.Vec] = {}
            for t in range(count):
                bucket = buckets.setdefault((joint, kinds[min(mats[t], len(kinds) - 1)]), _Bucket())
                for c in range(3):
                    vi = verts[3 * t + c]
                    n = normal_matrix @ Vector(split[9 * t + 3 * c:9 * t + 3 * c + 3])
                    n.normalize()
                    village_n = (n.x, n.z, -n.y)
                    key = (serial, vi, round(village_n[0], 3), round(village_n[1], 3), round(village_n[2], 3))
                    index = bucket.lookup.get(key)
                    if index is None:
                        if vi not in placed:
                            p = world @ Vector(co[3 * vi:3 * vi + 3])
                            placed[vi] = (p.x * inv - ox, p.z * inv - oy, -p.y * inv - oz)
                        index = len(bucket.positions)
                        bucket.lookup[key] = index
                        bucket.positions.append(placed[vi])
                        bucket.normals.append(village_n)
                    bucket.indices.append(index)
        finally:
            ev.to_mesh_clear()
    return buckets


def _materials() -> list[glb.Material]:
    flat = materials.FLAT
    glow = flat[materials.CRIMSON]

    def crimson(name: str) -> glb.Material:
        return glb.Material(name, glow["base_color"], glow["metallic"], glow["roughness"],
                            tuple(glow["emission_color"]), glow["emission_strength"])

    return [
        glb.Material(materials.STEEL, **{k: flat[materials.STEEL][k] for k in ("base_color", "metallic", "roughness")}),
        glb.Material(materials.IRON, **{k: flat[materials.IRON][k] for k in ("base_color", "metallic", "roughness")}),
        crimson(materials.CRIMSON),
        crimson(materials.CRIMSON + "_Eye"),
        crimson(materials.CRIMSON + "_Core"),
    ]


def document(buckets: dict[tuple[str, str], _Bucket]) -> tuple[list[glb.Node], list[glb.Mesh], list[int]]:
    """The node tree: PrimeUnit > J_ joints (village rig offsets) > M_<joint>_<kind> meshes."""
    order = layout.ordered()
    parents = layout.parents()
    nodes = [glb.Node(ROOT_NAME, extras={"metres_per_unit": round(layout.SCALE, 6),
                                         "height_m": layout.UNIT_HEIGHT, "pose": "arms hanging"})]
    index = {}
    for name in order:
        parent, p = layout.VILLAGE_JOINTS[name]
        q = layout.VILLAGE_JOINTS[parent][1] if parent else (0.0, 0.0, 0.0)
        index[name] = len(nodes)
        nodes.append(glb.Node(f"J_{name}", translation=(p[0] - q[0], p[1] - q[1], p[2] - q[2])))
        nodes[index[parent] if parent else 0].children.append(index[name])
    meshes = []
    for joint in order:
        for kind in KINDS:
            bucket = buckets.get((joint, kind))
            if bucket is None or not bucket.indices:
                continue
            name = f"M_{joint}_{kind}"
            meshes.append(glb.Mesh(name, KINDS.index(kind), bucket.positions, bucket.normals, bucket.indices))
            nodes[index[joint]].children.append(len(nodes))
            nodes.append(glb.Node(name, mesh=len(meshes) - 1))
    return nodes, meshes, [0]


def export(path: str, *, triangles: int = WEB_TRIANGLES, quantize: bool = True) -> dict:
    """Write the village .glb. Returns its path, size, triangle and mesh counts."""
    path = os.path.abspath(path)
    objs = mesh_objects()
    if not objs:
        raise RuntimeError("nothing to export: build the parts first")
    with rest_pose():
        target = triangles
        for _ in range(3):  # Solidify rims make the first guess run a little over: correct and retry
            with web_weight(objs, target) as ratios:
                buckets = gather(objs)
            got = sum(len(b.indices) // 3 for b in buckets.values())
            if got <= triangles * 1.02:
                break
            target = int(target * triangles / got)
    nodes, meshes, roots = document(buckets)
    blob = glb.build(nodes, meshes, _materials(), roots=roots, scene_name="Prime unit",
                     generator="Agent Village prime_unit webexport", quantize=quantize)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as fh:
        fh.write(blob)
    doc, _ = glb.read(blob)
    return {
        "path": path,
        "bytes": len(blob),
        "triangles": glb.triangle_count(doc),
        "vertices": sum(len(m.positions) for m in meshes),
        "meshes": len(meshes),
        "decimated": sum(1 for r in ratios.values() if r < 0.999),
    }
