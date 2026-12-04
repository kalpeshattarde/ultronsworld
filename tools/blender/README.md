# Prime Unit: Procedural Blender Model

`tools/blender/` builds the Agent Village's **Prime unit** in Blender from Python. The Prime unit is a heavy android, **an original design for this project**. It is not a copy of any film, comic or game character.

Each part is built as a low-density bmesh cage. A modifier stack then gives the cage its final shape. No part starts from a stock sphere or cube.

| Part | Status | Contents |
| :--- | :--- | :--- |
| **1. Head & faceplate** | Done | Skull plates, brow shelf, louvered visor, vented muzzle, hinged chin guard, cheek pistons, crest, radiators, neck. Also the three PBR materials. |
| **2. Torso & shoulders** | Done | Squared chest shell with split pectoral plates and crimson seams, louvered core window, shingled ribs, dorsal heat channel and vents, yoke and collar, shoulder sockets, ribbed waist with abdominal plates, lumbar lames and conduits. |
| **3. Arms & hands** | Done | Three-band pauldrons with a pole vent, ribbed upper arms, elbow drums, five-piece gauntlets with vents, wrists, palms, knuckle guards and three-jointed fingers. |
| **4. Pelvis & legs** | Done | Hip block and belt, hip vents, plated thighs, knee drums and caps, keeled greaves, calf pistons, plated feet on Z = 0. |

## Run it

You need Blender 3.6 LTS or 4.x. Tested on 4.0.2. Run every command from the repository root.

```bash
blender -b --factory-startup -P tools/blender/build_prime_unit.py -- --reset --blend tools/blender/out/prime_unit.blend --web-glb public/models/prime_unit.glb --render tools/blender/out/renders
```

Arguments after `--` go to the builder:

