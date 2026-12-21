# Capture a stop or deliver a deck

## Preview a theme or capture an exact frame

Open `/decks/<id>/capture?theme=brand--dark`. For a workspace prefix the path with `/w/<worktree>`. Omit the query to use the deck theme. Capture opens the first stop at scale 1 and ignores hash navigation, keyboard input and auto advance.

Use one available, valid theme from that workspace's build. Presentation can fall back to `default`. Capture rejects an unavailable or invalid theme, an empty value or repeated parameters with 400. Missing decks (404) and missing generations (503) take precedence. A rejected deck can still return an error screen after the explicit theme check. Responses use `no-store`.

In the console, wait on the initial frame and every seek. For the second stop use the following sequence.

```js
await window.__deck.ready();
const count = window.__deck.stops();
if (count < 2) throw new Error('The deck has no second stop');
await window.__deck.seek(1);
await window.__deck.ready();
```

Capture only after readiness resolves. Use integers from zero through `count - 1` to avoid `seek-out-of-range`.

## Get a PNG

Request `/decks/<id>/thumbnails/1?theme=brand--dark` for stop two. The same workspace prefix applies. List cards show only stop zero. The hub stores PNGs in its cache and rechecks inputs. Changing notes alone usually reuses the image.

| HTTP status | What to check |
| --- | --- |
| 400 | Index syntax or theme |
| 404 | Missing deck or stop |
| 409 | Changed generation or inputs. Refresh and retry. |
| 422 | Unusable deck or failed media preflight for current-version props |
| 503 | Missing generation, capture or cache failure. For a suspended workspace with both `generation` and `revision` in the URL, remove `revision` to reopen it. |

The initial and target frames both wait for neighboring segments. A version mismatch in that set bypasses the image cache because migration can change media. Removed assets can be absent if unused elsewhere. Missing newly introduced media can cause 503, and a file that changes after delivery to the browser can cause 409.

## Export a PDF

Run `./.hub/pdf kickoff` at the content worktree root. This builds the current files, including uncommitted changes, without a running server. The default output is `exports/kickoff.pdf` in the hub cache. Use `./.hub/pdf kickoff --out talk.pdf` for a path relative to the worktree.

The default Chromium export keeps text selectable. Each stop produces one reference-frame page including theme, frame, fonts and video at its reference time. The player prefers the local playback derivative when available. One logical pixel maps to 0.75 pt. Use `--engine webkit` for image-only comparison.

A failed build, rejected deck or unready stop exits with code 1 and leaves any previous PDF intact. Verify the final output line and exit status before sharing. The command counts stops and pages from one. Check reported segment IDs even when the visible slide is fine. Preloading can expose the following segment's failure as early as the first stop of the current one.

- `ready-timeout` identifies pending segments, fonts or frames. Check the 15-second readiness or image wait and the 60-second limit for preparing and capturing a stop.
- `ready-failed` can identify a rejected media load. A 404 on `/media/<hash>` means missing local bytes. For a decode error without 404, check browser support and the file. Run `./.hub/check` to locate missing media.

## Bake an offline presentation

**Review all segment and beat notes before sharing.** Both HTML and ZIP include them, even when nobody opens presenter view. Prepare a separate copy with private notes removed when needed. Visible citations also remain.

1. Build the hub with `pnpm build` and link the content with `pnpm content:link <content>`. Run `./.hub/check` in the content checkout. Check the actual deck too. Bake requires a nonempty deck, all scenes, exact current versions and props, valid scene CSS and selected theme, and matching media bytes and digests. It includes theme CSS, tokens and fonts and ignores `theme.json`.
2. From the content worktree root run `./.hub/bake kickoff` for inline HTML or `./.hub/bake kickoff --mode folder --out ../exports/kickoff.zip` for a ZIP. This command uses the current worktree and accepts no `--content`. Run one bake at a time per cache.
3. From a hub checkout instead, use `pnpm bake kickoff --content <content> --out ../exports/kickoff.html`. Without `--content`, `pnpm bake demo` reads `examples/content/`.
4. Check the reported path, size and exit code. Success is 0, failure 1 and usage error 2. A stale file can survive failure. Open the newly built file offline. Fully extract ZIPs and keep `media/` beside `index.html`. Test important stops, videos and P for presenter view.

Default outputs are `exports/<id>.html` and `exports/<id>.zip` inside the cache. Resolve relative paths from the command directory. Use writable destinations outside hub source, content source and media storage, including after following links. Inside the cache only `exports/` is allowed, with no linked root or links escaping it.

Inline mode warns above 50 MiB of selected media counted once per digest and continues. Use folder mode for large files. HTML exceeding the Node string length limit fails.
