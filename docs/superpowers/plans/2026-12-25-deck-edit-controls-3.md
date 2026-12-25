# 덱 편집 기능 3차 구현 계획: 다른 덱으로 복사·이동, 덱 검사 명령

2026-12-25 · 묶음 5, 6 · [설계](../specs/2026-12-24-deck-edit-controls-design.md) 6.9, 6.13, 6.14 · 앞 계획 [1차](2026-12-24-deck-edit-controls.md), [2차](2026-12-25-deck-edit-controls-2.md)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement your lane task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**목표.** 고른 구간을 다른 덱으로 복사하거나 옮긴다. 옮기기는 두 덱을 커밋 하나로 바꾸고 되돌릴 수 있다. 덱 파일의 잘못과 화면에서 넘치는 자리를 명령 하나로 찾고, `hub check`와 `hub land`가 어느 구간의 어느 칸이 왜 틀렸는지 알린다.

**구조.** 두 덱의 새 내용은 브라우저가 있던 편집 연산으로 만들고, 서버는 같은 커밋에서 두 태그를 대조한 뒤 `tx.save` 한 번으로 쓴다. 덱 검사는 `hub pdf`와 같은 길로 서버 없이 내용 폴더를 빌드하고, 캡처 창구로 멈춤점을 차례로 그려 잰다.

**갈래.** 두 갈래를 나란히 짓는다.

| 갈래 | 작업 | 브랜치 | 먼저 있어야 하는 것 |
| --- | --- | --- | --- |
| 바 | 9 → 10 | `t3/deck-move`, 그 위에 `t3/deck-send` | 9는 1차 작업 1·2·4(붙여넣기, `ids`를 받는 연산, 두 태그의 답 판정). 10은 1차 작업 3까지 |
| 사 | 11 | `t3/deck-check-command` | 1차 작업 3, 머지된 #79(검사를 쓰기 차례 밖으로)와 #80(가장자리에서 잘린 글) |

## 모든 작업에 걸리는 조건

- 1차 계획의 「모든 작업에 걸리는 조건」을 그대로 지킨다.
- 두 덱 가운데 하나만 바뀐 상태를 남기지 않는다. 어쩔 수 없는 경우(편집기의 ⌘Z)에는 구간이 두 덱에 남는 쪽을 고르고 그 사실을 알린다.
- 답을 받지 못한 쓰기 요청은 다시 보내지 않는다. 두 덱을 읽어 결과를 확인한다.
- 라이브와 실험 사이는 지금처럼 클립보드로만 건넌다. 창에는 같은 작업 공간의 덱만 있다.

## 리뷰에서 먼저 볼 것

1. 옮기는 요청이 도는 동안의 편집, 되돌리기, 알림, 탭 닫기. 그 사이의 편집이 사라지거나 이력이 지워지지 않아야 한다. (작업 9)
2. 답을 잃은 이동과 되돌리기. 두 덱을 읽기 전에는 되었다고도 안 되었다고도 말하지 않아야 한다. (작업 9·10)
3. 받는 덱을 고른 뒤 다른 탭이 그 덱을 고친 경우. 놓을 자리의 구간이 없어졌으면 다시 고르게 해야 한다. (작업 10)
4. 만든 비율이 섞인 구간들을 비율이 다른 덱에 붙이는 경우. 구간마다 만든 비율이 맞게 적혀야 한다. (작업 10)
5. 검사하는 동안 고친 덱과, 준비하지 못한 멈춤점 뒤의 멈춤점. 검사하지 못한 자리를 통과로 세지 않아야 한다. (작업 11)

---

## 작업 9. 두 덱을 한 커밋에 바꾸는 저장

