# Rehearse a deck

## Open the correct copy

Use `/decks/<id>/present` for live content. Prefix routes with `/w/<worktree>` for another checkout, for example `/w/week-07/decks/demo/present`. The header switcher lists live content and workspaces, with reasons for disabled entries. Use a unique folder name up to 64 characters, with lowercase alphanumeric groups joined by single hyphens. Duplicate existing non-live names disable all matches.

The workspace uses its own deck, scenes and themes. A limited number of workspaces can follow builds. Reload an inactive workspace to resume watching. After editing `deck.json`, reload the workspace list and reopen the presentation to use the changes.

The editor’s `발표 준비` opens the last saved deck by default. The initial `?saved=` tag must match the version confirmed in the editor. If another save finishes before the tab opens, reopen `발표 준비` and confirm the new version. Once the deck opens, `?source=saved` tells both windows to use the latest saved version when reopened or reloaded. After a live deck rename, reload both windows to follow the new address. During a catch-up conflict, the experiment keeps presenting the verified snapshot from before catch-up. Otherwise, in a Git checkout, the working file must match the committed deck. If they differ, ask the person editing the file to commit or revert their changes, then choose `저장본 다시 확인`.

After an agent replies, `새 내용 보기` or U loads the update at the same stop. If the windows show different versions, reload the presenter view to restore navigation. For unsaved edits, choose `현재 편집본` or use `슬라이드 쇼` to start immediately from the editor’s current position.

## Navigate

| Action | Touch in the audience view | Keyboard |
| --- | --- | --- |
| Advance | Tap the right third or swipe left | Right, Down, Space, PageDown |
| Return to the previous reference frame | Tap the left third or swipe right | Left, Up, PageUp |
| First or last reference frame | | Home or End |
| Jump to a slide by its number, in either window | | Digits, then Enter |
| Cover the audience screen in black or white, or uncover it | | B or `.` for black, W for white, in either window |
| Show or hide the on-screen buttons | Tap the middle third | H |
| Copy the text that points an agent at the slide on screen | Use the lower-right `@` button (`에이전트용 주소 복사`) | |
| Ask for a change on the audience screen | Use the lower-right speech-bubble button (`요청 남기기`), then tap or drag on the picture | R |
| Load the edited content at the same stop after a reply | `새 내용 보기` in the status line | U |
| Toggle fullscreen | Use the lower-right control when available | F, or Esc to exit |
| Open presenter view | Use the lower-right lectern button (`발표자 보기`) | P |
| Mark the current stop in presenter view | `표시` | M |
| Write a private memo in presenter view | `개인 메모` | R |
| Show or hide all stops in presenter view | | O |
| Scroll long notes in presenter view | | Shift+Down, Shift+Up |
| Make the notes text larger or smaller in presenter view | | `+` or `-` |

Advancing during travel completes the current move and starts the next. Use one finger on the stage away from interactive controls. Pinch zoom, vertical gestures and touches while zoomed in stay with the browser. Physical keys work across input languages. Held keys fire once. Ctrl, Cmd, Alt and focused controls retain their browser behavior. Move the pointer to reveal the lower-right buttons. They hide 2.5 seconds after the pointer stops, unless it rests on one that was not just clicked, and whenever the deck moves. A button with keyboard focus stays visible. H hides them all until H is pressed again, even while the pointer moves. Browsers without fullscreen support, including iPhone Safari, omit the fullscreen button. Baked files and finals have no editor to point at, so they omit the `@` and speech-bubble buttons.

`요청 남기기` opens a small form on the audience screen and holds the picture still while the form is open. Clicking an object on the picture puts a number (①, ②, …) on it and the same number at the text cursor. Dragging does the same for a rectangle. The numbers in the text decide what is sent: deleting ① from the text removes its mark, and a request without numbers is about the whole slide. Press `남기기` or Ctrl+Enter (Cmd+Enter on macOS) once. The form closes when it sends the request with the segment, stop and numbered places. While the hub checks permissions, changing the text or target cancels the send. Closing the form also cancels it. A read-only response leaves the draft open for `글 복사`. Escape or the button closes the form and keeps the draft for the slide it was written on. `취소` discards it. Dragging the top line of the form moves it off the part of the picture it covers.

