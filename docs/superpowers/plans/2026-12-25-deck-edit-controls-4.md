# 덱 편집 기능 4차 구현 계획: 덱 이력, 구간·이력·요청 명령, 전후 비교와 승인

2026-12-25 · 묶음 8, 9, 10 · [설계](../specs/2026-12-24-deck-edit-controls-design.md) 6.11, 6.12, 6.13 · 앞 계획 [1차](2026-12-24-deck-edit-controls.md), [2차](2026-12-25-deck-edit-controls-2.md), [3차](2026-12-25-deck-edit-controls-3.md)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement your lane task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**목표.** 덱의 지난 판을 편집기에서 보고 되돌린다. 에이전트가 구간을 복제·삭제·이동·복사하고, 지난 판을 되살리고, 받은 요청을 읽는 명령을 준다. 실험에서 바뀐 구간만 나란히 보고 합치거나 고칠 점을 적어 돌려보낸다.

**구조.** 이력과 비교는 모두 커밋에서 읽는다. 커밋은 바뀌지 않으므로 쓰기 차례에서는 볼 커밋만 정하고, 읽기와 견주기는 차례를 내준 뒤에 한다. 두 덱을 견주는 함수는 1차 작업 1의 `deck-difference.wire.ts` 하나다. 명령의 구간 편집은 편집기와 같은 `applyEdit`를 쓴다. 승인은 지금 있는 합치기를, 돌려보내기는 지금 있는 요청 파일을 쓴다.

**갈래.** 화면(작업 14, 16)은 소유자가 PoC에서 고른 뒤에 짓는다. 나머지는 먼저 짓는다.

| 갈래 | 작업 | 브랜치 | 먼저 있어야 하는 것 |
| --- | --- | --- | --- |
| 아 | 12 → 14 | `t3/deck-history`, 그 위에 `t3/deck-history-panel` | 12는 1차 작업 1·4. 14는 1차 작업 2와 소유자의 선택 |
| 자 | 13 | `t3/deck-commands` | 작업 12, 1차 작업 2(구간 연산), 3차 작업 9·10(비율을 아는 복사)·11(명령 가르기) |
| 차 | 15 → 16 | `t3/deck-review`, 그 위에 `t3/deck-review-page` | 15는 작업 12와 3차 작업 11(자세한 까닭). 16은 소유자의 선택 |
| 카 | 17 | `t3/editor-fixes` | 작업 14 |

## 모든 작업에 걸리는 조건

- 1차 계획의 「모든 작업에 걸리는 조건」을 그대로 지킨다.
- 이력에서 읽는 커밋은 그 작업 공간의 `HEAD`이거나 그 조상이어야 한다. 아니면 404다. 주소로 다른 실험이나 보관한 실험의 내용을 읽을 수 없게 한다.
- 명령은 파일 편집자가 맡은 실험의 작업 파일만 고친다. 라이브와 허브가 맡은 실험에는 쓰지 않는다.
- 승인과 돌려보내기는 실험의 소유를 바꾸지 않는다.

## 리뷰에서 먼저 볼 것

1. 앞당겨 합친 실험, 라이브를 따라잡은 합치기, 같은 초에 한 저장이 섞인 이력. 라이브의 저장이 빠지거나 차례가 뒤집히지 않아야 한다. (작업 12)
2. 두 덱을 쓰는 명령이 사이에 끊긴 경우와, 읽은 뒤 다른 편집이 파일을 바꾼 경우. 구간이 사라지거나 그 편집을 덮지 않아야 한다. (작업 13)
3. 지난 판을 보는 동안 온 바깥 변경과 되돌리기 직후의 ⌘Z. 보던 판이 저장되거나 이력이 어긋나지 않아야 한다. (작업 14)
4. 화면을 연 뒤 바뀐 실험이나 라이브, 양쪽에서 고친 같은 구간, 맞닿은 줄의 충돌. 보지 못한 내용이 합쳐지지 않아야 한다. (작업 15)
5. 빌드가 깨진 실험, 지워진 구간, 지워진 덱을 돌려보내는 경우. 쓴 글이 사라지지 않아야 한다. (작업 15·16)

---

## 작업 12. 덱의 판을 읽는 서버

**파일.**
- 만들기: `content-landing/deck-history.server.ts`, `content-landing/deck-history.wire.ts`(커밋 제목의 종류, 묶기, 응답의 꼴), route 넷(`api/decks/[id]/history`, 그 아래 `[commit]`, `api/w/[name]/…`에 같은 둘).
- 고치기: `deck-editing/deck-difference.wire.ts`(앞 덱이 없는 경우), `content-landing/{ports,deck-service.server,index.server}.ts`, `stage-build/{comparison,thumbnail}.server.ts`, `apps/open-deck.server.ts`, `apps/hub-server/compose.ts`, `docs/handbook/{architecture,domain,operations}.md`.
- 시험: `deck-history.test.ts`(단위), `tests/integration/deck-history.test.ts`.

**계약.**