**파일.**
- 만들기: `content-landing/deck-move.server.ts`, `content-landing/deck-move.wire.ts`(본문 읽기), `deck-editing/move.client.ts`, route 둘(`api/decks/[id]/move`, `api/w/[name]/decks/[id]/move`).
- 고치기: `content-landing/{deck-service,deck-removal,write-service}.server.ts`(답 판정을 함께 쓴다), `deck-editing/{save,editor-session,editor}.client.ts`, `deck-editing/index.ts`, `docs/handbook/{architecture,operations}.md`.
- 시험: `tests/integration/deck-move.test.ts`, `save.test.ts`, 세션의 단위 시험.

**계약.**

```ts
// POST …/decks/<원본>/move, If-Match: "<원본의 태그>"
{ to: { id: string; etag: string }; count: number; undo: boolean; from: DeckJson; deck: DeckJson }   // from은 원본의 새 내용, deck은 받는 덱의 새 내용
200 { commit: string; from: { etag: string }; to: { etag: string } }
412 { changed: ('from' | 'to')[]; message: string }
422 { message: string; issues: { deck: 'from' | 'to'; rule: string; path: string; message: string }[] }

// move.client.ts
export type MoveOutcome =
	| { state: 'moved'; commit: string; from: string; to: string }            // 두 덱의 새 태그
	| { state: 'refused'; changed: ('from' | 'to')[]; message: string }       // 두 덱 모두 그대로다
	| { state: 'unknown' };                                                   // 답을 받지 못했다
export function moveDecks(input: DeckAddress & {
	etag: string; to: { id: string; etag: string }; count: number; undo: boolean; from: DeckJson; deck: DeckJson; signal: AbortSignal; request?: typeof fetch;
}): Promise<MoveOutcome>;

// save.client.ts. 저장기를 잡아 둔 채 다른 요청이 이 덱을 바꾼다. send가 새 태그를 주면 deck이 저장된 판이 되고, null이면 서버에서 다시 읽는다
transfer(deck: DeckJson, send: (tag: string) => Promise<string | null>): Promise<boolean>;

// editor.client.ts. 성공하면 change가 이력 한 칸이 된다. 되돌릴 때는 이동하기 전의 원본을 to로 받아, 이력의 마지막 칸을 되돌린 덱이 그것과 같을 때만 보낸다
export type UndoMove = { kind: 'undo'; to: DeckJson };
export type Transferred = 'done' | 'failed' | 'changed' | 'reset';   // changed는 뒤에 고친 것이 있어서, reset은 이력이 비워져서 보내지 않은 것이다
EditorActions.transfer(
	change: EditJson | UndoMove, send: (at: { tag: string; before: DeckJson; after: DeckJson }) => Promise<string | null>,
	target?: PreviewTargetJson, focus?: boolean
): Promise<Transferred>;
```

**결정.**
- 본문은 1,100 KiB, 덱 하나는 지금 저장처럼 512 KiB까지다. 겹친 열쇠, 모르는 열쇠, 1보다 작거나 정수가 아닌 `count`, 원본과 같은 `to.id`는 400이다.
- 두 파일을 같은 `head`에서 읽는다. 태그가 다르거나 없는 덱은 `changed`에 모두 적어 412로 답한다. 문장은 「그 사이 덱이 바뀌어 옮기지 않았습니다.」다.
- 두 덱을 저마다 `encode`로 검사하고 문제를 함께 모아 422로 답한다. 새 내용이 지금 파일과 같은 덱이 있으면 400이다.
- 커밋 제목은 `덱 <원본> 구간 3개 이동 (받은 덱 <받는 덱>)`, 되돌릴 때는 `덱 <원본> 구간 3개 이동 되돌리기 (받은 덱 <받는 덱>)`다. 이력(묶음 8)이 두 덱에서 이 제목을 읽는다.
- 브랜치를 옮긴 뒤의 문제와 중단 기록은 덱 삭제와 같은 판정을 함께 쓴다(503). 실험이면 `workspaceSaved`를 한 번 부른다.
- **저장기.** `transfer`는 `savedTag`가 있을 때만 시작한다. 도는 동안 `writable`은 거짓이고 조회와 저장은 끝난 뒤로 밀린다. 성공하면 새 태그와 `deck`을 저장된 판으로 삼은 뒤 밀린 조회를 한다. 태그가 같으므로 이력이 남는다. 실패하면 서버의 판을 다시 읽는다. 해제된 뒤에 온 답은 버린다.
- **세션.** `transfer`는 저장을 따로 보내지 않는 점만 빼고 `commit`과 같다. 연산을 덱에 적용해 보고 거절되면 보내지 않는다. 커밋 제목의 이름은 쓰지 않는다.
- `moveDecks`는 4xx만 `refused`로, 5xx와 끊긴 요청과 시간 초과는 `unknown`으로 돌린다.

