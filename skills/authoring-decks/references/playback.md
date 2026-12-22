# Rehearse a deck

## Open the correct copy

Use `/decks/<id>/present` for live content. Prefix routes with `/w/<worktree>` for another checkout, for example `/w/week-07/decks/demo/present`. The header switcher lists live content and workspaces, with reasons for disabled entries. Use a unique folder name up to 64 characters, with lowercase alphanumeric groups joined by single hyphens. Duplicate existing non-live names disable all matches.

The workspace uses its own deck, scenes and themes. A limited number of workspaces can follow builds. Reload an inactive workspace to resume watching. After editing `deck.json`, reload the workspace list and reopen the presentation to use the changes.

## Navigate

| Action | Touch in the audience view | Keyboard |
| --- | --- | --- |
| Advance | Tap the right half or swipe left | Right, Down, Space, PageDown |
| Return to the previous reference frame | Tap the left half or swipe right | Left, Up, PageUp |
| First or last reference frame | | Home or End |
| Toggle fullscreen | Use the lower-right control when available | F, or Esc to exit |
| Open presenter view | | P |

Advancing during travel completes the current move and starts the next. Use one finger on the stage away from interactive controls. Pinch zoom, vertical gestures and touches while zoomed in stay with the browser. Physical keys work across input languages. Held keys fire once. Ctrl, Cmd, Alt and focused controls retain their browser behavior. Move the pointer to reveal fullscreen controls. Browsers without fullscreen support, including iPhone Safari, omit the control.

## Seek and recover

The player adds `#s=<token>&at=<index>`. The token is 32 lowercase hexadecimal characters. Open once and change only `at` to the zero-based stop. Each arrival replaces the current history entry. Reloading restores the reference frame. Returning to a hidden tab also restores the current reference frame and discards time spent away. A malformed or missing token discards the whole fragment. A missing or invalid initial index opens the first stop. During playback the player reverts invalid edits or token changes.

- For 404, verify the ID and deck file. For 503, fix the first failed scene or theme build. Later build failures can leave the last successful generation visible.
- Resolve deck errors at the reported pointers and ensure there is at least one stop. Missing or incompatible scenes can fail individually. Reload and report persistent player errors without a rule or pointer to the hub operator.
- Reload after restoring missing theme styles or fonts. The player can use default styles or fallback fonts without retrying.
- Advance to the affected stop and run `await window.__deck.ready()` in the console. It resolves without a value when ready and can reject with `ready-timeout` after 15 seconds. The presentation remains visible and accepts navigation while PDF, thumbnails and automatic bake verification fail at that stop. Check pending image decodes, video seeks and fonts, including hidden neighboring segments. In a renderer, finish any registered work even if a later update starts new work. See Media and readiness in `presentation-hub-authoring-scenes`.

## Connect presenter view

Press P in the audience view. Retry using the upper-right button if popups are blocked. P reuses the existing window. Keep that window on the speaker's display. The same browser can also open `/decks/<id>/presenter#presenter&s=<token>` with the matching workspace prefix and audience token. Multiple controllers can share a session. Different tokens isolate separate presentations.

The dark presenter view shows the title, current and next frames, position, notes, elapsed time and controls. Use navigation keys, previous/next buttons or a numbered stop. Space and Enter activate a focused button. The audience view determines the synchronized position. Controls disable during a disconnect and recover when the audience view returns. If the stop count changes, reload the presenter to match the audience view.

A live save, even one that changes only notes, can show Deck changed (`덱이 바뀌었습니다`). If both windows still show the same version, they keep the existing frames and notes and you can continue presenting. When the windows show different versions, presenter controls stop sending navigation even if the stop counts match. This can happen when reopening one window or opening presenter view after a save. The hub keeps the most recent 32 presenter card documents across live decks for the current and next frames. Reopen both windows to use edits, or if the hub reports that this version's frames cannot load (`이 버전의 화면을 불러올 수 없습니다`) after a restart or eviction from that cache. Workspaces and baked presentations do not show this live-save notice.

A missing scene prevents baking. The live deck can still show available scenes and display an error at the missing scene. Edits to available scenes can update the deck's version and first thumbnail. Reopen both windows to present the edited version.

The timer starts when the audience view opens. Reset it manually or reload that view. Beat notes appear above segment notes, with blank lines between paragraphs and line breaks preserved. Only segment notes appear on arrival. Notes stay off the audience screen but remain readable in offline files.