```ts
// deck-history.wire.ts
export type VersionKind = 'save' | 'files' | 'create' | 'copy' | 'move' | 'unmove' | 'delete' | 'undelete' | 'merge' | 'other';
export type DeckVersionJson = {
	commit: string; tag: string;                     // 묶음의 마지막 커밋과 그 판의 태그(덱의 ETag와 같은 꼴)
	at: number; from: number; count: number;         // 마지막과 처음 저장의 때(ms), 저장 횟수
	kind: VersionKind;
	difference: DeckDifference | null;               // 묶음이 시작하기 전의 판과 견준 것. 어느 쪽이든 JSON으로 읽을 수 없으면 null
};
// GET …/decks/<id>/history?before=<커밋>
200 { versions: DeckVersionJson[]; more: string | null }     // 30묶음까지. more를 before로 보내면 그 앞을 잇는다
// GET …/decks/<id>/history/<커밋> → 그 판의 deck.json 원문과 ETag. 없으면 404

// GET /decks/<id>/stops?generation=…&at=<커밋>          { …지금 응답, dropped: string[] }
// GET /decks/<id>/thumbnails/<n>?generation=…&comparison=…&at=<커밋>
```

**결정.**
- `content-landing`은 `deck-editing`을 import할 수 없다. 견주는 함수와 형식 판독기는 `ports.ts`로 받고 `compose.ts`와 `apps/cli/hub.ts`가 잇는다.
- 읽는 명령은 `git log --raw --no-abbrev --no-renames --diff-merges=separate --simplify-merges --date-order -z --format=… HEAD -- decks/<id>/deck.json`이다. `--first-parent`는 쓰지 않는다. 차례는 Git이 준 그대로 둔다. 충돌에서 한쪽을 버린 합치기도 목록에 있어야 맨 위의 판이 늘 지금의 덱이다. 첫 부모와의 차이만 보면 첫 부모 쪽을 남긴 합치기가 빠진다.
- 종류는 커밋 제목으로 가린다. 허브가 쓰는 제목은 `덱 <id> 저장`(뒤에 연산), `덱 <id> 생성`, `덱 <id> 복제 (원본 …)`, `덱 <원본> 구간 N개 이동 (받은 덱 …)`, 같은 꼴의 `이동 되돌리기`, `덱 <id> 삭제`, `덱 <id> 삭제 되돌리기`, `실험 작업 사본 저장`, `매체 추가`, `실험 작업 사본 보관`, `Merge …`다. 어느 것도 아니면 `other`다. 제목을 쓰는 곳과 읽는 곳이 같은 상수를 쓴다.
- 부모가 둘인 커밋은 제목과 무관하게 `merge`다. 줄인 이력에서는 덱을 바꾸지 않은 쪽의 부모가 빠지므로 `git rev-list --merges`로 따로 본다. 합치기는 버린 쪽의 덱과 견주고, 양쪽 모두와 다르면 첫 부모와 견준다.
- 같은 종류의 저장이 바로 앞 커밋에서 이어지고 사이가 10분 이하면 한 묶음이다. 나란히 간 브랜치의 저장은 원문이 같아도 묶지 않는다. `move`, `unmove`, `delete`, `undelete`, `merge`는 묶지 않는다. 고쳤다가 되돌려 원문이 처음과 같아진 묶음은 빼고 30묶음을 채운다. 형식 판이나 줄 바꿈만 달라진 판은 차이가 빈 채로 남는다.
- 지운 판(`delete`)은 `tag`가 빈 글이고 원문이 없다. 목록에는 남긴다.
- 원문은 한 번의 `git cat-file --batch`로 읽는다. 저장 500번을 1초 안에 읽는지 잰다.
- Git 저장소가 아닌 내용 폴더의 이력은 빈 목록이다.
- 그림에서 `at`을 받으면 그 판의 덱을 지금의 장면 코드와 테마로 연다. 지금 읽을 수 없는 구간은 빼고 `dropped`에 id를 적는다. id가 없는 구간은 빈 글로 적는다. 나머지는 지금 그림과 같은 캐시를 쓰므로 바뀌지 않은 구간은 다시 찍지 않는다.
- 실험이 라이브를 따라잡다 충돌을 푸는 동안에도 지난 판의 그림은 연다. 목록은 다른 읽기처럼 503이다.
- 리뷰에서 바꾼 것(2026-12-25): 제목의 괄호 안에 `restoreDeck`이나 `restoreSegment`가 있는 저장은 종류가 `restore`이고 묶지 않는다. 고치고 되돌린 저장을 한 묶음으로 만들면 되돌려 없앤 내용이 목록에서 사라진다.

- [ ] 단위 시험을 먼저 쓴다: 제목마다의 종류, 10분의 경계, 달라진 것이 없는 묶음, 30묶음의 이어 읽기, 읽을 수 없는 원문.
- [ ] 통합 시험을 쓴다: 실험을 앞당겨 합친 뒤와 따라잡은 뒤에도 라이브의 저장이 모두 있다. 이동과 되돌리기가 두 덱의 이력에 있다. 조상이 아닌 커밋, 다른 덱의 커밋, 짧은 해시는 404다. 실험의 이력은 그 실험의 `HEAD`에서 읽는다. 읽는 동안 저장이 기다리지 않는다.
- [ ] 옛 판의 그림을 시험한다: 장면의 칸이 바뀌어 읽을 수 없는 구간이 `dropped`에 있고 나머지 번호가 맞는다.
- [ ] 구현하고 Handbook의 주소 목록을 맞춘 뒤 push한다.

---

## 작업 13. 구간·이력·요청 명령

