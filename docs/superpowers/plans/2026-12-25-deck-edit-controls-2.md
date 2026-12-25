# 덱 편집 기능 2차 구현 계획: 고른 요소, 단 비율, 화면 비율, 덱 전체 글자

2026-12-25 · 묶음 4 · [설계](../specs/2026-12-24-deck-edit-controls-design.md) 6.3–6.7 · 결정 기록 [ADR-0027](../../adr/0027-overlay-values-on-theme.md) · 앞 계획 [1차](2026-12-24-deck-edit-controls.md)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement your lane task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**목표.** 1차에서 덱 파일이 받게 된 비율·글꼴·크기·자리 값을 편집 화면에서 고친다. 무대의 글이나 그림을 눌러 글자와 자리를 바꾸고, 두 단의 비율과 좌우를 바꾸고, 덱의 비율과 덱 전체 글자를 바꾼다.

**구조.** 값을 고치는 일은 모두 편집 연산 한 번이고, 내용을 고치는 연산은 덧씌운 값이 그 내용을 따라가게 한다. 요소를 찾고 재는 일은 플레이어 안의 도구 하나(`stage/element-tool.client.ts`)가 하고, 편집기는 메시지로만 묻는다. 윤곽선, 손잡이, 속성 칸은 편집기가 그린다.

**갈래.** 두 갈래를 나란히 짓는다. 작업 3이 끝난 커밋(`t3/deck-overlay-values`)에서 갈라진다.

| 갈래 | 작업 | 브랜치 | 겹치는 파일 |
| --- | --- | --- | --- |
| 라 | 5 → 6 | `t3/deck-edit-operations`, 그 위에 `t3/deck-ratio-type` | `edit.*`(1차 작업 2와), `Inspector.svelte`(마와) |
| 마 | 7 → 8 | `t3/stage-element-tool`, 그 위에 `t3/element-panel` | `Inspector.svelte`(라와), `EditorDeck.svelte`·`editor-keys.client.ts`(1차 작업 2와) |

작업 8은 작업 5, 7과 1차 작업 2(참조 복사, 단축키)를 합친 뒤 시작한다. 겹치는 파일은 맡은 자리만 고친다.

## 모든 작업에 걸리는 조건

- 1차 계획의 「모든 작업에 걸리는 조건」을 그대로 지킨다.
- 편집기는 iframe의 DOM을 읽지 않는다. 무대가 준 답만 쓰고, 표식이 지금 그림과 다른 답은 버린다.
- 화면에서 보인 값과 저장한 값이 같아야 한다. 끄는 동안의 모습과 칸에 적는 동안의 모습은 저장할 목록을 그대로 무대에 걸어 보인다. 미리보기만의 셈을 따로 두지 않는다.
- 장면이 정한 값으로 돌아가면 값을 적지 않고 지운다. 덧씌운 값이 모두 없어진 구간과 덱은 처음 바이트로 돌아간다.
- 같은 `part`의 구간에는 같은 `adjust`와 `canvas`를 적는다.

## 리뷰에서 먼저 볼 것

1. 끄는 중이나 값을 재는 중에 멈춤점, 창 크기, 덱이 바뀐 경우. 옛 화면의 답으로 다른 요소에 값을 적지 않아야 한다. (작업 7·8)
2. 목록의 항목을 지우거나 옮긴 뒤 그 번호에 들어온 다른 항목. 앞 항목의 값이 옮겨붙지 않아야 한다. (작업 5)
3. CSS 전환이나 애니메이션이 걸린 글의 값을 재는 경우. 중간값을 읽거나 화면이 움직이지 않아야 한다. (작업 7)
4. 끝까지 찬 그림을 찾는 동안의 편집, 되돌리기, 탭 이동. 찾기가 끝났을 때 그 사이 바뀐 덱에 옛 결과를 적용하지 않아야 한다. (작업 6)
5. 같은 장면에 퍼뜨릴 때 받는 구간에서 따로 고친 다른 요소의 값. 남아 있어야 한다. (작업 5·8)

---

## 작업 5. 편집 연산과 값의 따라가기

**파일.**
- 만들기: `deck-editing/overlay.wire.ts`(목록에 값 얹기), `deck-editing/theme-fonts.client.ts`와 시험.
- 고치기: `edit.{client,wire,model,decide}.ts`, `overlay.values.ts`, `save-state.values.ts`, `inspector.client.ts`, `InspectorFields.svelte`, `InspectorList.svelte`, `free-layout-input.client.ts`, `Inspector.svelte`(캔버스 칸이 새 연산을 쓰게), `TimelineSettings.svelte`(뗀 값 알림).

**계약.**

