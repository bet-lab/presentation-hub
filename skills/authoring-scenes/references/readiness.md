# Load media and signal readiness

## Bring assets into the checkout

In a managed experiment use `hub media add cover.png`, which saves pending edits with the media metadata. To move to another device, run `hub share` and then `hub sync` and `hub shared` on the receiving hub before opening the shared experiment.

In a manually linked worktree run `./.hub/media-add <files...>` at the root of a non-main content worktree. Use PNG, JPEG, WebP, AVIF, GIF, SVG or a decodable video track in MP4, WebM or MOV. Videos require `ffmpeg`. The importer identifies bytes and rejects audio-only files.

Put the original `media:<64 lowercase hex digits>` from the first tab-separated field into `preview.json` or deck props. Keep all reported `media/meta/` and `media/derived/` files together with the referencing file when committing. Record the original filenames in the commit message because the metadata omits them.

The device store supplies bytes to every worktree. For a manually linked worktree on another device, reimport the identical original and retain any additional generated metadata.

In a mounted component or `mount`, call `mediaUrl(ref)`. The resolver is unavailable at module initialization. Use the opaque result directly for an image, muted video or texture. Avoid fetching it or parsing a hash. It may resolve to a local H.264 playback file or a smaller equivalent WebP or AVIF image. For pixel reads or WebGL textures declare `media({ label: 'Photo', pixels: true })`. If any use reads pixels, every use of that image gets the original. Even offline ZIPs embed that media in HTML for local pixel access.

Import small scene assets with `import url from './icon.svg'`. URL types cover SVG, PNG, JPG, JPEG, GIF, WebP, AVIF, WOFF, WOFF2, TTF and OTF. Themes own font loading. Route video through `mediaUrl`. Keep network requests out of offline playback.

## Register work before returning

Call `useHold()` once in the Svelte component script. Register a promise during mounting or an input update, including a synchronous `$effect`. Register the whole chain up front. Registering from an event handler or a later promise callback fails the next update. For an imperative mount, return an initial `ready` promise and return promises from asynchronous `update` calls. A synchronous return signals immediate readiness.

Wait until decoding, seeking, drawing or texture upload actually completes. Settle every registered promise even as new inputs arrive. The stage waits for all work still pending at arrival, including work started in transit and in hidden neighbors. Dwell frames add no further work to that move. A later update that abandons an earlier promise can stall the stop. Seek video only when its clock has drifted substantially. Avoid writing `currentTime` every frame.

If the destination rejects its initial `ready` promise after a cut or rapid advances, the last visible scene can return with its input intact. A readiness timeout leaves the destination in place. Check the failing segment ID from `window.__deck.ready()` before diagnosing the scene on screen.

Wrap a media operation with `mediaReady(promise, mode)`. Success resolves to `true`. A failed decode in `present` or `edit` resolves to `false`. Draw a text-free fallback with `data-media-unread` and await `tick()` before finishing. The presenter window reports a blank when the marked box is visible and overlaps the current stage. It also detects failed `img` and `video` elements left in place. Remove it when the media loads. Leave it off intentionally empty slots and mark boxes awaiting their entrance with `hidden`. In `capture` failure rejects with the underlying cause, preventing an empty export.

```svelte
<script lang="ts">
  import { tick } from 'svelte';
  import { mediaReady, mediaUrl, useHold, type SceneInput } from '@presentation-hub/scene-kit';

  let { props, mode }: SceneInput = $props();
  const hold = useHold();
  let image: HTMLImageElement | null = $state(null);
  // Show a fallback for the failed URL.
  let unread = $state('');
  const photo = $derived(typeof props.photo === 'string' ? mediaUrl(props.photo) : '');

  $effect(() => {
    if (image === null || photo === '') return;
    const from = photo;
    hold(
      mediaReady(image.decode(), mode).then(async (read) => {
        if (read) return;
        unread = from;
        // Wait for the fallback to render.
        await tick();
      })
    );
  });
</script>

{#if photo && unread === photo}
  <div data-media-unread class="unread" style="width: 640px; height: 360px"></div>
{:else if photo}
  <img bind:this={image} src={photo} alt="" width="640" height="360" />
{/if}
```

## Prepare conditional media and video

Declare even initially hidden media in `media` fields, including nested lists and variants. The stage preloads decoded images and first muted video frames in neighboring segments. Elements sharing a source can seek to different times. Resolve `mediaUrl` again on remount because the last user of an embedded video may have released its URL.