**파일.**
- 만들기: `content-landing/command-segment.server.ts`, `command-history.server.ts`, `command-requests.server.ts`, `deck-file.server.ts`(덱 파일 하나를 안전하게 바꾸는 법. `command-deck.server.ts`에서 함께 쓸 것을 옮긴다)와 시험.
- 고치기: `content-landing/{command.server,ports,index.server}.ts`, `deck-editing/index.server.ts`(구간 연산을 내보낸다), `apps/cli/hub.ts`, `docs/handbook/operations.md`, 스킬 넷(`authoring-decks`, `authoring-scenes`, `landing-content`, `replying-to-requests`).
- 시험: `tests/integration/hub-deck-command.test.ts`, `tests/integration/hub-request-command.test.ts`, `skills.test.ts`.

**계약.**

```text
hub deck segment dup <덱> <구간 id...>
hub deck segment rm  <덱> <구간 id...>
hub deck segment mv  <덱> <구간 id...> [--to <덱>] (--first | --last | --after <구간 id>) [--fit keep|redraw]
hub deck segment cp  <덱> <구간 id...> --to <덱> [--first | --last | --after <구간 id>] [--fit keep|redraw]
hub deck history [<덱>] [--more <커밋>] [--json]
hub deck restore <덱> <커밋>
hub request list [--deck <덱>] [--all] [--json]
hub request show <요청 id> [--deck <덱>] [--json]
```

```ts
/** 읽은 바이트가 그대로일 때만 바꾼다. 같은 폴더의 임시 파일에 쓰고 이름을 바꾼다 */
export function replaceDeckFile(site: Checkout, id: string, before: Uint8Array, after: Uint8Array): void;
```

**결정.**
- 종료 코드는 0 됐다, 1 하지 못했다, 2 쓰는 법이 틀렸다. 한 줄에 하나를 적고 칸은 ` · `로 나눈다. 제어 문자는 빈칸으로 바꾼다.
- **구간 명령.** `status`로 소유와 충돌을 확인하고, `scenes`로 장면 선언을 받고, 덱 파일을 읽어 `applyEdit`로 고친 뒤 `replaceDeckFile`로 쓴다. 덱 파일은 저장하지 않은 것도 읽는다. 편집기처럼 새 id, `part`, 씨앗, 만든 비율을 정하고, 고른 차례가 아니라 덱의 차례로 넣는다.
- 덱에 이미 잘못이 있으면 쓰지 않고 `hub deck check`를 권한다. 장면 선언이 없는 장면이면 「저장하지 않은 장면이 있으면 hub save를 먼저 실행하세요.」를 잇는다.
- 끝나면 덱마다 한 줄을 적는다: `talk · 구간 2개 복제 · 새 id <id>, <id>`. 새 id는 뒤이은 명령이 쓴다.
- `mv --to`는 받는 덱을 먼저 쓰고 원본에서 뺀다. 원본을 쓰지 못하면 받는 덱을 되돌리고 1로 끝난다. 되돌리지도 못하면 「구간이 두 덱에 남았습니다.」와 한쪽에서 뺄 `hub deck segment rm` 명령 둘을 적는다.
- 이어진 구간의 일부만 고르면 편집기와 같은 말로 알리고 진행한다. 덱의 마지막 구간은 지울 수 없다.
- **이력.** 서버 없이 작업 12의 함수로 읽는다. 덱을 생략하면 라이브에서 지운 덱을 새것부터 보인다: `<커밋 12자리> · <때> · <덱 id> · 구간 N개`.
- **되살리기.** `<커밋>`은 앞자리만 적어도 되고, 둘 이상이면 거절한다. 덱이 지금 있으면 `deck.json`만 그 판의 바이트로 바꾼다. 없으면 폴더째 되살린다. 준 커밋에 그 덱이 없고 첫 부모에 있으면(지운 커밋) 첫 부모의 것을 쓴다.
- 되살리기는 그 판을 지금 형식으로 읽을 수 없거나, 테마가 없거나, 매체가 `media/meta`에 등록되어 있지 않으면 무엇이 없는지 적고 멈춘다. 장면이 없으면 알리고 진행한다. 지운 커밋이 이 실험의 조상이 아니면 `hub catchup`을 먼저 하라고 적고 멈춘다.
- **요청 읽기.** 라이브와 실험 어디에서나 작업 파일에서 읽는다. 목록은 열린 것과 하는 중인 것만, `--all`이면 끝난 것까지 새것부터 보인다: `<id> · <상태> · <덱> · 3번 「<구간 이름>」 · 멈춤점 2 · <글의 첫 줄>`.
- 하나를 볼 때는 구간의 번호와 id, 장면 파일의 경로, 멈춤점, 지금 칸의 값, 영역, 글, 답을 보인다. 모양을 그대로 둔 구간이면 영역을 장면 안의 좌표로도 적는다. 대상이 없어졌으면 그 사실을 적는다.
- 명령의 요청과 응답 꼴이 그대로이므로 명령 버전을 올리지 않는다.