```ts
// edit.client.ts
export type AdjustPlace = Pick<AdjustJson, 'at' | 'text' | 'tag' | 'of'>;
export type AdjustValues = Omit<AdjustJson, keyof AdjustPlace>;
/** 목록 하나에서 끼우거나 빼거나 옮긴 항목. at은 목록의 자리(/points)이고, move는 [지금 번호, 뺀 뒤에 넣을 번호]다 */
export type ListShift = { at: string } & ({ insert: number } | { remove: number } | { move: [number, number] });

| { kind: 'setProps'; id: string; props: JsonObject; list?: ListShift }
| { kind: 'setAdjust'; id: string; adjust: AdjustJson[] | null }
| { kind: 'spreadAdjust'; id: string; ids: string[]; items: { place: AdjustPlace; values: AdjustValues | null }[] }
| { kind: 'setCanvas'; canvas: DeckJson['canvas']; redraw: string[] }
| { kind: 'setFit'; keep: string[]; redraw: string[] }
| { kind: 'setDeck'; title?: string; theme?: string; pageFrame?: boolean | null; type?: DeckTypeJson | null }   // canvas는 없앤다

// overlay.wire.ts
export type AdjustPatch = { [K in keyof AdjustValues]?: AdjustValues[K] | null };   // null은 그 값을 지운다
/** 요소 하나의 항목에 얹는다. index는 지금 그 요소의 항목(없으면 null), place는 새로 적을 자리다. 값이 남지 않은 항목은 빼고, 목록이 비면 null이다 */
export function patchAdjust(list: readonly AdjustJson[] | undefined, to: { place: AdjustPlace; index: number | null }, patch: AdjustPatch): AdjustJson[] | null;
/** 목록 칸 전체에 얹는다. 그 칸의 항목마다 적은 같은 속성은 지운다 */
export function patchList(list: readonly AdjustJson[] | undefined, at: string, patch: AdjustPatch): AdjustJson[] | null;

// theme-fonts.client.ts
export type ThemeFamily = { name: string; label: string; weights: number[] };   // name은 테마 id를 뺀 이름
export type ThemeFonts = { families: ThemeFamily[]; heading: string | null; body: string | null; mono: string | null };   // 세 역할의 첫 가족
export function themeFonts(css: string, theme: string): ThemeFonts;
/** 그 가족에 없는 굵기면 가장 가까운 굵기, 있으면 받은 굵기 */
export function nearestWeight(family: ThemeFamily, weight: number): number;
/** 「700 굵게」 */
export function weightLabel(weight: number): string;
```

**결정.**
- **비율.** 구간을 만든 비율은 `segment.canvas`이고 없으면 바꾸기 전 덱의 비율이다. 새 비율과 같으면 `canvas`를 지운다. 다르면 만든 비율을 적고, 그 구간이나 같은 `part`의 구간이 `redraw`에 있으면 `fit: 'redraw'`를 붙인다. `setFit`은 `canvas`가 있는 구간만 받고, 같은 `part`가 함께 바뀐다. 한 `part`가 `keep`과 `redraw`에 모두 있으면 거절한다.
- **요소 값.** `setAdjust`는 목록을 통째로 바꾸고 같은 `part`에 함께 적는다. 빈 목록과 `null`은 열쇠를 지운다.
- **퍼뜨리기.** `ids`는 장면과 장면 버전이 `id`와 같은 구간이어야 한다. 다르면 거절한다. `items`는 요소마다의 값이고 차례로 적는다. 비었으면 거절한다. 칸의 자리는 그대로 옮긴다. 목록의 한 항목이면 받는 구간의 그 번호에 있는 글을 `text`로 적고, 그 항목이 없는 구간은 건너뛴다. 자식 차례는 `text`와 `of`를 빼고 적는다. 받는 구간에 그 자리의 항목이 있으면 그 하나만 바꾸고, `values`가 `null`이면 그 하나만 지운다. 자식 차례가 같아도 두 글이 저마다 다른 칸의 글이면 다른 요소의 항목이다. 다른 항목은 남긴다.
- **따라가기.** `setProps`가 구간마다 다음 차례로 `adjust`를 고친다. ① 적어 둔 번호의 글이 `text`와 다르면 같은 목록에서 그 글의 하나뿐인 항목을 지금 자리로 본다. ② `list`대로 번호를 옮기고, 지운 항목의 값은 지운다. 목록 안의 목록이면 바깥 번호도 같은 규칙이다. ③ 항목의 글이 바뀌었으면 `text`를 새 글로 적는다. 여러 줄 글의 한 줄을 적어 두었으면 같은 차례의 줄을 따른다. 새 글이나 그 줄이 비었으면 `text`를 뺀다. ④ 자식 차례의 값은 그 글이 든 글 칸의 수로만 정한다. 한 칸이면 그 칸을 따라가고, 여러 칸이면 모두 제자리에 있을 때만 따라간다. 가릴 수 없으면 `of`를 0으로 적어 잃은 값으로 둔다. 경우마다의 표는 Handbook의 「값의 따라가기」에 있다. ⑤ `at`과 `text`가 모두 같아진 항목은 하나로 합치고 뒤의 값이 이긴다.
- **장면 바꾸기.** 칸의 자리로 적은 값은 첫 토막이 새 장면에도 있는 칸이고 내용에 그 자리가 있을 때만 남긴다. 자식 차례의 값은 모두 뗀다. 뗀 것이 있으면 「새 장면에 없는 요소에 적용한 값 N개를 뺐습니다.」를 알린다.
- **누가 `list`를 주는가.** `Change`에 셋째 인자 `shift`를 더하고 속성 칸의 목록(추가, 삭제, 위로·아래로·순서 이동)과 자유 배치 도구(겹치는 차례, 삭제)가 준다. 앞뒤 목록을 견주어 짐작하지 않는다. 같은 글이 둘이면 가릴 수 없다.
- 커밋 제목의 연산 이름에 `setAdjust`, `spreadAdjust`, `setCanvas`, `setFit`을 더한다. 이름을 읽는 서버 쪽 검사도 함께 고친다.
- 속성 칸의 캔버스 선택은 작업 6 전까지 `setCanvas`에 빈 `redraw`를 준다.
- **글꼴.** 테마 CSS를 `CSSStyleSheet`로 읽는다. `<테마 id>__`로 시작하는 `@font-face`만 가족으로 치고, 굵기가 범위(`100 900`)면 그 안의 100 단위 굵기를 모두 넣는다. 역할의 첫 가족은 `--font-heading`, `--font-sans`, `--font-mono`에서 읽는다. 굵기 이름은 100 아주 얇게, 200 더 얇게, 300 얇게, 400 보통, 500 중간, 600 조금 굵게, 700 굵게, 800 더 굵게, 900 아주 굵게다.

