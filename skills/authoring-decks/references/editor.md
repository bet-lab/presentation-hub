# Edit and verify a deck in the browser

Choose the deck title in the grid or table to open the editor. Use the separate presentation action to play it. In the split-scene example, open `/decks/three-steps/edit?segment=path-first&beat=1` on live or `/w/paper/decks/three-steps/edit?segment=path-first&beat=1` in the `paper` workspace. Both addresses select stop 3. Within a segment, `beat=0` means arrival and `beat=1` means its first authored beat.

- Edit only in a writable live deck or a hub-owned experiment. After `hub try <name>` hands the experiment to a file editor, that workspace turns read-only in the browser and shows the last committed deck. Finish file edits and save before returning control to the hub.
- Drag a segment by its title, or focus the title, press Space, move with Up or Down and press Space again. Escape cancels the move.
- Select several segments with Shift+click for a range and Cmd+click (Ctrl+click outside macOS) to add or remove one. From the keyboard, use Shift+Up or Shift+Down. Escape returns to one segment. Moving, copying, cutting, duplicating and deleting then act on all of them and undo as one step. Duplicated and pasted segments land after the last selected one.
- The `⋯` button on a segment, or a right click, opens the segment menu: `복제`, `복사`, `잘라내기`, `에이전트용 참조 복사` and `삭제`. In a read-only editor, only the two copy items work.
- `에이전트용 참조 복사` copies text for an agent: the deck file, then each selected segment's number, title, scene, `segments[<index>]`, id and editor address. When someone pastes that text to you, find the segment by its `id`. The number and index are from the moment of copying and change when segments move.
- If you copy only some of the segments that share a `part`, the notice offers `모두 고르기` to select the rest. Copies of the whole group stay linked to each other. A segment copied alone becomes independent.
- Undo and redo also save. Wait for `저장됨`, then open a fresh tab and check the saved stop. Reopen the presentation separately to inspect transitions.
- Text becomes an edit when you press Enter or leave the field. While the header shows `입력 중`, that text is not saved yet. `⌘S` or `Ctrl+S` confirms the field and saves at once. Clearing a duration field and applying it removes the value and restores the default.
- A checkbox saves as soon as you click it or press Space. Text under a field name explains the field, and the text at the end of a number box is its unit. Type the number alone.
- On a free-layout stage, Delete removes only the selected box.
- Choose or drop one file per media field. Press Escape to cancel while the editor reads it. A save accepts up to 64 distinct originals with a combined limit of 128 MiB. The hub verifies the bytes and commits the deck, new metadata and derivative links together. Keep the original `media:<sha256>` reference.
- For a library asset, review the source and usage terms in `애셋 선택`, then confirm with `넣기`. Opening an asset link alone leaves the deck unchanged. Closing the picker returns focus to its button if the same field is still available.
- Use adopted themes first. Candidates carry the `후보` label. A retired theme can still render an existing deck but is unavailable for new selections.

## Resolve a changed deck

Another tab or a landed experiment can change the same deck. The editor sends the file's strong `ETag` in `If-Match`. HTTP 412 means the version you edited has changed. Keep the tab open. Unsaved edits live only in that tab. Compare the outside version in a separate tab before choosing.

- **Reload** (`다시 읽기`) asks for confirmation. Confirming `바깥 판 열기` discards pending edits and starts a new history from the server. Cancel to keep your edits.
- **Overwrite** (`덮어쓰기`) replaces the entire deck using the latest reviewed file tag. Use it only when the local version should replace the other changes. If the file changes again, review the new conflict before trying again.

## Wait for a locked deck

The `저장 잠김` banner means files changed outside the hub, in this checkout or in live. A live change also pauses the browser editor of every experiment. Commit, revert or review that change. Saving then resumes by itself, so do not reload the tab. If the same field changed while you were typing, choose `내 글 사용` or `바뀐 값 사용` under the field. If the segment was deleted, copy the text from the box that keeps it.

## Recover a connection or a failed save

If the connection drops, keep editing in the same tab. On reconnect the hub compares the saved text with what it sent and retains later edits. Check the error before using `다시 시도`. After a lost create or duplicate response, look for the new ID in the list before repeating the action.
