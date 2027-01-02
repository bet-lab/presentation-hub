---
name: presentation-hub-authoring-decks
description: Use when creating, editing, troubleshooting, presenting or exporting a Presentation Hub deck in a content checkout, including deck.json, stops, media imports, notes and offline playback.
---

# Author a Presentation Hub deck

Edit `decks/<id>/deck.json` in the content checkout, or edit the deck in the hub's browser editor. Both paths pass the same format and scene prop validation, and the hub writes the file in the same key order. Presentation views have no save action. Use the scene authoring skill for renderer code, prop declarations or theme CSS.

To study the colors, typography or layout of another presentation, use `ref:deck` in the `presentation-hub-collecting-references` skill. Compare the measurements with the corresponding page images.

Before writing `skip`, verify that every hub sharing the content supports exclusion from presentations and exports. To exclude a slide, set `"skip": true` on its segment. Remove the key to include it again. All versions share this setting. Keep the slide in place with its notes, transitions and media. An editor can still preview it. If every slide is excluded, the deck can be saved but cannot be presented, exported or archived as a new final.

Before writing `links`, verify that all hubs sharing the deck can read them. Follow [the deck format](references/format.md) to link an entire title, text box or picture. A missing or excluded target stays disabled. HTML and ZIP preserve slide navigation offline. PDF preserves appearance only.

Before writing `runs`, verify that all hubs sharing the deck support the optional key. Use [the deck format](references/format.md) to save named orders. Presentations skip deleted and excluded slides. The export dialog follows the selected run and skips excluded slides. Command-line exports follow the full deck order with exclusions applied.

## Choose a checkout

Leave live `main` untouched. On the hub device, run `hub try <name>` and edit files in the folder it returns. The hub manages links, staging, commits and branch changes. It saves after five seconds of inactivity by default. Use `hub save` before reading the last saved scene declarations and theme status with `hub scenes` and `hub themes`. Check `hub status` for unsaved changes, build errors and conflicts.

Use `hub deck new forum` to create a deck, then fill the empty segment list in `decks/forum/deck.json`. Existing folders are protected.

To delete a deck, remove its whole folder in the experiment and land that change. People can also choose `삭제` from the ⋯ menu in the browser's deck list. That commits the removal at once, including requests and `record.md`, and offers `되돌리기` for 30 seconds. Imported media stays in both cases. The browser refuses when the folder holds an uncommitted file and names it.

- Import originals with `hub media add cover.png`. The import also saves pending edits. Put the returned `media:<sha256>` in the appropriate prop. To continue on another device, run `hub share` here, then `hub sync` and `hub shared` there. Confirm the name and commit before opening the experiment there with `hub try <name>`.
- After editing a deck named `forum`, run `hub deck check forum` before `hub save` and fix what it lists. It reads the current files and writes nothing. Then run `hub check` and `hub shot forum 0`. Each saves first. Compare both commit IDs and inspect the PNG. Run `hub land` to validate the merge with live. Existing presentation windows keep their original version.
- To duplicate, delete, move or copy segments, follow “Rearrange segments and restore versions” below. Do not cut and paste segment JSON by hand.
- When someone asks for alternatives to a slide, follow “Offer versions of a slide” below instead of overwriting it.
- For conflicts, follow “Resolve conflicts” in `presentation-hub-landing-content`. Previews may show the previous deck or return 503 until you finish. For removal, stop editing and review the pending paths and unlanded commits with `hub drop <name> --preview`. Deleting a shared branch needs separate confirmation. Use `hub restore` to list local archives. Follow “Archive and restore an experiment” in the same skill.

In a worktree you manage yourself, use `./.hub/media-add <file>...` and `./.hub/check` at the root after linking it with `pnpm content:link <content>` from the hub. Commit your intended changes yourself. Only committed changes reach live.

## Choose the task