- [ ] 비율의 시험을 먼저 쓴다: 16:9 → 16:10 → 16:9가 처음 바이트다. `part`의 둘 가운데 하나만 `redraw`에 넣어도 둘 다 `fit: 'redraw'`다. 16:10 덱에서 만든 구간이 섞인 덱을 16:9로 바꿨다가 되돌려도 구간마다 만든 비율이 남는다. 없는 id, 겹친 id, `canvas` 없는 구간의 `setFit`은 거절이고 덱은 같다.
- [ ] 따라가기의 시험을 쓴다: `points: [A, B, C]`의 `/points/1`(글 B)에 값이 있을 때 `insert 0` → `/points/2`, `remove 0` → `/points/0`, `remove 1` → 없음, `move [1, 0]` → `/points/0`, `move [0, 2]` → `/points/0`. 글을 고치면 `text`가 새 글이다. 번호가 낡은 채(글은 `/points/2`에 있음) 다른 항목을 지워도 B를 따라간다. 같은 글이 둘인 목록에서 뒤의 것을 지워도 앞의 값은 그대로다. `/points`에 적은 값은 어느 경우에도 그대로다. 안쪽 목록, 여러 줄 글, 자식 차례의 글도 하나씩 둔다. 되돌리기 한 번에 글과 값이 처음 바이트로 돌아온다.
- [ ] 퍼뜨리기와 장면 바꾸기의 시험을 쓴다. 받는 구간의 다른 항목이 남는 것, 항목이 모자란 구간을 건너뛰는 것, 두 구간이 이어진 `part`에 함께 적히는 것을 넣는다.
- [ ] `patchAdjust`와 `patchList`의 시험을 쓴다: 마지막 값을 지우면 항목이 없어지고 마지막 항목을 지우면 `null`이다. 항목에 적은 크기가 있을 때 칸 전체의 크기를 바꾸면 항목의 크기만 없어지고 굵기는 남는다.
- [ ] 글꼴 읽기의 시험을 쓴다: 실제 테마 하나의 CSS, 굵기 범위, 다른 테마의 가족, 가족이 없는 테마.
- [ ] 구현한다. e2e로 속성 칸에서 목록 항목을 옮기고 지운 뒤 저장된 파일의 `adjust`를 본다. Handbook의 편집 연산과 스킬의 「파일에서 고칠 때」 설명을 맞추고 push한다.

---

## 작업 6. 화면 비율, 화면 맞춤, 덱 전체 글자

**파일.**
- 만들기: `DeckRatio.svelte`, `SegmentFit.svelte`, `DeckType.svelte`, `picture-edge.client.ts`와 시험.
- 고치기: `Inspector.svelte`, `segment-list.client.ts`(그림 읽기를 함께 쓰게), `editor-pins.svelte.ts`(영역이 있는 열린 요청의 수), `docs/handbook/{domain,architecture,verification}.md`, `skills/authoring-decks`, `skills/authoring-scenes`.
- 시험: 단위 시험, `tests/e2e/editor-ratio.spec.ts`, `tests/e2e/hub-a11y.spec.ts`.

**계약.**

```ts
// picture-edge.client.ts
/** 위나 아래 끝까지 그림이 찼는지. 가장 많은 색을 바탕으로 보고, 끝에서 둘째 줄에 바탕과 다른 색(RGB 차의 합 24 초과)이 3%를 넘으면 찬 것이다 */
export function reachesEdge(image: Pick<ImageData, 'width' | 'height' | 'data'>): boolean;
/** 끝까지 찬 구간의 id. 모든 멈춤점의 그림을 읽었을 때만 complete가 true다 */
export function edgeSegments(view: EditorView, options: { signal: AbortSignal; progress(done: number, total: number): void }):
	Promise<{ complete: boolean; ids: string[] }>;
```

