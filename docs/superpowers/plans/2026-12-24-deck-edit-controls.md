# 덱 편집 기능 1차 구현 계획

2026-12-24 · 묶음 1, 2, 3, 7 · [설계](../specs/2026-12-24-deck-edit-controls-design.md) · 결정 기록 [ADR-0027](../../adr/0027-overlay-values-on-theme.md)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement your lane task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**목표.** 편집기에서 덮어쓰기와 붙여넣기로 내용을 잃지 않게 하고, 구간을 여러 장 골라 다루고, 덱을 지웠다가 되돌린다. 덱 파일이 비율·글꼴·크기·자리 값을 받아 모든 화면에 똑같이 그린다. 그 값을 고치는 화면(묶음 4)은 다음 계획에서 짓는다.

**구조.** 덱 형식의 새 값은 `deck-editing`, `timeline`, `stage`의 판독기를 차례로 지나 무대 틀(`createStageFrame`) 한 곳에서 걸린다. 목록 조작은 편집 연산 두 개(`move`, `remove`)를 여러 구간용으로 바꾸고, 고른 구간들은 편집 세션이 갖는다. 덱 삭제는 `content-landing`의 쓰기 큐와 `tx.save`를 그대로 쓴다.

**갈래.** 세 갈래를 나란히 짓는다. 갈래마다 브랜치 하나이고, 작업 0이 든 커밋에서 갈라진다.

| 갈래 | 작업 | 브랜치 | 겹치는 파일 |
| --- | --- | --- | --- |
| 가 | 1 → 2 | `t3/deck-paste-safety`, 그 위에 `t3/segment-list` | `deck-editing/deck.wire.ts`(나와), `save.client.ts`(다와) |
| 나 | 3 | `t3/deck-overlay-values` | `deck-editing/deck.wire.ts`(가와) |
| 다 | 4 | `t3/deck-delete` | `deck-editing/save.client.ts`(가와) |

겹치는 파일은 맡은 함수만 고치고 다른 줄을 옮기거나 다시 맞추지 않는다. Handbook은 갈래마다 제 절만 고친다.

## 모든 작업에 걸리는 조건

- 설계 3절의 조건을 모두 지킨다. 새 값이 없는 덱은 저장한 바이트도 그린 화면도 전과 같다.
- 슬라이스 밖의 코드를 import하지 않는다. 같은 슬라이스 안의 역할 규칙은 `tests/architecture/rules.ts`가 정한다. 서버와 브라우저가 함께 쓰면서 `DeckJson`을 받는 순수 함수는 `*.wire.ts`에 둔다.
- 화면의 글은 「-습니다」로 맺고 「구간」이라고 부른다. 테마의 색 이름만 쓰고 새 토큰을 만들지 않는다. 둥근 상자에 한쪽 강조선을 두지 않는다. 링크와 단추의 글 옆에 화살표를 두지 않는다.
- 성공 알림은 `showResult`로만 띄우고, 되돌리기가 딸린 일과 지금 화면에 보이지 않는 결과에만 쓴다.
- 자판은 글자가 아니라 자리(`event.code`)로 본다. 입력 칸, 대화창, 메뉴, 텍스트 선택에서는 브라우저의 동작을 가로채지 않는다.
- 누르는 곳은 손가락 화면(`hover: none`)에서 44px 이상이고, 단추에는 이름이 있다. `hub-a11y.spec.ts`가 보는 화면은 새 상태에서도 위반이 없다.
- 동작이 바뀌면 같은 브랜치에서 Handbook의 해당 topic과 index, 스킬(`skills/<이름>/SKILL.md`)을 맞춘다. 번호가 붙은 ADR은 고치지 않는다.
- PoC는 자리, 문구, 재는 방법만 참고한다. 코드를 옮기지 않는다.
- 공개 리포지토리다. 실제 발표의 내용, 덱 이름, 기기 이름, 포트를 코드와 문서와 시험에 적지 않는다.

## 리뷰에서 먼저 볼 것

1. 저장하는 동안이나 연결이 끊긴 동안 누른 덮어쓰기·붙여넣기·삭제. 다른 탭의 저장이 말없이 사라지지 않아야 한다. (작업 1·4)
2. 고른 구간이 바깥 변경이나 되돌리기로 없어진 뒤의 ⌘D·⌘X·⌫. 지금 보이지 않는 구간을 지우지 않아야 한다. (작업 2)
3. 진행도에 따라 요소를 새로 만드는 장면에 건 값. 첫 프레임과 캡처, 뒤로 간 화면에서도 같은 값이어야 한다. (작업 3)
4. 목록의 한 항목에 적은 값이 다른 항목에 걸리는 경우. 하나도 없어야 한다. (작업 3)
5. 삭제 도중에 서버가 끝난 경우. 다시 켰을 때 덱이 온전히 있거나 온전히 없어야 한다. (작업 4)

---

## 작업 0. 결과 알림 (바탕 커밋)

**파일.** 만들기 `src/hub-ui/parts/result-toast.ts`. 고치기 `failure-toast.ts`의 첫 주석, `docs/handbook/architecture.md`의 「성공은 알리지 않는다」 문장.

