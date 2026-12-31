# CompositionConditioning for ComfyUI

Move a subject off center with **Composition Conditioning Shift**. Add **Composition Conditioning Pad** to suggest light, shadow and scale with a few simple shapes. Both nodes work inside your existing sampling setup.

![Prompt alone, then a three-shape landscape sketch, then the same sketch with a target on the left third. Each row shows three seeds.](images/05-Ridge.png)

**Follow seed 42 down the middle.** A dark rectangle suggests shade, a pale circle suggests light and a green arc sets the ridge. The landscape changes, but the hiker stays on the right. Adding one ellipse on the Target layer moves the hiker to the left third. The prompt stays the same throughout.

*Krea 2 Turbo · sketch_strength 0.30 · when 0.30 · target_size 0.80*

[Install](#install) · [Quick setup](#add-to-an-existing-workflow) · [Examples](#examples) · [Pad tools](#composition-conditioning-pad) · [Shift settings](#composition-conditioning-shift) · [2D tilt](#2d-tilt) · [Troubleshooting](#troubleshooting)

## Why we built it

We built CompositionConditioning because we kept getting the same composition. We could change the subject, the lighting, even the entire landscape, and the person would still end up right in the middle of the frame.

A centered portrait can be powerful. Across a series of images, though, that same framing starts to feel repetitive. Sometimes we wanted to leave open space in front of a hiker so you could see where they were going. Other times we wanted a small figure near the edge of the frame so the mountains would feel enormous.

We tried asking for those choices in the prompt. The model could get the red coat, the afternoon light and the distant hills just right, yet “on the right third of the frame” might move the person only slightly, or have no visible effect. We wanted to keep the parts of the prompt that were working and **show the model where we wanted things to go**.

The rule of thirds gave us a simple starting point. Divide the frame into a 3 × 3 grid and move the subject onto one of the grid lines. But what if we also wanted to decide where the tree went, or how much sky to leave above it? That’s why we added the drawing pad.

## Add to an existing workflow

1. Find the **MODEL** cable going into **KSampler**. Insert **Composition Conditioning Shift** on that cable, after any LoRAs.
2. Connect the same **VAE** that feeds VAE Decode to Shift’s `vae` input. Leave the existing VAE Decode connection in place.
3. Choose `left third` or `right third` in Shift and generate. Keep your prompt, sampler settings and seed unchanged to compare the framing.

```text
Model → optional LoRAs → Composition Conditioning Shift → KSampler
```

**Want to pick the spot yourself?** Add **Composition Conditioning Pad**, connect `target` to `target`, turn on **Target** and draw a dot. To sketch the scene, connect `sketch` to `sketch` and turn Target off. Match the Pad’s aspect ratio to your image.

For automatic framing, Shift alone is enough. Without [person detection](#person-and-face-detection), Shift assumes the subject starts in the center.

## How much control should you expect?

**Treat each mark as a suggestion.** The nodes guide the image while the model is still generating it. A mark's center suggests where the person should go, its area suggests size, and a tilted ellipse can suggest a lean. The model keeps refining the scene after it receives those cues, so the final position, scale and angle can drift.

We saw this with two hikers. We tilted their targets 20° toward each other. In the finished image, both leaned in, but less than we asked. In another run with a single person, the model straightened the figure almost completely.

Pushing a setting further can introduce visible artifacts. A high `sketch_strength` can leave flat patches of color in a photograph. A large change in scale or a steep tilt can distort limbs. Moving a person late in sampling gives the model fewer steps to rebuild the background, so you may see a seam or a faint outline where the person used to be.

Our usual approach is to **keep the seed fixed and change one thing at a time**. Start with a small adjustment. If the layout looks right but the image starts to look painted, lower `sketch_strength`. If you see a ghost of the original figure, try an earlier `when`. We stop as soon as the composition works, even if the person lands a little off the cross.

## Examples

**Read down a column** to see what changes when you edit the Pad and keep the seed fixed. **Read across a row** to see the same input with seeds 7, 42 and 123. We kept the prompt fixed within each test and used Krea 2 Turbo at 1024 × 576. Click any sheet to enlarge it.

### A white rectangle for light

With **Target** off, draw a white rectangle on one side of the sketch. In this workshop, the model often turns the bright patch into a window or a pool of sunlight. Move the rectangle across the frame and watch the wall behind the bench.

![A white rectangle moves from left to right. In all three columns the patch of sunlight moves across the workshop wall.](images/01-Light.png)

### A dark strip for shadow

Keep the same room and try a dark strip along one edge. Look at the corners of the room and the contrast around the workbench. The gray reference in these tests is a filled sketch. A completely empty sketch skips this step.

![The workshop with a neutral gray reference, then a dark strip on opposite sides of the sketch across three seeds.](images/02-Shadow.png)

### One ellipse for subject size

Clear the sketch, turn **Target** on and draw a filled ellipse on the left third. Enlarge it around the same center. With person detection and `target_size` at 0.85, the hiker grew from roughly half the frame height to almost its full height. The red mark belongs to the target mask, so the prompt still determines the jacket color.

![Four progressively larger target ellipses and the resulting hikers. The mountains give way to a closer view of the person.](images/03-Size.png)

### When the light goes its own way

Try a single bright ellipse in a misty forest. In seed 123, a brighter patch on the left can coexist with sunlight coming from the right. The sketch can influence local brightness without moving the light source.

![A bright ellipse on either side of a forest sketch affects the mist and light differently across three seeds.](images/04-Forest.png)

## Choose a control

Start with **Shift** for automatic framing. Add **Pad** when you want to draw. A single dot can be enough to place a person. Use a filled circle to suggest size or a tilted ellipse to suggest a lean.

| I want to… | Use | First thing to try |
|---|---|---|
| Give a centered portrait more space on one side | Shift | Choose `left third` or `right third`. Leave the Pad empty. |
| Put a face near the upper third | Shift | Connect the VAE, enable detection and set `vertical` to `upper third`. |
| Place two people at different distances | Pad + Shift | Draw two separate filled marks of different sizes. Describe both people in the prompt. |
| Make a person lean | Pad + Shift | Rotate a tall target ellipse and enable `target_rotation`. Each ellipse can have a different tilt. |
| Set the horizon, colors and overall layout | Pad + Shift | Paint the background with Target off. Begin with a low `sketch_strength`. |

## Install

From your `ComfyUI/custom_nodes` directory, run the command below. You can also use **Code → Download ZIP** and extract the folder there.

```sh
git clone https://github.com/weaselww/CompositionConditioning.git
```

1. Place the repository in `ComfyUI/custom_nodes/CompositionConditioning`. Check that `__init__.py` and the `js` folder sit directly inside that directory.
2. Make sure PyTorch, NumPy, Pillow and SciPy are available in ComfyUI's Python environment.
3. Restart ComfyUI and refresh the browser. Search for **Composition Conditioning** in the node menu under **advanced/model**.

### Person and face detection

You can draw and generate from a sketch without YOLO. Accurate automatic framing, separate placement, resizing and 2D tilt use detection. Connect the same VAE you use for decoding to Shift.

If you already use Impact Subpack, check for both files first. Otherwise, install `ultralytics` in the Python environment that runs ComfyUI. For a Windows portable install, run this from the portable directory.

```powershell
.\python_embeded\python.exe -m pip install ultralytics
```

For a virtual environment, activate it and run `python -m pip install ultralytics`. Place both weights from [Bingsu/adetailer](https://huggingface.co/Bingsu/adetailer) at these paths relative to your ComfyUI installation.

```text
ComfyUI/models/ultralytics/segm/person_yolov8m-seg.pt
ComfyUI/models/ultralytics/bbox/face_yolov8m.pt
```

Restart after installing the weights. Shift caches the detector pair on first use, including a failed lookup. The person model supplies silhouettes. The face model supplies face locations. A face alone can guide framing. Rotating or resizing one person requires a silhouette.

## Composition Conditioning Pad

The Pad has a color sketch and a target mask. **Target** switches the active layer. A red button means you are editing marks. Turning Target off keeps the marks and switches back to the sketch. To remove marks, use **Clear layer** while Target is on.

### How the two layers work together

| Sketch layer | Target layer | What happens |
|---|---|---|
| Empty | Empty | Shift uses the horizontal and vertical settings. |
| Painted | Empty | Sampling starts from the sketch. The automatic framing controls are ignored. |
| Empty | One or more marks | Sampling starts as usual, then Shift tries to place detected people. |
| Painted | One or more marks | The sketch establishes the scene first. Shift then tries to place detected people. |

You can also connect an external IMAGE or MASK, including a mask from MaskEditor. The target uses mask intensity. A white region counts as a mark and black is empty. The sketch should have the same proportions as the output.

### Drawing tools

| Control | How it works |
|---|---|
| **Paint** | Drag for a freehand stroke or click for a dot. The brush has round ends. |
| **Size** | Changes the width of Paint and Line from 4 to 200 Pad pixels. It starts at 40. |
| **Line** | Drag between endpoints. Hold Shift to snap to multiples of 45°. |
| **Rectangle** | Drag between opposite corners for a filled rectangle. Hold Shift for a square. |
| **Circle** | Start at the center and drag to the radius. A circle makes a useful position and size target without a preferred tilt. |
| **Ellipse** | Drag diagonally from the center. Horizontal and vertical travel set the two radii. Hold Shift for a circle. A tall ellipse is the easiest tilt control. |
| **Fill** | Click a connected color region in the sketch. With Target on, that same region becomes a target. Clicking an empty background can fill the entire connected background. |
| **Color** | Choose a swatch, open the custom color picker or Alt+click on the Pad to sample a color. The palette is hidden in Target mode. |
| **Opacity** | Sets sketch opacity from 0 to 100%. Scroll over the sketch or slider for 5% steps. Hold Shift for 1% steps. Use Move to adjust an existing shape. |
| **Linear gradient** | Drag from solid color to transparent. Shift snaps the direction to multiples of 45°. |
| **Radial gradient** | Drag from the solid center to the transparent outer edge. Drag farther for a wider transition. |
| **Canvas / Area** | Canvas applies a gradient across the sketch. Area follows the connected sketch color under the starting point. Shading that closely matches a shape stays attached when that shape moves, rotates or is deleted. Gradients are available on the sketch layer. |

### Editing and navigation

| Control | How it works |
|---|---|
| **Move** | Drag a mark or a sketch shape. Hold Shift to lock the dominant axis. Scroll over a sketch shape to change its opacity. |
| **Rotate** | Grab away from the center and drag around the pivot. Near the pivot, drag horizontally for fine adjustment. Shift snaps in 15° steps. The number reports the current drag. |
| **Set pivot** | Click this button, then click a pivot on the Pad. Ctrl+click or Cmd+click with Rotate active is the shortcut. A pivot outside the shape also changes its position as it rotates. |
| **Center** | Restores rotation around each shape's own center. |
| **Delete shape** | Click the item to remove it. Attached Area shading is removed with it. |
| **Right-click** | Erases with a drawing tool. With Move or Rotate, right-click removes the selected shape. |
| **Undo** | Restores the previous drawing, including both layers. The Pad keeps up to 50 actions in the current session. |
| **Mirror** | Flips the sketch and all targets horizontally together. This reverses an ellipse's lean. |
| **Clear layer** | Clears only the active layer. Check the Target button first. |
| **Thirds grid** | Shows composition guides on the Pad. Grid lines and target crosses stay out of the generated image. |
| **Aspect ratio** | Choose 1:1, 3:2, 2:3, 4:3, 3:4, 16:9 or 9:16. Changing proportions stretches existing content. Set this before drawing where possible. |
| **Drop or paste** | Drop or paste an image onto the Pad to replace the sketch. The Pad chooses the closest available aspect ratio and crops to cover the canvas. Existing targets remain. |
| **? and tooltips** | Hover over an icon for its function and shortcuts. |

### What gets saved

The workflow embeds the drawing and any imported sketch. Review the sketch before sharing a workflow. The long side of the Pad is 512 pixels. The VAE receives a resized sketch, with neutral gray behind transparent areas. An empty sketch sends no image. Connect it to an optional sketch input, or draw something before using Preview Image directly.

The latest 24 sketch strokes remain individually editable. Older strokes merge into a background. Moving a region from an imported image or flattened drawing estimates the area behind it from neighboring colors. Undo if the fill looks wrong.

The Pad retains up to one additional canvas width or height beyond each edge for targets. Drag a partially clipped mark back inside to recover it. Use Undo if it has moved completely out of reach. Shift reads only the visible area. Previously saved workflows can recover only pixels they contain.

## Composition Conditioning Shift

Shift clones the incoming model and attaches a sampler wrapper. Its output is a MODEL. Text conditioning continues along the normal path. Use Shift after LoRAs and before KSampler, or before the guider in a custom sampling workflow that uses the same sampler interface.

### Inputs

| Input | Default | Effect |
|---|---|---|
| `model` | Required | Diffusion model to use for this sampling path. |
| `horizontal` | `nearest third` | Horizontal destination in automatic mode. See the options below. |
| `vertical` | `none` | Vertical face placement in automatic mode. |
| `when` | 0.30 | Point in the model's noise schedule for detection and placement, from 0.01 to 0.90. Lower values leave more time to redraw the scene. Later values can preserve more tilt but leave seams. |
| `vae` | Disconnected | Decodes a preview for detection and encodes a sketch. A nonempty sketch requires a VAE. |
| `target` | Empty | MASK with a separate mark per person. Overrides both automatic destinations. |
| `sketch` | Empty | IMAGE from Pad or another source. Establishes color and layout at the start of sampling. |
| `sketch_strength` | 0.30 | How far into the noise schedule to start from the encoded sketch, from 0 to 0.95. Higher values preserve more of the drawing. At 0, a connected sketch bypasses the wrapper, including placement. Disconnect the sketch to use targets alone. |
| `target_size` | 0.65 | How much the painted area influences the detected person's size. At 0, retain the original scale. At 1, follow area as closely as the scale limits allow. |
| `target_rotation` | Off | Align each eligible person to the long axis of its mark. Independent of `target_size`. Existing workflows keep their previous behavior. |

**Horizontal options** — `nearest third` chooses the closer vertical grid line. A subject very near the center uses the seed to break the tie. `random` uses the seed regardless of position. `left third` and `right third` force a side. `none` keeps the horizontal position.

**Vertical options** — `upper third` and `lower third` use the center of the face. If a body is detected without a face, automatic vertical framing leaves its height alone. `none` leaves height unchanged. With no measurement at all, enabled automatic axes assume a centered subject.

### What happens during sampling

1. **Sketch initialization.** With a sketch and full starting noise, Shift resizes the sketch, adds a little seed-dependent grain and encodes it with the VAE. The sampler uses the remaining noise range with the original number of steps. A sketch without a target finishes along this path.
2. **Preview.** When placement is active, Shift pauses at the first usable step that crosses `when`. With a sketch and targets it waits at least roughly a quarter of the steps, so the first painted shapes have time to become recognizable.
3. **Detection.** Shift decodes the first preview and looks for people and faces. In automatic mode it gives larger subjects more weight. A group of similarly sized people can move together.
4. **Placement.** For local placement, Shift pairs people and marks to minimize total travel. It transforms each segmented person, fills the vacated region from nearby background and gives changed pixels fresh noise. A whole-frame shift moves the background too, extends the exposed edge and lets the remaining steps refine it.
5. **Finish.** The model can adjust proportions, posture and appearance. When a whole-frame correction would be zero, Shift restarts sampling without splitting it. The early steps run twice in this case.

### Place and size multiple people

Write a prompt that describes everyone. For example, try “Two hikers standing apart in a meadow, a woman in a red raincoat on the left and a man in a yellow jacket on the right.” Draw a small filled mark for the distant hiker and a larger one for the nearer hiker.

- A white cross marks each visible target's weighted center. The count reports marks in the Pad. Check the console for how many people Shift actually placed.
- Leave a gap between marks. Touching regions can merge. Tiny eraser remnants are filtered out.
- The painted area sets the scale cue. A thin outline and a filled ellipse of the same width give different results. The local scale multiplier is limited to 0.4–1.4 per placement.
- If the counts differ, the largest detected people and largest marks take priority. Extra marks cannot create missing people. Matching uses position, so names and clothing do not bind a person to a particular mark.
- A cropped edge stays attached to the frame. A close-up cut on several sides can trigger whole-frame placement instead. Whole-frame shifts are limited to about one third of each dimension.

## 2D tilt

1. Connect the VAE and the Pad's target to Shift. Use a full-body prompt and leave room around the figure.
2. Enable **Target** in the Pad. Select **Ellipse** and draw a tall, narrow filled ellipse.
3. Select **Rotate**, click **Center** if a custom pivot is active, then drag near the top of the ellipse. Try a 15° tilt first. Hold Shift to snap.
4. Enable **target_rotation** in Shift. Generate with a fixed seed. Turn it off and run again for a comparison.

Shift measures the long axes of the visible target and the detected silhouette. It rotates the segmented latent around the person's center as part of the same operation that moves and scales it. The angle uses image pixels, so a widescreen frame preserves the intended lean. Keep Pad and output proportions matched.

An axis has two equivalent ends. Shift takes the shorter turn, up to 90° in either direction. A 180° rotation of an ellipse therefore gives the same axis. Round marks, nearly round detections and people touching the edge of the source frame skip tilt. An upright ellipse can straighten an already leaning person. A circle lets you keep the person's existing lean.

In our two-hiker test, the two target axes leaned inward by 20°. The sampling preview required corrections of about +20.5° and −16.7°. The model softened the effect while finishing. The console reports the intermediate rotation. The finished pose can differ.

## Starting settings

| Workflow | Sampling | Shift |
|---|---|---|
| Krea 2 Turbo, painted scene | 1344 × 768, Euler, simple, 8 steps, CFG 1, denoise 1 | `when` 0.30, `sketch_strength` 0.30 |
| Krea 2 Turbo, 2D tilt | 1024 × 576, Euler, simple, 8 steps, CFG 1, seed 7 | `when` 0.30, `target_size` 0.65, `target_rotation` on |
| MOSS SFT, painted scene | ER SDE, 25 steps, CFG 2.5 | `when` 0.30, `sketch_strength` 0.10. Values of 0.15 and 0.30 looked flat in the original sketch tests. |

## Troubleshooting

| Symptom | Check or change |
|---|---|
| The target count is wrong | Turn Target on. Separate touching marks with the eraser. Use filled shapes and check for stray pixels. |
| Two marks move the entire scene | Check the console for a missing detector. Confirm both YOLO filenames and the VAE connection. Face-only detection uses the largest mark for framing. |
| The person stays upright | Confirm `target_rotation` is on, use an elongated mark, avoid cropped people and check the reported rotation. Try a slightly later `when` or a prompt compatible with a leaning pose. |
| The tilt changes the wrong figure | Move each mark closer to its intended person. Check that the model generated both people before placement. |
| The background moves | Automatic framing and a single position-only target can shift the full frame. Use a sketch to set the scene and a detected silhouette for local placement. |
| A person or edge is duplicated | Leave more room around the original subject, reduce the displacement or move `when` earlier to give the model more time to repair the area. |
| The image looks flat or painted | Lower `sketch_strength` in small steps. Disconnect `sketch` to compare placement using only the targets. |
| No person is found | With a sketch, the composition stays in place. Without a sketch, Shift assumes a centered subject and uses the largest target or the automatic destination. Animals and objects have no dedicated detector. |
| Shift seems inactive | Inpainting with a noise mask, packed audio/video latents and schedules that already passed the requested step bypass placement. Sketch initialization requires full starting noise. Check that the sampler uses the patched MODEL. |
| Several batch images receive the same correction | Detection and matching use the first preview. The same transform is applied across the batch. Queue separate jobs for independent placement. |

### Checks

Run the following command from a Windows portable install to exercise the sampling, placement and tilt checks without model weights. A successful run prints `ok`.

```powershell
.\python_embeded\python.exe ComfyUI\custom_nodes\CompositionConditioning\check.py
```

For the Pad browser check, run `python -m http.server 8765 --bind 127.0.0.1` from the repository directory. Open [check-pad.html](http://127.0.0.1:8765/check-pad.html) and look for `ok`. Stop the local server with Ctrl+C.

We tested 2D tilt on still images with Krea 2 Turbo. MOSS settings above refer to sketch tests. Video behavior has not been verified.