- [ ] 통합 시험을 먼저 쓴다: 옮기면 커밋이 하나이고 바뀐 파일이 둘이다. 두 태그 가운데 하나만 낡아도 두 파일의 바이트와 `HEAD`가 그대로다. 받는 덱의 구간 하나가 잘못이면 `issues`의 `deck`이 `to`다. 되돌리면 두 파일이 처음 바이트다. 요청 도중 검사가 실패하면 그대로다. 실험에서도 같고, 파일 편집자가 맡은 실험은 403이다.
- [ ] 저장기의 시험을 쓴다: 보내는 동안 온 알림은 조회를 끝난 뒤로 미루고 이력을 바꾸지 않는다. 고치는 중이면 시작하지 않는다. `null`이면 다시 읽는다. 보내는 동안 `confirm`은 거절된다.
- [ ] 세션의 시험을 쓴다: 옮긴 뒤 되돌리기 한 번에 구간이 돌아오고 다시 하기로 빠진다. 실패하면 이력과 고른 구간이 그대로다.
- [ ] 구현한다. Handbook의 저장 절과 주소 목록을 맞추고 push한다.

---

## 작업 10. 보내기 창과 비율이 다른 붙여넣기

**파일.**
- 만들기: `deck-editing/segment-send.client.ts`, `SegmentSend.svelte`와 시험.
- 고치기: `edit.{client,wire,model,decide}.ts`(`canvas`를 아는 복사), `editor-clipboard.client.ts`, `SegmentMenu.svelte`, `EditorDeck.svelte`, `editor.client.ts`(덱 목록 받기), `editor-pins.svelte.ts`와 `requests/PinComposer.svelte`(구간을 가리키는 열린 요청의 수), 편집 route 둘, `hub-ui/parts/result-toast.ts`(둘째 단추), `docs/handbook/{domain,verification}.md`, `skills/authoring-decks`.
- 시험: 단위 시험, `tests/e2e/editor-send.spec.ts`, `tests/e2e/hub-a11y.spec.ts`.

**계약.**

```ts
// edit.client.ts
export type ClipJson = { deckId: string; canvas?: DeckJson['canvas']; segments: SegmentJson[] };   // canvas는 복사한 덱의 비율. 없으면 붙이는 덱과 같다고 본다
| { kind: 'duplicate'; index: number; ids: string[]; parts: string[]; clip: ClipJson; redraw?: true }

// segment-send.client.ts
export type DeckChoice = { id: string; title: string; canvas: DeckJson['canvas']; theme: string; segmentCount: number };
export type Receiver = { deck: DeckJson; tag: string };
export type Place = 'first' | 'last' | { after: string };
export function openReceiver(address: DeckAddress, scenes: SceneMetaListJson, signal: AbortSignal): Promise<{ ok: true; receiver: Receiver } | { ok: false; message: string }>;
export function receive(receiver: Receiver, clip: ClipJson, at: { place: Place; redraw: boolean; freshId(): string }, scenes: SceneMetaListJson):
	{ ok: true; deck: DeckJson; ids: string[] } | { ok: false; message: string };
// result-toast.ts. second는 action 왼쪽에 흐리게 놓는 단추다. 단추가 하나라도 있으면 30초다
showResult(message: string, options?: { id?: string; action?: ResultAction; second?: ResultAction }): void;

/** 답을 받지 못한 이동의 결과. moved는 원본에 있던 id, ids는 받는 덱에 새로 준 id다 */
export function settled(at: { undo: boolean; moved: string[]; ids: string[] }, from: DeckJson | null, to: DeckJson | null): 'done' | 'not-done' | 'unclear';
```