```ts
export type ResultAction = { label: string; run(): void };
/** 되돌리기가 딸린 일이나 지금 화면에 보이지 않는 결과를 알린다. 단추가 있으면 30초, 없으면 5초 남는다. id가 같은 알림은 바꾼다 */
export function showResult(message: string, options?: { id?: string; action?: ResultAction }): void;
/** 끝날 때까지 남는 진행 알림. 같은 id로 showResult나 hideResult를 부르면 바뀌거나 걷힌다 */
export function showWorking(id: string, message: string): void;
export function hideResult(id: string): void;
```

- [ ] 세 함수를 만들고 두 문서를 맞춘 뒤 `pnpm check && pnpm lint`를 통과시킨다.

---

## 작업 1. 덮어쓰기 확인, 붙여넣기의 매체 검사, 사본의 제목 (묶음 1)

**파일.**
- 만들기: `src/slices/deck-editing/deck-difference.wire.ts`와 시험.
- 고치기: `save-state.model.ts`, `save-state.decide.ts`, `save.client.ts`, `EditorConflict.svelte`, `editor-clipboard.client.ts`, `editor-keys.client.ts`, `media.client.ts`, `deck.wire.ts`의 `duplicateDeck`, `content-landing/deck-service.server.ts`와 `ports.ts`, `src/apps/hub-server/compose.ts`, `src/routes/api/{,w/[name]/}decks/[id]/media/+server.ts`.
- 시험: `deck-difference.test.ts`, 저장 상태의 단위 시험, `tests/integration/deck-save-client.test.ts`, `tests/integration/deck-save.test.ts`, `tests/e2e/editor-save.spec.ts`, `tests/e2e/editor-media.spec.ts`.

**내놓는 것** (묶음 8·10이 다시 쓴다)

```ts
export type DeckSetting = 'title' | 'canvas' | 'theme' | 'derivedFrom' | 'pageFrame' | 'type';
export type DeckDifference = { added: string[]; removed: string[]; changed: string[]; moved: string[]; settings: DeckSetting[] };
/** 구간을 id로 견준다. 앞이 늘거나 줄어 번호만 밀린 구간은 옮긴 것으로 세지 않는다 */
export function deckDifference(before: DeckJson, after: DeckJson): DeckDifference;
```

`added`, `changed`, `moved`는 뒤 덱의 차례이고 `removed`는 앞 덱의 차례다. 차례를 지킨 가장 긴 줄에 들지 않는 구간만 `moved`다. 옮기면서 고친 구간은 `changed`와 `moved`에 모두 든다. `type`은 갈래 나가 형식에 더하는 열쇠이므로 여기서는 이름으로만 견준다.

### 1-1. 덮어쓰기 확인

- `SaveConflict`가 `base: SavedDeck`을 함께 갖는다. 내 편집이 출발한 판이고, 충돌이 이어져도 처음 것을 지킨다. 덮어쓰면 사라지는 것은 `base`에서 `remote`까지의 차이다.
- 저장기는 `outside(number: number): { before: DeckJson; after: DeckJson } | null`을 내놓는다. 지금 확인할 수 있는 충돌 번호가 아니면 `null`이다.
- 「덮어쓰기」는 바로 보내지 않고 「다시 읽기」와 같은 대화창을 연다. 제목은 「바깥 판을 덮어쓸까요?」, 설명은 「다른 곳에서 저장한 아래 내용이 사라집니다.」이고, 바뀐 구간을 이름과 함께 다섯 줄까지(「제목」 고침 · 더함 · 뺌 · 옮김) 적고 나머지는 「그 밖에 N개」, 덱 설정은 한 줄로 적는다. 차이가 없으면(장면만 바뀐 충돌) 설명은 「바깥에서 덱의 내용은 바뀌지 않았습니다. 내 편집을 저장합니다.」이다.
- 단추는 「취소」와 「덮어쓰기」다. 창이 떠 있는 동안 판이 또 바뀌면 「다시 읽기」처럼 단추를 끄고 「판이 바뀌었습니다. 취소하고 다시 확인해 주세요.」를 보인다. 초점은 연 단추로 돌아가고, 그 단추가 없어졌으면 저장 상태로 간다.

- [ ] `deckDifference`의 실패하는 시험을 쓴다: 맨 앞에 하나를 끼우면 `added` 하나뿐이다. 두 구간을 맞바꾸면 `moved`는 하나다. 글을 고치며 옮기면 두 곳에 든다. `title`과 `canvas`를 바꾸면 `settings`가 `['title', 'canvas']`다. 같은 덱이면 모두 비었다.
- [ ] 저장 상태의 시험을 쓴다: 편집 중 바깥 변경 → 다시 바깥 변경 → `base`는 처음 판이다. 보내는 중(`Sent`)에 온 변경도 같다.
- [ ] e2e를 쓴다: 탭 둘에서 가를 끊고 나에서 구간 하나를 고쳐 저장한 뒤 가를 잇고 「덮어쓰기」를 누른다. 대화창에 나가 고친 구간의 이름이 있고, PUT은 아직 0건이다. 취소하면 충돌 안내가 남는다. 다시 눌러 확인하면 PUT이 한 번 간다.
- [ ] 구현하고 세 시험을 통과시킨 뒤 커밋한다.