- [ ] 통합 시험을 먼저 쓴다. 빌드한 명령으로 돌린다: 네 구간 명령의 결과가 편집기의 같은 연산과 바이트까지 같다. 두 덱 가운데 뒤의 쓰기가 실패하면 받는 덱이 돌아오고 1이다. 읽은 뒤 바뀐 파일은 덮지 않는다. 허브가 맡은 실험, 라이브, 따라잡는 중에는 거절한다.
- [ ] 되살리기의 시험을 쓴다: 있는 덱은 `deck.json`만, 지운 덱은 요청과 제작 기록과 실행 권한까지 돌아온다. 테마나 매체가 없으면 아무것도 쓰지 않는다. 삭제보다 먼저 갈라진 실험은 안내하고 멈춘다.
- [ ] 요청 읽기의 시험을 쓴다: 열린 요청만, `--all`, 덱으로 거르기, 지워진 구간의 요청, 같은 id가 두 덱에 있을 때 `--deck`을 요구한다.
- [ ] 구현한다. 스킬에서 「번호로 구간을 찾아 JSON을 고친다」를 명령으로 바꾸고, 요청에 답하는 스킬의 첫 단계를 `hub request list`로 바꾼다. Handbook을 맞추고 push한다.

---

## 작업 14. 이력 화면 (소유자가 고른 뒤)

**파일.**
- 만들기: `deck-editing/{HistoryPanel,HistoryBar}.svelte`, `history.client.ts`(목록 읽기, 판 열기, 말로 적기)와 시험.
- 고치기: `deck-editing/{edit.client,edit.wire,edit.model,edit.decide,save-state.values,editor-session.client,editor.client,segment-list.client}.ts`, `EditorDeck.svelte`, `EditorPanels.svelte`, `SegmentList.svelte`, `SegmentItem.svelte`, `docs/handbook/{domain,verification}.md`.
- 시험: 세션과 연산의 단위 시험, `tests/e2e/editor-history.spec.ts`, `tests/e2e/hub-a11y.spec.ts`.

**계약.**

```ts
// EditJson에 더한다. deck은 이미 지금 형식으로 읽은 판이다
| { kind: 'restoreDeck'; deck: DeckJson }
| { kind: 'restoreSegment'; deck: DeckJson; id: string }     // 만든 비율이 다르면 그 구간에 canvas를 적는다

// editor.client.ts
export type Peek = { deck: DeckJson; commit: string; at: number; difference: DeckDifference; dropped: number; blocked: string | null };
EditorView.peek: (Peek & { now: DeckJson }) | null;           // 있는 동안 view.deck은 그 판이고 writable은 거짓이다
EditorSession.peek(next: Peek | null, segment?: string): void;
```

**결정.** 자리와 글은 고른 PoC의 캡처 이력-1…3을 따른다. 아래는 PoC에 없거나 다르게 정한 것이다.
- 보는 동안 온 바깥 변경은 지금 판에만 반영하고 보던 판은 그대로 둔다. 「지금 판」 표시는 `tag`와 `savedTag`를 견줘 붙인다.
- 저장하지 못한 편집이 있으면 이력을 열 수는 있어도 되돌릴 수 없다.
- 되돌리기는 편집 한 단계라 ⌘Z가 되돌린다. 알림은 `showResult`에 「취소」 단추다.
- 테마가 없거나 매체가 등록되지 않았거나 빠진 구간이 있으면 `blocked`에 까닭을 적고 「이 판으로 되돌리기」를 끈다. 매체는 붙여넣기와 같은 확인을 쓴다. 장면만 없으면 알리고 누를 수 있다.
- 없는 구간이 있어도 「이 구간만 되돌리기」는 보이는 구간에서 쓸 수 있다.
- 목록은 넓은 화면에서만 보던 구간으로 따라간다. 좁은 화면에서 목록을 굴리면 무대가 화면 밖으로 나간다. (작업 17에서 바꿨다. 목록 상자만 스크롤해 좁은 화면에서도 따라간다.)
- 커밋 제목의 연산 이름은 `restoreDeck`, `restoreSegment`다.
- 리뷰에서 바꾼 것(2026-12-25): 모두 저장한 덱이면 저장이 잠겨도 `tag`가 같은 맨 위의 판에 「지금 판」을 붙이고, 어긋났거나 저장하지 못했거나 목록을 읽지 못했으면 붙이지 않는다. 열지 못한 판은 남기지 않아 장면을 다시 지은 뒤에 저절로 열리지 않는다. 보내기 창을 연 뒤에 지난 판이 나타나도 지금 판의 구간을 보낸다.
- 리뷰에서 바꾼 것(2026-12-25): 이동한 구간을 ⌘Z나 이력에서 되찾은 뒤 「받는 덱에서 지우기」를 누르면, 그 구간이 빠지는 되돌리기와 다시 실행을 모두 거둔다. 거두지 않으면 구간이 두 덱에서 모두 사라진다. 새로 넣은 구간은 넣기 앞으로 되돌릴 수 있다.

- [ ] 연산의 시험을 먼저 쓴다: 되돌린 덱이 그 판과 같은 바이트이고 역연산이 지금 판으로 돌아온다. 이어진 구간 하나만 되돌리면 거절한다. 만든 비율이 다른 판의 구간은 `canvas`가 붙는다.
- [ ] 세션의 시험을 쓴다: 보는 동안 편집·저장·단축키가 막힌다. 바깥 변경이 와도 보던 판이 그대로이고 돌아오면 새 판이다.
- [ ] e2e를 쓴다: 판 고르기, 전체와 한 구간 되돌리기, 취소, 이전 이력 더 보기, 열 수 없는 판, 390px에서 무대가 보이는지.
- [ ] 구현하고 전후 캡처를 고른 PoC와 대조한 뒤 push한다.

---

## 작업 15. 비교, 승인, 돌려보내기의 서버

