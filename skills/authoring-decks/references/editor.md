# Edit and verify a deck in the browser

Choose the deck title in the grid or table to open the editor. Use the separate presentation action to play it. In the split-scene example, open `/decks/three-steps/edit?segment=path-first&beat=1` on live or `/w/paper/decks/three-steps/edit?segment=path-first&beat=1` in the `paper` workspace. Both addresses select stop 3. Within a segment, `beat=0` means arrival and `beat=1` means its first authored beat.

- Edit only in a writable live deck or a hub-owned experiment. After `hub try <name>` hands the experiment to a file editor, that workspace turns read-only in the browser and shows the last committed deck. Finish file edits and save before returning control to the hub.
- Drag a segment by its title, or focus the title, press Space, move with Up or Down and press Space again. Escape cancels the move.
- Select several segments with Shift+click for a range and Cmd+click (Ctrl+click outside macOS) to add or remove one. On a touch screen, press and hold one segment, let go without moving, then tap others to add or remove them. Moving while holding drags the segment instead. From the keyboard, use Shift+Up or Shift+Down, or Cmd+A (Ctrl+A) for every slide the list shows. Escape returns to one segment. Moving, copying, cutting, duplicating and deleting then act on all of them and undo as one step. Duplicated and pasted segments land after the last selected one.
- `버전으로 합치기` turns the selected segments into versions of the first one. It is on the bar below the list, in the segment menu and on Cmd+G (Ctrl+G). The first segment keeps its place and look. Segments with a `part` cannot be merged. `슬라이드로 꺼내기` in a version's `⋯` menu moves that version into a new segment right after it.
- The `⋯` button on a segment, or a right click, opens the segment menu: `복제`, `복사`, `잘라내기`, `다른 덱으로 복사…`, `다른 덱으로 이동…`, `에이전트용 주소 복사` and `삭제`. In a read-only editor, only the copy items work.
- `에이전트용 주소 복사` is also the `@` button that appears when the pointer is over a segment (always shown on touch screens, never while an older version is open). On a selected segment it copies the whole selection, on any other segment only that one. It copies text for an agent: the deck file, then each selected segment's number, title, scene, `segments[<index>]`, id and editor address. When someone pastes that text to you, find the segment by its `id`. An id with spaces, quotes or control characters is written as a JSON string. Pass the same `id` to `hub deck segment` to duplicate, delete, move or copy it. The number and index are from the moment of copying and change when segments move. The `@` button at the bottom right of the presentation screen copies the same text for the slide on screen, and the `beat` in its editor address is the stop that was showing.
- `다른 덱으로 복사…` and `다른 덱으로 이동…` send the selected segments to another deck in the same workspace. Choose the deck and the place, then confirm. A copy saves the receiving deck. A move changes both decks in one commit. Open requests stay with the original deck. `되돌리기` in the notice restores every deck that changed, unless someone edited one of them since. `Cmd+Z` restores only the open deck, and the notice then offers `받는 덱에서 삭제` for the segments left in the other deck.
- To bring segments in from another deck in the same workspace, press `슬라이드 추가` below the segment list and choose `만든 슬라이드`. One click there adds one slide. `여러 장 고르기` opens a window for several slides of one deck. Choose a deck, then click its slides (Shift+click selects a range), check the place and press `N장 넣기`. The segments land after the last selected one by default and undo as one step. The source deck does not change. Before you confirm, the window lists what will differ here, such as the theme or the deck-wide text settings.
- When the receiving deck has the other shape, sent, imported and pasted segments keep the shape they were made in, centered. `다시 그리기` in the send or import window, or in the notice after pasting, redraws them for the new shape. Segments that already record a `canvas` keep it and their `fit`.
- If you copy only some of the segments that share a `part`, the notice offers `모두 고르기` to select the rest. Copies of the whole group stay linked to each other. A segment copied alone becomes independent.
- Undo and redo also save. Wait for `저장됨`, then open a fresh tab and check the saved stop. Reopen the presentation separately to inspect transitions.
- On a narrow screen, a timeline with no beats opens folded. Move the progress slider, then press `멈춤 지점 추가` to add the first beat and expand the timeline. The timeline explains when the current position cannot take a beat.
- Select slides in the list or overview and choose `발표 구성으로 저장` in their menu. Use `발표 구성 편집` to rename, reorder or delete a run. When runs exist, choose one or `전체 슬라이드` in `발표 준비` before starting.
- Without saved runs, `슬라이드 쇼` at the right end of the header presents from the selected stop in a new tab. The command palette (`⌘K` or `Ctrl+K`) also has `이 장면부터 발표` and `처음부터 발표`. It does not wait for a save: the tab shows the deck as it was when you pressed the button, even while a save runs or after one failed. Once the editor shows `저장됨`, reloading that tab shows the saved deck. If the deck is invalid or the server cannot be reached, the tab closes and the editor says so.
- `이력` at the top right lists the saved versions of the deck. Choose one to see it in the segment list and on the stage. Nothing can be edited while it shows. `이때로 되돌리기` restores the whole deck and `이 슬라이드만 되돌리기` only the segment on the stage. Both undo as one step. Escape or `지금 덱 보기` returns to the current version. When a button is off, the line above the stage gives the reason.
- Text becomes an edit when you press Enter or leave the field. In a field with several lines, such as notes, Enter starts a new line, and Escape applies the text and leaves the field. In a one-line or number field, Escape drops what you typed. While the header shows `입력 중`, that text is not saved yet. `⌘S` or `Ctrl+S` confirms the field and saves at once. Clearing a duration field and applying it removes the value and restores the default.
- A checkbox saves as soon as you click it or press Space. Text under a field name explains the field, and the text at the end of a number box is its unit. Type the number alone.
- In a list field, `추가` appends an item. On a free-layout stage it adds a text box, slightly offset from the selected box. Set its text, kind and place in the panel.
- On a free-layout stage, Shift-click boxes and press `묶기` (⌘G or Ctrl+G). Select the group and press `풀기` (⇧⌘G or Ctrl+Shift+G) to ungroup. Clicking a member selects the group, including later reveals. Click it again to select just that box. Delete removes the selected boxes. On any other stage, Delete with an element selected does nothing to the segment. Remove text and pictures in their field.
- Choose or drop one file per media field. Press Escape to cancel while the editor reads it. Each file can be up to 100 MiB. A save accepts up to 64 distinct originals with a combined limit of 128 MiB. The hub verifies the bytes and commits the deck, new metadata and derivative links together. Keep the original `media:<sha256>` reference.
- To choose the part of a picture that shows on a `full-image` slide or in a free-layout image box, press `자르기` under the picture field. Drag the bright part, resize it by a corner or with `배율`, check `결과` and press `적용`. `원래대로` returns to the scene's first fit. Replacing a cropped picture with one of another shape opens the same dialog so you can check the framing and the description first. For the stored fields see [framing](format.md#frame-a-picture).
- For a library asset, review the source and usage terms in `애셋 선택`, then confirm with `넣기`. Opening an asset link alone leaves the deck unchanged. Closing the picker returns focus to its button if the same field is still available.
- Use adopted themes first. Candidates carry the `후보` label. A retired theme can still render an existing deck but is unavailable for new selections.

