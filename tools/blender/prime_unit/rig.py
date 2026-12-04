"""Rig helpers: control properties, drivers and the classic two-part piston.

Hard-surface robots animate as rigid parts parented to pivot empties. A piston
is a sleeve on one part and a rod on the other, each aiming at the other's
anchor with a Damped Track, so the rod slides in and out as the parts move.
"""

from __future__ import annotations

import math

import bpy


def control_property(obj: bpy.types.Object, name: str, default: float, *, lo: float, hi: float,
                     description: str) -> None:
    """A float custom property with a slider range, for animators and drivers."""
    obj[name] = float(default)
    ui = obj.id_properties_ui(name)
    ui.update(min=lo, max=hi, soft_min=lo, soft_max=hi, description=description)


def drive_rotation(target: bpy.types.Object, axis: int, control: bpy.types.Object, prop: str,
                   degrees_at_one: float, *, var_name: str = "amount") -> None:
    """Rotate ``target`` about one local axis by ``prop`` x ``degrees_at_one``.

    The expression is plain arithmetic, which Blender's simple-expression
    evaluator handles without enabling Python auto-run.
    """
    target.driver_remove("rotation_euler", axis)
    curve = target.driver_add("rotation_euler", axis)
    drv = curve.driver
    drv.type = "SCRIPTED"
    var = drv.variables.new()
    var.name = var_name
    var.type = "SINGLE_PROP"
    var.targets[0].id_type = "OBJECT"
    var.targets[0].id = control
    var.targets[0].data_path = f'["{prop}"]'
    drv.expression = f"{var_name} * {math.radians(degrees_at_one):.6f}"


def aim(obj: bpy.types.Object, target: bpy.types.Object, axis: str) -> bpy.types.Constraint:
    """Point one local axis of ``obj`` at ``target`` (shortest rotation, no roll)."""
    con = obj.constraints.new("DAMPED_TRACK")
    con.target = target
    con.track_axis = axis
    return con


def set_control(control: bpy.types.Object, prop: str, value: float) -> None:
    """Set a control property and re-evaluate drivers and constraints.

    Writing a custom property from Python does not tag the object for the
    dependency graph, so drivers reading it would keep their old value.
    """
    control[prop] = float(value)
    control.update_tag()
    bpy.context.view_layer.update()
