# Capture a stop or deliver a deck

## Preview a theme or capture an exact frame

Open `/decks/<id>/capture?theme=brand--dark`. For a workspace prefix the path with `/w/<worktree>`. Omit the query to use the deck theme. With `theme` in the address, even the deck's own, the hub leaves out the deck's `type` so that themes can be compared. Omit the query to see the deck as it is presented. Capture opens the first stop at scale 1 and ignores hash navigation, keyboard input and auto advance.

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

## Compare themes on the same deck

To build new candidates from a reference set, follow `presentation-hub-absorbing-themes`. At `/w/<name>/themes` in a workspace, choose a deck and a stop and view two candidates side by side. That choice lives only in the address. After landing, open the same stop at `/themes` in live and copy `theme:<id>` for each candidate.

The base path is a content deck, `/decks/<deck-id>`, or the hub's built-in specimen, `/themes/specimen`. For a workspace, prefix it with `/w/<name>`. The specimen has eleven segments and fourteen stops made from default scenes. It adds no deck to the content folder. `/decks/specimen` means only a content deck of that name.

1. Append `/stops` to the base path and read `title`, `canvas`, `stops`, `generation` and `input`. `stops` is a count.
2. Append `?theme=<theme-id>&generation=<generation>&comparison=<input>` to `/capture` or `/thumbnails/<number>`, using the values you received. To switch candidates, change only `theme`. The specimen's default height is 720. To view it at 1280 × 800, add `height=800` to all three addresses. Its text is Korean unless you add `lang=en`; the stops and the comparison value are the same in both languages.
3. A 409 means the deck or the generation changed. Discard the earlier pictures and start again from `/stops`. Without `generation` and `comparison`, each request reads the current version.

To see how a past version of a content deck looks with today's scenes and theme, add `at=<commit>` to all three addresses. Take the full commit name from `/api/decks/<id>/history`, or `/api/w/<name>/decks/<id>/history` in a workspace. In a checkout, `hub deck history <id> --json` prints the same list from its own `HEAD`. `/stops` lists in `dropped` the ids of segments that today's scenes cannot read. Stop numbers count the segments that remain.

A segment's `source` is the citation shown in the presentation and in exported files. The evidence and judgments behind a theme stay in `theme.json`. A theme chosen on the specimen does not affect a deck's presentation, bake or PDF. Check the content deck's `theme` before exporting.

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

## Choose the export format

**Export HTML unless the person names another format.** This holds for every request to export, download or hand over a deck. Make a PDF or a ZIP only when the person asks for one, for example for printing or for a deck with many large videos.