| Option | Default | Meaning |
| :--- | :--- | :--- |
| `--parts head,torso` | all four | Comma-separated parts to build: `head`, `torso`, `arms`, `legs`. |
| `--reset` | off | Start from an empty file. Without it the build goes into the open file, and objects with the same names are replaced. |
| `--jaw 0.5` | `0` | Save the file with the chin guard part-open, from 0 to 1. |
| `--blend PATH` | — | Save a `.blend` file. |
| `--glb PATH` | — | Export a full-detail binary glTF with Blender's exporter, in the A-pose. Modifiers are applied and the materials are flattened to plain PBR values. |
| `--web-glb PATH` | — | Write the light model the 3D village loads (see [In the village](#in-the-village)). Use `public/models/prime_unit.glb`. |
| `--render DIR` | — | Render the preview PNGs with Cycles. |
| `--views a,b` | all | Head close-ups: `front`, `three_quarter`, `profile`, `back_three_quarter`, `jaw_open`. Full body: `body_front`, `body_three_quarter`, `body_profile`, `body_back_three_quarter`. |
| `--samples N` | `96` | Cycles samples for each preview. |
| `--resolution N` | `1024` | Size of each square preview, in pixels. |

You can also run it inside Blender. Open `build_prime_unit.py` in the Text Editor and press **Run Script**. It builds the whole unit into the open file. Running it again reloads the `prime_unit` modules, so edits take effect without restarting Blender.

`tools/blender/out/` is git-ignored.

The glTF exporter needs `numpy` in Blender's Python. Official Blender downloads include it. Distribution packages that use the system Python may not. On Ubuntu, install `python3-numpy`.

## What the build makes

Units are metres. +Z is up. The unit faces −Y, which is Blender's Front view. The full unit stands 2.31 m tall with its feet on Z = 0, in an A-pose. The arms are modelled hanging, and at the end of the build the shoulder joints raise them 45°. The head covers Z ≈ 1.883–2.31, with the top of the crest at 2.31. The build report prints the evaluated `z_range` so you can check this.

Every part hangs from a joint empty, `J_<joint>`. The joints copy the village robot's rig (`prime_unit/layout.py`), scaled so the neck lands on the head's neck at 1.885 m. That is why the model can drop straight onto the village's animations.

```text
Prime_Unit (collection)
└─ PU_Unit_Root
   └─ J_hips                pelvis, belt, hip plates
      ├─ J_spine            waist: ribbed core, abdominal plates, lumbar lames, conduits
      │  └─ J_chest         chest shell, core window, ribs, back vents, yoke, collar, sockets
      │     ├─ J_neck
      │     │  ├─ J_head    (marks the head for the village)
      │     │  └─ PU_Head_Root        controls: jaw_open 0..1, head_nod -1..1, head_turn -1..1
      │     │     ├─ neck parts
      │     │     └─ PU_Head_Pivot    head_nod tilts about X, head_turn turns about Z
      │     │        ├─ skull, visor, crest, radiators, cheeks, muzzle, piston sleeves
      │     │        └─ PU_Jaw_Pivot  jaw_open swings the chin guard and piston rods
      │     └─ J_shL, J_shR           pauldron, upper arm (the A-pose turns these)
      │        └─ J_elL               elbow, gauntlet
      │           └─ J_wristL         wrist, palm, fingers
      │              └─ J_handL       tool mount
      └─ J_hipL, J_hipR     hip ball, thigh
         └─ J_kneeL         knee, greave, calf piston, foot
```

The joints are in the `PU_Rig` collection and the parts in `PU_Head`, `PU_Torso`, `PU_Arms` and `PU_Legs`.

The controls are custom properties on `PU_Head_Root`. They drive the pivots through plain-arithmetic drivers, so they work without enabling Python auto-run. Keyframe the controls to animate the head.

When you set a control from a script, call `rig.set_control()`. Writing the property alone does not re-evaluate the drivers.

Each cheek piston is a sleeve on the skull and a rod on the chin guard. Each one aims at the other's anchor with a Damped Track, so the rod slides as the jaw opens. The build report checks this. The axes should stay aligned, with misalignment near 0, and the rod should stay inside the sleeve, with overlap above 0, at both jaw extremes.

### Construction

Skull panels are drawn as rectangles in a polar frame whose pole is the +X axis (`geometry.xpolar_dir`). Plates follow the head's curvature, and every panel that reaches the midline meets its mirror image exactly.

Each plate is built as the right half only. It then gets this stack:

1. **Mirror X**, with clipping and merge for plates that cross the midline
2. **Subdivision**: level 2 for renders, level 1 in the viewport and exports
3. **Solidify**: real plate thickness, grown inward
4. **Bevel**: angle-limited, with harden normals so edges catch a highlight

The body uses the same idea on `geometry.Loft`: superellipse sections stacked along an axis, with plates drawn as (t, φ) panels on it. Parts on the centreline get Mirror X. Limbs are built once on the unit's left and mirrored into separate right-hand objects, because each side hangs from its own joint.

Louvers, radiator vanes and slats are extruded outlines. Lugs, bosses and radiator rings are lathed profiles. Cables, conduits and pistons are tubes swept along rotation-minimising frames.

### Materials

The material names follow the project's requested naming.

| Material | Look | Base values |
| :--- | :--- | :--- |
| `Ultron_Primary_Steel` | Dark weathered gunmetal armour. Edge wear (Bevel-node mask), cavity grime, streaks and micro-scratch bump. | Metallic 0.95, roughness 0.28 |
| `Ultron_Underframe_Iron` | Matte structural iron with a carbon tint and mottling | Metallic 0.8, roughness 0.5 |
| `Ultron_Active_Crimson` | Emissive heat glow. Faces turned towards the camera run slightly hotter. | Hue 0.0, emission strength 12 |

Edge wear relies on the Bevel shader node, which only Cycles renders. glTF cannot carry procedural nodes, so a `.glb` export uses the plain base values above.

### Budget

The full unit is 138 mesh objects. At the viewport level it evaluates to about 591k triangles: head 153k, torso 161k, arms 136k and legs 141k. Renders use one more subdivision level. That is too heavy for a village of robots, so the village loads the `--web-glb` file instead, at about 56k triangles and 1 MB.

## Tests

The pure modules (`geometry`, `layout`, `budget` and `glb`) run without Blender:

```bash
python3 -m unittest discover -s tools/blender/tests -v
```

Every other module imports `bpy`. Running the build itself is the check for those: it prints the triangle counts, the height range and the piston check.

## In the village

`--web-glb` writes the model that the 3D village loads, `public/models/prime_unit.glb`.

- **Rig:** One node per village joint, `J_<joint>`. Each sits exactly where the procedural robot's joint does, in village units and three.js axes: +Y up, the unit facing +Z, arms hanging. The village's animations turn these nodes.
- **Meshes:** One per joint and surface kind, `M_<joint>_<kind>`. The kind is `steel`, `iron`, `seam` (the crimson glow), `eye` or `core`. The geometry is joint-local. The village gives every robot its own material for each kind, so its eyes and seams pulse and its core takes the provider's colour.
- **Weight:** Every part is evaluated at subdivision 0 without bevels. The dense parts are then decimated to about 56k triangles in all (`budget.allocate`), with Decimate placed before Solidify. `glb.py` stores positions as 16-bit integers and normals as 8-bit integers (`KHR_mesh_quantization`), so the file is about 1 MB. It has no textures or images.
- **Loading:** `public/scene3d.mjs` loads the file with the vendored `GLTFLoader`. It comes from the app's own origin, so the CSP allows it. `buildPrime` builds each robot from it. The procedural robot, `buildUltron`, is the fallback when the model is missing, broken or slow, and `?bot=classic` forces it. The Classic 2D view and `examples/village-preview.html` keep their own drawings.

Commit the rebuilt file together with the code that made it. `test/prime-model.test.ts` checks its joints, names, triangle budget, height and materials.
