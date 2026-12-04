"""The unit's three PBR materials.

* ``Ultron_Primary_Steel``: dark weathered gunmetal armour. Metallic 0.95,
  roughness 0.28, with procedural edge wear, cavity grime and scratch bump.
* ``Ultron_Underframe_Iron``: matte structural iron with a carbon tint.
  Metallic 0.8, roughness 0.5.
* ``Ultron_Active_Crimson``: the emissive heat glow. Hue 0.0, strength 12.

Edge wear uses the Bevel shader node, so it shows in Cycles; EEVEE falls back to
plain steel. glTF cannot carry procedural nodes, so ``flat_for_export`` swaps
in the plain PBR values while an export runs.
"""

from __future__ import annotations

import colorsys
from contextlib import contextmanager
from typing import Iterator

import bpy

from . import compat

STEEL = "Ultron_Primary_Steel"
IRON = "Ultron_Underframe_Iron"
CRIMSON = "Ultron_Active_Crimson"

STEEL_BASE = (0.046, 0.049, 0.054)
STEEL_WORN = (0.42, 0.43, 0.45)
GRIME = (0.012, 0.011, 0.010)
IRON_DARK = (0.011, 0.012, 0.014)
IRON_LIGHT = (0.03, 0.032, 0.037)
EMISSION_STRENGTH = 12.0

# Plain values used for glTF export (and as the look of each material without nodes).
FLAT = {
    STEEL: {"base_color": (0.07, 0.073, 0.08), "metallic": 0.95, "roughness": 0.28},
    IRON: {"base_color": (0.02, 0.021, 0.024), "metallic": 0.8, "roughness": 0.5},
    CRIMSON: {
        "base_color": (0.05, 0.0, 0.0),
        "metallic": 0.0,
        "roughness": 0.32,
        "emission_color": colorsys.hsv_to_rgb(0.0, 1.0, 1.0),
        "emission_strength": EMISSION_STRENGTH,
    },
}


class _Nodes:
    """Tiny helper for wiring shader node trees: values or sockets go anywhere."""

    def __init__(self, mat: bpy.types.Material):
        self.tree = mat.node_tree
        self.nodes = self.tree.nodes
        self.links = self.tree.links
        self._x = 0

    def new(self, kind: str, **props) -> bpy.types.Node:
        node = self.nodes.new(kind)
        node.location = (self._x, 0)
        self._x -= 40
        for key, value in props.items():
            setattr(node, key, value)
        return node

    def feed(self, sock: bpy.types.NodeSocket, value) -> None:
        if isinstance(value, bpy.types.NodeSocket):
            self.links.new(value, sock)
        else:
            if isinstance(value, (tuple, list)) and len(value) == 3 and len(sock.default_value) == 4:
                value = (*value, 1.0)
            sock.default_value = value

    def math(self, op: str, a, b=0.0, *, clamp: bool = False) -> bpy.types.NodeSocket:
        node = self.new("ShaderNodeMath", operation=op, use_clamp=clamp)
        self.feed(node.inputs[0], a)
        self.feed(node.inputs[1], b)
        return node.outputs[0]

    def remap(self, value, lo: float, hi: float, to_lo: float = 0.0, to_hi: float = 1.0) -> bpy.types.NodeSocket:
        node = self.new("ShaderNodeMapRange", clamp=True)
        self.feed(node.inputs["Value"], value)
        node.inputs["From Min"].default_value = lo
        node.inputs["From Max"].default_value = hi
        node.inputs["To Min"].default_value = to_lo
        node.inputs["To Max"].default_value = to_hi
        return node.outputs["Result"]

    def mix_color(self, fac, a, b) -> bpy.types.NodeSocket:
        if hasattr(bpy.types, "ShaderNodeMix"):
            node = self.new("ShaderNodeMix", data_type="RGBA", blend_type="MIX")
            ins = [s for s in node.inputs if s.enabled]
            outs = [s for s in node.outputs if s.enabled]
            fac_in, a_in, b_in = ins[0], ins[1], ins[2]
            out = outs[0]
        else:  # Blender before 3.4
            node = self.new("ShaderNodeMixRGB", blend_type="MIX")
            fac_in, a_in, b_in, out = node.inputs[0], node.inputs[1], node.inputs[2], node.outputs[0]
        self.feed(fac_in, fac)
        self.feed(a_in, a)
        self.feed(b_in, b)
        return out

    def noise(self, vector, scale: float, detail: float = 4.0, roughness: float = 0.55) -> bpy.types.NodeSocket:
        node = self.new("ShaderNodeTexNoise")
        self.feed(node.inputs["Vector"], vector)
        node.inputs["Scale"].default_value = scale
        node.inputs["Detail"].default_value = detail
        node.inputs["Roughness"].default_value = roughness
        return node.outputs["Fac"]


