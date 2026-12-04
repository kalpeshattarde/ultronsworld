"""Build the Prime unit android in Blender.

Command line (Blender 3.6 LTS to 4.x)::

    blender -b --factory-startup -P tools/blender/build_prime_unit.py -- \
        --reset --blend tools/blender/out/prime_unit.blend --render tools/blender/out/renders

Inside Blender: open this file in the Text Editor and press Run Script; it
builds the whole unit into the open file without other options.
"""

from __future__ import annotations

import argparse
import importlib
import os
import sys


def _package_dir() -> str:
    """Folder that holds the prime_unit package, whether run from disk or the Text Editor."""
    here = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else ""
    if here and os.path.isdir(os.path.join(here, "prime_unit")):
        return here
    import bpy

    for text in bpy.data.texts:
        path = bpy.path.abspath(text.filepath) if text.filepath else ""
        if path.endswith("build_prime_unit.py"):
            return os.path.dirname(path)
    raise RuntimeError("cannot find the prime_unit package next to build_prime_unit.py")


def _args(argv: list[str]):
    parser = argparse.ArgumentParser(prog="build_prime_unit", description=__doc__.split("\n\n")[0])
    parser.add_argument("--parts", default="head,torso,arms,legs",
                        help="comma-separated parts to build (default: all four)")
    parser.add_argument("--reset", action="store_true", help="start from an empty file")
    parser.add_argument("--jaw", type=float, default=0.0, help="jaw_open pose, 0 to 1")
    parser.add_argument("--blend", help="save the result as this .blend file")
    parser.add_argument("--glb", help="export a full-detail binary glTF (.glb)")
    parser.add_argument("--web-glb", help="export the light, village-scale .glb the 3D view loads")
    parser.add_argument("--render", help="render preview PNGs into this folder")
    parser.add_argument("--views", help="comma-separated preview views (default: all)")
    parser.add_argument("--samples", type=int, default=96, help="Cycles samples per preview")
    parser.add_argument("--resolution", type=int, default=1024, help="preview size in pixels")
    return parser.parse_args(argv)


def main() -> dict:
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = _args(argv)
    root = _package_dir()
    if root not in sys.path:
        sys.path.insert(0, root)
    import prime_unit.build as build

    for name in [m for m in sys.modules if m.startswith("prime_unit")]:
        importlib.reload(sys.modules[name])  # pick up edits when re-run inside one Blender session
    import prime_unit.studio as studio

    opts = build.Options(
        parts=tuple(p.strip() for p in args.parts.split(",") if p.strip()),
        reset=args.reset,
        jaw_open=max(0.0, min(1.0, args.jaw)),
        blend=args.blend,
        glb=args.glb,
        web_glb=args.web_glb,
        render_dir=args.render,
        samples=args.samples,
        resolution=args.resolution,
        views=tuple(v.strip() for v in args.views.split(",")) if args.views else tuple(studio.ALL_VIEWS),
    )
    info = build.run(opts)
    for key, value in info.items():
        print(f"[prime_unit] {key}: {value}")
    return info


if __name__ == "__main__":
    main()