### 1-2. 붙여넣기의 매체 검사

- 클립보드 글에 `workspace`(라이브면 `null`)를 더한다. 접두사와 1 MiB 한도는 그대로다. 값이 없거나 모르는 꼴이면 다른 작업 공간에서 온 것으로 본다.
- 같은 작업 공간에서 복사했거나, 붙일 구간의 매체가 모두 이 덱에 이미 있거나 이 탭에서 고른 파일이면 지금처럼 바로 붙인다. 요청을 보내지 않는다.
- 그 밖에는 `GET /api/decks/<id>/media?ref=<sha256>&ref=…`에 묻는다(실험은 `/api/w/<이름>/…`). `ref`는 1–64개이고 저마다 소문자 16진수 64자다. 틀리면 400이다. 답은 200 `{ "missing": ["<sha256>", …] }`, `Cache-Control: no-store`이고 덱이 없으면 404다. 64개가 넘으면 나누어 묻는다.
- 서버는 `access.read`가 고정한 커밋의 트리에서 저장 검사와 **같은 함수**로 판정한다. 등록을 가리는 규칙을 한 벌 더 쓰지 않는다. 저장이 통과하는 참조를 없다고 하거나 그 반대가 되지 않아야 한다.
- 없는 것이 있으면 붙이지 않고 「이 작업 공간에 없는 그림이나 영상이 N개 있어 붙여넣지 않았습니다. 원래 작업 공간을 라이브에 먼저 반영하거나 그 파일을 여기에 다시 넣으세요.」를 알린다. 묻지 못했으면 「그림이 이 작업 공간에 있는지 확인하지 못해 붙여넣지 않았습니다. 다시 붙여넣으세요.」를 알린다.
- 답을 기다리는 시간이 0.4초를 넘으면 「그림을 확인하는 중입니다.」를 보인다. 놓을 자리는 붙여넣기를 누른 때의 구간 뒤이고, 그 구간이 없어졌으면 지금 고른 구간의 뒤다. 기다리는 동안 한 붙여넣기는 차례대로 처리한다. 탭을 떠나면 버린다.

- [ ] 통합 시험을 쓴다: 실험에서만 등록한 매체는 라이브의 GET이 `missing`에 넣고 라이브의 PUT은 422다. 같은 매체를 실험의 GET은 넣지 않고 실험의 PUT은 204다. `ref`가 없거나, 65개거나, 대문자면 400이다.
- [ ] e2e를 쓴다: 실험의 구간을 라이브에 붙이면 알림이 뜨고 덱이 그대로이며, 이어서 한 다른 편집이 저장된다. 같은 덱 안의 붙여넣기에는 `/media?`로 가는 요청이 없다.
- [ ] 구현하고 통과시킨 뒤 커밋한다.

### 1-3. 사본의 제목

- 덱을 복제하면 제목 뒤에 「 사본」을 붙인다. 이미 「 사본」으로 끝나면 「 사본 2」, 「 사본 2」로 끝나면 「 사본 3」이다.
- [ ] 계약 시험의 기대값과 단위 시험을 먼저 고치고 구현한다. 커밋한다.
- [ ] 바뀐 동작을 Handbook에 적고(구조의 저장·매체 절, 검증의 해당 표) 브랜치를 push한다.

---

## 작업 2. 구간 목록 (묶음 3)

작업 1의 브랜치 위에서 짓는다.

**파일.**
- 만들기: `segment-title.wire.ts`, `segment-reference.client.ts`, `SegmentMenu.svelte`와 시험.
- 고치기: `edit.client.ts`, `edit.wire.ts`, `edit.model.ts`, `edit.decide.ts`, `editor.client.ts`, `editor-session.client.ts`, `editor-keys.client.ts`, `editor-clipboard.client.ts`, `segment-list.client.ts`, `SegmentList.svelte`, `SegmentItem.svelte`, `EditorDeck.svelte`.
- 시험: `edit.test.ts`, `segment-title.test.ts`, 세션의 단위 시험, `tests/e2e/editor-list.spec.ts`, `tests/e2e/hub-a11y.spec.ts`.

**계약.**

```ts
// edit.client.ts. id 하나를 받던 꼴은 없앤다
| { kind: 'move'; ids: string[]; index: number }   // index: 묶음을 뺀 목록에서 묶음의 첫 구간이 놓일 자리
| { kind: 'remove'; ids: string[] }
| { kind: 'unlinkPart'; id: string }

// editor.client.ts
EditorView.chosen: string[];        // 덱 차례. 지금 구간이 있으면 늘 그것을 담는다
EditorActions.choose(ids: readonly string[], target?: PreviewTargetJson, focus?: boolean): void;

// segment-title.wire.ts. 뒤에 명령도 쓴다
export function segmentTitle(segment: SegmentJson, meta: SceneMetaJson | undefined): string;
```