A status line at the lower right then follows the request: saved, being edited, answered. When a reply has arrived and the deck has new content, it says so and U reloads the page at the same stop. Nothing on screen changes until then. Reloading leaves fullscreen, so press F again. If nobody takes the request within 20 seconds, the line offers `보낼 말 복사`, the text that makes an agent wait for these requests (`presentation-hub-replying-to-requests`). A refused save stays in the status line with the reason and `다시 쓰기`. If you closed another draft at the same stop, reopening the refused request moves that draft and its marks to the status line. Use `다시 쓰기` there to recover it. H hides the form and the status line together with the buttons. The document stays on the deck version it opened with, so a request on a segment that has since been removed is refused until the page is reloaded.

Choose `알림 닫기` to hide just the notice for a refused request or a draft you set aside. The text and marks stay in the draft. Open the form with R or the speech-bubble button, or refresh the same tab, to see the notice again. If another save fails, its notice takes priority.

If the hub cannot verify that the marked picture still matches the saved slide, it refuses the request and keeps the text and numbers. Press U if you received a `수정됨` notice. Otherwise refresh the presentation in the same tab. Open the draft with `다시 쓰기` and use `다시 고르기` for each number listed as belonging to the previous picture. Removing all numbers lets you send the text alone.

While the audience screen is covered, the same key, Advance or Return only uncovers it and the deck stays on the same stop. Home, End and a jump uncover it and go there. Playback and automatic advance pause under the cover. The presenter view says that the screen is covered and has a button for it (`화면 가리기`).

While the audience view is visible, it asks the browser to keep the display on, in the hub and in baked files alike, so the projector does not go dark while the speaker stays on one frame. The request ends an hour after the window was last used (a move, any key or mouse press in it, a clock reset from the presenter view, or coming back to it from another window) and starts again with the next use. Safari grants it only after the first key or mouse press in that window.

The mouse cursor disappears from the audience view after three seconds without movement and returns when the mouse moves. It stays while it rests on a control or a control has focus.

When advancing quickly, the last visible scene keeps its clock position and receives clicks until the next transition can draw. The hub can show the current scene before neighboring files arrive. If the destination of a next or previous move fails its initial preparation or a later update, the player restores the last scene that finished drawing, along with its input and CSS clock. If the scene on screen fails while moving between its own stops, it stays at the last frame it finished drawing. When the hub has to mount that scene again, the old picture is kept until the new one draws, and it returns if the new one fails too. Home, End, and direct jumps keep no scene to restore. If the outgoing scene fails while two scenes overlap, the incoming scene fills the screen at once. Go back one stop and advance again to retry. During preparation the navigation keys remain available. The stop reply and URL update wait for readiness.

## Seek and recover

The player adds `#s=<token>&at=<index>`. The token is 32 lowercase hexadecimal characters. Open once and change only `at` to the zero-based stop. Each arrival replaces the current history entry. Reloading restores the reference frame. Returning to a hidden tab also restores the current reference frame and discards time spent away. A malformed or missing token discards the whole fragment. A missing or invalid initial index opens the first stop. During playback the player reverts invalid edits or token changes.

- For 404, verify the ID and deck file. For 503, fix the first failed scene or theme build. Later build failures can leave the last successful generation visible.
- Resolve deck errors at the reported pointers and ensure there is at least one stop. Missing or incompatible scenes can fail individually. Reload and report persistent player errors without a rule or pointer to the hub operator.
- If a theme font is still pending at the font timeout (15 seconds by default), the audience view starts with a fallback font even if the browser is still loading the page. A late font response leaves the displayed frame unchanged. Missing theme styles can also leave the player using default styles. Reload after restoring the missing files.
- Advance to the affected stop and run `await window.__deck.ready()` in the console. It resolves without a value when ready and can reject with `ready-timeout` after 15 seconds. The presentation remains visible and accepts navigation while PDF, thumbnails and automatic bake verification fail at that stop. Check pending image decodes, video seeks and fonts, including hidden neighboring segments. In a renderer, finish any registered work even if a later update starts new work. See Media and readiness in `presentation-hub-authoring-scenes`.