**결정.**
- **복사의 비율.** 구간을 만든 비율은 구간의 `canvas`이고 없으면 `clip.canvas`다. 붙이는 덱과 같으면 `canvas`를 지우고, 다르면 만든 비율을 적는다. `redraw`면 새로 적은 것에 `fit: 'redraw'`를 붙인다. 이미 `canvas`가 있던 구간의 `fit`은 그대로 둔다. ⌘V는 모양 그대로 붙인다. `canvas`가 없는 옛 클립보드 글도 받는다.
- **메뉴.** 잘라내기 아래에 구분선을 두고 「다른 덱으로 복사…」, 「다른 덱으로 이동…」을 넣는다. 읽기 전용이면 복사만 켠다. 다른 덱에는 쓸 수 있어도 실험 전체가 읽기 전용이면 창에서 까닭을 알린다.
- **창.** 제목은 「구간 N개를 다른 덱으로 보내기」다. 차례로 복사 | 이동, 덱 검색, 덱 목록(제목, 비율, 구간 수. 제목이 같은 덱에는 id를 함께 적는다), 놓을 자리(맨 앞, 「3번 「…」 뒤」, 맨 뒤. 처음 값은 맨 뒤), 비율이 다른 구간이 있으면 「받는 덱은 16:10입니다」와 모양 그대로 | 다시 그리기다. 이 덱은 목록에서 뺀다.
- **알리는 글.** 해당할 때만 적는다. 「덱 전체 글자의 크기, 글꼴, 굵기는 받는 덱의 설정을 따릅니다.」, 「글꼴과 색은 받는 덱의 테마(<이름>)로 바뀝니다.」, 이동이면 「열린 요청 N건은 원래 덱에 남습니다.」, 이어진 구간의 일부만 골랐으면 「이어진 구간 M개 가운데 일부입니다.」.
- 보낼 구간은 창을 열 때 정한다. 여는 동안 원본에서 없어진 구간이 있으면 보내지 않고 「고른 구간이 바뀌었습니다. 다시 고르세요.」를 알린다.
- **복사.** 지금 있는 덱 저장(`PUT`, `If-Match`)으로 받는 덱 하나만 쓴다. 저장하지 않은 편집이 있어도 보낼 수 있다.
- **이동.** 쌓인 편집을 먼저 저장하고 기다린다. 저장이 막혀 있으면 이동을 시작하지 않고 까닭을 적는다. 도는 동안 단추는 「이동 중」이고 창을 닫을 수 없다. 성공하면 삭제와 같은 규칙으로 다음 구간을 고른다.
- 받는 덱이 바뀌었으면 창을 그대로 두고 자리 목록을 다시 읽은 뒤 「받는 덱이 그 사이 바뀌었습니다. 놓을 자리를 확인하고 다시 누르세요.」를 적는다. 원본이 바뀌었으면 창을 닫고 지금의 충돌 띠를 따른다.
- 답을 받지 못했으면 두 덱을 다시 읽는다. `done`이면 성공으로 잇고, `not-done`이면 「옮기지 못했습니다. 두 덱 모두 그대로입니다.」, `unclear`나 읽지 못했으면 「옮겼는지 확인하지 못했습니다. 두 덱을 확인하세요.」를 알린다.
- **결과.** 「구간 N개를 「<제목>」 덱으로 복사했습니다.」 / 「… 이동했습니다.」를 「덱 열기」, 「되돌리기」와 함께 30초 알린다. 「덱 열기」는 받는 덱의 첫 새 구간을 연다.
- **되돌리기.** 복사는 받는 덱의 앞 내용을, 이동은 두 덱의 앞 내용을 방금 받은 태그로 보낸다. 원본의 저장된 태그가 이동 직후와 다르거나 412면 「그 뒤에 고친 내용이 있어 되돌리지 않았습니다.」를 알린다. 이동의 되돌리기는 편집기 이력의 마지막 칸을 되돌린 것으로 남는다.
- **⌘Z.** 옮긴 구간이 편집기의 되돌리기로 모두 돌아오면 앞 알림을 걷고 「되돌린 구간이 「<제목>」 덱에도 남아 있습니다.」와 「받는 덱에서 지우기」를 알린다. 지울 때는 받는 덱을 다시 읽어 그 id만 뺀다.
- 편집기를 떠나면 되돌리기가 딸린 이동 알림을 걷는다. 이동은 커밋으로 남아 있으므로 이력에서 되돌릴 수 있다.

