"""A small binary glTF 2.0 writer, and a reader for checks. Pure Python: no bpy, no numpy.

It writes only what the village needs: a node tree, triangle meshes with
positions and normals, and flat PBR materials. With ``quantize`` (the default),
positions are stored as normalised 16-bit integers and normals as normalised
8-bit integers (``KHR_mesh_quantization``, which three.js reads natively).
That halves the vertex data. Each mesh node then carries the offset and the
uniform scale that restore the true positions, so normals need no correction.

The output is deterministic: the same input gives the same bytes.
"""

from __future__ import annotations

import json
import math
import struct
from array import array
from dataclasses import dataclass, field

Vec = tuple[float, float, float]

GLB_MAGIC = 0x46546C67  # "glTF"
CHUNK_JSON = 0x4E4F534A
CHUNK_BIN = 0x004E4942
ARRAY_BUFFER = 34962
ELEMENT_ARRAY_BUFFER = 34963
BYTE, SHORT, UNSIGNED_SHORT, UNSIGNED_INT, FLOAT = 5120, 5122, 5123, 5125, 5126
TRIANGLES = 4
QUANTIZATION = "KHR_mesh_quantization"
EMISSIVE_STRENGTH = "KHR_materials_emissive_strength"


@dataclass
class Material:
    name: str
    base_color: Vec
    metallic: float
    roughness: float
    emissive: Vec = (0.0, 0.0, 0.0)
    emissive_strength: float = 1.0


@dataclass
class Mesh:
    name: str
    material: int
    positions: list[Vec]
    normals: list[Vec]
    indices: list[int]  # three per triangle


@dataclass
class Node:
    name: str
    translation: Vec = (0.0, 0.0, 0.0)
    children: list[int] = field(default_factory=list)
    mesh: int | None = None
    extras: dict | None = None


def _num(x: float) -> float | int:
    """A compact, stable JSON number."""
    r = round(float(x), 6)
    return 0 if r == 0 else r


class _Bin:
    """The binary chunk: buffer views packed back to back on 4-byte boundaries."""

    def __init__(self) -> None:
        self.data = bytearray()
        self.views: list[dict] = []

    def add(self, payload: bytes, target: int, stride: int | None = None) -> int:
        while len(self.data) % 4:
            self.data.append(0)
        view = {"buffer": 0, "byteOffset": len(self.data), "byteLength": len(payload), "target": target}
        if stride:
            view["byteStride"] = stride
        self.data += payload
        self.views.append(view)
        return len(self.views) - 1


def _bounds(points: list[Vec]) -> tuple[list[float], list[float]]:
    lo = [min(p[i] for p in points) for i in range(3)]
    hi = [max(p[i] for p in points) for i in range(3)]
    return lo, hi


def _q(value: float, scale: int) -> int:
    return max(-scale, min(scale, int(round(value * scale))))


def _unit(n: Vec) -> Vec:
    length = math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) or 1.0
    return (n[0] / length, n[1] / length, n[2] / length)


def _mesh_accessors(mesh: Mesh, out: _Bin, accessors: list[dict], quantize: bool):
    """Write one mesh's vertex and index data. Returns (attributes, indices accessor, node transform)."""
    if not mesh.indices or len(mesh.indices) % 3:
        raise ValueError(f"mesh {mesh.name!r} needs whole triangles")
    if len(mesh.positions) != len(mesh.normals):
        raise ValueError(f"mesh {mesh.name!r} has {len(mesh.positions)} positions but {len(mesh.normals)} normals")
    count = len(mesh.positions)
    lo, hi = _bounds(mesh.positions)
    transform = {}
    if quantize:
        centre = [(lo[i] + hi[i]) / 2 for i in range(3)]
        half = max((hi[i] - lo[i]) / 2 for i in range(3)) or 1.0
        pos = array("h")
        for p in mesh.positions:
            pos.extend((_q((p[0] - centre[0]) / half, 32767), _q((p[1] - centre[1]) / half, 32767),
                        _q((p[2] - centre[2]) / half, 32767), 0))
        raw = [pos[i::4] for i in range(3)]
        pos_acc = {"componentType": SHORT, "normalized": True, "type": "VEC3", "count": count,
                   "min": [min(c) for c in raw], "max": [max(c) for c in raw]}
        pos_view = out.add(pos.tobytes(), ARRAY_BUFFER, stride=8)
        nrm = array("b")
        for n in mesh.normals:
            u = _unit(n)
            nrm.extend((_q(u[0], 127), _q(u[1], 127), _q(u[2], 127), 0))
        nrm_acc = {"componentType": BYTE, "normalized": True, "type": "VEC3", "count": count}
        nrm_view = out.add(nrm.tobytes(), ARRAY_BUFFER, stride=4)
        transform = {"translation": [_num(c) for c in centre], "scale": [_num(half)] * 3}
    else:
        pos = array("f")
        for p in mesh.positions:
            pos.extend(p)
        raw = [pos[i::3] for i in range(3)]
        pos_acc = {"componentType": FLOAT, "type": "VEC3", "count": count,
                   "min": [min(c) for c in raw], "max": [max(c) for c in raw]}
        pos_view = out.add(pos.tobytes(), ARRAY_BUFFER)
        nrm = array("f")
        for n in mesh.normals:
            nrm.extend(_unit(n))
        nrm_acc = {"componentType": FLOAT, "type": "VEC3", "count": count}
        nrm_view = out.add(nrm.tobytes(), ARRAY_BUFFER)
    wide = count > 65535
    idx = array("I" if wide else "H", mesh.indices)
    if max(mesh.indices) >= count or min(mesh.indices) < 0:
        raise ValueError(f"mesh {mesh.name!r} indexes a vertex it does not have")
    idx_view = out.add(idx.tobytes(), ELEMENT_ARRAY_BUFFER)
    first = len(accessors)
    accessors += [
        {"bufferView": pos_view, **pos_acc},
        {"bufferView": nrm_view, **nrm_acc},
        {"bufferView": idx_view, "componentType": UNSIGNED_INT if wide else UNSIGNED_SHORT, "type": "SCALAR",
         "count": len(mesh.indices)},
    ]
    return {"POSITION": first, "NORMAL": first + 1}, first + 2, transform


