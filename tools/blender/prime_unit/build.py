"""Assemble the requested parts, then save, export and render on request."""

from __future__ import annotations

import os
from dataclasses import dataclass, field

import bpy

from . import compat
from . import head as head_part
from . import materials
from . import meshkit as mk
from . import rig
from . import studio

UNIT_COLLECTION = "Prime_Unit"
PARTS = ("head",)


@dataclass
class Options:
    parts: tuple[str, ...] = PARTS
    reset: bool = False
    jaw_open: float = 0.0
    blend: str | None = None
    glb: str | None = None
    render_dir: str | None = None
    samples: int = 96
    resolution: int = 1024
    views: tuple[str, ...] = field(default_factory=lambda: tuple(studio.VIEWS))


def reset_scene() -> None:
    """Empty the file: every object, then orphaned meshes, materials and lights."""
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for block in (bpy.data.meshes, bpy.data.lights, bpy.data.cameras, bpy.data.materials):
        for item in list(block):
            if item.users == 0:
                block.remove(item)
    for col in list(bpy.data.collections):
        bpy.data.collections.remove(col)


def _collection(name: str, parent: bpy.types.Collection) -> bpy.types.Collection:
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        parent.children.link(col)
    for obj in list(col.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    return col


def build(opts: Options) -> dict:
    scene = bpy.context.scene
    if opts.reset:
        reset_scene()
    unit_col = bpy.data.collections.get(UNIT_COLLECTION)
    if unit_col is None:
        unit_col = bpy.data.collections.new(UNIT_COLLECTION)
        scene.collection.children.link(unit_col)
    unit_root = mk.empty("PU_Unit_Root", (0.0, 0.0, 0.0), collection=unit_col, size=0.3, shape="CIRCLE")

    mats = materials.build_materials()
    built = {"materials": mats, "root": unit_root}
    unknown = [p for p in opts.parts if p not in PARTS]
    if unknown:
        raise ValueError(f"unknown part(s) {unknown}; this build has {list(PARTS)}")
    if "head" in opts.parts:
        spec = head_part.HeadSpec()
        built["head"] = head_part.build(spec, mats, _collection("PU_Head", unit_col), unit_root)
        built["head_spec"] = spec
        rig.set_control(built["head"]["nodes"]["root"], "jaw_open", opts.jaw_open)
    bpy.context.view_layer.update()
    return built


def _z_range(objs, depsgraph) -> tuple[float, float]:
    """Lowest and highest world-space Z over the evaluated (modified) meshes."""
    lo, hi = float("inf"), float("-inf")
    for obj in objs:
        ev = obj.evaluated_get(depsgraph)
        mesh = ev.to_mesh()
        try:
            for v in mesh.vertices:
                z = (ev.matrix_world @ v.co).z
                lo, hi = min(lo, z), max(hi, z)
        finally:
            ev.to_mesh_clear()
    return round(lo, 4), round(hi, 4)


def report(built: dict) -> dict:
    """Object and triangle counts, the height check and the piston check."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    out = {}
    if "head" in built:
        objs = [o for o in bpy.data.collections["PU_Head"].objects if o.type == "MESH"]
        tris = {o.name: mk.triangle_count(o, depsgraph) for o in objs}
        lo, hi = _z_range(objs, depsgraph)
        out["head"] = {
            "objects": len(objs),
            "triangles": sum(tris.values()),
            "heaviest": sorted(tris.items(), key=lambda kv: -kv[1])[:5],
            "z_range": (lo, hi),
            "crown_limit": built["head_spec"].crown_limit,
            "pistons": head_part.piston_check(built["head"]),
        }
    return out


def export_glb(built: dict, path: str) -> str:
    """Export the built parts as one binary glTF, with modifiers applied."""
    path = os.path.abspath(path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    keep = [o for o in bpy.data.collections[UNIT_COLLECTION].all_objects]
    for obj in keep:
        obj.select_set(True)
    wanted = {
        "filepath": path,
        "export_format": "GLB",
        "use_selection": True,
        "export_apply": True,
        "export_yup": True,
        "export_extras": True,
        "export_cameras": False,
        "export_lights": False,
        "export_animations": False,
    }
    with materials.flat_for_export(built["materials"]):
        bpy.ops.export_scene.gltf(**compat.operator_kwargs(bpy.ops.export_scene.gltf, wanted))
    bpy.ops.object.select_all(action="DESELECT")
    return path


def run(opts: Options) -> dict:
    built = build(opts)
    info = report(built)
    if opts.blend:
        path = os.path.abspath(opts.blend)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=path)
        info["blend"] = path
    if opts.glb:
        info["glb"] = export_glb(built, opts.glb)
    if opts.render_dir and "head" in built:
        spec = built["head_spec"]
        target = (0.0, 0.0, spec.center[2] - 0.02)
        studio.setup(bpy.context.scene, target, resolution=opts.resolution, samples=opts.samples)
        info["renders"] = studio.render_views(bpy.context.scene, built["head"]["nodes"]["root"], target,
                                              os.path.abspath(opts.render_dir), opts.views)
    return info