**결정.**
- 「덱 설정」의 「캔버스」 자리에 **화면 비율** 16:9 | 16:10을 둔다. 픽셀 수는 적지 않는다.
- 16:9 → 16:10은 먼저 저장을 끝내고 구간의 그림에서 끝까지 찬 것을 찾는다. 만든 비율이 지금 덱과 같은 구간만 본다. 찾는 동안 「그림이 화면 끝에 닿는 구간을 찾는 중입니다. 3/14」와 「취소」를 보인다. 취소하면 아무것도 바뀌지 않는다.
- 90초 안에 다 읽지 못하거나 저장하지 못했으면 모두 모양 그대로 바꾸고 「그림을 다 확인하지 못해 모두 만든 모양 그대로 두었습니다. 아래에서 구간마다 고칠 수 있습니다.」를 알린다. 찾는 사이 덱이 바뀌었으면 비율을 바꾸지 않고 「찾는 동안 덱이 바뀌었습니다. 다시 누르세요.」를 알린다.
- 16:10 → 16:9는 바로 바꾸고 모두 모양을 그대로 둔다.
- 만든 비율이 다른 구간이 있으면 그 아래에 「16:9로 만든 구간 N개」(16:10이면 「16:10으로 만든」)와 구간마다 맞춤 | 모양 그대로 | 다시 그리기를 둔다. 「구간마다 맞춤」은 찾기를 다시 하는 단추이고, 지금 섞여 있으면 켜진 것으로 보인다. 아래 줄에 「N개는 모양 그대로 가운데에 놓고, 그림이 화면 끝에 닿는 M개는 다시 그립니다.」 / 「만든 모양 그대로 가운데에 놓습니다.」 / 「새 비율에 맞춰 다시 배치합니다.」를 적는다.
- 「내용」 탭에는 만든 비율이 다른 구간에만 **화면 맞춤** 모양 그대로 | 다시 그리기와 「16:9로 만든 구간입니다.」를 둔다. 이어진 구간이면 「이어진 구간이 함께 바뀝니다.」를 잇는다.
- 영역을 가리키는 열린 요청이 있으면 비율을 바꾼 뒤 「열린 요청 N건의 자리가 어긋날 수 있습니다.」를 알린다. 요청 파일은 고치지 않는다.
- **덱 전체 글자**는 크기(전체 글자 작게·크게, 5%씩 70–150%), 제목 글꼴·굵기, 본문 글꼴·굵기와 「테마 값으로」다. 글꼴 목록의 첫 줄은 「테마 글꼴」, 굵기는 「테마 굵기」이고 고르면 값을 지운다. 글꼴을 바꾸면 그 글꼴에 있는 가장 가까운 굵기로 함께 바꾼다. 테마를 바꿔 덱의 글꼴이 새 테마에 없으면 그 칸에 「이 테마에 없는 글꼴입니다.」를 적고 값은 남긴다.
- 테마의 글꼴을 읽지 못했으면 글꼴 칸을 끄고 까닭을 적는다. 크기는 바꿀 수 있다.

- [ ] `reachesEdge`의 시험을 쓴다: 바탕만 있는 그림, 위가 찬 그림, 아래가 찬 그림, 좌우만 찬 그림, 아래쪽에 쪽 번호만 있는 그림, 바탕이 어두운 그림.
- [ ] 찾는 중의 시험을 쓴다: 취소, 시간 초과, 찾는 사이의 편집과 되돌리기, 그림 하나의 실패. 연산은 많아야 한 번 나간다.
- [ ] e2e를 쓴다: 끝까지 찬 그림이 있는 덱을 16:10으로 바꾸면 그 구간만 다시 그려지고 목록의 그림도 바뀐다. ⌘Z 한 번에 처음 파일로 돌아온다. 구간 하나의 맞춤을 바꾼다. 덱 전체 글자를 바꾸고 「테마 값으로」로 되돌리면 처음 파일이다. 읽기 전용, 키보드, 휴대폰 폭.
- [ ] 구현한다. Handbook에서 「새 값을 쓰는 화면이 아직 없다」는 문장을 고치고, 스킬에 글자 크기와 굵기를 테마 변수로 적으라고 더하고 push한다.

---

## 작업 7. 무대의 요소 도구

`stage` 슬라이스 안에서만 짓는다. 편집기 쪽은 작업 8이다.

**파일.**
- 만들기: `stage/element-tool.wire.ts`(명령과 답), `stage/element-tool.client.ts`(명령 처리), `stage/element-read.client.ts`(고르기·이름·재기)와 시험.
- 고치기: `stage/overlay.client.ts`(다른 목록을 잠깐 걸기), `stage/preview.client.ts`와 `stage/message.wire.ts`(메시지 길), `docs/handbook/architecture.md`.
- 시험: `element-tool.test.ts`, `overlay.test.ts`, `tests/contract/element-tool.test.ts`, `tests/e2e/element-tool.spec.ts`(Chrome과 WebKit).

**계약.** 좌표와 길이는 장면이 받는 캔버스의 px다. 표식(`generation`, `document`, `segment`, `load`, `seq`, `batch`, `serial`)과 받아들이는 조건은 자유 배치 도구와 같고 `serial`은 따로 센다. 명령 하나에 답은 많아야 하나다.