## Change the deck shape and type

Open `덱 설정` in the panel on the right.

- **Shape.** `화면 비율` switches the deck between 16:9 and 16:10. Going to 16:10, the hub reads the picture of every stop, redraws the segments whose picture reaches the top or bottom edge and centers the rest in the shape they were made in. Going to 16:9 keeps every shape, because a redraw could cut off the bottom. Wait for the search to finish. `취소` or any edit to the deck stops it and leaves the shape as it was. One undo brings everything back.
- **Fit.** When some segments were made in the other shape, the same place sets all of them at once: `슬라이드마다 맞춤` searches again, `모양 그대로` centers and `다시 그리기` redraws. For one segment use `화면 맞춤` in the `내용` tab. Segments with the same `part` change together. A solid box over more than half of the picture can be misread, so look at the list after a change.
- **Type.** `덱 전체 글자` scales all text in steps and sets the font and weight of titles and body text. It offers only the fonts the deck's theme ships and the weights each font has. `테마 값으로` removes the whole `type`.
- Pins that mark a region do not move with the shape. Check them when the hub reports open requests.

## Adjust one element

Click text or a picture on the stage. `고른 요소` opens at the top of the `내용` tab and writes the segment's [`adjust`](format.md#override-type-and-layout). When the text belongs to a list item, the list field below opens that item, so its words can be edited there.

