# Render the same frame on every path

A stop must look the same whether the stage walks forward, jumps directly, rewinds, remounts or captures it with the same inputs. Clear prior drawings and recompute from current values. Avoid accumulating items, remembering maximum progress or relying on layout measured at an earlier stop.

## Read the seven inputs

| Input | How to use it |
| --- | --- |
| `props` | Treat the object as immutable. Guard field types and render empty content for missing or malformed values. |
| `canvas` | Read immutable `width` and `height` in logical pixels. The stage scales 1280 × 720 or 1280 × 800 to the display. |
| `progress` | Use 0 through 1 for story changes, such as reveals, camera position and fill levels. |
| `time` | Seconds of scene time for ambient motion. It can advance during dwell and jump backward on seek. |
| `seed` | Unsigned 32-bit integer for repeatable randomness. |
| `mode` | `present`, `edit` or `capture`. Signal media failure according to mode. |
| `phase` | Stage role. Continue drawing even when leaving or hidden. |

Mark only elements driven entirely by progress with `data-progress-part="<name>"`. These must match the reference frame after forward playback. Leave static titles and ambient effects unmarked.

- `active` covers dwell and movement in the segment.
- `entering` and `leaving` overlap during transitions except cuts. The stage controls opacity. The outgoing scene ignores interaction and draws its last stop at the later of reference time and the last rendered time.
- `idle` preloads the previous segment at its final stop and the next at arrival. Keep hidden scenes silent and avoid automatic navigation. They still participate in readiness.

## Choose a renderer

In Svelte 5, read the needed inputs from `$props()` with the kit's `SceneInput` type. Use `$derived` for values computed from inputs. For example, read the title with `typeof props.title === 'string' ? props.title : ''`. Use the bundled hello scene for a complete component.

For canvas or WebGL, export a named `mount` in `mount.ts`. Draw immediately, redraw on `update` and remove everything created on `destroy`. Keep per-frame work small.

```ts
import type { Mount, SceneInput } from '@presentation-hub/scene-kit';

type Props = { title?: string };

export const mount: Mount<Props> = (target, input) => {
	const canvas = target.ownerDocument.createElement('canvas');
	target.append(canvas);

	// Redraw from the current input on every update.
	const draw = (current: SceneInput<Props>): void => {
		canvas.width = current.canvas.width;
		canvas.height = current.canvas.height;
		const ctx = canvas.getContext('2d');
		if (ctx === null) return;
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		ctx.fillRect(0, 0, canvas.width * current.progress, canvas.height);
	};

	draw(input);
	return {
		update: draw,
		destroy() {
			canvas.remove();
		}
	};
};
```

Allocate a separate canvas, renderer and context per mount. Neighboring segments can use the same scene simultaneously. Delete WebGL buffers, programs and textures in `destroy()`. The engine releases canvas contexts after unmount and can only find canvases under `target` outside shadow DOM.

The engine owns the mount target's shadow root for page numbers and sources. If necessary attach a shadow root to a child you own. Keep `slot` off top-level scene elements so the page frame cannot hide them.

## Morph anchors

A scene can declare names in `anchors`. Mark one DOM element per name with `data-anchor`, or implement `collectAnchor(name)` on the object returned by `mount`.

```ts
import type { MountedScene, SceneAnchor } from '@presentation-hub/scene-kit';
```

## Drive motion from the stage

Use `progress` for entrances and all narrative state. CSS `transition` suits hover or press feedback. For ambient effects use `time` or ordinary `@keyframes`. On a reference seek the engine finishes CSS transitions, pauses animations and sets their clocks to the stop's reference time. Forward playback resumes animations the engine paused and lets them run through dwell. An author-paused animation stays paused but still gets its time set. Avoid negative-delay tricks for mapping progress to animations.

Finite animations keep their normal fill behavior. A completed effect can rewind on an earlier seek. The engine leaves canceled effects canceled. Use one-shot decoration on elements present from the start. Element creation time is unreliable for revealing content.

Recreate the generator on each redraw, or derive a stable set of positions once per input seed and canvas. Each call returns a value in `[0, 1)`.

```ts
import { ease, seededRandom } from '@presentation-hub/scene-kit';

export function dots(seed: number, width: number, height: number) {
    const random = seededRandom(seed);
    return Array.from({ length: 20 }, () => ({ x: random() * width, y: random() * height }));
}

export const enter = (progress: number) => ease('ease-out', progress * 2);
```

`ease` accepts `linear`, `ease`, `ease-in`, `ease-out` and `ease-in-out`. It clamps inputs including infinities to 0–1, preserves NaN and throws for unknown names. To await a frame use the kit's `nextFrame()`, which also resolves in hidden documents.

## Fix forbidden-api errors

Remove timers (`setTimeout`, `setInterval`), `requestAnimationFrame`, `Date.now`, `performance.now`, `Math.random`, `Date()` and current-time `new Date()`. A fixed date like `new Date(0)` is valid. Replace `svelte/motion`, `svelte/transition`, `svelte/animate` and directives `transition:`, `in:`, `out:` and `animate:` with stage-driven values.

The checks include aliases, destructuring and access through `window`, `globalThis` or `self`. Avoid `eval`, `Function` constructors, computed global or built-in member names and indirect lookups through `Reflect.get`. Select among explicitly named functions in your own object. Avoid `import.meta.url`, workers and nonliteral dynamic module names.