```ts
type Place = { at: string; text?: string; tag?: string; of?: number };
type Box = { x: number; y: number; w: number; h: number };
type Letters = { family: string | null; size: number; weight: number; align: 'left' | 'center' | 'right' };   // family는 테마 id를 뺀 이름. 테마가 싣지 않으면 null

command: { type: 'element-tool' } & (
	| { act: 'look'; place: Place | null }     // 자리로 고른다. null이면 고른 것 없이 단 묶음만 답한다
	| { act: 'pick'; x: number; y: number }
	| { act: 'up' }
	| { act: 'hover'; x: number; y: number }
	| { act: 'try'; adjust: AdjustJson[] | null }   // 이 구간의 adjust를 이 목록으로 잠깐 바꿔 건다. null이면 덱의 값으로 돌린다
);
reply: { type: 'element-state' } & (
	| { act: 'look' | 'pick' | 'up'; picked: Picked | null; columns: Columns | null }
	| { act: 'hover'; over: Box | null }
	| { act: 'try'; box: Box | null }          // 고른 요소의 지금 상자
);
type Picked = {
	place: Place;                              // 이 요소 하나만 가리키는 자리
	list: { at: string; shown: number } | null;   // 글 목록의 항목이면 목록의 자리와, 지금 화면에 함께 보이는 다른 항목의 수
	own: number | null; all: number | null;    // 이 요소의 항목과 목록 칸 전체의 항목이 adjust의 몇 번째인지
	name: string; text: string; top: boolean;  // 「제목」 같은 이름, 지금 글, 더 올라갈 묶음이 없는지
	box: Box; unit: number;                    // unit은 요소에 건 폭 1이 캔버스의 몇 px인지. 폭에만 쓴다
	shift: { x: [number, number]; y: [number, number] } | null;   // move의 가로 1과 세로 1이 캔버스에서 옮기는 거리. 옮겨지지 않는 요소면 null
	lines: { x: number[]; y: number[] };       // 끌 때 붙을 자리
	letters: { now: Letters; without: Letters; scene: Letters } | null;   // without은 own을 뺀 값, scene은 덧씌운 값을 모두 뺀 값
	width: { now: number; without: number } | null;   // 도형 안의 요소처럼 폭이 듣지 않으면 null
	warn: ('outside' | 'overlap' | 'pushes')[];
};
type Columns = {
	place: Place; own: number | null; box: Box;
	split: number;                             // 두 단 사이 가운데의 x
	widths: [number, number]; base: [number, number];   // 지금과, 값을 뺐을 때의 두 단 폭
	pair: boolean; swapped: boolean;           // 보이는 자식이 둘이라 좌우를 바꿀 수 있는지, 지금 바꾼 상태인지
};
```

**결정.**
- **고르는 것.** 글을 직접 가진 요소와 그림·영상·캔버스·SVG를 고른다. 글 속의 짧은 강조와 `tspan`은 그 글 덩어리로 올려 잡는다. 보이지 않는 것(`display: none`, `visibility: hidden`, 불투명도 0.05 미만)은 뺀다. 누른 자리에서 2px 안에 든 것 가운데 가장 작은 상자를 고르고, 그림은 글보다 뒤로 친다.
- **위로.** `up`은 크기가 같은 껍데기(1px 안)를 건너뛴 바로 위 묶음이다. `pick`이 앞의 `pick`과 같은 요소에 닿으면 `up`과 같고, 맨 위에서는 처음 요소로 돌아온다. 다시 그리면 이 기억은 없어진다.
- **자리.** 요소에 적힌 `data-object-from`, 글이 하나뿐인 칸, 자식 차례의 순서로 만든다. 만든 자리로 다시 찾아(`createFinder`) 정확히 그 요소만 나올 때만 쓰고, 아니면 다음 방법으로 간다. 목록의 항목이면 `text`를 함께 적는다. 글이 없는 묶음에는 `text`를 적지 않는다.
- **끈 거리.** 캔버스에서 (dx, dy)만큼 옮기려면 `shift`가 `x: [a, b]`, `y: [c, d]`일 때 `move`를 `(dx·d − dy·c)/(a·d − b·c)`, `(dy·a − dx·b)/(a·d − b·c)`만큼 바꾼다. 장면이 돌리거나 기울이거나 키운 묶음 안의 요소와 SVG 안의 요소가 모두 이 셈을 따른다.
- **이름.** `h1`·`h2` 제목, `h3`·`h4` 소제목, `p` 글, `li` 목록 항목, `ul`·`ol` 목록, `figcaption` 설명 글, `img`·`canvas` 그림, `video` 영상, `svg` 도형, SVG의 `text` 도형 안의 글, `td` 표의 칸, `th` 표의 머리 칸, `table` 표, `figure` 그림 묶음이다. 그 밖에는 글을 직접 가졌으면 글, 아니면 묶음이다.
- **단 묶음.** 폭 480px 이상이고 40px 이상인 단이 정확히 둘인 그리드다. 고른 요소를 품은 가장 가까운 것이 먼저이고, 없으면 문서 차례의 첫 것이다. 절대 위치가 아니고 보이는 자식이 둘이면 `pair`다.
- **재기.** `without`과 `scene`은 그 값을 뺀 목록을 잠깐 걸어 읽고 되돌린다. 읽는 동안 장면의 CSS 전환을 끄고, 켜기 전에 스타일을 한 번 계산하게 한다. 같은 프레임 안에서 끝나야 하고 화면이 바뀌거나 애니메이션이 시작되면 안 된다. 묶음의 글자 값은 안의 첫 글에서 읽는다.
- **붙는 자리.** 다른 요소(고른 것의 안팎은 뺀다)의 왼쪽·가운데·오른쪽과 위·가운데·아래, 그리고 화면의 가운데다.
- **경고.** 글은 줄마다의 상자로 본다. 화면 밖으로 1px 넘게 나가면 `outside`, 다른 글과 가로 2px, 낮은 쪽 줄 높이의 30%를 넘게 겹치면 `overlap`, 값을 빼면 안에 있던 다른 글이 화면 밖이면 `pushes`다. 값을 덧씌운 요소에만 센다.
- **걷기.** 새 그림을 그리거나 멈춤점, 창 크기, 배치가 바뀌면 `try`로 건 것과 고른 것을 모두 버린다. 자유 배치 장면에서는 `look`과 `try`만 답한다. 도구를 쓰지 않은 그림에는 감시도 스타일시트도 더하지 않는다.
- 발표 화면과 캡처, 구운 파일에서는 이 명령에 답하지 않는다.