**파일.**
- 만들기: `content-landing/{experiment-changes,experiment-return}.server.ts`, `content-landing/experiment-changes.wire.ts`, route 둘(`api/w/[name]/changes`, `api/w/[name]/changes/return`).
- 고치기: `content-landing/{browser-experiment.server,experiment-service.server,request-service.server,ports,index.server}.ts`, `stage-build/{generation-pool,index}.server.ts`(바뀐 경로를 쓰는 장면), `apps/hub-server/compose.ts`, `docs/handbook/{architecture,operations}.md`.
- 시험: `tests/integration/experiment-changes.test.ts`, `tests/integration/browser-experiments.test.ts`.

**계약.**

```ts
// GET /api/w/<이름>/changes
type Side = { number: number; first: number; count: number; segment: SegmentJson };   // first는 덱 전체의 첫 정지 자리, count는 정지 자리의 수
type Cause = 'props' | 'scene' | 'code' | 'theme' | 'adjust' | 'canvas' | 'beats' | 'enter' | 'source' | 'pageFrame' | 'notes';
type ChangesJson = {
	live: string; head: string; base: string;                // 견준 세 커밋
	tag: string;                                              // 승인할 때 If-Match로 보내는 태그. 승인할 수 없으면 빈 글
	owner: 'hub' | 'files';
	blocks: { code: 'dirty' | 'catchup' | 'build' | 'both' | 'conflict' | 'readonly'; message: string }[];   // 비어 있으면 승인할 수 있다
	decks: {
		id: string; title: string; kind: 'changed' | 'added' | 'removed';
		canvas: { now: CanvasJson | null; next: CanvasJson | null }; settings: DeckSetting[]; theme: boolean;
		both: boolean;                                        // 합친 덱 설정에 두 쪽의 값이 섞인다
		segments: {
			id: string; kind: 'changed' | 'added' | 'removed' | 'moved'; moved: boolean; causes: Cause[]; both: boolean;
			behind: boolean;                                    // 라이브에서 고친 내용이 next의 그림에 없다. 승인하면 그대로 남는다
			now: Side | null; next: Side | null;
		}[];
	}[];
	outside: string[];                                        // 어느 구간과도 이어지지 않는 바뀐 경로
};

// POST /api/w/<이름>/changes/return
{ notes: { deck: string; segment: string; beat: number | null; text: string }[] }    // 1개에서 50개. beat는 멈춤점의 진행도
201 { commit: string; requests: string[] }
409 { message: string; gone: { deck: string; segment: string }[] }                   // 하나라도 가리킬 곳이 없으면 아무것도 쓰지 않는다

// 승인은 지금 있는 POST /api/experiments의 { action: 'land', name }이다. If-Match는 위의 tag다
```

**결정.**
- 바뀐 구간은 라이브와, 라이브에 실험을 합친 결과를 견줘 정한다. 라이브에서만 바뀐 구간은 싣지 않는다. 한쪽만 나아갔으면 그쪽이 합친 결과다. 합친 결과를 모르면(충돌, 따라잡는 중, 읽기 전용, 공통 조상 없음) 공통 조상과 실험을 견준다. 그때는 승인이 이미 막혀 있다.
- 합치면 실험이 바꾼 구간은 화면에 보인 것이, 나머지는 라이브의 것이 되어야 한다. 합친 덱에 기대한 값으로 한 번만 나오지 않거나, 그 구간의 장면이나 테마에 두 쪽의 수정이 섞인 구간은 `both`다. 어긋난 구간은 실험이 바꾸지 않았어도 싣는다. 덱 설정이 어긋났으면 덱의 `both`가 참이다.
- 실험의 그림이 합친 뒤와 다르고 그 차이가 라이브에서 왔으면 `behind`다. 막지 않는다.
- 장면 코드는 바뀐 경로를 두 세대의 `sceneInputs`에서 찾아 그 장면을 쓰는 합친 구간에 `code`를 붙인다. 작업 공간을 열지 못했거나 세대가 아직 지금 파일의 것이 아니면 바뀌는 구간을 놓칠 수 있으므로 `build`로 막는다. 테마 폴더가 바뀌면 그 테마를 쓰는 합친 덱에 `theme`을 참으로 하고 구간의 까닭에 `theme`을 넣는다.
- 태그와 두 커밋은 쓰기 차례 안에서 함께 정하고, 견주기와 시험 병합은 차례를 내준 뒤에 한다.
- **막는 까닭.** 저장하지 않은 파일 변경은 `dirty`, 따라잡는 중은 `catchup`, 실험의 마지막 빌드 실패와 바뀐 장면을 쓰는 구간을 가리지 못한 것은 `build`, `both`인 구간이나 덱이 있으면 `both`, 충돌하거나 합친 덱을 읽을 수 없으면 `conflict`(파일 이름을 함께 적는다), 이 허브에서 합칠 수 없는 작업 공간은 `readonly`다. 문장에 무엇을 하면 풀리는지 적는다. 파일 편집자가 맡은 실험이면 `hub catchup`이나 `hub save`를, 허브가 맡은 실험이면 화면의 단추를 가리킨다.
- **승인.** `land`만 파일 편집자가 맡은 실험에도 연다. 나머지 동작은 지금처럼 허브가 맡은 실험에만 한다. 태그가 맞아도 `dirty`, `both`, `conflict`이면 409다. 장면 파일이 바뀌었으면 `build`도 본다. 바뀌지 않았으면 작업 공간을 열지 않는다. 합친 뒤에도 소유와 감시가 그대로다. 검사가 거절하면 `hub land`와 같은 까닭을 준다.
- **돌려보내기.** 파일 편집자가 맡은 실험이면 자동 저장과 같은 저장을 한 번 하고, 막혀 있으면 그 까닭을 409로 준다. 요청 파일을 모두 한 커밋에 더한다. 제목은 `요청 N개 등록`이다. 후보 전체 검사는 건너뛰고 요청 파일의 검사는 그대로 한다.
- 구간이 실험에서 지워졌으면 남아 있는 앞 구간(없으면 뒤 구간)을 가리키고 글 앞에 「지워진 구간 「<이름>」(<id>)에 대한 요청입니다.」를 붙인다. 덱이 없거나 읽을 수 없거나 구간이 없으면 `gone`이다.
- 기다리는 사이 실험이 바뀌어도 돌려보내기는 받는다. 글이 가리키는 것은 커밋이 아니라 구간이다.