def _fresh(name: str) -> tuple[bpy.types.Material, _Nodes, bpy.types.Node]:
    """Get or create ``name`` with an empty node tree holding one Principled BSDF."""
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.node_tree.nodes.clear()
    n = _Nodes(mat)
    out = n.new("ShaderNodeOutputMaterial")
    out.location = (400, 0)
    bsdf = n.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (100, 0)
    n.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat, n, bsdf


def _bump(n: _Nodes, bsdf, height, strength: float, distance: float) -> None:
    bump = n.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = strength
    bump.inputs["Distance"].default_value = distance
    n.feed(bump.inputs["Height"], height)
    n.feed(compat.principled_input(bsdf, "normal"), bump.outputs["Normal"])


def _cavity(n: _Nodes, distance: float) -> bpy.types.NodeSocket:
    """1 in crevices and panel gaps, 0 on open surfaces (works in Cycles and EEVEE)."""
    ao = n.new("ShaderNodeAmbientOcclusion", samples=8, only_local=True)
    ao.inputs["Distance"].default_value = distance
    return n.remap(ao.outputs["AO"], 0.35, 1.0, 1.0, 0.0)


def primary_steel(wear: float = 1.0) -> bpy.types.Material:
    mat, n, bsdf = _fresh(STEEL)
    obj = n.new("ShaderNodeTexCoord").outputs["Object"]
    micro = n.noise(obj, 260.0, detail=8.0, roughness=0.62)
    streak_map = n.new("ShaderNodeMapping")
    n.feed(streak_map.inputs["Vector"], obj)
    streak_map.inputs["Scale"].default_value = (380.0, 380.0, 7.0)
    streaks = n.remap(n.noise(streak_map.outputs["Vector"], 1.0, detail=2.0), 0.62, 0.69)

    # Edge mask: where the rounded (bevel) normal leaves the true normal.
    bevel = n.new("ShaderNodeBevel", samples=8)
    bevel.inputs["Radius"].default_value = 0.0035
    geo = n.new("ShaderNodeNewGeometry")
    facing = n.new("ShaderNodeVectorMath", operation="DOT_PRODUCT")
    n.feed(facing.inputs[0], bevel.outputs["Normal"])
    n.feed(facing.inputs[1], geo.outputs["Normal"])
    edge = n.remap(facing.outputs["Value"], 0.995, 0.955)
    breakup = n.remap(n.noise(obj, 34.0, detail=5.0), 0.38, 0.62)
    worn = n.math("MULTIPLY", n.math("MULTIPLY", edge, breakup), wear, clamp=True)
    cavity = _cavity(n, 0.025)

    colour = n.mix_color(worn, STEEL_BASE, STEEL_WORN)
    colour = n.mix_color(n.math("MULTIPLY", cavity, 0.6), colour, GRIME)
    n.feed(compat.principled_input(bsdf, "base_color"), colour)

    rough = n.math("ADD", 0.28, n.math("MULTIPLY", n.math("SUBTRACT", micro, 0.5), 0.08))
    rough = n.math("ADD", rough, n.math("MULTIPLY", streaks, 0.05))
    rough = n.math("SUBTRACT", rough, n.math("MULTIPLY", worn, 0.1))
    rough = n.math("ADD", rough, n.math("MULTIPLY", cavity, 0.16), clamp=True)
    n.feed(compat.principled_input(bsdf, "roughness"), rough)
    compat.set_principled(bsdf, metallic=0.95, specular=0.5)
    _bump(n, bsdf, n.math("ADD", n.math("MULTIPLY", micro, 0.75), n.math("MULTIPLY", streaks, 0.2)),
          strength=0.07, distance=0.0004)
    return mat