**결정.**
- `move`와 `remove`의 `ids`는 비지 않고 겹치지 않으며 모두 덱에 있어야 한다. 어기면 덱과 이력을 그대로 두고 거절한다. 옮긴 묶음은 덱에 있던 차례를 지킨다. 한 번에 이력 한 칸이고, 커밋 제목의 이름은 `move`, `remove` 그대로다.
- 고른 구간은 편집 세션이 갖는다. `select`로 고른 것 밖의 구간에 가면 그 하나로 줄고, 고른 것 안에서 멈춤점만 바꾸면 그대로다. 되돌리기나 바깥 변경으로 없어진 id는 빠진다. 모두 빠지면 지금 구간 하나다. 덱 파일과 주소에는 적지 않는다.
- 그냥 누르면 하나, ⌘(또는 Ctrl)클릭은 하나씩 더하거나 빼고, Shift+클릭과 Shift+↑↓는 처음 고른 구간부터 잇는다. 마지막 하나는 뺄 수 없다. Esc는 지금 구간 하나로 줄인다. 검색어를 적으면 하나로 줄인다. 보이지 않는 구간이 함께 지워지지 않게 하기 위해서다.
- 둘 이상 고르면 목록 머리에 「N개 고름」을 적는다. 고른 줄은 `aria-pressed`로, 지금 줄은 `aria-current`로 알린다.
- 끌면 고른 것이 한 덩어리로 움직이고, 끌리는 표시는 「구간 N개」다. 고르지 않은 줄을 끌면 그 하나만 움직인다. 스페이스로 집어 옮기는 키보드 조작도 같다.
- 메뉴는 줄에서 오른쪽을 누르거나 ⋯ 단추로 연다. 순서는 복제 ⌘D, 복사 ⌘C, 잘라내기 ⌘X, 구분선, 에이전트용 참조 복사, 구분선, 삭제 ⌫다. 고르지 않은 줄에서 열면 그 줄을 고른다. 읽기 전용이면 복사와 참조 복사만 켠다. 다른 덱으로 보내는 두 항목은 묶음 5가 더한다. 맥이 아니면 단축키를 Ctrl+로 적는다.
- ⌘D와 붙여넣기는 고른 것의 마지막 구간 뒤에 놓고, 새 구간들을 고른 상태로 둔다. ⌘X는 클립보드에 담은 뒤 지운다. 읽기 전용이면 아무 일도 하지 않는다.
- 복사와 잘라내기는 「구간 N개를 복사했습니다. ⌘V로 붙여넣으세요.」, 「구간 N개를 잘라냈습니다. …」를 알린다. 이어진 구간(`part`)의 일부만 담았으면 「이어진 구간 M개 가운데 일부입니다.」를 잇고 「모두 고르기」 단추를 단다. 클립보드에 쓰지 못하면 그 사실을 알리고 지우지 않는다.
- 이름은 `props.title`, 자유 배치의 첫 글, 장면이 선언한 차례의 첫 글 칸(목록과 갈래 안은 앞에서부터) 순서로 찾는다. 모두 비었으면 장면 이름, 장면이 없으면 장면 id다. 구간 id는 보이지 않는다.
- 참조는 아래 꼴이다. 실험이면 첫 줄의 파일 경로 뒤에 「, 실험 <이름>」을 적는다. 주소는 지금 열어 둔 허브의 편집 주소다. 요소를 가리키는 줄은 묶음 4가 더한다.

  ```text
  덱 「<제목>」 (decks/<id>/deck.json)
  - 3번 「<구간 이름>」 · 장면 <장면 id> · segments[2] · id <구간 id>
    <주소>
  ```

- 마지막 구간을 지우면 바로 앞 구간으로, 여럿을 지우면 지운 자리의 다음 구간(없으면 앞 구간)으로 간다. 덱이 비었을 때만 장면 검색으로 간다. 목록에서 지웠으면 초점도 그 줄로 간다.

- [ ] 연산의 시험을 먼저 쓴다: `[a,b,c,d,e]`에서 `move {ids:['b','d'], index:0}` → `b,d,a,c,e`. `index:3` → `a,c,e,b,d`. `index:4` → 거절. `ids:['d','b']`도 결과가 같다. `remove {ids:['a','c']}` 뒤 되돌리기 → 처음 바이트. 없는 id가 하나라도 있으면 거절이고 덱은 같다.
- [ ] 이름의 시험을 쓴다: 제목이 빈칸뿐인 구간, 글이 둘째 상자에 있는 자유 배치, 제목 칸이 없는 장면, 글이 하나도 없는 구간, 없는 장면.
- [ ] 세션의 시험을 쓴다: 셋을 고르고 되돌리기로 하나가 없어지면 둘이 남는다. 바깥 판을 다시 읽어 모두 없어지면 지금 구간 하나다.
- [ ] e2e를 쓴다: Shift+클릭 셋 → ⌘D → 여섯 줄이고 새 셋이 골라져 있다 → ⌘Z 한 번에 셋이 없어진다. 메뉴로 잘라내기 → 붙여넣기 → 순서. 끌어서 셋 옮기기. 이어진 둘 가운데 하나를 복사하면 「모두 고르기」가 있다. 마지막 구간을 ⌫로 지우면 앞 구간의 줄에 초점이 있다. 입력 칸에서 ⌘D·⌘X는 브라우저에 맡긴다. 휴대폰 폭에서 ⋯ 단추가 44px 이상이다.
- [ ] 구현한다. 기존 시험의 `id` 꼴 연산을 새 꼴로 고친다. Handbook과 스킬(`authoring-decks`의 편집기 설명)을 맞추고 push한다.

