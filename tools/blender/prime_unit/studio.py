"""A small turntable studio for preview renders: lights, camera, Cycles, glow."""

from __future__ import annotations

import math
import os

import bpy

from . import compat
from . import meshkit as mk
from . import rig

# name: (camera position relative to the target, jaw_open)
VIEWS = {
    "front": ((0.0, -1.15, 0.02), 0.0),
    "three_quarter": ((0.72, -0.88, 0.08), 0.0),
    "profile": ((1.15, 0.0, 0.02), 0.0),
    "back_three_quarter": ((-0.72, 0.86, 0.14), 0.0),
    "jaw_open": ((0.62, -0.95, -0.04), 1.0),
}


def _light(name, kind, energy, size, location, colour, target, collection):
    data = bpy.data.lights.get(name) or bpy.data.lights.new(name, kind)
    data.energy = energy
    data.color = colour
    if kind == "AREA":
        data.size = size
    obj = bpy.data.objects.get(name)
    if obj is None:
        obj = bpy.data.objects.new(name, data)
        collection.objects.link(obj)
    obj.location = location
    obj.constraints.clear()
    con = obj.constraints.new("TRACK_TO")
    con.target = target
    con.track_axis = "TRACK_NEGATIVE_Z"
    con.up_axis = "UP_Y"
    return obj


def setup(scene: bpy.types.Scene, target_point, *, resolution: int = 1024, samples: int = 96) -> dict:
    """Dark studio around ``target_point``. Returns the camera and its target."""
    col = bpy.data.collections.get("PU_Studio")
    if col is None:
        col = bpy.data.collections.new("PU_Studio")
        scene.collection.children.link(col)
    target = mk.empty("PU_Studio_Target", target_point, collection=col, size=0.02)

    tx, ty, tz = target_point
    _light("PU_Key", "AREA", 75.0, 0.45, (tx - 0.55, ty - 0.75, tz + 0.45), (1.0, 0.96, 0.92), target, col)
    _light("PU_Fill", "AREA", 28.0, 0.9, (tx + 0.8, ty - 0.55, tz - 0.05), (0.82, 0.88, 1.0), target, col)
    _light("PU_RimL", "AREA", 120.0, 0.3, (tx - 0.7, ty + 0.65, tz + 0.25), (0.72, 0.83, 1.0), target, col)
    _light("PU_RimR", "AREA", 90.0, 0.3, (tx + 0.65, ty + 0.7, tz + 0.18), (1.0, 0.86, 0.8), target, col)
    _light("PU_Top", "AREA", 25.0, 0.6, (tx, ty + 0.1, tz + 0.8), (1.0, 1.0, 1.0), target, col)

    cam_data = bpy.data.cameras.get("PU_Camera") or bpy.data.cameras.new("PU_Camera")
    cam_data.lens = 85.0
    cam_data.sensor_width = 36.0
    cam_data.clip_start = 0.01
    cam = bpy.data.objects.get("PU_Camera")
    if cam is None:
        cam = bpy.data.objects.new("PU_Camera", cam_data)
        col.objects.link(cam)
    cam.constraints.clear()
    con = cam.constraints.new("TRACK_TO")
    con.target = target
    con.track_axis = "TRACK_NEGATIVE_Z"
    con.up_axis = "UP_Y"
    scene.camera = cam

    world = bpy.data.worlds.get("PU_World") or bpy.data.worlds.new("PU_World")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg is not None:
        bg.inputs["Color"].default_value = (0.007, 0.008, 0.011, 1.0)
        bg.inputs["Strength"].default_value = 1.0
    scene.world = world

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    try:
        scene.cycles.use_denoising = True
        scene.cycles.denoiser = "OPENIMAGEDENOISE"
    except (AttributeError, TypeError):
        scene.cycles.use_denoising = False
    scene.render.resolution_x = resolution
    scene.render.resolution_y = resolution
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False
    compat.set_view_transform(scene)
    _glow(scene)
    return {"camera": cam, "target": target}


def _glow(scene: bpy.types.Scene) -> None:
    """Fog-glow bloom on the emissive parts, through the compositor."""
    scene.use_nodes = True
    tree = scene.node_tree
    tree.nodes.clear()
    layers = tree.nodes.new("CompositorNodeRLayers")
    out = tree.nodes.new("CompositorNodeComposite")
    try:
        glare = tree.nodes.new("CompositorNodeGlare")
        glare.glare_type = "FOG_GLOW"
        glare.quality = "HIGH"
        glare.threshold = 1.2
        glare.size = 7
        glare.mix = -0.55
        tree.links.new(layers.outputs["Image"], glare.inputs["Image"])
        tree.links.new(glare.outputs["Image"], out.inputs["Image"])
    except (AttributeError, KeyError, TypeError):
        tree.links.new(layers.outputs["Image"], out.inputs["Image"])


def render_views(scene: bpy.types.Scene, rig_root: bpy.types.Object, target_point, out_dir: str,
                 views=None) -> list[str]:
    """Render each named view to ``out_dir``. Returns the written file paths."""
    os.makedirs(out_dir, exist_ok=True)
    cam = scene.camera
    before = float(rig_root["jaw_open"])
    written = []
    for name in views or VIEWS:
        offset, jaw = VIEWS[name]
        cam.location = (target_point[0] + offset[0], target_point[1] + offset[1],
                        target_point[2] + offset[2])
        rig.set_control(rig_root, "jaw_open", jaw)
        path = os.path.join(out_dir, f"head_{name}.png")
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        written.append(path)
        print(f"[prime_unit] rendered {path}")
    rig.set_control(rig_root, "jaw_open", before)
    return written


def distance_for(height: float, lens: float = 85.0, sensor: float = 36.0, margin: float = 1.15) -> float:
    """Camera distance that fits ``height`` metres in frame for this lens."""
    return margin * height / 2.0 / math.tan(math.atan(sensor / 2.0 / lens))