- The person can download the file from the deck list (`내보내기…`), for a live deck or an experiment. The dialog opens on HTML each time. `다른 형식으로 받기` offers PDF and ZIP.
- To make the file of an experiment yourself, [bake the HTML](#bake-an-offline-presentation) with a command. From a hub checkout, `pnpm bake kickoff --content <experiment folder> --out ../exports/kickoff.html` also reads a managed experiment.

## Export a PDF

In a managed experiment, run `hub pdf kickoff --out talk.pdf` to export the current files.

In a manually linked worktree, run `./.hub/pdf kickoff` at the content worktree root. This builds the current files, including uncommitted changes, without a running server. The default output is `exports/kickoff.pdf` in the hub cache. Use `./.hub/pdf kickoff --out talk.pdf` for a path relative to the worktree.

The default Chromium export keeps text selectable. Each stop produces one reference-frame page including theme, frame, fonts and video at its reference time. The player prefers the local playback derivative when available. Add `--pages slide` to match the dialog’s default PDF option, one page per slide showing its last stop. The dialog also offers `유인물 PDF` for several slides per sheet. One logical pixel maps to 0.75 pt. Use `--engine webkit` for image-only comparison.

For a speaker copy only, run `hub pdf kickoff --pages script` or `./.hub/pdf kickoff --pages script`. The default file is `exports/kickoff-script.pdf` in the hub cache. Use `--paper A4` (default) or `--paper Letter`, and `--notes all` (default) or `--notes noted` to omit slides without segment or beat notes. The dialog’s `대본 PDF` also respects the selected run and slide range. The script includes searchable notes beside the final slide images. It numbers beats from scene 2 because arrival is scene 1. Keep this file separate from audience copies.

A failed build, rejected deck or unready stop exits with code 1 and leaves any previous PDF intact. Verify the final output line and exit status before sharing. The command counts stops and pages from one. Check reported segment IDs even when the visible slide is fine. Even media that first appears at a later beat is preloaded. A broken file in segment K can fail every stop in segments K−1, K and K+1. This also affects thumbnails and automatic bake checks.

- `ready-timeout` identifies pending segments, fonts or frames. Check the 15-second readiness or image wait and the 60-second limit for preparing and capturing a stop.
- `ready-failed` can identify a rejected media load. A 404 on `/media/<hash>` means missing local bytes. For a decode error without 404, check browser support and the file. Run `./.hub/check` to locate missing media.

## Bake an offline presentation

**Decide whether the notes may leave before sharing.** Both HTML and ZIP include all segment and beat notes, even when nobody opens presenter view. Add `--no-notes` to leave them out; the deck file keeps them, and presenter view in that file shows none. In the hub, clear `발표자 노트 포함` for HTML or ZIP in the deck list's export dialog (`내보내기…`), or use `발표자 노트 빼고 내려받기` on a final. Visible citations remain either way.

For these standalone commands, use a manually linked worktree. Keep managed experiment links under hub control.

1. Build the hub with `pnpm build` and link the content with `pnpm content:link <content>`. Run `./.hub/check` in the content checkout. Check the actual deck too. Bake requires a nonempty deck, all scenes, exact current versions and props, valid scene CSS and selected theme, and matching media bytes and digests. It includes theme CSS, tokens and fonts and ignores `theme.json`.
2. From the content worktree root run `./.hub/bake kickoff` for inline HTML or `./.hub/bake kickoff --mode folder --out ../exports/kickoff.zip` for a ZIP. Both take `--no-notes`. This command uses the current worktree and accepts no `--content`. Run one bake at a time per cache.
3. From a hub checkout instead, use `pnpm bake kickoff --content <content> --out ../exports/kickoff.html`. Without `--content`, `pnpm bake demo` reads `examples/content/`.
4. Check the reported path, size and exit code. Success is 0, failure 1 and usage error 2. A stale file can survive failure. Open the newly built file offline. Fully extract ZIPs and keep `media/` beside `index.html`. Test important stops, videos and P for presenter view. Baked files contain no stop pictures, so the all-stops view (O) lists numbers and the first line of each stop's notes.

Default outputs are `exports/<id>.html` and `exports/<id>.zip` inside the cache. Resolve relative paths from the command directory. Setting `HUB_CACHE_DIR=../cache` selects its sibling cache directory. For a path such as `./../bridge/../cache`, follow the `bridge` symlink before interpreting the next `..`. Use writable destinations outside hub source, content source and media storage, including after following links. Inside the cache only `exports/` is allowed, with no linked root or links escaping it.

Inline mode warns above 50 MiB of selected media counted once per digest and continues. Use folder mode for large files. HTML exceeding the Node string length limit fails.

In the hub, a shared video up to 4 MiB may download in full before the first frame appears. Shorten it for slow connections. Inline HTML decodes an embedded video again when revisiting it after its last user was removed. Prefer `folder` mode for long videos. A video marked for pixel access can still be embedded.

Both HTML and ZIP embed the text of font notices. Keep notice files beside the actual fonts, including the targets of symlinks. The hub includes identical text only once. A change to the notice text can trigger a live rebake without any change to the rendered frames.

## Check an automatic bake in the live deck list

Saving a live deck sets its grid card and table row to Checking (`검사 중`). The hub compares every stop of HTML and ZIP with the hub capture. If embedded media pushes HTML over the string length limit, the hub builds and checks ZIP alone. Ready to present (`발표 가능`) requires at least one segment, no `placeholder` scene and a pass for every available format. The table row then shows `발표 가능` and the grid card has no status line. The export dialog always opens with HTML selected. When it reports the size limit, select ZIP to download the checked file. Other verification failures block both downloads.

Under Check failed (`검사 실패`), `다르게 그려진 곳` lists differences and `확인하지 못한 곳` lists preparation or capture failures. A confirmed difference takes precedence at the same stop. Labels such as `3번 슬라이드의 2번째 장면` count slides and then scenes within a slide, both from one. Follow a label to the first affected scene in its group. Expand `전체 보기` for the full list.

For `window.__deck.seek(i)`, use a deck-wide index. In `/decks.json`, find the deck by ID and subtract one from a number in `bake.different` or `bake.unchecked`. Alternatively, check that `bakes/<id>/latest/completion.json` has the same `inputHash` as `bake.input` and the right verifier version. Use a non-null `verdict.comparison.failures[].stop` directly. It already counts from zero. A null stop indicates a document-wide failure. For an unreadable deck, repair the reported rule and location first. See Diagnose live bake failures in `presentation-hub-authoring-scenes` for frame comparisons.

For theme errors, check the theme paths, intermediate symlinks and final files. See Scene CSS and themes in `presentation-hub-authoring-scenes`. If a linked source changes during baking, an earlier passing copy can remain. Repairing the links triggers a new check without saving the deck again. Wait for Ready to present before copying the latest files.

The bake process also reads scenes the deck does not use. A build error in one of those scenes can stop the bake and leave the last published files available. Fix the build error and check the live deck list after the next successful build. The hub retries the affected deck automatically.

After deploying a new hub build with changes to the offline player, export code or the hub’s `pnpm-lock.yaml`, the hub rebakes the live decks. A lockfile-only edit, including a comment, invalidates their previous bake results. The bake signature tracks external dependency updates through that lockfile. A change to the verifier alone can recheck the existing files. Check the current verdict before copying either format after an update.

If a bake or publication lock is still refused on a retry at least five minutes after the first refusal, the hub shows Check failed and logs one `bake-lock` warning. Check for bake processes sharing the cache and hubs sharing the data directory. Wait for normal work to finish. If a manual bake exits 1 because the cache is locked, retry after the other process finishes. Empty lock files and markers with unverified owners can persist. Leave `.bake.lock` in the cache and `bakes/<id>/.publish.lock` in the data directory in place. If the warning persists after work stops, send the deck ID and warning to the hub operator. The hub keeps retrying and resumes when the lock clears without another save.

For a macOS service, read `HUB_DATA_DIR` from the active plist. Replace `live` with the installed service name. Reusing a service name with a different hub or content root can select storage under `roots/<hash>/data/`. Aliases that resolve to the same hub and content folders use the same location. Older storage with an ownership record based on a different spelling can remain at its original location.

```sh
plutil -extract EnvironmentVariables.HUB_DATA_DIR raw -o - "$HOME/Library/LaunchAgents/dev.presentation-hub.live.plist"
```

For a Linux service, read it from the installed systemd unit. In that file `%%` stands for `%`, and a backslash before `\` or `"` is an escape.

```sh
sed -n 's/^Environment="HUB_DATA_DIR=\(.*\)"$/\1/p' "$HOME/.config/systemd/user/dev.presentation-hub.live.service"
```

When starting the hub directly with `HUB_DATA_DIR`, resolve symlinks before interpreting any following `..` component. Look for the baked files in that actual directory.

Once the list shows Ready to present, copy `deck.html` or `deck.zip` from `bakes/<id>/latest/` in the hub data directory. When `bake.html` is `too-large`, only `deck.zip` is available and the completion record has `schema: 2` and `htmlHash: null`. The same directory can contain completed files that failed comparison. `last-passed/` retains one passing copy and may omit recent edits. Multiple verification engines share that copy, so confirm Ready to present in the target environment. For a workspace deck, use the manual bake command above. Its success has no effect on the live verdict.
