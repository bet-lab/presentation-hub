---
name: presentation-hub-absorbing-themes
description: Use when turning a reference set into two or three Presentation Hub theme candidates, including collecting and re-measuring web, effect and PDF references, connecting taste canvases, recording sources and reinterpretation, comparing on the specimen, landing to live and handing over theme references.
---

# Build theme candidates from a reference set

Start from the judgments people left. Make candidates that are distinct from the first page even with the same content, and hand them over so a person can compare them and adopt one. Keep the reference originals, the measurements and the record of how each real theme was made in the content repository only.

## 1. Read the set in a checkout

On the hub device, run `hub try reading-study` and move into the printed checkout. Pick an experiment name that fits the work. Check the screen address and the save state in `hub status`. Only edit files inside this folder and leave saving, committing and landing to the hub. Do not touch live, the hub's files, branches or remotes. Follow `presentation-hub-landing-content` to choose a server and resolve conflicts.

At `/w/<name>/library` in the workspace, choose the set and open items in the large view. Copy the set with its `에이전트용 주소 복사` button, then use the button of the same name in the large view, which copies whatever the target select (`대상`) beside it holds: the whole item (`항목 전체`), a page or a piece. This is how to find the same targets again in the public example.

| Reference string | Where to check |
| --- | --- |
| `set:<id>` · `set:reading-patterns` | Read the audience, the first five seconds and the payoff from `about` in `library/sets/reading-patterns.json`. Look at the items, pieces and notes in `members` order. |
| `item:<id>` · `item:site-cellular-patterns` | In `library/items/site-cellular-patterns.json`, look at the terms of use, the judgments (`like`, `reasons` and `note` in `marks`) and the observations. Read favorite (`favorite`) and like separately. |
| `item:effect-life` · `item:asset-rule-90` | In the recording, tell the cells that change from the grid that stays fixed. For the picture, follow `from` back to the original deck. |
| `item:<id>/<piece>` · `item:deck-cellular-automata/page-4` · `item:taste-rule-30/generations` | Open page 4 of the deck and the matching piece of the taste canvas. Check that each piece exists inside its item. |
| `theme:<id>` | Find existing themes in the set's usage and in `hub themes`, and read the sources, status and judgments in `themes/<id>/theme.json`. If the list reports errors, check the cause first. |

In `library/statements/`, read the statements that have no `scope` or are scoped to this set. Tell what a person said (`said`) from a guess (`guess`). Apply `confirmed` statements. Keep `open` guesses as hypotheses to review on the specimen. Do not apply `rejected` ones.

In the example, the audience is meeting cellular automata for the first time. In the first five seconds they should find what to compare, then see the repeating pattern that grows from a single cell. The statement `ordered`, which has the cover say how far to follow the change, is confirmed. The statement `image`, which leads the eye from the headline to the axis, is a hypothesis.

## 2. Collect and measure only what you need

Run the command you need at the root of the checkout. Set `HUB` to the absolute path of the hub folder and replace the angle-bracket parts with real values. If you chose a server, keep the same `HUB_SERVER` or append `--server <address>`. Finish your edits with `hub save` before collecting and check the printed item ID and `HEAD` afterwards. Drop the `item:` prefix of a reference string when you pass it to a command.

| Command | What it saves and when to use it |
| --- | --- |
| `pnpm --dir "$HUB" ref:site <address>` | Captures the site's screens in order and attaches the scroll recording, colors and fonts to the site item. |
| `pnpm --dir "$HUB" ref:effect <video-file-or-address> --from <seconds> --to <seconds>` | Records one clip, with an end later than its start. Check the clip's recording and times on the effect item. |
| `pnpm --dir "$HUB" ref:deck <pdf-file>` | Use when you collect an investor deck for the first time. Keeps the original PDF, the extracted JSON, the page images and the check images, and writes per-page and overall measurements into the deck item. |
| `pnpm --dir "$HUB" ref:deck --item <deck-item-id>` | Use only to measure again, from the original PDF linked to that item. |
| `pnpm --dir "$HUB" ref:import --repo <checkout> --state <state-folder>` | Brings in a web page production hub's sites, effects, sets, judgments and media. Narrow it with `--set <set>` or `--item <name>` if needed. Importing again keeps the judgments made here. |
| `pnpm --dir "$HUB" ref:canvas <folder> --from <original-item-id>` | Brings in an `index.html` with what you measured, `canvas.js` and the pictures in the folder. Each `<template id="…">` becomes a piece. Check the original in the new taste item's `from`. |

`presentation-hub-collecting-references` covers each command in full. Read [Measure the references](references/measuring.md) for which values to trust in decks and on the web, when to measure a site and how to reproduce a re-measurement.

## 3. Record the reinterpretation of each candidate

Write a new `themes/<id>/theme.json` for every candidate, with its sources and what you take, change and drop. Follow [Record sources and reinterpretation](references/reinterpretation.md) and resolve errors in unfinished candidates before `hub check` and `hub land`.

## 4. Make two or three candidates and compare them on the same version

Follow [Build and compare candidates](references/comparing.md) to write each theme folder, generate its tokens, check it and compare the candidates on the specimen and on a content deck.

## 5. Land in live and hand over

Run `hub land` in the checkout. The hub checks the version merged with live again. If there is a conflict or you lose the response, check the current state first by following `presentation-hub-landing-content`. On success, record the printed live commit. Open live afresh and check the two candidates again on the same deck and stop, and in the large view check the source pieces and the reinterpretation table.

To reproduce with the public example, an administrator prepares a copy of the example without the two candidate folders as a separate content repository. You read the set in the order above, copy `theme.css`, `theme.json` and `fonts/` of the two candidates in the public example into the checkout and generate the tokens again. Neither candidate may be in live before landing and both must be there after it.

Give the person the address of a live hub they can reach followed by the path below. Include the two themes' reference strings, taken with each theme's copy button (`에이전트용 주소 복사`), and how their first pages differ. In real work, replace the set and candidate IDs. Add `&deck=<deck-id>` only when you mean a content deck.

- `/themes?view=pair&set=reading-patterns&theme=paper-register&other=night-field&stop=0`
- `theme:paper-register`: Paper register (`종이 색인`) has an off-white cover aligned to the left.
- `theme:night-field`: Night field (`밤의 시야`) has a navy cover aligned to the center.

A person decides likes and dislikes, reasons and notes, adoption and retirement.