- [ ] 통합 시험을 먼저 쓴다: 무작위로 고친 라이브와 실험에서 막지 않은 목록이 실제로 합친 결과와 맞다. 라이브에서만 바뀐 구간이 없다. 새 구간·지운 구간·옮긴 구간과 까닭이 맞다. 장면 코드를 고치면 그 장면의 구간만, 함께 쓰는 파일을 고치면 쓰는 장면 모두가 나온다. 맞닿은 줄의 충돌이 승인 전에 `conflict`다.
- [ ] 승인의 시험을 쓴다: 파일 편집자가 맡은 실험을 합치고 소유가 그대로다. 본 뒤 저장이 하나 생기면 412이고 라이브가 그대로다. `both`는 태그가 맞아도 거절한다. 다른 동작은 여전히 403이다.
- [ ] 돌려보내기의 시험을 쓴다: 빌드가 깨진 실험에도 쓴다. 지워진 구간은 이웃을 가리킨다. 셋 가운데 하나가 `gone`이면 아무것도 쓰지 않는다. 저장이 막혀 있으면 까닭이 나온다. 에이전트의 작업 폴더에 파일이 보이고 다음 자동 저장이 그것을 되돌리지 않는다.
- [ ] 구현하고 Handbook의 소유 규칙과 주소 목록을 맞춘 뒤 push한다.

---

## 작업 16. 비교 화면 (소유자가 고른 뒤)

**파일.**
- 만들기: 슬라이스 `deck-review`(`ChangesPage.svelte`, `PairPicture.svelte`, `changes.client.ts`, `changed-values.wire.ts`, `same-picture.client.ts`, `index.ts`), route `(hub)/w/[name]/changes`.
- 고치기: `hub-shell/{ExperimentDialog,WorkspaceMenu,HubShell}.svelte`(여는 자리), `docs/handbook/{purpose,architecture,domain,verification}.md`, 스킬 `landing-content`, `authoring-decks`.
- 시험: 단위 시험, `tests/e2e/deck-review.spec.ts`, `tests/e2e/hub-a11y.spec.ts`.

**결정.** 자리와 글은 고른 PoC의 캡처 비교-1…5를 따른다. 아래는 PoC에 없거나 다르게 정한 것이다.
- 그림은 지금 있는 작은 그림의 주소를 쓴다. 두 화면을 살아 있는 채로 띄우면 쪽이 멈춘다.
- `behind`인 구간에는 「라이브에서 고친 내용은 이 그림에 없습니다. 승인하면 그대로 남습니다.」를 적는다.
- 까닭이 `code`뿐인 구간은 두 쪽의 멈춘 그림을 정지 자리마다 견줘 모두 같으면 「멈춘 화면이 같은 구간 N개」에 접는다. 다르면 처음 다른 자리에서 연다. 견주지 못하면 접지 않는다.
- 「바뀐 값」은 장면이 선언한 칸의 이름으로 적는다. 목록은 같은 줄을 맞춘 뒤 남은 줄만 보인다.
- 「발표로 열기」는 보고 있는 정지 자리에서 연다(`#at=<n>`).
- 고칠 점은 구간마다 모으고 한 번에 보낸다. 쓰던 글은 이 탭에 남겨 두었다가 돌려보낸 뒤 지운다. 새로 고쳐도 남는다.
- 보는 동안 실험이나 라이브가 바뀌면 「내용이 바뀌었습니다. 다시 보세요.」와 다시 읽는 단추를 보이고, 승인을 끈다. 쓰던 글과 보던 구간은 남긴다.
- 「부탁할 글 복사」는 늘 누를 수 있다. 돌려보낼 수 없는 덱에서는 이 글이 유일한 길이다.
- 휴대폰에서는 위아래로 놓고 「지금」「바뀐 것」을 그림마다 적는다.