---

## 작업 3. 새 값을 읽고 그리기 (묶음 2)

설계 6.1–6.3이 정본이다. 편집 화면과 편집 연산은 만들지 않는다. 값은 파일로 넣어 시험한다.

**파일.**
- 형식: `deck-editing/{format,deck,edit}.wire.ts`, `deck-catalog/ports.ts`, `timeline/{deck.wire,plan.model,plan.wire,expand.decide}.ts`, `stage/{deck-plan.wire,deck.model,segment.model,segment.decide,ports}.ts`, `tests/contract/decks/{accept,reject}`.
- 그리기: `stage/{mount,segment-screen,player,morph-capture,morph,place,transition,preview,ready,page-frame}.client.ts`. 만들기 `stage/overlay.client.ts`(값 걸기)와 `stage/overlay-find.client.ts`(요소 찾기).
- 그 밖: `stage-build/thumbnail.server.ts`(서명), 테마 비교 화면, 굽기의 글꼴 추리기, `src/scenes/*/Scene.svelte`의 `data-object-from`, `docs/handbook/{domain,architecture,verification}.md`, `skills/authoring-decks`, `skills/authoring-scenes`.

**형식의 계약.**

```ts
// deck-editing/format.wire.ts
export type FontChoiceJson = { font?: string; weight?: number };
export type DeckTypeJson = { scale?: number; title?: FontChoiceJson; body?: FontChoiceJson };
export type SegmentCanvasJson = { w: 1280; h: 720 | 800; fit?: 'redraw' };
export type AdjustJson = {
	at: string; text?: string; tag?: string; of?: number;
	font?: string; size?: number; weight?: number; align?: 'left' | 'center' | 'right';
	move?: [number, number]; width?: number; cols?: [number, number]; swap?: true;
};
// DeckJson.type?: DeckTypeJson            키 순서는 pageFrame 다음
// SegmentJson.canvas?: SegmentCanvasJson, SegmentJson.adjust?: AdjustJson[]   pageFrame 다음, 이 차례
```

- 항목 안의 키 순서는 위에 적은 차례다. 빈 `type`, 빈 `title`·`body`, 빈 `adjust`는 거절한다. 비면 열쇠를 지우는 것이 `source`와 같은 규칙이다.
- `at`은 비지 않은 JSON 포인터(`/`로 시작, `~0`·`~1` 이스케이프)이거나 1부터 세는 자식 차례 `^[1-9]\d*(/[1-9]\d*)*$`다. 자식 차례는 장면 자리(`frame.target`)부터 요소 자식만 센다. 자식 차례에는 `tag`가 꼭 있고, 포인터에는 `tag`와 `of`를 쓸 수 없다.
- `text`는 1–80자다. 빈칸을 하나로 줄이고 앞뒤를 떼어 낸 글의 앞 80 코드 포인트다. `font`는 `heading`·`sans`·`mono`이거나 테마 id 없는 가족 이름(`^[a-z0-9]+(-[a-z0-9]+)*$`)이다. `weight`는 100–900의 정수, `size`는 4–400, `move`는 저마다 −2560–2560, `width`는 1–2560, `cols`는 1–99의 두 수, `swap`은 `true`만, `scale`은 0.5–2다. 수는 모두 유한해야 한다.
- 거절과 경고는 설계 6.1의 목록과 같다. 덧씌울 값은 `font`부터 `swap`까지 여덟 가지다. `at`과 `text`가 모두 같은 항목은 `text`를 적지 않은 것끼리도 겹친 것으로 본다. 칸이나 항목이 내용에 없는 것과 같은 `part`의 어긋남은 경고다. 모르는 열쇠를 알리는 메시지의 열쇠 목록에 새 이름을 더한다.
- 덱의 비율과 같은 `canvas`는 받고 그대로 둔다. 그리는 결과는 없는 것과 같다.

**그리기의 계약.**

```ts
// stage/mount.client.ts
export type StageFrameOptions = {
	root: HTMLElement; view: ViewSource;
	canvas: LogicalCanvas;                 // 덱의 비율. 무대와 쪽 틀
	scene: LogicalCanvas;                  // 장면이 받는 크기. inputOf가 정한 것
	theme: ThemeName | NoTheme;
	overlay: SegmentOverlay;               // type과 adjust. 없으면 빈 값
};
export function createStageFrame(options: StageFrameOptions): StageFrame;
// StageFrame에 더한다: stage(무대), scene(장면이 받는 크기), sync(), settled(): Promise<void>, missing(): readonly MissingValueJson[]
/** 지금 화면에서 걸지 못한 값. segment가 null이면 덱의 type이다. item은 adjust의 번호이고, 테마에 없는 글꼴이면 font에 그 이름을 적는다 */
export type MissingValueJson = { segment: number | null; item: number | null; font: string | null };
```

