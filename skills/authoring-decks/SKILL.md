---
name: presentation-hub-authoring-decks
description: Use when creating, editing, troubleshooting, presenting or exporting a Presentation Hub deck in a content checkout, including deck.json, stops, media imports, notes and offline playback.
---

# Author a Presentation Hub deck

Edit `decks/<id>/deck.json` in the content checkout. The hub reads this file. Its deck list and presentation views have no save action. Use the scene authoring skill for renderer code, prop declarations or theme CSS.

## Choose the task

- **Write or repair a deck.** Read [Deck format and diagnostics](references/format.md) for key order, the nine built-in scenes, free-layout boxes, charts, morph transitions and validation errors.
- **Add an image or video, or restore missing files.** Follow [Media imports](references/media.md) before filling any media field.
- **Rehearse, navigate by touch or connect presenter view.** See [Playback and workspaces](references/playback.md) for controls, frame timing, session links and recovery.
- **Test a theme, capture a stop or deliver a file.** Follow [Capture, PDF and offline playback](references/exports.md) for manual exports and the live deck's automatic bake status. Both offline formats expose speaker notes to recipients.

## Count beats and stops

Use the hub's terminology when interpreting a request, including Korean requests. A **beat** (`멈춤점`) is an authored entry in `beats`. A **stop** (`정지 자리`) is a playable frame in the expanded timeline. Every segment adds an arrival before its beats, even when resuming a scene. Count one PDF page per stop and one frame number per segment.

## Write the deck

1. Inspect the existing deck and its scene declarations. Choose an ID made of lowercase letters and digits in groups separated by single hyphens. Match the folder name exactly.
2. Write one JSON object with two-space indentation and a final newline. Use `v: 1`. Start with the example below or adapt an existing segment. Keep segment IDs stable when moving segments. Give copies new IDs and retain their seeds.
3. Supply every declared prop using the scene's current version. Use `beats: []` for a still slide. The arrival uses the start of the range. For a split scene, keep the same `part`, `scene`, `seed`, props and source across the pieces.
4. For numbering, enable `pageFrame` on the deck. Set it to `false` on a cover to hide the number and source there. Put `source` on each cited segment. Numbers count segments from one, including hidden frames. For example, a still cover followed by a segment with two beats yields four PDF pages. All three stops after the cover display the number 2.

## Verify in the content checkout

1. Run `./.hub/check` for scene builds, themes, preview rendering, types and referenced media. Its deck scan checks media only. If the links are missing, run `pnpm content:link <content>` from the built hub checkout or ask its operator to restore them.
2. Open `/decks/` for live content or `/w/<worktree>/decks` for a workspace. The live list follows watched deck changes. Reload the workspace list after editing its `deck.json`. Opening a deck validates its structure and current-version props. Follow each reported JSON pointer, resolve errors and review warnings.
3. Open `/decks/<id>/present` under the same prefix. Check the intended theme, every arrival, beat, transition, source and media item. Seek backward and reload to compare reference frames. Report which checks ran and any remaining warnings or unavailable assets.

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