리뷰에서 바꾼 것이다.
- 비교가 그림을 그릴 두 세대의 이름(`built`)도 준다. 장면을 짓는 동안에는 글만 바뀐 실험도 `build`로 막고, 그동안에는 견주거나 접지 않는다. 다 지으면 그림을 새로 받아 견준다.
- 돌려보낸 답이 그 바로 앞의 커밋(`parent`)을 준다. 먼저 저장한 수정이 끼었으면 다시 보게 한다.
- 실험에 커밋이 더해지면 무엇이 바뀌었든 알린다. 장면만 저장한 커밋도 비교 화면에 닿는다.
- 다시 읽어도 보던 덱에 머문다. 목록에서 빠진 구간에 쓰던 글은 남긴 글과 함께 보인다.
- 보내기 바로 앞에 보내는 글을 적어 두고, 답을 받지 못한 채 다시 열면 요청 목록을 먼저 보게 한다.
- `both`가 있으면 `conflict`는 따로 알리지 않는다. 공통 커밋이 없는 실험은 새 실험으로 옮기라는 `conflict`만 알린다.

- [ ] 단위 시험을 먼저 쓴다: 까닭마다의 값, 목록의 앞에 한 줄을 더한 경우, 두 그림의 견주기.
- [ ] e2e를 쓴다: 넘기기, 접힌 구간 펼치기, 모아서 돌려보내기, 새로 고친 뒤의 글, 본 뒤 바뀐 실험, 막힌 까닭마다의 글, 승인, 390px.
- [ ] 구현하고 전후 캡처를 고른 PoC와 대조한다. 스킬의 순서를 「`hub save` → `hub deck check` → 비교 주소 → 승인을 기다림」으로 바꾸고 push한다.

---

## 작업 17. 편집기의 불편 고치기

편집기를 처음부터 끝까지 써 보며 찾은 스무 가지 가운데 배치를 바꾸지 않고 고칠 수 있는 일곱을 먼저 고친다. 나머지는 시안을 보인 뒤 정한다.

**파일.**
- 만들기: `deck-editing/present-link.client.ts`와 시험, `tests/e2e/editor-present.spec.ts`.
- 고치기: `deck-editing/{SegmentList,SegmentItem,SegmentStop,InspectorInput,InspectorList,InspectorFields,Inspector,EditorPanels,EditorDeck}.svelte`, `deck-editing/{segment-list,segment-reference,inspector,free-layout,editor}.client.ts`, `deck-editing/{editor-tab,editor-pins}.svelte.ts`, `requests/{PinComposer.svelte,pin.client.ts}`, `hub-shell/{CommandPalette.svelte,editor-commands.svelte.ts}`.

**결정.**
- 여러 줄 칸의 Esc는 쓴 글을 확정하고 칸을 떠난다. 한 줄 칸과 수 칸의 Esc는 그대로 취소다. 되살릴 길이 없는 취소로 긴 노트를 잃는 것을 막는다.
- 목록의 그림은 그 구간의 모양이나 기준 시각이 달라질 때만 다시 받고, 그동안 앞의 그림을 흐리게 둔다. 덱을 저장할 때마다 모든 그림을 시계로 바꾸면 고치지 않은 구간까지 자리를 잃는다. 같은 묶음의 앞 구간이 쓴 시간도 기준 시각에 들어간다. 그림마다 청한 때의 값을 적어 두어, 장면을 다시 빌드한 뒤에 옛 그림을 새 그림으로 여기지 않는다. 장면이 빠졌다가 돌아왔을 때 남겨 둔 주소로 그림을 받지 못하면 그 그림을 잊고 지금 주소로 다시 청한다.
- 목록은 지금 구간의 줄 전체를 보인다. 목록 상자만 스크롤하므로 좁은 화면에서도 무대가 밀려나지 않는다.
- 무대에서 목록 항목의 글을 고르면 속성의 목록 칸이 그 항목을 열고, 가장 안쪽 목록에서 항목의 차례가 바뀌면 함께 간다. 「순서 이동」으로 옮겨 보는 동안에는 따라가지 않는다. 목록 칸에서 다른 항목을 고르거나 항목을 더하거나 지우면 무대에서 다시 고를 때까지 그 번호에 머문다.
- 자유 배치의 「추가」는 고른 상자의 옆에 글 상자를 놓는다. 앞에서는 첫 상자의 사본이 같은 자리에 겹쳤다. 그 자리에도 상자가 있으면 빈 자리가 나올 때까지 비켜 간다.
- 요청의 대상은 「3번 「제목」」으로 적는다. 제목이 길면 제목만 줄이고 멈춤점과 영역은 남긴다.
- 「발표」는 머리줄의 단추와 명령 팔레트에 둔다. 저장하지 않은 편집이 있으면 누른 그때 빈 탭을 열고 저장이 끝나면 발표를 연다. 저장을 기다린 뒤에 여는 창은 브라우저가 막는다.

- [ ] 고침마다 시험을 먼저 쓰고, 고치기 전의 코드에서 실패하는지 본다.
- [ ] 핀 작성 화면의 기준 그림을 두 엔진에서 새로 만들고 눈으로 본다.
- [ ] 전후 캡처를 보이고 push한다.

---

## 갈래가 끝나면

1차 계획의 「갈래가 끝나면」과 같다. 갈래마다 PR 하나이고, 작업 14와 16은 앞 작업과 다른 PR로 낸다. 자(작업 13)와 차(작업 15)는 내용 리포지토리의 파일과 커밋을 쓰므로 리뷰를 더 엄격히 받는다. 새 화면(14, 16)은 소유자가 확인한 뒤 머지한다.

## 미룬 것

