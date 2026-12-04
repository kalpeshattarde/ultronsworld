"""Procedural Blender builder for the village's Prime unit android (an original design).

Build it from the command line (see ``tools/blender/README.md``)::

    blender -b --factory-startup -P tools/blender/build_prime_unit.py -- --reset --blend out.blend

``geometry``, ``layout``, ``budget`` and ``glb`` are pure Python; every other module needs Blender's
``bpy``. ``--web-glb`` writes the light model the village's 3D view loads (``webexport``).
"""

__all__ = ["geometry"]