- Use `preload="auto"` and avoid unnecessary `autoplay` and `load()` calls. A shared Blob URL can differ from the original `currentSrc`. Reassigning the URL can cancel an in-flight seek. Keep `idle` scenes paused. Handle `AbortError` from an interrupted `play()` at the call site and pass genuine load or seek failures through `mediaReady`.
- Create a detached canvas source with `root.ownerDocument.createElement('video')` during synchronous mount so the stage can share the load. If created later, attach it to the scene and obtain its URL then. WebKit can give a transparent frame immediately after `loadeddata`. Confirm the frame with `requestVideoFrameCallback` before drawing.
- Use `const clip = followClip(video, src)` from the kit. Register `clip.read` for the first frame and `clip.follow(time, canFlow)` for later playback or seeks. Register any pending draw for each update that needs it, even if only progress changed. Call `clip.stop()` during teardown.
- For a newly visible video in presentation or edit mode, keep it covered and pass `reveal` as the third argument to `follow` on each update until the frame is ready. Only the latest callback runs. Omit it after reveal. Hide again with `clip.follow(0, false)` to cancel the reveal and return to the first frame.

For capture, `free-layout` keeps images attached while awaiting `decode()` and reveals text and images together. It seeks visible videos and copies the requested frame to canvas for consistent PNG and PDF output. Create that canvas context with `{ willReadFrequently: true }`: WebKit's default canvas can draw the same frame with channel values one level apart, which fails the bake comparison. If a `<video>` itself is captured, do not give it a CSS background. WebKit sometimes skips that background, so edge pixels can differ between the hub and the baked files. Paint the color on a separate box under the video, as `pan-board` does. Failed media rejects capture readiness.

## Rest on stills and move with a clip

Use this for a camera move between two pictures, such as from a whole site to one building. The audience looks longest at a stop, so show a sharp still there and play the clip only on the way. Copy the bundled `examples/scenes/still-move/` folder into `scenes/`, then replace the three media references in its `preview.json` with your own imports.

- Match the first and last frames of the clip to the stills in content, crop and aspect ratio. Compare both pairs before using them, because a generated clip can drift from the pictures it was given. The clip can have a lower resolution than the stills.
- Mark the clip's transfer function as sRGB before importing it, with the command below. Chrome and WebKit on macOS draw a clip marked BT.709, or not marked at all, lighter than a still with the same values. In one test gray 161 showed as 172, so the whole picture changed brightness at both ends of the move. Frames extracted from the file match the still, so judge the colors on the presentation screen.
- Give the move one beat with `"at": 1`, `"ease": "linear"` and `"dur"` equal to the length of the clip in milliseconds. Set `beatDur` in `scene.ts` to the same length and put any easing into the clip itself. An eased beat drifts away from the clip, which then has to seek while it plays. If the clip ends before the beat does, its last frame stays until the still covers it.
- Put several moves in a row into one scene that takes a list of stills and clips, with one beat per move. A second segment would open on its own arrival and repeat the last picture.
- Keep the clip hidden while a still covers it, as the example does. A frame left underneath tints the edge pixels of the still.
- Moving back cuts straight to the first still. If the clip has not loaded yet or cannot be read during a talk, the first still stays until the last one covers it. In capture the unread clip rejects readiness, so `hub check` reports it.

This rewrites the mark of an H.264 clip without encoding it again. An MP4 file holds the mark in the video stream and in the container, so the command sets both. In the same test Chrome followed the stream and WebKit the container. The command assumes the BT.709 color matrix, which HD tools normally write. The playback file made on import keeps the mark.

```sh
ffmpeg -i move.mp4 -c copy -color_primaries bt709 -color_trc iec61966-2-1 -colorspace bt709 -bsf:v h264_metadata=colour_primaries=1:transfer_characteristics=13:matrix_coefficients=1 move-srgb.mp4
ffprobe -v error -select_streams v -show_entries stream=color_transfer -of csv=p=0 move-srgb.mp4
```

The second command prints `iec61966-2-1` once the clip is marked.

## Diagnose stalled capture

Open `/decks/<id>/capture` and call `await window.__deck.ready()`. Inspect current, previous and next segment IDs. A hidden segment can fail the PDF page currently being captured.

- The stage allows 15 seconds to load code and styles. A load timeout prevents that segment from rendering.
- After rendering there is a separate 15-second readiness limit. `ready-timeout` leaves the drawn frame in place and reports unfinished segments or the font or frame wait. Keep open streams and user input outside readiness.
- An unhandled rejection during the move removes the rejecting segment and produces `ready-failed` with its position, segment ID and scene ID. A neighbor's rejection leaves the current frame visible. Other rejecting segments can still be removed after a failure. A late rejection after success or timeout is logged only.
- A newer render superseding the same input can make an earlier late rejection irrelevant. A seek to the same stop can still wait on pending work. Always let the original promise settle.