- **Write or repair a deck.** Read [Deck format and diagnostics](references/format.md) for key order, partial text emphasis with `marks`, the built-in scenes, free-layout version 3 boxes and groups, charts, morph transitions and validation errors.
- **Edit in the browser or resolve a changed deck.** Follow [Edit and verify a deck in the browser](references/editor.md) for editor addresses, saving, assets and HTTP 412 conflicts.
- **Add an image or video, or restore missing files.** Follow [Media imports](references/media.md) before filling any media field.
- **Rehearse, navigate by touch or connect presenter view.** See [Playback and workspaces](references/playback.md) for controls, frame timing, session links and recovery.
- **Test a theme, capture a stop or deliver a file.** Follow [Capture, PDF and offline playback](references/exports.md) for manual exports and the live deck's automatic bake status. Export HTML unless the person names another format. Use `hub pdf <id> --pages script` only for a requested speaker copy. It includes segment and beat notes. HTML and ZIP expose speaker notes to recipients unless you leave them out.
- **Check several themes on the same deck.** Follow [Compare themes on the same deck](references/exports.md#compare-themes-on-the-same-deck) to hold the deck version still while only the theme changes, on a content deck or the built-in specimen.

## Choose a theme

Check that the theme's `status` in `hub themes` is `ready`, and prefer themes whose `themeStatus` is `adopted`. A `candidate` is still being tried out. A deck made with a `retired` theme keeps opening with that theme. An existing theme without a metadata file, and `default`, read as adopted. Match the deck's `language` with the theme's `languages` in `themes/<id>/theme.json`. Do not give an English deck a theme that lists only `ko`, or a Korean deck one that lists only `en`. The hub's screens and the request that creates a deck refuse it and name the themes that fit. Editing `deck.json` and `hub land` do not refuse it, so read the `theme-language` warning from `hub deck check`. For a `mixed` deck, prefer a theme that lists both. If either side is missing, nothing is blocked, so check the letters in the preview. If `issues` reports a source problem, follow “Theme sources and status” in `presentation-hub-landing-content`.

Put citations the audience should see in the segment's `source`. Before you write one, check it as described in [Check every cited figure](#check-every-cited-figure). Do not carry the references or judgments used to build the theme into the presentation text.

## Check every cited figure

A wrong sentence with a source under it is hard for an audience to catch, so check each figure or claim that comes from outside the team before it goes on a slide or into the notes.

1. Open the source itself: the paper, the published table or the raw data. A search summary or another text quoting it does not count.
2. Compare the value, what it counts (number, area, money), the population and region, and the year. When you compute a share, write the formula in `record.md` and make the words on the slide match it. A collection can be 0.03% of a stock by number of buildings and 0.15% by floor area, so "the size of" would be wrong for the first figure.
3. If the person gave a rough figure or an impression, do not attach a source you found later as if it said so. Tell them what the source says, and use the checked sentence or state the impression as an opinion without a source.
4. Record the place in the source, the value and the date you checked it under **Numbers** in `record.md`. Leave out what you could not open or match, and report it.

## Start from an existing deck, Figma file or SVG

The hub has no importer for PowerPoint, Keynote or Figma files. Read the material and rebuild it as scenes. Do not fill image fields with pictures of whole slides. The words in such a picture cannot be edited in the browser, ignore the theme and cannot appear one at a time.

1. **Read every page.** Look at the PDF export of a PowerPoint or Keynote file page by page. A `.pptx` is also a zip archive. The text, the speaker notes, and the original pictures and videos are under `ppt/slides`, `ppt/notesSlides` and `ppt/media`. When a slide is one full-page picture there is no text to extract, so transcribe it by eye. For a Figma link, use a Figma tool if this agent has one. Otherwise ask the person to export the frames as SVG or PDF.
2. **Plan before drawing.** In `record.md`, write one row per source slide that says whether it is kept, merged or dropped, and which segment it became. Keep the source's message. Its layout and bullet lists may change unless the person asked to keep them.
3. **Carry numbers and quotations over unchanged** and record their source slide. A slide that cites outside work is only another text quoting it, so first check those figures and quotations against the original source as described in [Check every cited figure](#check-every-cited-figure). Leave out what you cannot confirm and report it. If two source files disagree, show both values to the person instead of choosing one. Redraw a chart only from its data. Without the data, keep the original picture and ask for the data.
4. **Report what differs.** List what was left out or changed when you show the preview.

Choose how to use an SVG by what must happen to it.

- **Shown as it is.** Import it with `hub media add` and put the reference in an image field. Text in that SVG uses fonts installed on the device that shows it, never the theme's fonts. Ask for a version with outlined text if its appearance matters.
- **Edited, recolored or animated.** Put the SVG markup in a scene, following the scene authoring skill. Map its colors and fonts to theme tokens, give the parts that move their own groups, and prefix its `id` values so that gradients and clip paths do not collide with another SVG on the page. This needs live text, not outlines.

## Count beats and stops

Use the hub's terminology when interpreting a request, including Korean requests. A **segment** is `슬라이드` on screen and `구간` in command output. A **beat** is an authored entry in `beats`, `멈춤 지점` on screen and `멈춤점` in command output. A **stop** is a playable frame in the expanded timeline, `장면` on screen and `정지 자리` in command output. A **scene** is `컴포넌트` on screen and `장면` in command output, and the scenes built into the hub are `템플릿` on screen. Every segment adds an arrival before its beats, even when resuming a scene. For the default PDF command, count one PDF page per stop and one frame number per segment.

People use the words they see on screen, so `장면` in a request usually means a stop, not a scene. In `3번 슬라이드의 2번째 장면`, the work is at the first beat of the third segment. When someone asks for a new `슬라이드` or a new `모양` that no existing scene can draw, author a scene. If the request could mean either and the difference changes what you edit, ask.

## Keep a record beside the deck

A deck holds what the audience sees. It does not say who the talk is for, why a slide was cut or where a number came from. When a deck takes more than one session, keep that in `decks/<id>/record.md`. The hub does not read this file. It commits the file with the deck, copies it when the deck is duplicated and leaves it out of presentations, PDFs and offline files.

- **Brief.** Audience, purpose, length, room and screen.
- **Decisions.** Date, who decided and what, including the options that were turned down.
- **Slides.** One row per segment ID with its state and what is left to do.
- **Numbers.** The source or calculation behind each figure on screen.
- **Media.** The segments that use each `media:<sha256>`, its source and terms of use. For a generated or edited picture add the tool and model, the prompt, the reference pictures in order and the date.

Change it in an experiment, as you would the deck. A hand edit in live `main` stops the hub from saving and landing until someone reviews it on the device.

## Write the deck

1. Read `decks/<id>/record.md` if there is one. Inspect the existing deck and its scene declarations. Choose an ID made of lowercase letters and digits in groups separated by single hyphens. Match the folder name exactly.
2. Write one JSON object with two-space indentation and a final newline. Use `v: 1`. Start with the example below or adapt an existing segment. Keep segment IDs stable when moving segments. Give copies new IDs and retain their seeds. `hub deck segment` does this for you.
3. Supply every declared prop using the scene's current version. Use `beats: []` for a still slide. The arrival uses the start of the range. For a split scene, keep the same `part`, `scene`, `seed`, props and source across the pieces.
4. For numbering, enable `pageFrame` on the deck. Set it to `false` on a cover to hide its entire frame. Keep citations in each segment’s `source`. For a common line, add `"footer": {"text": "겨울 강의", "date": "12월 31일"}` to the deck. Omit either field if unused. The date is fixed text. Leave room for the common line beside the citation or above it if they do not fit together. Set `firstPage` to a positive integer to continue numbering. Count from 1 by default, including hidden frames and excluding skipped slides. For example, a still cover followed by a segment with two beats yields four PDF pages. All three stops after the cover display the number 2.
5. Close on what the audience should take away. The last segment states the message of the work or the trait that sets it apart, in words that fit only this deck. Never end on "Thank you", "Q&A" or "Questions?". The last slide stays up through the discussion, and thanks are spoken. Answer the question the talk opened with, name the trait, or say what the result lets people do. Use only numbers and claims from earlier segments. A contact line and a reference may sit beside the message in small type.

## Rearrange segments and restore versions

Run these in the folder `hub try` returned. They read uncommitted edits and leave saving to the hub. Name segments by `id`, since numbers shift as segments move.

```sh
hub deck segment dup forum opening
hub deck segment rm forum old-chart old-table
hub deck segment mv forum closing --last
hub deck segment cp forum method result --to seminar --after opening
```

- The result matches the same action in the editor. New IDs are printed, so use them in the next command. Several segments keep their deck order. `mv` needs a place: `--first`, `--last` or `--after <segment id>`. `cp` without one adds to the end. Segments moved to another deck with `mv --to` also get new IDs, and open requests stay with the original deck.
- `dup`, `cp` and `mv --to` carry only the [version in use](#offer-versions-of-a-slide). When `rm` or `mv --to` deletes unused versions with a segment, the output says how many. Use `hub deck restore` to get them back.
- When the decks differ in shape, segments keep the shape they were made in. Add `--fit redraw` to redraw them for the receiving deck.
- The command refuses a deck that already has errors. Run `hub deck check <id>` and fix them. If it names a missing scene you have just written, run `hub save` first. If the work copy was saved in the meantime, run the same command again.
- A deck can be saved only up to 512 KiB. A command that would grow it past that writes nothing, so remove segments or split the deck.
- A move to another deck writes the receiving deck first. If the second write fails, it takes the segments back out of the receiving deck. Run the same command again. If it cannot take them back, it says that the segments are in both decks and prints two `hub deck segment rm` commands. Do not repeat the move. Compare the segments and run one of the two.

`hub deck history forum` lists versions of the deck, newest first, with the segments each one changed. A line ends with `저장한 사람 <name>` when a person saved that version from another device or committed it outside the hub. `hub deck history` alone lists decks deleted from live. `hub deck restore forum <commit>` puts one back. For a deck that exists it changes only `deck.json`. For a deleted deck it restores the whole folder, and the commit that deleted it works too. Unsaved edits to that `deck.json` are replaced, so run `hub save` first if you may want them. If the commit is only in live, run `hub catchup` first. Then run `hub deck check forum` and land the change.

## Offer versions of a slide

A segment can hold several versions of itself in `takes`. The one in use sits in the segment's own fields, and its entry in `takes` has `"use": true` and no content. Edit only the segment's own fields and change `takes` with `hub deck take`. When a deletion leaves one version, `takes` disappears and the segment may keep that version's ID in `take`. Leave `take` as it is. Presentations and exports show only the version in use. A person swaps versions in the browser editor.

When the request is for alternatives, keep the current version and add yours beside it.

```sh
hub deck take ls forum opening
hub deck take keep forum opening --name "Large number" --why "One figure instead of three"
hub deck check forum
hub deck take use forum opening "버전 1"
hub deck check forum
```

1. Run `ls` and note the version in use. A segment without versions has none listed, and its current look becomes `버전 1` on the first `keep`.
2. Run `keep` once per alternative, then edit the segment's own fields. `keep` and `add` accept several segment IDs and write the deck once, which is much faster than one command per slide. If one segment cannot be done, nothing is written and each reason is printed. `--name` and `--why` then apply to every slide. The name and note belong to the new version. Each `keep` starts from the look in use, so run `use` first if the next alternative should start from the original.
3. If an alternative needs a different picture, run `hub scenes copy <scene> <original>--<variant>`, set the segment's `scene` to the new ID and edit that copy. `<original>` is the scene the variants come from. An ID takes only one `--`, so a copy of `dup--big` is named `dup--<variant>`. Editing the scene in place ties the original version to the older code.
4. Run `hub deck check forum`, then `hub save` if you touched a scene, then `use` to put the original version back. Run `hub deck check forum` again after `use`. `use` refuses a version it cannot draw, but only the check also reads pairs and media. Tell the person which versions you made and on which slides. They choose on screen.

When the change is already decided, edit the segment without `keep`. Landing keeps the previous look as a version.

- **Slides that continue each other.** If the picture runs on from one slide to the next, make the alternative on each and tie them with `hub deck take pair forum opening <version> detail <version>`. Pair the original versions with each other the same way, so that going back returns both slides. Using one version then uses its partner. `pair forum --off <segment id> <version>` unties a version.
- **An earlier look.** Find the commit with `hub deck history forum`, then run `hub deck take add forum opening --from <commit>`. It adds that look without using it. If the scene code has changed since then, run `hub save` before you `use` it. Add `--segment <id>` if the segment had another ID then. The commit must be in this checkout's history, so run `hub catchup` first if it is only in live.
- **Naming a version.** Use its ID from `ls`, or its name when only one version of that segment has it. `hub deck take name` changes the name or, with `--why`, the note. `hub deck take rm forum opening <version> detail <version>` deletes versions that are not in use, as many as you list, and writes the deck once. If one cannot be deleted, nothing is written. Run `use` first to delete the version in use.
- **Alternatives left as separate slides.** When a person says that several slides are versions of one slide, run `hub deck take merge forum <segment id to keep> <segment id> ...`. The first segment keeps its place and look. The others become its versions, in deck order, and leave the list. Merge only the slides the person named, because similar slides may both be meant for the talk. `hub deck take split forum <segment id> <version>` turns a version back into a slide right after it.
- **What is checked.** `keep`, `name`, `pair`, `rm` and `merge` do not wait for scene declarations, so they skip prop values and missing scenes. Run `hub deck check` afterwards. `add`, `use` and `split` wait for the hub to build the saved scenes and check everything.
- **Refusals.** A segment with `part` cannot hold versions. `keep`, `use` and `merge` record the commit whose scene code drew the look, so they refuse while that scene has unsaved changes. Run `hub save` and repeat the command. `use` also refuses, with the reason, when the hub could not build the scene of that version or of its partner. `split` checks only the version it takes out, and names the versions that lose their partner.
- **Scenes tied to a commit.** If the scene code changed after a version was kept, `use` writes `<scene>@<commit>` in the segment's `scene`, and the slide is drawn with that commit's code. Editing the files in `scenes/` does not change it. To change that picture, take the code out with `hub scenes copy <scene>@<commit> <original>--<variant>`, set the segment's `scene` to the new ID and edit the copy. Its props stay as they are.
- **A `.css` warning from `hub scenes copy`.** The classes in those files reach the whole document, so the copy and the original change each other's picture in one deck. Before editing, move the styles into the `<style>` of the copy's `Scene.svelte` and drop the import.

## Verify in the content checkout

The check reports segment numbers in file order, including excluded segments. Its first line shows the total and, when applicable, the excluded count. In JSON these are `segments` and `excluded`. Only included stops count toward `stops` and `drawn`. An unavailable pinned scene on an excluded segment produces a warning. A deck with no included segments fails the check. PDF and offline export diagnostics also identify slides by file order. PDF page numbers follow the exported pages.

1. Run `hub deck check <id>` from the checkout before saving. It needs no server and reads uncommitted edits. Each line is one problem, as in `오류 · 3번 「Name」 · 멈춤점 1 · /props/points/1 · reason`. `오류` is an error and `경고` a warning. `3번` is the segment number, counted from one. Inside a segment, `도착` is the screen it opens on and `멈춤점 1` the first click after it. The editor calls the same two `첫 장면` and `2번째 장면`. The JSON pointer starts at the segment. A pointer that starts with `/takes/` is about a version the deck is not using, and `/takes/0` is the first entry. Fix every error, then look at each warning in the preview, since it may be intended. A `부제와 그림 사이` warning points to the narrowest gap between the subtitle and the figure or its labels across all stops. The default minimum is 16 px (`--layout-title-clearance`). Inspect unmeasured stops too. If the checker cannot identify a subtitle with confidence, the final line counts all such stops once. Find them in `--json` under `clearance` with reason `uncertain-subtitle`. They do not increase the warning count. Mark intentional overlap in your own scene with `data-subtitle-overlap`. For built-in scenes, adjust the layout in the editor or leave an intentional overlap alone. A `쏠렸습니다` warning means the figure sits off center between the title block and the source line. Correct an accident in the scene. Leave a slide that breaks the frame on purpose as it is, or mark its scene with `data-off-center` so the warning does not return. Warnings about small text, sizes the theme does not have or too many sizes on one screen work the same way, with `data-free-size` on the text. Text of a plot that is bold or outranks the axis name also warns, but only where the scene marked it with `data-plot-text`. See “Read off-center warnings” and “Read type warnings” in the verification reference of `presentation-hub-authoring-scenes`. A `theme-language` warning means the deck's theme does not list every language of the deck. Choose a theme that does, or check the preview and leave it. Exit codes are 0 for no errors, 1 for errors and 2 when nothing could be checked, for example because the deck changed during the run. `--json` adds segment IDs and rule names. Its `stop` is 0 for `도착` and then the same numbers, while `stops` and `drawn` count every screen including `도착`. `--no-draw` skips drawing and checks only values and media.
2. Run `hub check` in a managed experiment or `./.hub/check` in a manually linked worktree for scene builds, themes, preview rendering, types and referenced media. `hub check` also lists up to five problems for each deck it cannot open. `./.hub/check` scans decks for media only. If the manual links are missing, run `pnpm content:link <content>` from the built hub checkout or ask its operator to restore them.
3. Open `/decks/` for live content or `/w/<worktree>/decks` for a workspace. The live list follows watched deck changes. Reload the workspace list after editing its `deck.json`. Opening a deck reports the same structure and prop errors as `hub deck check`.
4. Open `/decks/<id>/present` under the same prefix. Check the intended theme, every arrival, beat, transition, source and media item. Seek backward and reload to compare reference frames. Report which checks ran and any remaining warnings or unavailable assets.
5. In a managed experiment, run `hub save`, then `hub deck check <id>`, and give the person `/w/<name>/changes`. It puts each segment that landing would change beside the live one. Wait until they land it there or send notes back, unless they have already told you to finish without asking. Follow step 6 of “Work in a managed experiment” in `presentation-hub-landing-content`.

## Example with a split scene

Copy the bundled `examples/scenes/steps-path/` directory into `scenes/`. Its [definition](examples/scenes/steps-path/scene.ts) sets a 700 ms beat duration. Save the JSON below as `decks/three-steps/deck.json`. The title interrupts the path halfway. The second piece resumes at the same progress and reference time. The last beat requests automatic advance after three seconds.

| Stop | Segment | Progress | Reference time (s) |
| --- | --- | --- | --- |
| 1 | `opening` | 0 | 0 |
| 2 | `path-first` arrival | 0 | 0 |
| 3 | `path-first` beat | 0.5 | 0.7 |
| 4 | `aside` | 0 | 0 |
| 5 | `path-second` arrival | 0.5 | 0.7 |
| 6 | `path-second` beat | 1 | 1.4 |

```json
{
  "v": 1,
  "id": "three-steps",
  "title": "The work in three steps",
  "canvas": {
    "w": 1280,
    "h": 720
  },
  "theme": "default",
  "pageFrame": true,
  "segments": [
    {
      "id": "opening",
      "scene": "title",
      "sceneVersion": 1,
      "seed": 1,
      "props": {
        "title": "The work in three steps"
      },
      "beats": [],
      "notes": "Welcome the audience and introduce the three steps.",
      "pageFrame": false
    },
    {
      "id": "path-first",
      "scene": "steps-path",
      "sceneVersion": 1,
      "seed": 2,
      "props": {
        "title": "Three steps",
        "steps": [
          "Collect",
          "Select",
          "Share"
        ]
      },
      "range": [
        0,
        0.5
      ],
      "beats": [
        {
          "at": 0.5
        }
      ],
      "enter": {
        "kind": "fade",
        "dur": 400
      },
      "part": "path"
    },
    {
      "id": "aside",
      "scene": "title",
      "sceneVersion": 1,
      "seed": 3,
      "props": {
        "title": "How do we choose?"
      },
      "beats": [],
      "enter": {
        "kind": "crossfade"
      },
      "source": "Team retrospective, Q3 2026"
    },
    {
      "id": "path-second",
      "scene": "steps-path",
      "sceneVersion": 1,
      "seed": 2,
      "props": {
        "title": "Three steps",
        "steps": [
          "Collect",
          "Select",
          "Share"
        ]
      },
      "range": [
        0.5,
        1
      ],
      "beats": [
        {
          "at": 1,
          "auto": 3000
        }
      ],
      "enter": {
        "kind": "continue"
      },
      "part": "path"
    }
  ]
}
```