- 만든 비율이 덱과 다르고 `fit`이 없으면 `.ph-theme` 안에 `.ph-fit`(만든 크기, 비율을 지켜 줄이고 가운데)을 두고 그 안이 `target`이다. 여백의 색은 장면의 첫 요소나 그 첫 자식이 칠한 불투명한 바탕, 없으면 `--color-slide-bg`다. 그 밖에는 지금처럼 `.ph-theme`이 `target`이고 상자를 더하지 않는다.
- 장면의 캔버스는 `inputOf` 한 곳에서 정한다. 캔버스 비율을 쓰는 다른 자리(자유 배치의 상자 도구, `collectAnchor`의 상자)는 모두 `.ph-fit`의 배율과 자리를 곱해 바꾼다. 핀, 요청, `textAt`은 덱의 비율을 그대로 쓴다.
- 모핑은 `frame.target.parentElement` 대신 `frame.stage`를 읽는다. 두 구간의 맞춘 방식이 다르면 교차로 바꾸고 전환 경고에 「화면 맞춤이 다른 구간이라 교차로 재생합니다」를 적는다. 후보를 비교할 때도 이 판정이 먼저다.
- 덱 전체 글자는 `.ph-theme`의 변수로 건다. `--font-size-*`는 테마의 값을 읽어 곱하고 px이 아니면 `calc()`로 곱한다. 본문 굵기는 `--font-weight-body`, `--font-weight-normal`, `font-weight` 셋에 건다.
- 요소 값은 장면의 요소에 표시 속성을 달고 구성한 스타일시트(`adoptedStyleSheets`) 하나에 `!important`로 건다. 장면의 인라인 스타일과 자식 순서는 고치지 않는다. 한 요소에 걸리는 값은 칸 전체 → 목록의 항목 → 자식 차례 순으로 덮는다. 글자 값은 고른 요소가 글을 직접 갖지 않으면 그 아래 글에 모두 건다. `move`는 `translate` 속성, `cols`는 `grid-template-columns: minmax(0, Afr) minmax(0, Bfr)`, `swap`은 `order`다.
- 찾는 차례와 판정은 설계 6.3의 표다. 글은 요소가 직접 가진 글을 먼저 견주고, 없으면 안의 글 전체가 같은 가장 안쪽 요소를 쓴다. 줄바꿈이 든 글은 그 가운데 한 줄만 보이는 요소도 맞는다. 내용의 여러 자리에 같은 글이 있으면, 모두 한 목록에 있고 요소의 수도 같을 때만 화면 차례로 짝짓고 아니면 걸지 않는다. `data-object-from`이 있으면 글보다 먼저다.
- 장면을 처음 그린 뒤와 진행도를 바꾼 뒤에는 그 자리에서 바로 다시 찾아 건다. 장면이 나중에 바꾼 것은 `MutationObserver`(자식, 글자, 하위 전체)가 알린다. 값이 없는 구간에는 감시도 스타일시트도 만들지 않는다. 준비 신호는 값을 걸고 그 값이 부른 글꼴을 읽은 뒤에 낸다.
- 글꼴 이름은 덱의 테마가 싣는 가족 `<테마 id>__<이름>`으로 찾는다. 테마에 없으면 걸지 않고 `missing`에 넣는다. 다른 테마의 CSS를 부르지 않는다.
- `missing`은 편집 화면에는 다른 답과 같은 표식을 붙인 메시지 `values-missing`으로 보내고(앞에 보낸 것과 다를 때만), 캡처 문서에는 `window.__deck.missing()`으로 내놓는다. 발표 화면에는 아무것도 그리거나 보내지 않는다.
- 작은 그림의 서명에 `type`, `canvas`, `adjust`를 넣는다. 셋이 모두 없으면 서명이 전과 같아야 이미 찍은 그림을 다시 찍지 않는다.
- 굽기는 덧씌운 글꼴과 굵기를 빼지 않는다. 테마 비교는 덱의 `type`을 빼고 그리고, `type`이 있던 덱이면 「덱 전체 글자 설정은 빼고 견줍니다」를 적는다.
- 기본 장면은 그림과 큰 숫자를 그리는 요소에 `data-object-from`을 단다: `full-image`와 `two-column`의 그림 `/image`, `pan-board`의 영상 `/clip`, `big-number`의 숫자 `/value`. 자유 배치는 상자마다 `/boxes/<번호>`를 단다. 뜻은 「이 요소가 보이는 값이 `props`의 어디인가」이고, 그림 속 물체를 고르는 기능이 읽는 속성과 같다.

