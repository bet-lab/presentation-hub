# Import and restore deck media

## Import originals in a managed experiment

Run `hub media add cover.png walkthrough.mov` in the folder returned by `hub try`. Video requires `ffmpeg`. Each file can be up to 100 MiB, and so can the playback file made from a video. If one is larger, export a shorter or lower-resolution version, or lower the bitrate, and add that file. The hub saves metadata, derivative relationships and pending edits together. Use the original `media:<sha256>` in the prop and run `hub check`. After an interruption check `hub status` and retry the same files in the same order. To move the experiment, use `hub share` followed by `hub sync` and `hub shared` on the receiving device before opening the shared experiment there.

## Import originals in a manually linked worktree

1. Work at the root of a content worktree on a branch other than `main`. The importer refuses live content, subdirectories and locations outside a repository. Install `ffmpeg` for video.
2. Run `./.hub/media-add cover.png walkthrough.mov` with the actual input files. Read the first tab-separated field of each result row, followed by type, size and filename. Put that original `media:<sha256>` reference in the prop. The digest has 64 lowercase hexadecimal digits. Never substitute a derivative digest.
3. Keep every path printed for inclusion with the referencing deck. When committing, include them together and mention original filenames in the message. The command makes no commit.
4. Run `./.hub/check` and inspect playback in the target browser. A built-in image or video scene can leave an unreadable asset blank during presentation. Capture, PDF and automatic bake verification fail on that error.

Originals and derivatives have `media/meta/<first-two-hex-digits>/<sha256>.json` files with `sha256`, `size` and `type`. Each derivative also has an empty object at `media/derived/<original>/<role>.v<policy>.<derivative>.json`. Keep these generated files intact.

Media bytes live in a device store shared across the content worktrees. For another manually linked worktree on a different device, import the identical original bytes there. A renamed file gives the same reference. Adding an existing image or video preserves the original metadata bytes, including the example source. Only `sha256`, `size`, `type` and an optional nonblank `source` for example images and videos are valid. Unknown or duplicate keys block reuse. If the bytes or recorded values conflict, resolve the mismatch before retrying. Keep any new metadata and relation files if the encoder or policy changes the output. The deck reference stays the same.

## Check that a picture is large enough

A picture looks soft when the screen needs more pixels than it has. The width it needs is its placed width in logical pixels × the screen width ÷ the canvas width × the largest zoom. A picture that fills a 1280-pixel canvas on a 3840-pixel screen needs 3840 pixels, and 7680 if the scene zooms in to 2×. Enlarge only the pictures that fall short, usually the few that a scene zooms into, and note it in the deck's `record.md`.

When a clip starts or ends on a still of the same picture, set its color mark before importing it. Follow “Rest on stills and move with a clip” in the `presentation-hub-authoring-scenes` skill.

## Interpret import results

The importer checks bytes. Accepted images are PNG, JPEG, WebP, AVIF, GIF and standalone SVG. Videos are MP4, WebM or MOV with a decodable video track. Audio-only files, 3GP and SVG inside HTML fail. A missing or unsupported input prevents the batch from importing. Check any reported conflicting metadata, corrupt bytes, escaping links or non-directory path components. Existing conflicting files stay untouched. Failure exits 1 and usage errors exit 2.

- Video produces H.264 `play` and first-frame `poster` assets. Intact derivatives for the same policy can be reused. Video conversion or storage failure fails the command.
- Still bitmaps can yield lossless WebP or AVIF candidates. Playback, PDF and bake choose a smaller equivalent image preserving pixels and color, preferring WebP on ties. An image encoder failure skips only that candidate. Check the original in the target browser. Animated images and SVG use the original.
- Pixel-reading fields use originals. Offline builds embed pixel-read media in HTML.

## Diagnose missing media

Match the deck and segment IDs from `hub check` or `./.hub/check`. Reimport the original in this worktree and check again.

If the bytes are present but reported missing, check that `objects/<first-two-hex-digits>/<sha256>` is readable under the media store with a lowercase prefix and digest. Resolve every directory and file symlink. The actual file must stay within that `objects/` directory. A symlink to bytes moved outside it cannot be served. Restore the media path, rerun `./.hub/check` and check the live deck list for its updated verdict.

| Rule | What to verify |
| --- | --- |
| `media-missing` | Original bytes on this device and the exact prop reference |
| `media-meta-missing` | Original metadata in this checkout |
| `media-derived-missing` | Locally available bytes for the named role, such as `play`, `poster`, `webp` or `avif` |
| `media-derived-meta-missing` | Metadata for the available derivative alongside its relation file |
| `deck-unreadable` | File access and valid JSON before scanning references |
