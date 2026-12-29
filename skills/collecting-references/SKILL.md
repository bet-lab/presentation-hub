---
name: presentation-hub-collecting-references
description: Use when collecting public websites, video effect clips or reference presentation PDFs into a managed Presentation Hub experiment, re-measuring a reference deck, importing references from a web page production hub, registering a taste canvas or resuming an interrupted collection.
---

# Collect references

Collect in a managed experiment on the hub device, with one command per input. A successful run commits what it collected. Collecting settles neither your right to use the material nor what a person prefers.

## Prepare the checkout

1. Have a build of the same version as the hub running on this device. Set `HUB` to the absolute path of that hub folder. If `hub` is not installed, run `node "$HUB/build/hub.js"` wherever this skill says `hub`.
2. The server comes from `--server`, then `HUB_SERVER`, then `http://127.0.0.1:3000`. Use only an HTTP address on `127.0.0.1` of this device. Collection cannot start without a connection. Check the address and that the server is running, then reconnect to the same server.
3. Take over an experiment with `hub try research`. Move into the folder printed after `작업 사본`. Confirm in `hub status` that there are no changes or conflicts and that saving has finished. Never collect in live or in a worktree you created yourself.
4. Keep originals outside the checkout. Run the commands below inside it. From anywhere else, pass `--checkout "$WORK_COPY"` with the absolute path of that checkout. Relative input files are also resolved from the checkout. Pause other editing until the collection finishes.

## Run the command for your input

**A public site.** Set `URL` to a public HTTP or HTTPS address. Read [Sites, effects and decks](references/sources.md#public-sites) for what is captured and what is refused.

```sh
pnpm --dir "$HUB" ref:site "$URL"
```

**One effect clip.** Set `VIDEO` to a local video file, a public video file address or a public web page address. Times are in seconds. See [effect clips](references/sources.md#effect-clips).

```sh
pnpm --dir "$HUB" ref:effect "$VIDEO" --from 0.5 --to 1.5
```

**A reference deck.** Set `PDF` to a local PDF path. Export Keynote or PowerPoint material to PDF first. Check the measurements against the page images as described in [reference decks](references/sources.md#reference-decks).

```sh
pnpm --dir "$HUB" ref:deck "$PDF"
```

To measure an existing deck again, set `ITEM` to the item ID printed on the first collection, which starts with `deck-`. Pass no file path with it.

```sh
pnpm --dir "$HUB" ref:deck --item "$ITEM"
```

**References from a web page production hub.** Run on the device that holds the original media. Set `REPO` to that hub's checkout or app folder and `STATE` to its state folder. Both are only read. Read [Import from a web page production hub](references/import.md) first: with the wrong state folder, items come in without judgments and a later import does not add them.

```sh
pnpm --dir "$HUB" ref:import --repo "$REPO" --state "$STATE" --set sky --item demo/ref-sun
```

**A taste canvas.** Set `CANVAS` to an input folder outside the checkout. Build the folder as described in [Taste canvases](references/canvas.md). `--from` takes a site, deck or effect item ID that exists in this checkout.

```sh
pnpm --dir "$HUB" ref:canvas "$CANVAS" --from site-coast --slug coast
```

## Confirm the save

- On success check the ID on each `항목` line and the commit after `HEAD`. Inspect `library/items/<id>.json` for its source and rights notes and its media. Collection and PDF remeasurement preserve the original metadata bytes for identical page images and overlays. Only `sha256`, `size`, `type` and the optional nonblank example image `source` are valid. Duplicate keys block reuse. PDF and extraction metadata use only the three required fields. Use the ID returned by PDF collection to remeasure. Check that manual ratings and notes, including page notes, remain. If a file conflicts with its hash, size or type, preserve the existing file and resolve the mismatch before retrying. Originals never move to another device by themselves.
- Confirm the same commit and the save state in `hub status`. Stop on an unexpected change. `hub check` can also save remaining changes. Run `hub land` only when the checked commit is the right one and you were asked to publish to live. Follow `presentation-hub-landing-content` for landing and conflicts.

## Point the person to what to review

- Read the result at `/w/<name>/library?item=<item-id>` in the experiment you took over. For example, open the sea piece of `taste-coast` with `?item=taste-coast&piece=sea` and copy `item:taste-coast/sea`. Check a set's order with `?set=<set-id>` and refer to it as `set:<set-id>`.
- The screen cannot save while you hold the experiment. For a person to record a judgment, open an experiment the hub owns, or live (`/library`) after landing. If another person's change shows up in the same file, compare the draft with the latest value and let the person choose. Never land just to open a screen.
- Save drafts before leaving the reference screen. When your judgment and the other side's are opposite, press Save what I wrote (`내가 쓴 값 저장`), check the reasons that remain and finish with Save judgment (`평가 저장`). If notifications drop, wait for the reconnection. If the item was deleted and only the draft is left, copy the text you need first.

## Find themes built from collected references

- You can keep collecting unrelated references after saving an unfinished theme candidate with `hub save`. When you collect something again, preserve the pieces that themes and hub tokens already cite as sources. `[theme-source] themes/ink/theme.json#/sources/1/piece` means the piece of the second source cannot be found. Keep that piece, or correct the source first and collect again. Resolve every remaining error before `hub check` and `hub land`.
- To build new candidates from a set, record `set:<id>` and `item:<id>/<piece>` for the chosen pieces and follow `presentation-hub-absorbing-themes`. For a deck that is already measured, read its saved measurements first.
- Under a set's description, open the folded line Where this set is used (`이 묶음이 쓰인 곳`), or in an item's detail, Where this item is used (`이 항목이 쓰인 곳`). Then click a theme name to open the theme grid of the same workspace. Compare the bar charts for the example set at `/themes?set=reading-patterns&theme=paper-register&other=night-field&view=pair&stop=3`. In an experiment, prefix the path with `/w/<name>`. Stop numbers in the address start at zero.
- Open the sources under a picture to check the piece that was taken and the original's terms of use. In the large view (`크게 보기`), open Why this theme was made this way (`이 테마를 만든 근거`) and compare the reasons for each reinterpretation with the values applied. To tell someone which stop of which theme you mean, send `theme:<id>` together with the screen address. A person decides judgments, adoption and retirement. The screen cannot save while a file editor holds the checkout.

## When a run fails or the response is lost

Run `hub status` in the same checkout first. Seeing some of the files does not mean the run succeeded. After approval, an interrupted run blocks this experiment's autosave, takeover, landing and removal. Follow [Recover a collection](references/recovery.md) before touching any file.

Use a resume command only when `hub status` shows it, exactly as printed. It takes `--resume` in place of every input path and selection option, as in the matching line below. It continues the approved record without collecting the originals again.

```sh
pnpm --dir "$HUB" ref:deck --resume
pnpm --dir "$HUB" ref:import --resume
pnpm --dir "$HUB" ref:canvas --resume
```

## Extract an asset from a saved reference

In the same workspace, open `/assets` under the workspace prefix and choose `참고에서 가져오기`. Choose a capture crop in original pixels, a recording interval in seconds, a PDF page numbered from one, or a measured color or font. Review the source and usage terms. The hub records the source ID and inherits its rights. If the source changed or the chosen ID exists, check both before retrying. After a lost response, look up that ID first.

For an image or SVG, `덱에 쓰기` opens the selected deck and inserts a full-image segment (`큰 그림`) that holds the asset. The notice names the segment number and offers `되돌리기`. For a video, it opens the deck with the asset ID. Press `애셋 선택` in a video field to confirm insertion. A matching media hash can appear in multiple decks. Check direct media use separately from the theme's references.