The player allows 15 seconds for loading code and styles, then a separate 15 seconds for pending work at arrival, including conditional media in the current and adjacent segments and fonts. A morph with candidate anchors waits for its two endpoints before starting the full transition duration.

## Inspect frame timing

Keep the hub's audience tab visible, advance with Right, then read `window.__deckFrameTiming().rows` in developer tools. For each scene and phase, inspect `intervalMs` for playback tick spacing, `drawMs` for synchronous mount or update, `readyMs` for successful asynchronous preparation and `loadMs` for code and styles. These can overlap. During transitions only the incoming scene records intervals. `active` covers travel within a segment, `entering` the transition and `dwelling` time after arrival.

Read `count`, `median`, `p95` and `max` in each series. Times are in milliseconds and empty series have null times. Each of up to 128 scene and phase combinations retains the latest 512 samples per series. `total` counts samples since the row was created. These observations do not decide export readiness. Capture documents and baked presentations omit this diagnostic.

## Connect presenter view

Press P in the audience view, or move the mouse and use the lower-right lectern button (`발표자 보기`). If the browser blocks the window that P opens, the button stays on screen until you click it or advance. P reuses the existing window. Keep that window on the speaker's display. The same browser can also open `/decks/<id>/presenter#presenter&s=<token>` with the matching workspace prefix and audience token. Multiple controllers can share a session. Different tokens isolate separate presentations.

Opening a copy of the audience address in another tab of the same browser starts a separate presentation. The copy opens at the stop in the address but takes a new token, so the presenter view keeps driving the original window only. To move the talk to the copy, close the original; the presenter view then attaches to the copy after several seconds.

The presenter view shows the title, current and next frames, position, notes, elapsed time and controls. Its top bar shows whether the audience is waiting to connect, seeing the slide, covered or disconnected. The presenter window starts light. Use `발표자 창 밝기` to switch between `밝게`, `어둡게` and `기기 설정`. The browser remembers this setting and shares it with the proposal review. Use navigation keys, previous/next buttons or a numbered stop. Space and Enter activate a focused button.

Positions read as slide numbers (`슬라이드 13 / 26`), the same number the audience sees as the page number. When a slide has several stops, a smaller count such as `2 / 3` gives the stop within that slide, counting the arrival frame as 1. At 1000×590 CSS pixels or larger, the side-by-side `다음 대사` layout offers slide thumbnails when the deck can provide them. Click a thumbnail for the slide or a stop button by the current position. `대본 넓히기` makes room for the notes. Use the same control again or press Escape while reading to restore the layout. In the numbered navigation row, the first button of each group is the slide number and the smaller ones after it are the stops of that slide.

When the notes do not fit, their lower edge fades and a button (`더 읽기`) scrolls down. The two buttons beside the notes label change the text size, and that browser remembers the size for every deck.

In presenter view, R opens a private memo. Saving it keeps it in that browser. To share one memo from a deck opened in the hub, press O, choose `표시한 장면만`, then select `수정 요청` on that memo. Check the workspace and stop. Click an object to see its name and values. Choose one from the list if several overlap. Press Esc to cancel the pending choice and keep earlier marks. Drag to mark an area, or move with the arrow keys and press Enter. You can mark up to 20 objects and areas in total. The numbers appear on the picture and leave the memo text unchanged.

Choose `요청 보내기` to send just that memo and the selected targets. You can also send the memo without marks. The other memos, notes and rehearsal history stay out of the request. Use `답변 확인` in the presenter window to read the reply. Baked files and preview copies keep memos local.

For a private revision during rehearsal, open `에이전트 요청` next to the notes in a writable live deck or a hub-owned experiment. Select a sentence, Shift-click to extend the selection, or highlight a passage before opening the request. If the deck changes, reload the audience window and then the same presenter tab. Reopen the draft at that stop with `이어서 요청` and reselect the passage if prompted. Use `보낼 말 복사` to hand the request to the local agent. Follow `presentation-hub-replying-to-requests` with `hub request show <id> --notes --deck <deck> --json` before taking that request. Leave the deck and its record untouched. The request stays on the hub device. The presenter chooses what to save. Saved notes can appear in exports.