- [ ] 형식의 계약 시험을 먼저 쓴다. 받을 덱: 세 값을 모두 쓴 덱, 덱과 같은 `canvas`. 거절할 덱: 설계 6.1이 적은 까닭마다 하나. 세 판독기가 같은 판정을 내고, 새 값이 없는 기존 받을 덱은 `formatDeck`의 바이트가 전과 같다.
- [ ] 요소 찾기의 단위 시험을 쓴다. 설계 6.3 표의 줄마다, 8절 「요소 찾기」에 적은 경우마다 하나씩이다. 항목 하나를 빼고 다른 하나를 더해 수가 그대로인 경우와 같은 글이 둘인 경우에는 걸리지 않아야 한다.
- [ ] 그리기의 e2e를 쓴다(Chrome과 WebKit). 값을 넣은 덱 하나를 발표, 발표자 보기, 캡처, PDF, 구운 HTML에서 열어 같은 요소의 자리·크기·굵기가 0.5px 안에서 같다. 진행도에 따라 제목이 바뀌는 구간에서 `/titles`에 적은 크기가 모든 멈춤점에 걸린다. 16:10 덱의 16:9 구간이 가운데 놓이고 쪽 번호는 덱의 비율로 있다. 맞춘 방식이 같은 두 구간은 모핑하고 다르면 교차한다.
- [ ] 새 값이 없는 덱의 기준 그림과 작은 그림 서명이 그대로인지 확인한다. 기준 그림을 새로 찍지 않는다.
- [ ] 구현한다. Handbook의 덱 형식, 무대 구조, 불변식, 검증 표와 스킬 둘을 맞추고 push한다. Handbook에는 새 값을 쓰는 화면이 아직 없다는 것을 함께 적는다.

---

## 작업 4. 덱 삭제와 되돌리기 (묶음 7)

설계 6.10이 정본이다.

**파일.**
- 서버: 만들기 `content-landing/deck-removal.server.ts`. 고치기 `deck-service.server.ts`, `committed-files.server.ts`, `deleted-decks.server.ts`, `write-service.server.ts`, `src/routes/api/{,w/[name]/}decks/[id]/+server.ts`.
- 화면: `deck-editing/save.client.ts`, `deck-catalog/{ports.ts,DeckActions.svelte,DeckGrid.svelte,DeckTable.svelte,DeckList.svelte}`, 덱 목록 라우트 둘, 편집기의 「덱이 지워졌습니다」.
- 시험: `tests/integration/deck-removal.test.ts`, `tests/integration/committed-files.test.ts`, `tests/e2e/decks.spec.ts`, `tests/e2e/editor-save.spec.ts`.

**계약.**

```text
DELETE /api/decks/<id>            If-Match: "<deck.json의 태그>"        본문 없음
  200 { "commit": "<커밋>" } · 404 없는 덱 · 412 태그가 다름 · 428 태그 없음 · 403 읽기 전용
  409 { "message": "외부 변경이나 중단 기록을 먼저 확인해 주세요." }  커밋하지 않은 새 파일
  409 { "message": "덱 폴더에 허브가 모르는 파일이 있어 지우지 않았습니다: <파일>" }  검토 화면에 보이지 않는 것
POST /api/decks/<id>              If-None-Match: *     { "undelete": "<커밋>" }
  201, ETag는 지우기 전과 같다 · 400 그 커밋이 이 덱을 지운 커밋이 아님 · 412 같은 이름의 덱이 있음
실험은 /api/w/<이름>/… 에서 같다.
```

```ts
// deck-editing/save.client.ts
export function deleteDeckFile(input: DeckAddress & { etag: string; signal: AbortSignal; request?: typeof fetch }):
	Promise<{ ok: true; commit: string } | { ok: false; message: string }>;
export function restoreDeckFile(input: DeckAddress & { commit: string; signal: AbortSignal; request?: typeof fetch }):
	Promise<{ ok: true; etag: string } | { ok: false; message: string }>;
```