- [ ] 비율의 시험을 먼저 쓴다: 16:10 덱의 구간을 16:9 덱에 붙이면 `canvas`가 1280×800이고 원래 덱에 다시 붙이면 없다. 16:10 덱 안에 있던 16:9로 만든 구간을 16:9 덱에 붙이면 `canvas`가 없다. `redraw`면 새로 적은 구간에만 `fit`이 붙는다. `canvas`가 없는 클립은 지금과 같은 결과다.
- [ ] `receive`와 `settled`의 시험을 쓴다: 놓을 자리의 구간이 없어짐, 빈 덱, 이어진 묶음의 새 `part`, 두 덱의 네 가지 조합.
- [ ] e2e를 쓴다: 둘을 골라 옮기면 두 덱의 파일이 함께 바뀌고 커밋이 하나다. 되돌리기로 두 파일이 처음 바이트다. 옮긴 뒤 ⌘Z면 「받는 덱에서 지우기」가 보인다. 받는 덱을 다른 탭에서 고친 뒤 보내면 자리를 다시 고르게 한다. 비율이 다른 덱으로 복사하면 받는 덱의 무대에서 모양이 같다. 읽기 전용, 키보드, 휴대폰 폭, 접근성.
- [ ] 구현한다. Handbook과 스킬을 맞추고 push한다.

---

## 작업 11. 덱 검사 명령과 자세한 까닭

**파일.**
- 만들기: `stage-build/deck-check-command.server.ts`(명령 본체), `stage-build/deck-check.wire.ts`(보고의 꼴과 글), `stage-build/content-target.server.ts`(내용 폴더를 정하는 법. `pdfMain`에서 옮긴다)와 시험.
- 고치기: `content-landing/command.server.ts`(명령 가르기, 사용법), `stage-build/{write-candidate.server,ports,index.server}.ts`, `content-landing/{land,land-service}.server.ts`, `scene-check/render.server.ts`(줄여 놓은 구간), `apps/cli/{hub,print-deck}.ts`, `apps/hub-server/compose.ts`, `docs/handbook/{operations,verification}.md`, `skills/{authoring-decks,authoring-scenes,landing-content}`.
- 시험: `tests/integration/deck-check-command.test.ts`, `tests/integration/hub-command.test.ts`, `tests/integration/write-candidate`의 시험, `tests/e2e/deck-check.spec.ts`.

**계약.**

```text
hub deck check <덱 id> [--json] [--no-draw] [--content <내용 폴더>]

덱 <id> · 구간 26개 · 멈춤점 61개
오류 · 3번 「<구간 이름>」 · /props/points/1 · <까닭>
경고 · 5번 「<구간 이름>」 · 멈춤점 2 · <까닭>
오류 1개 · 경고 1개
```

