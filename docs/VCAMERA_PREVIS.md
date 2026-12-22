# Preview a Virtual Shoot scene

Use a floor plan, a blocking sketch or a script to plan actor movement and camera cuts. You can inspect still frames, export a silent preview and keep the scene editable on your canvas.

Describe the scene in a spatial plan. If you work with an assistant, identify the important objects and record uncertain dimensions in `assumptions`. Keep the reference image on your device. The preview commands do not upload it or start paid generation.

## Workflow

Save a copy of [the example plan](../examples/v-camera-spatial-plan.json) as `plan.json`. It follows two actors through a doorway over 12 seconds. Run these commands in the same folder.

```sh
mir-cli canvas v-camera capabilities --json
mir-cli canvas v-camera scene compile --file plan.json --out scene.json --report scene-report.json --json
mir-cli canvas v-camera scene validate --file scene.json --step 0.1 --json
mir-cli canvas v-camera scene capture --file scene.json --times 0,4,8,12 --out frames --json
mir-cli canvas v-camera scene sample --file scene.json --times 4,8 --json
mir-cli canvas v-camera scene render --file scene.json --out previs.mp4 --fps 24 --json
```

You can compile a plan and validate a local file offline. For `capture`, `sample` and `render`, install Chrome or Edge and connect to Miraivfx.

For browser previews, use even values between 64 and 3840 for `--width` and `--height`. The defaults match your scene’s aspect ratio. Choose `--view camera` or `--view overview` for numbered PNG frames. Use `--camera` to try one camera, or omit it to follow the cuts. `sample` reports actor poses, object positions and camera settings at selected times. The visibility check uses a point on each actor’s chest. Inspect the frame to check the face, hands and feet.

`render` exports the selected camera sequence without audio. Choose a time range with `--start` and `--end`. The exported video begins at zero. Choose MP4/H.264 or WebM/VP9 according to browser support. You can export up to 18,000 frames at 1–60 fps. Press Ctrl+C to cancel. Use `--overwrite` only to replace an existing output file.

To preview a saved scene, sign in and replace `--file scene.json` with `--canvas-id <canvas_id> --node-id <node_id>` for `validate`, `sample`, `capture` or `render`. Previewing leaves the canvas unchanged. Video export times out after 300 seconds by default. Choose `--timeout <seconds>` to allow 1–3600 seconds.

To save your scene, create a new Virtual Shoot node and use its returned ID. Preview the changes before saving. `--expected-empty` protects an existing scene from being replaced.

```sh
mir-cli canvas v-camera create --canvas-id <id> --yes --json
mir-cli canvas v-camera scene apply --canvas-id <id> --node-id <new-node-id> --file scene.json --expected-empty --dry-run --json
mir-cli canvas v-camera scene apply --canvas-id <id> --node-id <new-node-id> --file scene.json --expected-empty --yes --json
```

On the canvas, choose **预演** to play the timeline, switch between camera and overview, capture PNG frames or export a video. Close the preview to continue editing. You can also import an exported scene file from the preview page.

## Spatial plan version 1

Keep the spatial plan and optional report with your compiled scene. Use the compiled scene file with `scene apply`.

| Field | Meaning |
|---|---|
| `version`, `units` | Required: `1`, `"meter"` |
| `name`, `fps`, `safeFrameRatio` | Scene name, fps, `16:9` / `9:16` / `1:1` / `off` |
| `duration` | Intended total duration; cannot be shorter than the latest event |
| `reference`, `assumptions` | Source reference and explicitly inferred details; retained in the report |
| `anchors` | Map of stable names to `[x,y,z]` coordinates |
| `rooms` | Axis-aligned rooms, floor slabs and walls with actual openings |
| `props` | Existing primitive presets plus composite `table` and `chair` |
| `actors` | Position, rotation, height, routes, poses and optional timed actions |
| `cameras` | Explicit camera paths, point/actor aim or existing follow behavior |
| `shots` | Optional non-overlapping `{id,name,startTime,endTime,cameraId}` entries; compiled to cuts |
| `activeCameraId` | Optional starting camera; defaults to the first camera |

Use meters for positions and degrees for rotations. The XZ plane is the floor, +Y points up and a camera with zero rotation faces −Z. Positions can be coordinates or anchor names. IDs may contain letters, numbers, underscores and hyphens. Keep them short enough to fit within 80 characters including any part suffixes.

### Rooms and props

Room `position` is its **floor center**. `size` is `[width,height,depth]`. Optional `wallThickness` defaults to 0.15m; `floorThickness` to 0.1m. A door specifies `wall` (`north`=-Z, `south`=+Z, `west`=-X, `east`=+X), `offset` from wall center along X or Z, `width` and `height`. Multiple doors on a wall are supported; overlaps and openings that exceed the wall are rejected. No ceiling is generated. Align openings across adjacent rooms explicitly; the compiler does not infer room connections.

Primitive props use the **geometry-center** position convention and `size` maps to the rendered dimensions. `table` and `chair` use a **floor-center** position and support yaw rotation. Table size is width × tabletop height × depth; chair size is width × overall height × depth, with the seat at half-height. Composite furniture is expanded into editable stable-ID primitive parts; moving an entire composite group is not yet supported. Use primitive props for animated objects. Rooms/furniture reports map each source object to the generated entity IDs.

### Routes, poses and actions

An actor requires `id` and `position`. Optional: `name`, `height` (default 1.75), `rotation`, `orientationMode`, `lookAtActorId`, `lookAtPoint`, `route`, `poses`, `actions`.

Routes are arrays of `{time,position,easing?}`. All times are absolute scene seconds, strictly increasing. If the first time is positive, a zero-time origin is inserted; if a zero-time point is supplied it must match the base position. Repeat a position at a later time to create a hold. Default route easing is linear. Actor route points can include `yaw`; prop points `rotation`; camera points `rotation`, `fov` and `focusDistance`.

Poses use `{time,preset,parameters?,easing?}`; `parameters` supports `seatHeight`, `intensity`, `mirror`. The compiler resolves the preset into actual joint rotations using the actor's height. `actions` use `{actionId,startTime,endTime,speed?,loop?,blendIn?,blendOut?}` with `natural_idle`, `natural_walk`, `natural_run`. Unknown actions and overlapping clips are rejected. Without explicit actions the existing node chooses locomotion from travel distance. Custom joint animation remains available in the scene file.

Camera fields include `position`, `rotation`, `fov`, `route`, `movementMode`, `aimMode`, `trackingActorId`, `trackingPoint`, `lookAtPoint`, `followOffset`, `followSpeed`. A route defaults to path movement; an actor target defaults to actor aim. `followOffset` is in the tracked actor's local space. For changing targets within a continuous shot, use explicit manual camera rotation keyframes; the current camera target field is static over its timeline.

If shots are omitted, the compiler creates a single shot covering the requested duration, including a final stationary hold. When shots are supplied, the final shot must cover the requested duration. Keep object IDs unchanged when revising a plan. Full `scene apply` replaces authored scene collections; use existing targeted commands when preserving unrelated manual changes.

## Checking movement and framing

Validation checks required settings and references, then samples the scene every 0.1 seconds by default. It flags possible collisions, overlapping actors and unusually fast movement. Each warning identifies the objects, times and locations to check. Exit codes are `0` for a clean check, `2` for warnings and `1` for an invalid scene.

Inspect frames around doorways, turns, pauses, interactions and cuts. Look for feet floating above the ground, objects crossing the camera and actors leaving the frame. Sampled checks can miss brief contact and can overestimate the space occupied by slopes or cylinders.

Adjust the plan, compile again and capture the affected frames. Once the movement looks right, render the full preview.