- [ ] 고르기와 자리의 시험을 쓴다: 제목, 글 목록의 항목, 같은 글이 둘인 화면, 글 속 강조, 그림, SVG 글, 두 겹 껍데기, 보이지 않는 글. 만든 자리를 덱에 적어 다시 그리면 같은 요소가 나온다.
- [ ] 재기의 시험을 쓴다: 칸 전체와 항목에 모두 값이 있을 때 `now`, `without`, `scene`이 저마다 다르다. `transition: all 1s`가 걸린 글도 중간값이 아니다. Chrome과 WebKit에서 재는 동안 `transitionrun`이 나지 않는다.
- [ ] 메시지의 시험을 쓴다: 낡은 표식, 되감긴 `serial`, 전환 중, 준비 전, 발표 화면에서는 답이 없다. `try` 뒤에 새 그림을 그리면 덱의 값이다. 모양이 틀린 명령은 버린다.
- [ ] 실제 플레이어의 e2e를 쓴다: 모양을 그대로 둔 구간과 다시 그린 구간에서 `box`가 `getBoundingClientRect`를 캔버스로 바꾼 값과 0.5px 안에서 같다.
- [ ] 구현하고 Handbook의 무대 절을 맞춘 뒤 push한다.

---

## 작업 8. 고른 요소와 단 비율의 편집 화면

**파일.**
- 만들기: `deck-editing/element-tool.wire.ts`(편집기 쪽 메시지), `element-tool.svelte.ts`(고른 요소의 상태), `element-drag.client.ts`(끌기 셈), `ElementLayer.svelte`(윤곽선·손잡이), `ElementPanel.svelte`, `ColumnPanel.svelte`, `AdjustList.svelte`와 시험.
- 고치기: `deck-editing/preview.client.ts`(`values-missing`을 내놓기), `EditorDeck.svelte`, `EditorCanvas.svelte`, `Inspector.svelte`, `segment-reference.client.ts`, `editor-keys.client.ts`, `docs/handbook/{architecture,verification}.md`, `skills/authoring-decks`.
- 시험: 단위 시험, `tests/contract/element-tool.test.ts`(두 쪽의 꼴 대조), `tests/e2e/editor-element.spec.ts`, `tests/e2e/hub-a11y.spec.ts`.

**계약.**

```ts
// element-drag.client.ts. 화면 px가 아니라 장면의 px로 셈한다
export type Drag = { kind: 'move' | 'width' | 'columns'; from: Picked | Columns; near: number };   // near는 화면 5px에 해당하는 장면 px
export function dragTo(drag: Drag, by: { x: number; y: number }, straight: boolean):
	{ patch: AdjustPatch; box: Box | null; guides: { x: number | null; y: number | null } };
```