**결정.**
- 삭제는 `decks/<id>/` 아래 추적하는 파일을 요청과 제작 기록까지 모두 한 커밋에 지운다. 덱의 커밋 제목은 「덱 <id> 삭제」, 되돌리기는 「덱 <id> 삭제 되돌리기」다. 매체와 `media/meta`는 건드리지 않는다.
- 쓰기를 시작하기 전에 작업 폴더를 본다. 커밋하지 않은 것이 있으면 409이고 아무것도 바뀌지 않는다. Git이 무시하지 않는 새 파일은 다른 저장과 같이 외부 변경으로 멈추고, 검토 화면이 그 파일을 보인다. Git이 무시하는 파일, 빈 하위 폴더, 무시한 링크처럼 검토 화면에 보이지 않는 것은 이름을 적는다. `.DS_Store`만은 아는 파일로 치고 폴더를 지울 때 함께 지운다. `checkDeletedDecks`도 같은 규칙을 쓴다. 끊긴 쓰기를 복구할 때도 `.DS_Store` 때문에 멈추지 않아야 한다.
- 되돌리기는 준 커밋이 지금 `HEAD`이거나 그 조상이고, 부모가 하나이고, 부모와의 차이가 이 덱 폴더의 파일을 지운 것뿐이며 `deck.json`이 그 안에 있을 때만 한다. 부모의 바이트와 실행 권한을 그대로 쓴다. 덱을 다시 직렬화하지 않는다. 검증은 다른 저장과 같다.
- 두 요청 모두 성공하면 지금 있는 덱 변경 알림과 요청 변경 알림을 낸다. 실험이면 실험의 저장 알림도 낸다.
- 결과를 모르는 답(연결 끊김, 5xx)이면 스스로 다시 보내지 않는다. 목록을 다시 읽고 「덱이 지워졌는지 확인하지 못했습니다. 목록을 확인해 주세요.」를 알린다.
- 카드와 표의 줄에서 「발표」는 그대로 두고 「복제」를 ⋯ 메뉴로 옮긴다. 메뉴는 「복제」, 구분선, 「삭제」다. 이름은 「<제목> 메뉴」다. 쓸 수 없는 곳에서는 두 항목을 끈다.
- 「삭제」를 누르면 확인 창 없이 카드가 바로 빠지고 「「<제목>」 덱을 지우는 중입니다」가 뜬다. 끝나면 「「<제목>」 덱을 지웠습니다」와 「되돌리기」로 바뀌어 30초 남는다. 실패하면 카드가 제자리로 돌아오고 까닭을 실패 알림으로 보인다. 초점은 다음 카드의 메뉴 단추로, 없으면 앞 카드로, 하나도 없으면 「새 덱」으로 간다.
- 덱 목록 JSON이 덱마다 `tag`를 싣고, 누를 때 목록이 들고 있던 값을 `If-Match`로 보낸다. 누른 뒤에 `HEAD`로 읽으면 도는 저장이 끝난 판의 태그를 받아 화면이 보지 못한 편집까지 지운다. `tag`가 없는 덱에는 「삭제」를 두지 않는다. 지우는 중에 온 목록이 그 덱을 다시 보이지 않게 하고, 되돌리면 바로 보인다.
- 지운 덱을 연 편집 탭은 저장을 멈추고 「덱이 지워졌습니다. 되돌리면 이어서 편집할 수 있습니다.」를 보인다. 덱이 돌아오면 태그가 같으므로 쌓인 편집을 그대로 이어서 저장한다. 없는 덱에 PUT을 보내지 않는다.

- [ ] 서버의 통합 시험을 먼저 쓴다: 요청 파일, `NOTES.md`, 실행 권한이 있는 파일이 든 덱을 지우면 커밋 하나이고 다른 경로는 그대로다. 되돌리면 폴더의 바이트와 모드가 처음과 같고 ETag도 같다. 커밋하지 않은 파일이 있으면 409이고 `HEAD`, 인덱스, 폴더가 그대로다. `.DS_Store`만 있으면 폴더까지 지워진다. 같은 이름의 덱을 새로 만든 뒤의 되돌리기는 412다. 다른 덱을 지운 커밋, 저장 커밋, 합친 커밋, 없는 커밋은 400이다. 지운 뒤 다른 저장이 여럿 있어도 되돌릴 수 있다. 실험에서도 같고, 파일 편집자가 맡은 실험은 403이다.
- [ ] 중단 시험을 쓴다: 지금 있는 쓰기 중단 시험의 방법으로 삭제의 각 단계에서 끊고 다시 켠다. 덱이 온전히 있거나 온전히 없고, 다음 저장이 된다.
- [ ] e2e를 쓴다: 카드 메뉴로 지우기 → 카드가 바로 없어짐 → 「되돌리기」 → 같은 덱이 돌아옴. 저장이 실패하면 카드가 돌아오고 까닭이 보인다. 덱을 연 편집 탭의 안내와 되돌린 뒤의 저장. 키보드로 메뉴를 열고 지운 뒤의 초점. 휴대폰 폭.
- [ ] 구현한다. Handbook의 저장 주소, 쓰기 절, 검증 표와 `skills/authoring-decks`의 삭제 설명을 맞추고 push한다.

---

## 갈래가 끝나면

1. 갈래의 브랜치에서 `pnpm check && pnpm lint && pnpm test:unit`과 그 갈래가 건드린 통합·e2e 파일을 통과시키고 push한다. PR은 열지 않는다.
2. 띄운 쪽이 diff를 읽고 화면을 직접 열어 본 뒤 전후 캡처를 만든다. 독립 리뷰를 한 번 받는다. 작업 4는 쓰기와 삭제를 다루므로 더 엄격히 본다. Critical과 Important만 고치고 나머지는 아래에 적는다.
3. `origin/main`을 합치고 [검증](../../handbook/verification.md)의 로컬 관문을 한 번 모두 돌린 뒤 PR을 머지한다.
4. 내용의 사본에서 먼저 띄워 본 뒤 허브에 올린다. 작업 3을 올린 뒤에는 그보다 앞 버전으로 되돌리지 않는다.

## 미룬 것

리뷰에서 나온 Minor와 뒤 묶음으로 넘긴 것을 여기에 적는다.

- 저장의 답을 잃은 뒤 충돌이 나면, 실제로는 저장돼 있어 덮어써도 남는 내 편집까지 「사라집니다」 목록에 오른다. (작업 1)
- 아직 저장하지 않은 그림을 고른 탭에서 복사해 같은 작업 공간의 다른 탭에 붙이면 매체를 확인하지 않고 붙인다. 그 그림이 먼저 저장되지 않으면 붙인 탭의 저장이 거절된다. (작업 1)
