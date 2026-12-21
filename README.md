# Kardyn Character Studio

Web-based desktop character workbench for inspecting self-contained animated glTF 2.0 (`.glb`) assets, previewing poses and rigs, and exporting ready-to-run **Kardyn v0.12.0** scenes (`scene.toml` + `assets/<name>.glb`) as a single ZIP package.

The built app serves its scripts and starter asset locally. Imported assets stay in browser memory; resource loading is restricted to embedded data and blob URLs.

## Features

- **Local GLB intake**: Open self-contained binary `.glb` files by drag-and-drop or file picker, with validation for glTF 2.0 headers, external buffer/image dependencies, unsupported compression extensions, and clip metadata.
- **Starter character**: Loads directly into the bundled `courier.glb` rig so the viewport, hierarchy, clips, and export flow work immediately.
- **Mesh, hierarchy, and clip inspection**: Browse full bone/joint/mesh trees with filtering, search, 3D node highlighting, `parent_bone` socket copy, triangle/vertex/material breakdowns, and Kardyn v0.12.0 compatibility checks.
- **3D pose preview**: Orbit, pan, zoom, preset camera framing (`3/4`, `Front`, `Side`, `Back`, `Top`, `F`), clip selection, play/pause (`Space`), 60 Hz fixed-tick stepping (`[` / `]`), scrubbing, speed presets, looping toggle, bounding box (`B`), wireframe (`W`), and X-ray skeleton/articulated rig overlay (`S`).
- **Kardyn v0.12.0 ZIP export**: Configure safe scene/entity/asset names, live position/scale/yaw transform controls (with one-click grounding to `Y = 0`), direct clip (`[entities.animation]`) or state machine (`[entities.animation.machine]`) export, optional studio floor plane, live `scene.toml` preview, and single-click ZIP packaging.

## Commands

```sh
npm ci
npm run dev
npm run build
npm test
```

### Headless Kardyn Engine Integration Tests

`npm test` runs unit tests plus headless integration tests that extract exported ZIP packages and execute `KARDYN_TELEMETRY=0 <kardyn> test --headless` and `inspect`.

Set `KARDYN_BIN` to an installed Kardyn binary to enable engine integration tests:

```sh
KARDYN_BIN=/path/to/kardyn npm test
```

When `KARDYN_BIN` is absent, engine integration tests skip automatically while binary inspection, Three.js loading, TOML generation, and ZIP packaging tests still run.

## Starter Asset Credit

`public/samples/courier.glb` is copied from the Kardyn v0.12.0 engine repository (`examples/third-person-3d/assets/courier.glb`, the Beacon 03 example), an original engine-owned asset distributed under the [Kardyn Community License](public/samples/LICENSE). That license applies to the bundled sample. Its original bytes are retained. Exports of the bundled starter also include its license and source notice under `assets/`.

## Current Scope and Limits

- Supports self-contained binary `.glb` assets only; text `.gltf` files with external `.bin` or image sidecars are rejected so exports stay portable.
- Does not decode `KHR_draco_mesh_compression`, `EXT_meshopt_compression`, or `KHR_mesh_quantization` (Kardyn v0.12.0 requires uncompressed glTF 2.0 geometry).
- Read-only rig and animation inspection; does not author keyframes, skin weights, or materials.
- Morph target weight tracks are flagged because Kardyn v0.12.0 evaluates node and skeletal TRS animation channels only.

Exports begin at animation time zero; scrubbing previews a pose without baking it into the exported scene. Unnamed clips after the first cannot be exported by name. Only triangle-list geometry is supported.