def underframe_iron() -> bpy.types.Material:
    mat, n, bsdf = _fresh(IRON)
    obj = n.new("ShaderNodeTexCoord").outputs["Object"]
    mottle = n.noise(obj, 48.0, detail=6.0, roughness=0.6)
    grain = n.noise(obj, 320.0, detail=4.0, roughness=0.5)
    cavity = _cavity(n, 0.03)
    colour = n.mix_color(n.remap(mottle, 0.35, 0.65), IRON_DARK, IRON_LIGHT)
    colour = n.mix_color(n.math("MULTIPLY", cavity, 0.5), colour, GRIME)
    n.feed(compat.principled_input(bsdf, "base_color"), colour)
    rough = n.math("ADD", 0.5, n.math("MULTIPLY", n.math("SUBTRACT", mottle, 0.5), 0.12), clamp=True)
    n.feed(compat.principled_input(bsdf, "roughness"), rough)
    compat.set_principled(bsdf, metallic=0.8, specular=0.5)
    _bump(n, bsdf, grain, strength=0.08, distance=0.0003)
    return mat


def active_crimson(hue: float = 0.0, strength: float = EMISSION_STRENGTH) -> bpy.types.Material:
    """Red heat glow; surfaces facing the camera run a touch hotter (towards orange)."""
    mat, n, bsdf = _fresh(CRIMSON)
    edge_rgb = colorsys.hsv_to_rgb(hue, 1.0, 1.0)
    core_rgb = colorsys.hsv_to_rgb(hue + 0.045, 0.92, 1.0)
    weight = n.new("ShaderNodeLayerWeight")
    weight.inputs["Blend"].default_value = 0.35
    colour = n.mix_color(n.remap(weight.outputs["Facing"], 0.15, 0.85), core_rgb, edge_rgb)
    n.feed(compat.principled_input(bsdf, "emission_color"), colour)
    compat.set_principled(bsdf, base_color=(0.05, 0.0, 0.0), metallic=0.0, roughness=0.32,
                          specular=0.5, emission_strength=strength)
    return mat


def build_materials(wear: float = 1.0) -> dict[str, bpy.types.Material]:
    """Create (or rebuild in place) all three materials, keyed steel / iron / crimson."""
    return {"steel": primary_steel(wear), "iron": underframe_iron(), "crimson": active_crimson()}


@contextmanager
def flat_for_export(materials: dict[str, bpy.types.Material]) -> Iterator[None]:
    """Temporarily unplug procedural inputs so exporters see plain PBR values."""
    saved = []
    try:
        for mat in materials.values():
            bsdf = next(nd for nd in mat.node_tree.nodes if nd.bl_idname == "ShaderNodeBsdfPrincipled")
            for key, value in FLAT[mat.name].items():
                sock = compat.principled_input(bsdf, key)
                for link in list(sock.links):
                    saved.append((mat, link.from_socket, sock))
                    mat.node_tree.links.remove(link)
                compat.set_principled(bsdf, **{key: value})
            normal = compat.principled_input(bsdf, "normal")
            for link in list(normal.links):
                saved.append((mat, link.from_socket, normal))
                mat.node_tree.links.remove(link)
        yield
    finally:
        for mat, src, dst in saved:
            mat.node_tree.links.new(src, dst)