**결정.**
- **자리.** 「내용」 탭의 맨 위에 **고른 요소**, 그 아래에 **단 비율**, 다음이 지금의 내용 칸이다. 고른 것이 없고 덱을 고칠 수 있으면 「무대에서 글이나 그림을 누르면 글꼴, 굵기, 크기, 위치를 바꿀 수 있습니다.」를 적는다. 머리에는 이름과 글(두 줄까지)을 적는다.
- **칸.** 글이면 글꼴, 굵기, 글자 크기, 정렬이고 모든 요소에 가로 이동, 세로 이동, 폭이다. 적는 동안 무대에 바로 보이고 Enter나 칸을 떠날 때 한 번 저장한다. 처음 값과 같으면 값을 지운다. Esc는 적기 전으로 돌린다. 이동은 −1280–1280, 폭은 1–1280이다.
- **이 글만 | 이 칸의 글 모두.** `list`가 있을 때만 보인다. 이미 적힌 값이 있으면 그쪽, 없으면 `shown`이 0일 때 「이 칸의 글 모두」, 아니면 「이 글만」으로 시작한다. 글꼴, 굵기, 크기, 정렬에만 걸리고 자리와 폭은 늘 고른 글 하나에 적는다. 처음 값은 「이 글만」이면 `without`, 「모두」면 `scene`이다.
- **단추.** 「상위 요소」(맨 위면 끈다), 「원래대로」(이 요소의 값을 모두 지운다. 「모두」면 칸 전체의 값도 지운다), 「참조 복사」, 「같은 장면 N개에도 적용」(같은 장면·버전의 다른 구간이 있을 때만)이다. 적용한 뒤 「같은 장면의 다른 구간 N개에 이 요소의 값을 적용했습니다.」를, 값이 없는 요소였으면 「같은 장면의 다른 구간 N개에서 이 요소를 원래대로 되돌렸습니다.」를 「되돌리기」와 함께 알린다.
- **참조.** 구간의 참조 아래에 「  요소 「<글>」 · <이름> · <at> · 글자 크기 40px(장면 56px), 가로 이동 12px」를 더한다. 바꾼 속성만 적는다.
- **무대에서 고르고 끌기.** 고른 상자 밖을 누르면 그 자리의 요소를 먼저 고르고, 4px 넘게 움직이면 끌기가 시작된다. 움직이지 않고 떼면 누른 자리를 고른다. 누른 뒤 500ms 안에 거의 같은 자리(화면 4px 안)를 다시 누른 것은 세지 않는다. 다른 자리면 그 자리의 요소를 고른다. 화면 5px 안에서 붙고, 붙은 선을 보인다. Shift는 한 방향으로만 옮긴다. 옮긴 값은 정수 px이고 폭은 20px 이상이다. 단은 15–85%이고 1/3, 40, 50, 60, 2/3에서 1.2%p 안이면 붙는다.
- **키보드.** 무대에 초점이 있을 때 화살표는 1px, Shift와 함께 10px이다. 600ms 안에 이어 누른 것은 편집 한 단계다. Esc는 고른 요소를 놓는다. ⌫와 Delete는 「장면에 든 글과 그림은 여기서 지울 수 없습니다. 내용 칸에서 지우세요.」를 알리고 구간을 지우지 않는다. 무대를 누르면 여러 장 고른 것은 지금 구간 하나로 준다.
- **손가락.** 고른 상자 안에서 끌 때만 옮기고, 그 밖에서는 화면이 스크롤된다. 손잡이의 누르는 자리는 44px 이상이다.
- **단 비율.** `columns`가 있을 때만 보인다. 1:2, 2:3, 1:1, 3:2, 2:1이고 지금 비율과 0.006 안이면 켜진 것으로 보인다. 장면이 정한 비율을 고르면 값을 지운다. 「좌우 바꾸기」는 `pair`일 때만 있고 두 단의 폭도 함께 뒤집는다. 무대에서는 경계 28px 안에 있거나 요소를 골랐을 때 손잡이를 보인다.
- **고친 요소 N개.** 구간에 값이 있으면 접힌 목록으로 둔다. 줄마다 이름이나 글, 바꾼 값, 「되돌리기」가 있고, 지금 멈춤점에 없으면 「이 멈춤점에 없음」을 적는다. 누르면 그 요소를 고른다. 한꺼번에 지우는 단추는 두지 않는다. 다른 멈춤점에서 쓰는 값까지 지울 수 있기 때문이다. `text`와 `of`가 없는 자식 차례의 값은 없음으로 세지 않는다.
- **경고.** 「화면 밖으로 나갑니다.」, 「다른 글과 겹칩니다.」, 「다른 글이 화면 밖으로 밀립니다.」를 고른 요소 아래에 적는다.
- **막는 때.** 핀을 찍는 중, 장면을 직접 만지는 중, 읽기 전용이면 끌기와 칸을 끈다. 읽기 전용에서도 고르기와 참조 복사는 된다.
- **자유 배치.** 상자 도구가 고른 글 상자의 글꼴, 굵기, 크기, 정렬만 연다. 윤곽선과 손잡이는 상자 도구의 것만 있다.
- **다시 그린 뒤.** 값을 저장하거나 멈춤점을 옮기면 같은 자리로 `look`을 보낸다. 「모두」였는데 그 글이 없으면 같은 칸의 보이는 글을 고른다. 없으면 놓는다.
- 윤곽선은 `--selected`(고른 것 2px, 가리킨 것 1px에 투명도 35%, 바깥 2px), 붙는 선은 `--destructive` 1px이다. 새 토큰을 만들지 않는다.

- [ ] 끌기 셈의 시험을 쓴다: 붙기, Shift, 처음 값으로 돌아오면 `null`, 돌리거나 키운 묶음 안의 `shift`, 폭의 `unit`, 단의 범위와 붙는 비율.
- [ ] 상태의 시험을 쓴다: 시작하는 쪽(이 글만·모두)의 네 경우, 다른 구간으로 간 뒤 늦게 온 답, 끄는 중의 바깥 변경과 되돌리기. 값은 저장되지 않고 화면은 덱의 값으로 돌아온다.
- [ ] e2e를 쓴다: 제목을 눌러 크기와 굵기를 바꾸고 다시 열어도 같다. 끌어 옮긴 뒤 ⌘Z 한 번에 돌아온다. 멈춤점마다 바뀌는 제목을 키우면 다음 멈춤점에서도 같다. 두 단의 비율과 좌우를 바꾼다. 같은 장면에 적용한다. 요소를 고른 채 ⌫를 눌러도 구간 수가 그대로다. 자유 배치 글 상자의 글꼴을 바꾼다. 읽기 전용, 휴대폰 폭, Chrome과 WebKit.
- [ ] 구현한다. Handbook과 스킬을 맞추고 push한다.

---

## 갈래가 끝나면

1차 계획의 「갈래가 끝나면」과 같다. 갈래마다 PR 하나이고, 라를 먼저 올린다. PoC와 달라진 곳은 전후 캡처에 표시해 보이고, 머지하기 전에 소유자에게 묻는다.

- 라: 비율을 바꿀 때의 「취소」, 덱 전체 글자의 「이 테마에 없는 글꼴입니다.」.
- 마: 「이 글만 | 이 칸의 글 모두」, 다시 눌러 위 묶음으로 올라가기, 접힌 「고친 요소」 목록과 항목마다의 「되돌리기」.