Open `화면 비교와 항목 편집` on a current proposal in the presenter view to compare the rendered slides and edit the selected passage or individual proposed fields. Applying the checked changes saves the deck immediately. `별도 요청 보내기` submits an independent request for a neighboring slide. If the save succeeded but its confirmation was lost, use `반영 기록 다시 확인` in the same tab to retry the confirmation alone.

A typed slide number is cleared by any other key or after three seconds. The presenter view shows the slide it will open while you type. The audience screen shows nothing.

To find a stop in a long deck, press O or select All stops (`전체 보기`). Every stop appears as a picture with its number, covering the frames and notes while the clock stays visible. Choose a stop to move both windows there. Focus then lands on Next (`다음`), so Space continues from that stop. Choosing the current stop only closes the view. Arrow keys, Home and End move the focus, Enter or Space chooses, and Esc or O closes without moving. PageUp and PageDown still change the slide, so a clicker keeps working. Pictures load one at a time, only while the view is open. The first pass over a new version of the deck takes about half a second or more per stop, so open the view once before the talk and leave it open until the pictures you need appear. A stop without a picture shows its number and the first line of its notes. That happens before the picture arrives, when the deck changed after you opened the window, and in every baked presentation.

The audience view determines the synchronized position. Controls disable during a disconnect and recover when the audience view returns. If the stop count changes, reload the presenter to match the audience view.

After the first advance, closing or reloading the audience view asks for confirmation in the browser. If that window is gone anyway, the presenter shows Reopen the audience view (`발표 화면 다시 열기`) after about 3 seconds. The button opens the audience view at the same stop with the elapsed time intact. Opening the deck again from the list also works in the hub: the presenter view that is still open attaches to the new audience view within several seconds, but that view starts at the first stop with a new clock.

If a slide cannot load, the audience keeps seeing the previous picture without any message. The presenter's slide number and notes stay with that picture, and a line above it names the slide that failed and what to press. Next requests the same slide again. After two failures in a row, Next moves past it.

A live save, even one that changes only notes, can show Deck changed (`덱이 바뀌었습니다`). If both windows still show the same version, they keep the existing frames and notes and you can continue presenting. When the windows show different versions, presenter controls stop sending navigation even if the stop counts match. This can happen when reopening one window or opening presenter view after a save. The hub keeps the most recent 32 presenter card documents across live decks for the current and next frames. Reopen both windows to use edits, or if the hub reports that this version's frames cannot load (`이 버전의 화면을 불러올 수 없습니다`) after a restart or eviction from that cache. Workspaces and baked presentations do not show this live-save notice.

A missing scene prevents baking. The live deck can still show available scenes and display an error at the missing scene. Edits to available scenes can update the deck's version and first thumbnail. Reopen both windows to present the edited version.

The timer stays at 00:00 until the audience view first leaves the stop it opened on, so waiting on the title slide does not count. Select Start (`재기 시작`) to count without advancing. It keeps counting when the audience view is reloaded. Select Reset (`다시 재기`) to start again from zero. On the first stop, Reset waits for the next advance. The current time (`현재 시각`) is shown beside it. Type a target in minutes (`목표`) to see the remaining time (`남음`). After the target the remaining time turns into overtime (`초과`) in the warning colour. The browser remembers the target for each deck. Beat notes appear above segment notes, with blank lines between paragraphs and line breaks preserved. Only segment notes appear on arrival. Notes stay off the audience screen but remain readable in offline files.

Notes fill the right side of the presenter view and start at the first line whenever the text changes. Your place is kept when the next stop shows the same text, for example between two beats that have no note of their own. The window that P opens shows 16 lines without scrolling, about 100 English words or 370 Korean characters, counting a beat note and the segment note below it together. A larger window enlarges the text and keeps about the same amount. Spread a longer script over more stops.
