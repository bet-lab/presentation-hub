# Deck format and diagnostics

## Write keys in this order

A question mark here marks an optional key. Omit it from the JSON name. Write only the listed keys. Preserve existing `sections` and `section` without adding them yet. Preserve unfamiliar transitions when editing an existing file.

Use `marks` for partial emphasis in `title` and `two-column` titles (`/title`) and individual `two-column` points (such as `/points/0`). Each points to a field by `at` and its exact nonblank `text`, including surrounding spaces. Count matches from the left, including overlaps. In `1000`, `00` occurs twice. The second match has `nth: 2`. Omit `nth` for the first match and use an integer from 2 for later ones. Keep `bold: true`, `accent: true`, or both. Keep overlapping and unmatched marks. The same field, text and occurrence may appear only once. When editing a marked phrase update its text and occurrence, removing deleted ranges. Never write character offsets.

**Deck**

| Key | Value |
| --- | --- |
| `v` | `1`, the only current file version |
| `id` | Folder name, such as `year-review` or `talk-2` |
| `title` | Nonblank string |
| `canvas` | `{ "w": 1280, "h": 720 }` or `{ "w": 1280, "h": 800 }` |
| `theme` | `default` or a theme folder ID. Use lowercase alphanumeric groups joined by hyphens and at most one `--` variant suffix, as in `brand--dark`. Opening checks syntax only. `./.hub/check` does not check from this key that the theme exists either. `hub deck check` reports a missing theme as an error. |
| `derivedFrom`? | ID of the deck this one was cloned from directly. Clone `a` to `b` and `b` to `c`, and `c` records `b`. |
| `pageFrame`? | Boolean, off by default |
| `type`? | Type for the whole deck. See [Override type and layout](#override-type-and-layout). |
| `language`? | `ko`, `en` or `mixed`, the language the audience reads. Omit it when nobody has decided. Count slide text only, not numbers, abbreviations or speaker notes. `en` sets `lang="en"` on the presentation and exported HTML, and the language of the PDF. Do not use a theme that lists only the other language; `hub deck check` warns about it. |
| `runs`? | Nonempty array of `{ "id": "brief", "name": "요약", "segments": ["opening", "closing"] }`. Use unique, stable nonblank run IDs and nonblank names. Each run lists distinct original segment IDs in presentation order. Keep missing IDs so restoring a deleted slide restores its place. Omit the key after removing the last run. |
| `footer`? | One or both of `text` and `date`, each a nonblank string. The date is printed as entered. Omit the object when both are empty. |
| `firstPage`? | Positive integer, default 1. Both presentation windows use displayed numbers for jumps. Progress uses the slide position and count. |
| `segments` | Array in deck order. An empty array is valid but cannot play. |

**Segment**

| Key | Value |
| --- | --- |
| `id` | Nonempty string unique within this deck |
| `scene` | Built-in ID or content scene folder name |
| `sceneVersion` | Positive integer matching the declaration used to create these props |
| `seed` | Integer from 0 through 4294967295. Preserve it across copies and splits. |
| `props` | Object with exactly the declared fields |
| `range`? | `[start, end]` with `0 ≤ start ≤ end ≤ 1`. Defaults to `[0, 1]`. |
| `beats` | Ordered array, possibly empty |
| `enter`? | Transition into this segment. Defaults to a cut. |
| `part`? | Nonempty name shared by pieces of one scene |
| `notes`? | Presenter text for all stops in the segment. Blank text counts as absent. |
| `source`? | Nonblank citation. Omit when unused. |
| `pageFrame`? | Only `false` is valid here. It hides the page number, common footer and citation on this segment. |
| `canvas`? | Shape this segment was made for, `{ "w": 1280, "h": 720 }` or `{ "w": 1280, "h": 800 }`, with an optional `"fit": "redraw"` |
| `links`? | Nonempty array of element links. Use the same `at` and optional `text`, `tag`, `of` as an override. Each combination must be unique. Use `{"at":"/title","to":{"segment":"end"}}` with the original segment id, or `{"at":"/image","to":{"url":"https://example.org/"}}`. Only HTTP and HTTPS are accepted. Omit `to` to disable a link. |
| `adjust`? | Values laid over single elements. See [Override type and layout](#override-type-and-layout). |
| `marks`? | Partial emphasis, e.g. `[{"at":"/title","text":"15분","nth":2,"bold":true,"accent":true}]`. |
| `skip`? | Only `true` is valid. Write it after `section` if present and before `take` and `takes`. It excludes every stop from presentations, exports and new finals across all versions. Remove it to include the slide. |

**Beat**

Write `at`, then optional `dur`, `ease`, `auto` and `notes`. Each `at` must exceed the range start and every preceding beat, and stay at or below the range end. The arrival already covers the start. Set `dur` for travel to this beat and `auto` for the wait after arrival before advancing. Omit `auto` to wait for input. Beat notes appear above segment notes at this stop only.

Use milliseconds from 0 through 9007199254740991 for durations and waits. Beat travel defaults to the scene's `beatDur`, then 800 ms, including for a missing scene. Beats and transitions accept CSS curves `linear`, `ease`, `ease-in`, `ease-out` and `ease-in-out`. An omitted or unrecognized name uses `ease-in-out`.

## Choose and populate a scene

Read `scenes/<id>/scene.ts` for a custom scene. A field's `description` says what to put in it and a number's `unit` says what the number measures. Store the number alone, without the unit. Supply strings for `text`, original `media:<64 lowercase hex digits>` references for `media`, finite numbers within declared bounds for `number`, `true` or `false` for `boolean`, theme color names such as `--color-accent` for `color`, an exact option for `select`, and arrays of the declared item type for `list`.

A `beat` field stores an integer from 0 through this segment's `beats.length`. Number 0 is arrival at the start of the range. With `range: [0.1, 1]` and beats at 0.17 and 0.83, number 2 means progress 0.83. Count again for each segment. A `variant` field stores the discriminator and exactly the fields of its selected case.

In the scene list, choose a variant to compare it with its original using the original's preview and beats. Choose `변형만 열기` to inspect its own preview. A variant that cannot take the original's preview opens alone with the reason. To use the variant, set the segment's `scene` and `sceneVersion` and check its actual props, range and beats in the deck.

The built-ins use version 1 unless the table names another. Fields below are strings unless marked otherwise.

| Scene | Required props | Layout |
| --- | --- | --- |
| `title` | `title` | Closing or single statement |
| `cover` | `title`, `subtitle`, `speaker`, `affiliation`, `date` | First slide of a talk. Leave any field but `title` as `""` to drop it. Without a subtitle the title moves to the middle. Remaining speaker, affiliation and date lines move down to the bottom margin and leave the title where it is |
| `section` | `index` (e.g. `"01"`), `title`, `subtitle` | Divider on `--color-surface` |
| `two-column` | `title`, `points` (array of strings), `image` (image media), `caption` | Points beside an image. The image fills the column width and shrinks when it would push the caption past the bottom margin |
| `big-number` | `value`, `unit`, `description` | Keep the unwrapped value short |
| `chart` (version 4) | `title`, `form` (`bar` or `line`), `categories` and `series` (strings in arrays), `values` (rows of numbers), `showValues` (boolean), `focus` (number counted from 1, 0 for none), `xName`, `yName`, `unit`, `yNamePlace` (`auto`, `beside` or `above`), `legendPlace` (`top` or `right`) | Bars or lines. See the chart paragraph below |
| `full-image` (version 3) | `image` (image media), `caption`, `fit` (`fill` or `whole`), then `zoom`, `centerX` and `centerY` ([framing](#frame-a-picture)) | `fill` fills to the top and sides and crops the rest. `whole` shows the whole picture inside the margins with its caption, so use it for charts and paper figures |
| `pan-board` | `title`, `steps` (array of strings), `clip` (video media), `caption` | Continuous, splittable, beats at 0.2, 0.4, 0.6, 0.8 and 1 |
| `free-layout` (version 3) | `boxes` (array of tagged objects) | Position text, shapes, images and video and reveal them by stop |
| `placeholder` | `name`, `note` | Reserve a scene still in development |
| `key-question` | `label`, `question` | One question to put to the audience |
| `comparison` | `title`, then `leftName`, `leftText`, `leftPicture` (tagged object), `leftConclusion`, `leftColor` (color) and the same five for `right` | Two options in matching rows |
| `timeline` | `title`, `items` (array of tagged objects), `now` | Past and planned items along one line |
| `table` | `title`, `columns` (strings), `rows` (arrays of strings in column order), `focusRow` and `focusColumn` (numbers counted from 1, 0 for none), `caption` | Up to 8 rows and 6 columns. Write every cell as a string with its unit. Columns that hold only numbers align right, with units (`12.3 kWh/m²`), currency signs or parentheses allowed. Columns of steps or dates (`1단계`, `2026년`) stay left |
| `image-grid` | `title`, `pictures` (array of `{ "kind": "image", "src": image media, "caption": string }`) | 2 to 4 pictures shown whole, each marked (a), (b) in order with its caption below. One or two rows, chosen from the picture shapes |

A line break in `title` breaks the line at that place on the slide, so write `"앞줄\n뒷줄"` to split a title by meaning. Leave a title without line breaks to let the hub balance the lines. It never splits a Korean word. The `question` of `key-question` takes no line breaks.

A segment still at version 1 or 2 of `full-image` draws as before, but its fields stay locked in the editor and the deck cannot be baked. Press `새 판으로 옮기기` in the editor, or edit the file: add `"zoom": 1, "centerX": 0.5, "centerY": 0.5`, add `"fit": "fill"` when coming from version 1, and set `sceneVersion` to 3 together.

In a pan board, the current step stands out by its number and a border on all sides. The text of neighboring steps is visible from the start, so order the steps so that reading ahead does no harm. After changing the theme, check in both the presentation and the smaller editor stage that numbers and text stand out from the card background.

For a chart, use one row per series in category order. Two series over three categories need a matrix like `[[2, 4, 6], [3, 5, 7]]`. Missing cells in short rows stay blank. Empty `series` hides the legend. Bars include zero, lines follow the data extent, ticks use 1, 2 or 5 times powers of ten, and six theme colors cycle.

Name the vertical axis in `yName` and its unit in `unit`, which appear together as `이름 (단위)`. Leave `yNamePlace` at `auto` unless the person wants a certain direction. `auto` turns the name upright beside the ticks, and lays it above the axis when the name is longer than the plot is tall. `beside` and `above` fix the direction. Choose `legendPlace` from the layout of the slide. `top`, which a new slide starts with, lays the names in a row above the plot and keeps its full width. Names that do not fit go on to the next row. `right` lists the names beside the plot and keeps its height, which fits short names. Put the unit of the horizontal axis in `xName`, as in `Distance (km)`, and leave it out of `categories`. Put the unit of the vertical axis in the title only when `yName` and `unit` are both empty. `showValues` writes each value outside its bar end or point. When space runs short the values shrink to the tick size, and any that would still overlap are left out, so turn it on for up to about a dozen values. `focus` keeps the series you talk about in its own color and fades the others.

A segment still at version 1, 2 or 3 of `chart` draws with its legend above the plot, but its fields stay locked in the editor and the deck cannot be baked. Set `sceneVersion` to 4 and add the missing fields together. From version 3 add `"legendPlace": "top"`, or `"right"` to move the legend. From version 2 also add `"yNamePlace": "above"` to keep the picture, or `"auto"` to turn the name upright. From version 1 also add `"showValues": false, "focus": 0, "xName": "", "yName": "", "unit": ""`.

### Effect scenes

Use `two-column` when one side is text and the other a picture, `comparison` when both sides share a structure, and `free-layout` only when you have to place boxes yourself.

- `key-question` places the whole question faintly from the start and sharpens its letters in order, so lines do not move. Leave `label` empty to show the question alone. It declares one beat at progress 1 lasting 2200 ms.
- `comparison` starts the name, text, picture and conclusion of both sides at the same height. A picture is `{ "kind": "none" }` or `{ "kind": "image", "src": "media:…", "alt": "…" }`. It has no beats.
- `timeline` lays items out left to right in the order written, alternating above and below the line. Each item is `{ "kind": "done", "date": "…", "name": "…", "text": "…" }` or the same with `"kind": "ahead"`. The `now` marker stands after the last done item. The line grows to it, done items sharpen as the line passes and planned ones stay dim. Keep four to seven items. It declares one beat at progress 1 lasting 1800 ms.

A declared beat drives the scene list preview. A deck has to write its own, for example `"beats": [{ "at": 1 }]`. With `beats: []` the question stays faint and the timeline stays at its start.

### Position free-layout boxes

Give every box a `kind`, upper-left `x` and `y`, positive `width` and `height` in logical pixels, a `rotation` in degrees around its center and an `appear` beat number. Also set `group` on every box. Use 0 for an independent box and the same positive number for two or more boxes that move together. Numbers are local to the box list. Keep each slide’s box list and group numbers intact when copying or moving whole slides. Assign a fresh number when duplicating or pasting a group of boxes, and reset a single remaining member to 0. Grouping preserves each box’s own position, rotation and reveal beat. Later boxes paint on top. Use theme color names.

| Kind | Additional fields |
| --- | --- |
| `text` | `text`, `color` and `font` (`--font-heading`, `--font-sans` or `--font-mono`) |
| `shape` | `shape` (`rect` or `ellipse`), `fill` and `stroke` |
| `image` | `src` with the original media reference, `alt` describing it, `fit` (`whole` or `fill`), `zoom`, `centerX` and `centerY` ([framing](#frame-a-picture)) |
| `video` | `src` with the original media reference and `alt` describing it |

A video, or a picture with `fit` set to `whole`, keeps its proportions inside its box. `fill` covers the box and crops the rest. The scene paints nothing behind it. The boxes behind it show in the space left over and through the transparent pixels of a picture. A video is always opaque because the hub plays a copy without transparency. To tuck a title behind a building, list the text box first, then an image box with the building cut out.

The gallery starts at arrival and uses default beats at 0.17, 0.83 and 1. Write those beats into the segment to use them in a deck. A video appears at the frame for its scene time and plays muted. Captures and PDF pages use the frame at the stop.

Versions 1 and 2 still display. Update every hub sharing the deck before upgrading. For version 1 only, add `"fit": "whole", "zoom": 1, "centerX": 0.5, "centerY": 0.5` to every image box. Keep version 2 framing. For both versions, add `"group": 0` to every box and set `sceneVersion` to 3 in the same edit before baking HTML or ZIP.

### Frame a picture

`full-image` and the image boxes of `free-layout` take the same framing. It applies only when `fit` is `fill`.

- `zoom` runs from 1 to 8. At 1 the picture is the smallest size that covers its frame.
- `centerX` and `centerY` run from 0 to 1 and place the center of the visible part as a share of the original width and height. `0.5` and `0.5` keep the middle. Near an edge the view stops where the picture ends.

Write all three numbers even when nothing is cropped. The original file and other segments that use it stay as they are. HTML and ZIP exports still contain the whole original, so use a separately redacted file when a cropped part must stay private. Check `caption` or `alt` after changing the part that shows.

## Choose the transition and timeline

Write `kind` followed by optional `dur`, `ease` and `params` (an object). A `cut` accepts only `kind` and takes 0 ms. Other transitions default to 500 ms.

- `fade` spends the first half fading out and the second fading in. `crossfade` fades the incoming scene in over the previous one.
- `push` brings the next scene in from the right and moves the previous scene one canvas width (1280 logical pixels) to the left. `zoom` fades the incoming scene in over the previous one as it grows from 90% to 100% around its center. Both move the page number and source with the scene. Direction and scale are fixed. The file retains `params`. Unknown kinds crossfade.
- `morph` moves matching anchors between the previous segment's last stop and the next segment's arrival. Give both scenes the same anchor name and make it visible at those stops. Try `heading` between stops 4 and 5 of `demo`. The incoming easing controls position and size. When HTML titles differ, the incoming text becomes legible early. Both endpoints show the originals.
- For `continue`, split into contiguous ranges with the same `part`, scene, seed, props and source. Give each piece its own ID. Set `"enter": { "kind": "continue" }` on the later piece. The scene must declare `continuable: true`. End the first piece with an actual stop at the next start. With no beats the last stop is the range **start**.
- The hub checks the continuable flag first for known scenes, then considers only the nearest earlier segment with that part. A missing part, missing match, wrong scene or mismatched stop produces a timeline warning and a crossfade. A different seed can silently cause a crossfade even when pairing succeeds. Keep props and citations synchronized by hand.

Without a shared anchor declaration, `morph` immediately uses an ordinary crossfade. With candidates, the stage holds both reference frames during preparation and travel. It moves every usable pair. If no pair survives, preparation fails or it reaches 15 seconds, those fixed frames crossfade. The next scene's clock resumes from its reference time at arrival. Warnings and runtime fallbacks leave `enter` intact.

A successful continuation fades away the intervening slide to reveal the earlier reference frame. Each arrival still counts as a stop. Reference time in seconds is the sum of beat travel times so far for this part divided by 1000. Without a part, count only this segment. Arrivals, transitions, waits and unrelated slides contribute zero. A seek restores that time. During forward playback and dwell, ambient motion follows elapsed time. Only progress-driven content must match after a seek.

## Override type and layout

These keys change how one deck or one segment looks while the scene and the theme stay as they are. Presentation, presenter view, capture, PDF, offline files and thumbnails all draw them. The editor writes all of them. See [Change the deck shape and type](editor.md#change-the-deck-shape-and-type) and [Adjust one element](editor.md#adjust-one-element). The editor keeps them when you change something else. Older hubs reject a deck that contains them. Leave a key out when it changes nothing.

```jsonc
{
  "type": { "scale": 1.1, "title": { "font": "heading", "weight": 700 }, "body": { "weight": 500 } },
  "segments": [{
    "canvas": { "w": 1280, "h": 720 },
    "adjust": [
      { "at": "/title", "size": 72, "move": [40, -30] },
      { "at": "/points/1", "text": "The second reason", "weight": 700 },
      { "at": "1/2", "tag": "div", "of": 1, "cols": [2, 1], "swap": true }
    ]
  }]
}
```

- **Deck type.** Write `scale` (0.5 to 2), `title` and `body` in this order, each with `font` then `weight`. `scale` multiplies the theme's `--font-size-*` steps. Sizes and weights that a scene writes as numbers do not follow.
- **Fonts.** Use a role (`heading`, `sans` or `mono`) or a family the deck's theme ships, without the theme ID, such as `pretendard`. A family the theme lacks is not applied.
- **Segment canvas.** When it differs from the deck canvas, the hub draws the segment in its own shape, scales it down and centers it. Page number and citation stay at deck size. Add `"fit": "redraw"` to draw the scene at the deck canvas instead.
- **Element values.** Write each item as `at`, `text`, `tag`, `of`, `font`, `size`, `weight`, `align`, `move`, `width`, `cols`, `swap`, with at least one value from `font` on. `size` is 4 to 400, `weight` 100 to 900, `move` is `[x, y]` within 2560 either way and `width` is 1 to 2560, all in pixels of the segment's canvas. `align` is `left`, `center` or `right`. Inside a grid or a vertical flex it also moves a box whose width the scene leaves to the text. A box with its own width, a stretched box and a box shifted with `left` or `right` stay where they are. A segment takes up to 100 items, and `at` with `text` must be unique.
- **Columns.** `cols` sets the width ratio of two columns, 1 to 99 each, and works only on a CSS grid. `swap` accepts only `true` and puts the first column last. It does not swap the widths, so reverse `cols` as well.

Point at an element in one of two ways.

- **By prop.** `at` is a JSON pointer inside the segment's `props`, such as `/title` or `/points/1`. The hub finds the element that shows that text. A list or an object covers all text inside it. For a list item also write `text`, the first 80 characters it shows, and the value follows the item when the list is reordered. Omit `tag` and `of`. When a prop outside `at` holds the same text, such as a title repeated as a list item, the value is left out, so point by position.
- **By position.** `at` is the order of children from the scene root, counting from 1, such as `1/2/1`. Write `tag`, the number `of` siblings with that tag under the same parent, and `text` if the element shows any. With `text` but without `of`, the hub searches by text alone. Use this for elements with no prop, such as a column wrapper or a label the scene writes itself, and for text that several props hold. Repeated text needs `of`. An `of` of 0 marks a value whose element the editor lost track of. The hub never applies it.

In the editor, values follow their element. Reordering, adding or deleting a list item renumbers `at` and drops the values of a deleted item, and rewording updates `text`. A value written by position whose text several props hold cannot be followed once one of them moves or goes away, so the editor sets its `of` to 0. To use such a value again, find the element it belongs to and write the right `at`, `text` and `of`, or delete the entry. Swapping the scene keeps values written by prop and drops values written by position. A file edit has no such help. **In the same change, update `at` when you reorder list items, update `text` when you reword one, and delete the entry when you delete the item.** Keep `at` with `text` unique afterwards. After you replace a segment's `scene` in the file, delete its entries written by position.

To change the deck canvas in the file, handle every segment too. Write the old canvas as `canvas` on segments that have none, and remove `canvas` from segments whose shape now matches the deck.

The hub leaves a value out rather than guess. That happens when the same text appears in several places, or when the tag, count or text no longer matches. List what was left out at a stop with `window.__deck.missing()` in the [capture document](exports.md#preview-a-theme-or-capture-an-exact-frame). Give segments that share a `part` the same `canvas` and `adjust`. A `morph` or `continue` between segments drawn at different shapes becomes a crossfade.

## Check the footer

The player overlays the frame. Keep scene content above `--layout-margin-bottom`. The theme sets `align`, `bottom`, `font-size` and `color` under `--layout-page-number-` and `--layout-source-`. The default puts the number at lower right and citation at lower left. The common text and fixed date share the citation line if the gap is at least 24 px. They sit before the number in the default theme, move above a long citation, or take its place when it is absent. Centered numbers separate the two texts. The editor accepts first page numbers from 1 to 9999. Run `hub deck check` and inspect any slide with a footer overflow warning. Shorten the text or move content up. Inspect edge-to-edge content and disable the frame locally if needed. Each split gets its own number. Without a deck frame, citations remain in the file and stay hidden.

## Resolve catalog diagnostics

Use the reported JSON pointer. For example, `/segments/1/beats/0` means the first beat in the second segment. A rejection leaves the file intact and other decks available.

| Rule | Repair |
| --- | --- |
| `invalid-deck-id`, `deck-not-found`, `deck-unreadable` | Check the folder name, file location, file type and read permissions. |
| `deck-shape` | Fix JSON, key spelling, ID, types and limits. The reader reports only the first unknown key per object. If prompted to update the hub, leave the file intact and update before retrying. Reopen after each fix. Numbers must be finite doubles. Limit each prop or transition parameter value to 64 nested arrays or objects. |
| `deck-version-newer` | Open with a compatible hub. Reading does not rewrite the file. |
| `beat-order`, `beat-out-of-range`, `beat-at-range-start` | Sort, remove duplicates and keep beats strictly after arrival within the range. |
| `duplicate-segment-id` | Rename the later duplicate. |
| `prop-field` | Supply all and only the declared fields. Check types, bounds and the indicated list item. A `boolean` field takes `true` or `false`, not `0`, `"true"` or `null`. |

Three warnings report overrides and still open the deck. `adjust-field-missing` points at an item whose prop or list entry is gone. Correct `at` or delete the item. `part-canvas-differs` and `part-adjust-differs` mean that a segment looks different from the previous one with the same `part`, so the picture jumps where they meet. Copy the values across.

Two more warnings allow opening but skip prop checks. For `unknown-scene` restore the scene or correct its ID. For `scene-version-newer` install a compatible scene. The player shows an error in that segment alone. Matching versions get strict prop checks. Older props pass through the scene's migration once on a copy at mount. A failed migration affects only that segment. Update the saved props and version together before baking.
