"""The unit's joints: one empty per village rig joint, named ``J_<joint>``."""

from __future__ import annotations

import bpy

from . import layout
from . import meshkit as mk


def build(collection: bpy.types.Collection, unit_root: bpy.types.Object) -> dict[str, bpy.types.Object]:
    """Create the joints with the arms hanging (rest rotations zero). Returns them by village name."""
    pos = layout.joint_positions()
    par = layout.parents()
    joints: dict[str, bpy.types.Object] = {}
    for name in layout.ordered():
        parent = joints[par[name]] if par[name] else unit_root
        joints[name] = mk.empty(f"J_{name}", pos[name], collection=collection, parent=parent, size=0.035,
                                shape="SPHERE")
    return joints


def apply_a_pose(joints: dict[str, bpy.types.Object]) -> None:
    """Raise the arms into the A-pose. Call after every part is placed (placement assumes no rotation)."""
    for name, obj in joints.items():
        obj.rotation_euler = (0.0, layout.a_pose_y_rotation(name), 0.0)
    bpy.context.view_layer.update()
