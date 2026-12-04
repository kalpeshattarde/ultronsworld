"""Where the unit's joints go, so the model drops straight onto the village robot rig.

Pure Python (no bpy). The village animates its robots through named joint
groups (``public/scene3d.mjs``: ``hips``, ``hipL``, ``kneeL``, ``spine``,
``chest``, ``neck``, ``head``, ``shL``, ``elL`` and the hand mounts). This
table copies that rig's joint positions, in village units (three.js: +Y up,
the robot faces +Z, its left is +X), and scales them so the neck base lands
on Part 1's neck (1.885 m). That puts the crest at the unit's 2.31 m.

The body is modelled with the arms hanging straight down, so every joint's
rest rotation is zero; only the shoulders turn the arms out into the A-pose.
The village sets the shoulder rotation every frame, which lowers them again.
"""

from __future__ import annotations

from . import geometry as g

NECK_BASE_M = 1.885  # Part 1's neck base, in metres
NECK_BASE_VILLAGE = 1.15  # the same joint in the village rig
SCALE = NECK_BASE_M / NECK_BASE_VILLAGE  # metres per village unit
UNIT_HEIGHT = 2.31
A_POSE_DEG = 45.0  # how far the arms are raised from hanging, in the rest pose

# name: (parent, position in village units, three.js axes)
_LEFT = {
    "hipL": ("hips", (0.08, 0.63, 0.0)),
    "kneeL": ("hipL", (0.08, 0.33, 0.0)),
    "shL": ("chest", (0.20, 1.065, 0.0)),
    "elL": ("shL", (0.20, 0.805, 0.0)),
    "wristL": ("elL", (0.20, 0.565, 0.0)),
    "handL": ("wristL", (0.20, 0.48, 0.02)),
}
VILLAGE_JOINTS: dict[str, tuple[str | None, g.Vec]] = {
    "hips": (None, (0.0, 0.66, 0.0)),
    "spine": ("hips", (0.0, 0.71, 0.0)),
    "chest": ("spine", (0.0, 0.86, 0.0)),
    "neck": ("chest", (0.0, 1.15, 0.0)),
    "head": ("neck", (0.0, 1.21, 0.0)),
    **_LEFT,
    **{
        name[:-1] + "R": (parent[:-1] + "R" if parent.endswith("L") else parent, (-p[0], p[1], p[2]))
        for name, (parent, p) in _LEFT.items()
    },
}

# Joints the village rotates: (name, three.js Euler channels it sets).
ANIMATED = {
    "hipL": "x", "hipR": "x", "kneeL": "x", "kneeR": "x",
    "shL": "xz", "shR": "xz", "elL": "x", "elR": "x",
    "spine": "xy", "neck": "xy",
}


def village_to_unit(p: g.Vec) -> g.Vec:
    """A village-space point (three.js axes) in unit metres (Blender axes: +Z up, front -Y)."""
    x, y, z = p
    return (x * SCALE, -z * SCALE, y * SCALE)


def joint_positions() -> dict[str, g.Vec]:
    """Every joint's rest position in metres, Blender axes, arms hanging."""
    return {name: village_to_unit(p) for name, (_, p) in VILLAGE_JOINTS.items()}


def parents() -> dict[str, str | None]:
    return {name: parent for name, (parent, _) in VILLAGE_JOINTS.items()}


def ordered() -> list[str]:
    """Joint names, parents before children."""
    par = parents()
    out: list[str] = []

    def visit(name: str) -> None:
        if name in out:
            return
        if par[name] is not None:
            visit(par[name])
        out.append(name)

    for name in VILLAGE_JOINTS:
        visit(name)
    return out


def a_pose_y_rotation(name: str) -> float:
    """Rest rotation about Blender's Y axis, in radians, that raises an arm into the A-pose."""
    import math

    if name == "shL":
        return -math.radians(A_POSE_DEG)
    if name == "shR":
        return math.radians(A_POSE_DEG)
    return 0.0
