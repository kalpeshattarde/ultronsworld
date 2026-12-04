"""Small shims over Blender API differences between 3.6 LTS and 4.x."""

from __future__ import annotations

import math

import bpy

VERSION = bpy.app.version

# Principled BSDF inputs were renamed in Blender 4.0. Each logical name lists
# the 4.x socket first and the 3.x socket after it.
_PRINCIPLED = {
    "base_color": ("Base Color",),
    "metallic": ("Metallic",),
    "roughness": ("Roughness",),
    "specular": ("Specular IOR Level", "Specular"),
    "coat": ("Coat Weight", "Clearcoat"),
    "coat_roughness": ("Coat Roughness", "Clearcoat Roughness"),
    "emission_color": ("Emission Color", "Emission"),
    "emission_strength": ("Emission Strength",),
    "normal": ("Normal",),
}


def principled_input(node: bpy.types.Node, name: str) -> bpy.types.NodeSocket:
    """The Principled BSDF socket for a logical input name, whatever the version."""
    for label in _PRINCIPLED[name]:
        sock = node.inputs.get(label)
        if sock is not None:
            return sock
    raise KeyError(f"Principled BSDF has no input for {name!r}")


def set_principled(node: bpy.types.Node, **values) -> None:
    """Set Principled BSDF defaults by logical name: base_color=(r, g, b), metallic=0.9 ..."""
    for name, value in values.items():
        sock = principled_input(node, name)
        if isinstance(value, (tuple, list)) and len(value) == 3 and len(sock.default_value) == 4:
            value = (*value, 1.0)
        sock.default_value = value


def shade_smooth(mesh: bpy.types.Mesh, angle_deg: float = 35.0) -> None:
    """Smooth shading that keeps edges sharper than ``angle_deg`` crisp.

    Blender 4.1 removed auto smooth; there the bevel modifier's hardened normals
    (custom normals) do the job on their own.
    """
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    if hasattr(mesh, "use_auto_smooth"):
        mesh.use_auto_smooth = True
        mesh.auto_smooth_angle = math.radians(angle_deg)
    elif hasattr(mesh, "set_sharp_from_angle"):
        mesh.set_sharp_from_angle(angle=math.radians(angle_deg))
    mesh.update()


def edge_crease_layer(bm):
    """The bmesh edge crease layer (a generic float attribute since Blender 4.0)."""
    layers = bm.edges.layers
    if hasattr(layers, "crease"):
        return layers.crease.verify()
    return layers.float.get("crease_edge") or layers.float.new("crease_edge")


def set_view_transform(scene: bpy.types.Scene) -> str:
    """Prefer AgX (Blender 4.0+), fall back to Filmic. Returns the one in use."""
    for name in ("AgX", "Filmic"):
        try:
            scene.view_settings.view_transform = name
            return name
        except TypeError:
            continue
    return scene.view_settings.view_transform


def operator_kwargs(op, wanted: dict) -> dict:
    """Keep only the keyword arguments this Blender's operator understands."""
    props = op.get_rna_type().properties.keys()
    return {k: v for k, v in wanted.items() if k in props}