## 미룬 것

- 무대의 요소를 키보드만으로 고르는 방법. 지금은 고친 요소의 목록에서만 키보드로 고를 수 있다.
- 무대에서 글을 바로 고치기, 요소를 여럿 골라 함께 옮기기, 세 단 이상의 비율.

**요소를 다시 찾는 규칙에서 남긴 것.** 값은 다른 글에 조용히 걸리기보다 「찾지 못한 요소」로 알리는 쪽을 골랐다. 그래도 남는 경우다.

- 글이 바뀌어 `text`를 뺀 값은 자식 차례와 `of`로만 찾는다. 다른 멈춤점에서 그 차례에 선 다른 글에 걸릴 수 있다.
- 한 자리에 하나씩 바꿔 보이는 장면에서 같은 글의 두 항목은 값을 함께 쓴다.
- 장면이 `data-object-from`으로 자리를 적은 요소가 아직 서지 않은 멈춤점에서는, 같은 글을 가진 다른 요소의 값이 풀렸다가 그 요소가 서면 다시 걸린다. 앞 화면을 기억하면 답이 지나온 차례에 따라 달라져 캡처와 발표가 어긋나므로 고치지 않는다.
- 목록의 변경을 `list`로 말하지 않은 편집에서는, 칸의 자리로 적은 값이 그 번호에 온 같은 글의 다른 항목에 걸릴 수 있다.
- 칸의 자리로 적은 값은, 나중에 다른 칸에 같은 글이 생기면 걸지 않고 알린다.
- 낱말이나 숫자를 하나씩 나누어 그리는 장면에서는 첫 조각이 잡힐 수 있다. 글자마다 나눈 수는 한 덩어리로 고르지 못한다.
- 목록의 한 항목을 요소 둘로 그리는 장면에서는 둘째 요소가 `own`을 알지 못한다.

**무대에서 남긴 것.**

- 값이 있는 요소 하나를 고르는 시간이 요소 1,002개짜리 화면의 WebKit에서 62ms였다(목표 30ms). 같은 글이 500개인 목록에서는 가장 빠를 때도 24ms다. 모두 기계가 바쁠 때 잰 값이다.
- 장면이 재생 중에 요소의 `display`나 폭 선언을 바꾸면 처음 읽은 판단을 그대로 쓴다. 옮기거나 폭을 바꾼 글 조각을 장면이 `display: none`으로 감추면 감춰지지 않는다.
- `margin`이나 `transform`으로만 한쪽에 치우쳐 둔 상자는 정렬을 바꾸면 함께 움직인다.
- `justify-content`로 벌리거나 `%` 간격을 쓴 두 단에서는 경계 손잡이의 자리가 조금 어긋난다.
- 장면이 `transition`에 `!important`를 붙이면 재는 동안 전환이 꺼지지 않는다. 움직이던 요소를 고르면 전환의 끝으로 건너뛴다.
- 글 조각을 옮기면 위아래로 1–5px 어긋날 수 있다. `display: inline-block`을 걸기 때문이다.

**편집 화면에서 남긴 것.**

- 가운데에 놓인 상자의 폭을 끌면 손잡이가 손가락보다 절반만 움직인다. 폭을 처음 자리로 되돌려도 원래 폭이 소수면 반올림한 폭이 남는다.
- 묶음에 정렬을 걸면 글 폭만큼만 놓인 안쪽 상자는 움직이지 않는다.
- 「이 칸의 글 모두」를 다른 구간에 적용해도, 받는 구간의 글 하나에 따로 적은 값은 남아 그것이 이긴다.
- 글꼴을 고를 때 테마의 제목 굵기가 새 글꼴에 있는지는 보지 않는다. 직접 고른 굵기만 맞춘다. 지금 테마에는 필요한 굵기가 모두 있다.
- 속성 칸의 오류 글은 다른 요소를 골라도 남는다. 전환을 보는 중에 「고친 요소」의 다른 항목을 누르면 멈춤점으로 돌아올 때까지 칸이 비어 있다. 멈춤점이 하나뿐인 구간에도 「이 멈춤점에 없음」이라고 적는다.
- 요소에 쓰는 키는 단축키 표에 없다.
- 구간 메뉴의 잘라내기는 메뉴가 닫힌 뒤에 돌아, 그 사이 편집이 잠긴 것을 보지 못한다.

**비율과 요청에서 남긴 것.** 모두 짧은 때가 겹쳐야 생기고 코드를 읽어 안 것이다.

- 비율을 누를 때 밀린 저장이 412를 받으면, 충돌 상태의 덱에 비율을 적용하고 「그림을 다 확인하지 못해」를 알린다. 찾기가 시작되기 전에 허브 밖에서 덱을 읽을 수 없게 고쳐도 같다. 저장은 여느 편집처럼 잠긴다.
- 찾는 동안 장면을 다시 지으면 「찾는 동안 덱이 바뀌었습니다」라고 알린다.
- 늦은 비율 변경 뒤에도 속성 목록에서 키보드로 집은 상태가 남는다.
- 요청을 보내는 중에 비율이 바뀌면 같은 요청을 두 건으로 셀 수 있다.
- 시간 막대나 자유 배치의 상자를 끄는 중에 늦은 붙여넣기가 끝나면, 끌기가 끝나고 붙인 구간이 골라진다.