- 지난 판의 제작 기록과 요청을 함께 되돌리기. 명령의 되살리기는 지운 덱에만 폴더째 한다.
- 한 번에 보내는 연산 이름이 2,048바이트를 넘으면 이름을 싣지 않으므로, 그 안의 되돌리기는 앞뒤의 저장과 한 묶음이 될 수 있다.
- 이력에서 되찾은 구간을 「받는 덱에서 지우기」로 지우면 받는 덱에서 그 뒤에 고친 내용도 함께 빠진다. 받는 덱의 이력에는 남는다.
- 모두 저장한 덱을 다시 읽다가 실패하면 다음에 읽을 때까지 「지금 판」 표시가 없다. 「지금 판 보기」와 Esc는 그대로 쓴다.
- 편집기의 나머지 불편: 장면 고르개의 그림, 본문과 노트의 검색, 긴 덱에서 다섯 장만 보이는 목록, 올리는 동안 비는 무대, 여러 구간의 전환, 서로 다른 구간을 고친 충돌, 휴대폰에서 무대로 돌아가기, 목록을 지나는 Tab 170번, 좁은 무대, 떠나기 전에 저장되지 않는 긴 글, 자유 배치의 겹친 칸, 뜻이 흐린 이름과 고른 탭의 색. 시안을 보인 뒤 정한다.
- 자유 배치의 「추가」에서 글·그림·도형을 바로 고르기와, 무대의 글을 두 번 눌러 그 칸으로 가기.
- 표처럼 목록 안에 목록이 있는 장면에서 바깥 항목을 옮기면 무대가 같은 번호에 온 다른 글을 고르고, 안쪽 목록 칸은 첫 항목으로 돌아간다. 되돌리면 무대는 처음 글을 다시 고르지만 바깥 목록 칸은 옮긴 자리에 남는다. 무대가 옮긴 글을 가장 안쪽 목록에서만 찾기 때문이고, 작업 17 전에도 같았다.
- 목록 칸은 고른 항목을 번호로만 기억한다. 옮긴 뒤 되돌리면 그 번호에 온 다른 항목이 열린다. 앞 항목과 함께 번호 대신 내용으로 알아보게 고친다.
- 장면의 판이 올라 칸이 잠긴 구간을 편집기에서 새 판으로 바꾸기. 지금은 덱 파일의 `props`와 `sceneVersion`을 직접 고친다.
- 요청 목록은 대상을 구간 id로 적는다. 읽는 자리에 덱이 없다.
- 편집기를 열 때 덱을 두 번 읽는다. 여는 자리(`editor-entry`)와 저장기가 따로 읽는다.
- 편집기를 여는 사이에 서버가 다시 시작하면 무대가 검은 채로, 목록의 그림이 「다시」로 남는다. 새로 고치면 돌아온다.
- 발표 주소를 편집기와 비교 화면이 따로 만든다. 슬라이스는 서로 가져오지 않으므로 합치려면 공통 자리로 옮겨야 한다.
- 겹쳐 보기에 쓸 더 큰 그림. 작은 그림을 겹쳐도 자리의 차이는 보인다.
- 실험끼리의 비교와 여러 실험의 한꺼번에 승인.
- 비교 화면에서 고른 구간만 합치기. 커밋을 나누어야 한다.
- 라이브에만 있는 구간이나 덱이 실험에서 고친 장면이나 테마를 쓰면 승인 뒤 그림이 달라진다. 지금은 목록에 싣지 않는다.
- `decks/<id>/requests`가 폴더가 아니라 커밋된 파일이면 돌려보내기가 늘 다시 보내라고만 답한다.
- 돌려보내기 도중 프로세스가 죽거나 답을 잃은 뒤 요청 목록을 보지 않고 다시 보내면 요청이 두 벌이 될 수 있다. 서버가 같은 글인지 가리려면 화면이 요청의 id를 정해 보내야 한다.
- 막힌 목록을 보는 동안 장면이 새로 빌드돼도 장면의 선언은 다시 읽지 않는다. 새로 생긴 칸의 이름은 「다시 읽기」를 누르면 나온다.
- `hub land`와 `hub catchup`은 비교의 판정을 지나지 않는다. 충돌 없이 두 값이 섞이거나 구간이 되살아나도 합친다.
- 목록의 번호는 실험의 덱에서 센 것이다. 양쪽이 서로 다른 구간을 옮기거나 더했으면 합친 뒤의 번호와 다를 수 있다.
- 승인 한 번에 병합을 두 번 한다. 시험 병합의 객체는 내용 저장소에 남는다.
- 장면까지 고친 실험을 승인할 때 작업 공간이 닫혀 있으면 첫 빌드가 끝날 때까지 쓰기 차례를 쥔다. 비교 화면을 보고 승인하면 이미 열려 있다.
- 공통 조상이 둘 이상인 이력에서는 합칠 수 있는 실험을 막을 수 있다. `hub catchup`을 한 번 하면 풀린다.
- 라이브의 마지막 빌드가 실패한 동안에는 실패하기 전의 세대로 장면을 가린다. 그 뒤 라이브의 장면이 새로 쓰기 시작한 파일을 실험이 고쳤으면 그 구간이 목록에 없을 수 있다. 이때도 막으면 라이브를 고치는 실험까지 승인할 수 없다.
- 통합 시험 `hub-land`의 「허가를 잃거나 검사 도중 바깥 파일이 달라지면 …」이 전체 파일을 돌릴 때 한 번 실패했고 따로 세 번은 통과했다.