```ts
// deck-check.wire.ts. --json이 내는 꼴이다
export type DeckCheckJson = {
	deck: string; segments: number; stops: number; drawn: number;          // drawn은 그려 본 멈춤점의 수
	issues: {
		level: 'error' | 'warning'; rule: string; message: string;
		segment: { number: number; id: string; title: string; scene: string } | null;   // number는 1부터
		stop: number | null;                                                   // 구간 안의 멈춤점 차례. 1부터
		path: string | null;                                                   // 구간(없으면 덱)에서 시작하는 JSON 포인터
	}[];
};
```

**결정.**
- 서버 없이 돈다. 내용 폴더를 정하는 법과 임시 캐시에 빌드하는 길은 `hub pdf`와 같다. 커밋하지 않은 편집도 검사한다. 아무것도 쓰지 않고 커밋하지 않는다.
- **오류.** 읽을 수 없는 덱, 틀린 칸, 없는 장면과 테마, 이 기기나 `media/meta`에 없는 매체, 준비하지 못한 멈춤점이다.
- **경고.** 덱 판독기가 내는 경고(짝을 잃은 전환 따위), 캔버스 밖으로 나가는 요소와 넘치거나 잘린 글, 적용하지 못한 덧씌운 값이다. 일부러 화면 밖에 둔 장식이 있으므로 오류로 치지 않는다.
- 구간 이름은 편집기와 같은 `segmentTitle`을 쓴다. 번호와 id를 함께 갖되 글에는 번호와 이름만, `--json`에는 id까지 싣는다.
- 넘침은 `check:scenes`의 `overflowsInPage`를 함께 쓴다. 만든 비율이 무대와 다른 구간은 `.ph-fit` 상자와 그 크기를 기준으로 잰다. 상자가 넘침을 가리기 때문에 `.ph-theme`으로 재면 아무것도 찾지 못한다.
- 적용하지 못한 값은 캡처 창구의 `missing()`에서 읽는다.
- 멈춤점 하나를 준비하지 못하면 그 멈춤점을 오류로 적고 새 문서로 다음 멈춤점부터 잇는다. 셋이 잇달아 실패하면 멈추고 「멈춤점 N개를 그려 보지 못했습니다.」를 오류로 적는다.
- 같은 구간에서 같은 문제가 여러 멈춤점에 나오면 첫 멈춤점에 한 번만 적고 「외 멈춤점 N개」를 잇는다.
- 종료 코드는 0 오류가 없다(경고는 있을 수 있다), 1 오류가 있다, 2 쓰는 법이 틀렸거나 빌드·브라우저 때문에 검사하지 못했다.
- 덱 파일을 읽은 뒤 끝날 때까지 `deck.json`의 바이트가 바뀌었으면 「검사하는 동안 덱이 바뀌었습니다. 다시 돌리세요.」를 적고 2로 끝난다.
- **`hub check`.** 읽지 못한 덱마다 이름만 적던 것을 `덱 <id> · 3번 구간 · /props/points/1 · <까닭>`으로 덱마다 다섯 줄까지 적고, 더 있으면 「외 N건은 hub deck check <id>로 보세요.」를 잇는다. 구간 번호는 `path`의 `/segments/<n>`에서 읽는다.
- **`hub land`.** 합친 내용이 거절되면 `hub check`와 같은 줄을 스무 줄까지 응답의 문장에 잇는다. 빌더의 오류는 규칙 이름과 장면 이름까지만 싣는다. 동기화가 쓰는 길은 지금 그대로다. 응답의 꼴이 같으므로 명령 버전은 올리지 않는다.