- **Text.** Change the font, weight, size and alignment. For an item of a plain text list, choose `이 글만` for that item or `이 칸의 글 모두` for the whole list. Text that takes turns at one place across stops starts with the whole list.
- **Position and width.** Drag the element, or press the arrow keys for 1 px and Shift with an arrow for 10 px. Drag the handle on the right edge, or type numbers. `상위 요소` or another click selects the group around it. Escape lets go of the element.
- **Columns.** When the scene has a two-column grid, `단 비율` sets the ratio and swaps the sides. The border on the stage can be dragged too.
- **Same scene.** `모양이 같은 슬라이드 N장에도 적용` copies the element's values to the other segments with the same scene and version. The notice offers one undo for all of them.
- **Undo a value.** `원래대로` clears the selected element. `고친 요소 N개` lists every value of the segment with its own `되돌리기`, and marks values whose element is not on this stop. `어느 글의 값인지 알 수 없음` means the same text was in several places and one of them moved, so the value is not applied. Undo it and set it again on the right element.
- On a free-layout stage, select a text box to change its font, weight, size and alignment. Its position and size belong to the box.
- `에이전트용 주소 복사` copies the segment reference with one more line: `요소`, the text, the element's name, its `at`, then the changed values. A number in `(원래 56px)` is what the scene draws without the value. When someone pastes that to you, find the `adjust` item by `at` and, for a list item, `text`.

## Resolve a changed deck

Another tab, an agent or a landed experiment can change the same deck. The editor sends the file's strong `ETag` in `If-Match`. HTTP 412 means the version you edited has changed. If the two sides changed different segments and settings, the editor puts your edits on the outside version, saves, and names what it took in: `다른 곳에서 고친 3번 슬라이드를 함께 담았습니다.` Undo then takes back only your own edits.

If both sides changed the same segment, or the result would be ambiguous, the `다른 곳에서 바뀜` banner asks. Keep the tab open. Unsaved edits live only in that tab. Compare the outside version in a separate tab before choosing.

- **Reload** (`다시 읽기`) lists the edits you would lose and asks for confirmation. Confirming `그 덱 열기` discards pending edits and starts a new history from the server. Cancel to keep your edits.
- **Overwrite** (`덮어쓰기`) replaces the entire deck using the latest reviewed file tag. Use it only when the local version should replace the other changes. If the file changes again, review the new conflict before trying again.

## Wait for a locked deck

The `저장 잠김` banner means files changed outside the hub, in this checkout or in live. A live change also pauses the browser editor of every experiment. Commit, revert or review that change. Saving then resumes by itself, so do not reload the tab. If the same field changed while you were typing, choose `내 글 사용` or `바뀐 값 사용` under the field. If the segment was deleted, copy the text from the box that keeps it.

If the live deck list shows `저장을 재개하려면 관리자 확인이 필요합니다`, give the reason it shows to the hub administrator. After the administrator corrects the setup and restarts the hub, the open deck list checks again when it reconnects. Use `상태 다시 확인` to check directly. The built-in example is read-only by design.

## Recover a connection or a failed save

If the connection drops, keep editing in the same tab. On reconnect the hub compares the saved text with what it sent and retains later edits. Check the error before using `다시 시도`. After a lost create or duplicate response, look for the new ID in the list before repeating the action.