def _material_json(m: Material) -> dict:
    out = {
        "name": m.name,
        "pbrMetallicRoughness": {
            "baseColorFactor": [_num(c) for c in m.base_color] + [1],
            "metallicFactor": _num(m.metallic),
            "roughnessFactor": _num(m.roughness),
        },
    }
    if any(m.emissive):
        out["emissiveFactor"] = [_num(c) for c in m.emissive]
        if m.emissive_strength != 1.0:
            out["extensions"] = {EMISSIVE_STRENGTH: {"emissiveStrength": _num(m.emissive_strength)}}
    return out


def build(nodes: list[Node], meshes: list[Mesh], materials: list[Material], *, roots: list[int],
          scene_name: str = "Scene", generator: str = "prime_unit glb.py", quantize: bool = True) -> bytes:
    """The whole .glb file as bytes."""
    out = _Bin()
    accessors: list[dict] = []
    mesh_json = []
    transforms = []
    for mesh in meshes:
        if not 0 <= mesh.material < len(materials):
            raise ValueError(f"mesh {mesh.name!r} uses material {mesh.material}, which does not exist")
        attributes, indices, transform = _mesh_accessors(mesh, out, accessors, quantize)
        mesh_json.append({"name": mesh.name, "primitives": [
            {"attributes": attributes, "indices": indices, "material": mesh.material, "mode": TRIANGLES}]})
        transforms.append(transform)
    node_json = []
    for node in nodes:
        item: dict = {"name": node.name}
        if node.mesh is not None:
            item["mesh"] = node.mesh
            item.update(transforms[node.mesh])
        if any(node.translation):
            if "translation" in item:
                raise ValueError(f"node {node.name!r}: a mesh node must sit at its parent's origin")
            item["translation"] = [_num(c) for c in node.translation]
        if node.children:
            item["children"] = list(node.children)
        if node.extras:
            item["extras"] = node.extras
        node_json.append(item)
    used = sorted({EMISSIVE_STRENGTH for m in materials if any(m.emissive) and m.emissive_strength != 1.0}
                  | ({QUANTIZATION} if quantize else set()))
    doc: dict = {
        "asset": {"version": "2.0", "generator": generator},
        "scene": 0,
        "scenes": [{"name": scene_name, "nodes": list(roots)}],
        "nodes": node_json,
        "meshes": mesh_json,
        "materials": [_material_json(m) for m in materials],
        "accessors": accessors,
        "bufferViews": out.views,
        "buffers": [{"byteLength": len(out.data)}],
    }
    if used:
        doc["extensionsUsed"] = used
    if quantize:
        doc["extensionsRequired"] = [QUANTIZATION]
    text = json.dumps(doc, separators=(",", ":"), sort_keys=False).encode("utf-8")
    text += b" " * (-len(text) % 4)
    data = bytes(out.data) + b"\0" * (-len(out.data) % 4)
    total = 12 + 8 + len(text) + 8 + len(data)
    return b"".join([
        struct.pack("<III", GLB_MAGIC, 2, total),
        struct.pack("<II", len(text), CHUNK_JSON), text,
        struct.pack("<II", len(data), CHUNK_BIN), data,
    ])


def read(blob: bytes) -> tuple[dict, bytes]:
    """Split a .glb into its JSON document and binary chunk (for checks and tests)."""
    magic, version, total = struct.unpack_from("<III", blob, 0)
    if magic != GLB_MAGIC or version != 2:
        raise ValueError("not a glTF 2.0 binary")
    if total != len(blob):
        raise ValueError(f"header says {total} bytes, file has {len(blob)}")
    offset, doc, data = 12, None, b""
    while offset < total:
        length, kind = struct.unpack_from("<II", blob, offset)
        chunk = blob[offset + 8:offset + 8 + length]
        if kind == CHUNK_JSON:
            doc = json.loads(chunk.decode("utf-8"))
        elif kind == CHUNK_BIN:
            data = chunk
        offset += 8 + length
    if doc is None:
        raise ValueError("no JSON chunk")
    return doc, data


def triangle_count(doc: dict) -> int:
    """Triangles over every mesh primitive in a glTF document."""
    return sum(doc["accessors"][p["indices"]]["count"] // 3 for m in doc.get("meshes", []) for p in m["primitives"])