- [ ] 보고의 단위 시험을 먼저 쓴다: 구간이 있는 문제와 덱 전체의 문제, 같은 문제의 묶기, 줄바꿈과 제어 문자가 든 이름, 넘치는 줄 수.
- [ ] 명령의 통합 시험을 쓴다: `--no-draw`로 정상 덱 0, 틀린 칸 1(번호와 칸이 글에 있다), 없는 덱 1, 쓰는 법 2, 도는 동안 바뀐 덱 2. 내용 폴더에 새 파일이 생기지 않는다. `hub land`가 거절한 까닭에 구간과 칸이 있다.
- [ ] e2e를 쓴다: 캔버스 밖으로 나간 글, 만든 비율이 다른 구간에서 넘친 글, 적용하지 못한 값, 준비하지 못하는 멈춤점이 든 덱에서 저마다 맞는 구간과 멈춤점을 적는다. 넘치지 않는 덱은 경고가 없다.
- [ ] 구현한다. 스킬의 순서에 「`hub save` 전에 `hub deck check`」를 넣고, 「덱 칸은 덱을 열 때 검사한다」는 문장을 고친다. Handbook을 맞추고 push한다.

---

## 갈래가 끝나면

1차 계획의 「갈래가 끝나면」과 같다. 갈래마다 PR 하나다. 바는 내용 리포지토리의 두 파일을 함께 쓰므로 리뷰를 더 엄격히 받는다.

- 바에서 PoC와 달라진 곳은 전후 캡처에 표시해 보이고 머지하기 전에 소유자에게 묻는다: 「열린 요청 N건은 원래 덱에 남습니다.」, 이어진 구간의 일부를 골랐을 때의 글.
- 사는 화면이 없다.

## 미룬 것

- 라이브와 실험 사이에서 창으로 보내기. 브랜치가 달라 한 커밋이 될 수 없다.
- 이동한 구간을 가리키던 요청 파일을 함께 옮기기.
- `hub deck check`가 여러 덱을 한 번에 검사하기.
- 의존성이 설치되지 않은 내용에서 설치 중에 명령에만 SIGTERM이 가면 작은 임시 폴더가 남는다.
- `hub check`, `hub land`와 `hub deck check --no-draw`는 옛 판 구간의 `migrate`가 던지거나 칸을 잃는 것을 알지 못한다. `migrate`는 브라우저에서 그릴 때만 돈다. `--no-draw`는 이런 구간을 견주지 않았다고도 말하지 않는다. 테마 오류가 있으면 그리지 않으므로 테마를 고친 뒤에야 나온다.
- 답을 잃은 이동 요청이 서버에서 뒤늦게 실행되면 「두 덱 모두 그대로입니다.」라고 알린 뒤에 옮겨질 수 있다.
- 검사하는 사이 다른 파일의 커밋이나 커밋하지 않은 변경과 겹친 412에는 어느 덱이 바뀌었는지(`changed`)가 없다. 화면은 두 덱의 태그를 읽어 가린다.
- `fit: redraw`가 적힌 구간을 비율이 다른 덱에 보냈다가 되가져오면 `fit`이 사라진다. 비율이 같아지면 `canvas`를 지우기 때문이다.
- `hub-a11y.spec.ts`의 테마 화면 메뉴(어두운 화면)가 WebKit에서 색 대비로 한 번 실패하고 세 번 다시 돌렸을 때는 통과했다.
- 「받는 덱에서 지우기」나 알림의 「되돌리기」가 도는 동안 ⌘Z나 ⌘⇧Z를 누르고 그 요청이 실패하면, 구간이 두 덱에 남아 있어도 알림이 다시 뜨지 않는다. 구간은 사라지지 않는다.
- 보내는 도중 편집기를 떠나고 연결도 끊겨 보내지 못한 것을 확인했으면 「「글」 덱으로 복사하지 못했습니다. 복사하지 못했습니다. 받는 덱은 그대로입니다.」처럼 앞말이 겹친다.
- 받는 덱을 다시 읽는 동안 편집기를 떠났고 그 읽기가 실패하면 까닭이 「받는 덱을 읽지 못했습니다.」로만 나온다.
- 결과를 확인하지 못한 알림은 문장이 같으면 하나로 합쳐진다. 두 번째 보내기의 알림이 첫 번째 알림을 대신한다.
