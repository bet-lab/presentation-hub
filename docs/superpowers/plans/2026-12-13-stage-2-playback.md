# 2단계 재생 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 예제 덱을 발표 주소에서 키로 1에서 9까지 갔다가 돌아오고, 건너뛰기와 이전이 기준 화면을 그린다. 허브 화면은 플레이어를 iframe으로 넣고, 워크트리를 작업 공간으로 열어 본다. 프로덕션 빌드로 띄운 허브를 테일넷 HTTPS로 연다.

**Architecture:** 덱 파일은 서버의 `deck-catalog` 가 읽어 판을 옮기고 검사한 뒤 지금 판의 JSON으로 넘긴다. 플레이어 문서 안에서는 `timeline` 이 덱을 정지 자리 목록과 기준 시각으로 펴고, `playback` 이 입력과 시계를 받아 다음 상태를 정하는 순수한 상태 기계로 돌며, `stage` 가 그 결과로 구간 셋을 띄우고 전환과 준비됨을 맡는다. 세 엔진 슬라이스는 서로 import하지 않고, 플레이어의 배선이 JSON만 오가는 포트로 잇는다. 허브 화면은 Tailwind v4와 shadcn-svelte로 짓고 플레이어를 iframe과 덮개로 넣는다. 운영은 `ops/` 의 사용자 LaunchAgent와 Tailscale Serve다.

**Tech Stack:** 1단계의 판(SvelteKit 3.5.2, Svelte 5.60, Vite 8.4, TypeScript 6.0, Valibot, Vitest 5, Playwright 1.65, Node 26.5.0)에 더해 `tailwindcss`·`@tailwindcss/vite` 4.3, shadcn-svelte CLI 1.8과 `bits-ui` 2.24, `cn`, `tailwind-variants` 3, `tw-animate-css`, `@lucide/svelte`, `mode-watcher`, `svelte-sonner`, `pretendard`, `@axe-core/playwright`, `stylelint`. 판은 작업 8a를 시작할 때 다시 확인한다(허브 화면 계획 8절).

**Spec:** `docs/superpowers/specs/2026-12-11-presentation-hub-design.md` 의 18절 2단계. 덱은 6.2절, 장면 계약·움직임·기준 시각·준비됨은 6.3절, 전환은 6.4절, 입력은 6.5절, `part` 는 6.6절, 발표 주소와 플레이어 문서는 9절·9.2절, 테마는 13절, 허브 틀은 14절, 운영과 작업 공간은 15.1·15.2절, 하위 호환은 16절, 검사는 17절이다. 단계의 작업과 검사는 `docs/superpowers/plans/2026-12-11-presentation-hub-roadmap.md` 「2단계 재생」이 정하고, 허브 화면은 `docs/superpowers/plans/2026-12-11-hub-interface-and-design-stack.md`(이하 '허브 화면 계획')를 따른다.

**승인 근거:** 로드맵 「모든 단계에 걸리는 약속」의 첫 줄(단계마다 세부 계획을 소유자에게 보인 뒤 짓는다). 소유자가 2026-12-13에 이 계획을 승인하고, PR 묶음은 추천안을, 배치 값과 차트 꼴은 2단계에 넣기를 골랐다. 2026-12-14에는 승인 뒤의 고침(독립 검토와 1단계 시험 감사의 지적 반영)을 승인하고, 「재생과 발표」 PR을 둘(D1 무대와 재생, D2 기본 장면과 발표)로 나누기를 골랐다. 2026-12-16에는 P1에서 고른 것을 적은 고침(P1 절, 작업 8b, 작업 11의 시험 목록)을 승인했다(승인한 판 `318d14b`). 이 계획이 딛는 코드는 1단계 세 PR(#13–#15)을 쌓은 마지막 브랜치 `feat/stage-1c-bake-offline` 이다.

## 넘겨받는 사람에게

이 계획은 설계를 맡은 세션이 쓰고, 구현은 다른 세션이 이어받는다.

- **먼저 읽을 것.** `AGENTS.md`, `docs/handbook/index.md`, Handbook의 `architecture.md`, `domain.md`, `verification.md` 「2단계 재생」. 설계 문서와 허브 화면 계획은 작업이 가리키는 절만 읽는다.
- **바꿀 수 없는 것.** 「Global Constraints」와 Handbook의 불변식. 부딪히면 멈추고 소유자에게 알린다. 결정을 바꾸려면 새 결정 기록이 필요하다.
- **바꿔도 되는 것.** 「계획에서 정한 것」의 값, 파일 이름과 쪼갬, 함수 시그니처, 작업 차례. 바꾸면 그 PR의 설명과 이 계획의 해당 줄에 적는다.
- **합격 기준.** 「2단계를 마치는 기준」과 Handbook 「2단계 재생」의 관문. 작업마다의 시험 목록은 그 기준에 닿는 한 가지 길이다.
- **시작하는 조건.** 1단계 PR 셋(#13–#15)과 이 계획이 `main` 에 머지된 뒤, `main` 에서 첫 브랜치를 딴다. PR을 어떻게 묶고 쌓을지는 아래 「PR 묶음」에서 소유자가 고른 대로 한다.
- **작업 번호.** 로드맵의 작업 번호를 그대로 쓴다. 로드맵의 작업 4는 4a(무대)와 4b(재생)로 나눴다. 짓는 차례는 번호 차례와 다르다(「PR 묶음」).

## Handbook에서 이어받는 것

- **현재 권위와 상태.** 1단계가 지은 슬라이스는 `scene-catalog`, `stage-build`, `bake`, `presenter-link`, `stage` 의 최소판이다. `stage` 는 장면 하나를 mount하고 배율을 맞추며, 허브 화면과 `load`·`mounted`·`failed` 메시지를 주고받는다(`src/slices/stage/message.wire.ts`). 세대 목록(`manifest.json`)에는 플레이어, 장면, 테마 CSS가 있다. 테마를 무대에 거는 일, 덱, 재생, 허브 UI 스택은 아직 없다(`docs/handbook/purpose.md` 「지금 어디까지 왔나」, `architecture.md` 「1단계에서 들어온 것」).
- **지켜야 할 현재 불변식.** 슬라이스 사이 import 0과 배선 규칙, 역할 접미사, 타입 규칙 여섯, 엔진 슬라이스(`timeline`, `playback`, `stage`, `presenter-link`)에 Svelte 없음, `scene-kit` 은 `stage` 만 import, 같은 사실은 한 슬라이스만 계산(`architecture.md` 「1차 구조」, 「단일 소유」). 장면의 금지 API와 되감기 불변식(`domain.md` 「장면 계약」, 「움직임과 시계」). 플레이어 문서에 허브 UI 스택이 들어가지 않는다(허브 화면 계획 3.4절). 공개 리포 위생(`operations.md` 「공개 리포지토리 위생」).
- **설계 이유와 제약.** CSS 애니메이션을 엔진이 `document.getAnimations()` 로 다루는 방식은 이 단계에서 Chromium과 WebKit 픽셀 대조로 실증한다. 통과하지 못하면 CSS 애니메이션 허용 방식을 다시 정한다(`domain.md` 「움직임과 시계」). Svelte의 `transition:`·`in:`·`out:`·`animate:` 지시자를 엔진이 다룰 수 있는지도 이 단계에서 확인한 뒤 정한다.
- **충돌·미확인.** `verification.md` 「1단계 관문」의 계약 테스트 문구와 `domain.md` 「파일 형식과 도메인 타입」의 끝 문장은 "쓰기 검증을 통과한 덱"을 기준으로 적었다. 로드맵은 2단계의 계약 시험이 아직 없는 쓰기 검증에 기대지 않는다고 정했다. 작업 1이 두 문장을 로드맵에 맞춘다. 덱 판 변환을 소유할 슬라이스는 이 계획이 정한다(`domain.md` 「하위 호환성과 장기 보존」).

## Global Constraints

- 이 리포는 공개다. 비공개 발표 내용, 모은 참고 자료, 다른 곳의 발표 자료를 넣지 않는다. 내용 리포의 이름과 경로, 기기 이름, 테일넷 호스트 이름, 개인 경로, 이메일을 파일·커밋·PR 글에 적지 않는다. 그 리포는 "내용 리포"라고만 부른다. 시험 오류 원문을 옮길 때도 기기 경로를 지운다(`operations.md` 「공개 리포지토리 위생」).
- 검사를 돌리는 Node는 정확히 26.5.0이다. `.node-version`, CI, 서비스가 실행하는 Node가 같은 판이다. `engines.node` 는 `>=22.17` 그대로 두고, 시험하지 않는 판은 된다고 적지 않는다.
- 운영하는 서버 프로세스는 `pnpm build` 가 만든 프로덕션 빌드를 `node` 로 실행하고 `vite` 모듈을 불러오지 않는다. 브라우저 시험도 프로덕션 빌드로 돈다.
- 슬라이스는 다른 슬라이스를 import하지 않는다. 배선은 공개 면(`index.ts`, `index.server.ts`)만 import하고 분기·반복·`try`·클래스 선언이 없다. 배선 `.svelte` 에는 `{#if}`·`{#each}` 가 없다. 포트로 오가는 값은 JSON과 바이트뿐이다.
- 엔진 슬라이스(`timeline`, `playback`, `stage`, `presenter-link`)에는 `.svelte`·`.svelte.ts` 파일이 없고, `svelte` 와 `svelte/*` 에 닿는 import 경로가 없다. `scene-kit` 을 거쳐 닿는 경로도 센다(작업 2).
- 도메인 타입에 판별 필드(`status`, `kind`, `type`, `reason`, `code`)와 상태를 가르는 리터럴 union·enum·boolean을 두지 않는다. 파일 형식(JSON)의 `kind` 는 `.wire.ts` 가 경우별 클래스로 바꾼다. `as`(`as const` 제외), `any`, `!`, `@ts-ignore`, `@ts-expect-error` 를 쓰지 않는다.
- 상대 경로 import에는 확장자를 붙인다. 시험 명령의 파일 거르개는 `--` 없이 넘긴다.
- 논리 캔버스는 폭 1280, 높이 720 또는 800이다. 장면은 `vw`·`vh`·`rem`·`em` 을 쓰지 않는다. 영상은 무음으로 재생한다.
- 장면은 금지한 시계·난수 API를 쓰지 않는다(`domain.md` 「움직임과 시계」). 엔진 슬라이스는 시계를 쓸 수 있지만, 시험에서 바꿔 끼울 수 있게 시계는 포트나 인자로 받는다.
- 브라우저 효과를 실행하는 클라이언트 파일(`stage` 의 `deck-player.client.ts` 등)도 타이머와 프레임을 창 객체로 받는다. 그 시험은 가짜 창과 가짜 타이머로 돈다. 1단계의 창 타입(`PlayerWindow`)은 메시지와 크기 바뀜만 다루므로, 작업 4a가 타이머·프레임·문서 가시성까지 받는 창 타입과 그 가짜를 둔다(`PlayerWindow` 를 넓히거나 효과용 타입을 따로 둔다). 작업 4b의 효과 시험이 그것을 쓴다.
- e2e는 고정 시간을 기다리지 않는다. 도착 신호(해시의 `at`, `stop` 메시지), `__deck.ready()`, 기다리는 응답(`waitForResponse`)처럼 사건을 기다린다. 화면 두 장을 시간 간격을 두고 견주지 않고, 움직임은 `playState` 와 `currentTime` 으로 본다. 간헐 실패는 격리와 동기화를 고쳐 닫고, 자동 재시도(Playwright `retries`, Vitest `retry`)는 넣지 않는다.
- 감시에 기대는 새 시험(작업 8b의 `decks.spec.ts`, 작업 11의 `workspaces`, `scene-watch.spec.ts` 넓힘)은 1단계 감시의 중복 빌드 수정(훑어 견주는 감시가 변화가 멎은 것을 본 뒤에 빌드한다)이 `main` 에 들어온 뒤에 더한다. 그 전에 더하면 같은 실패를 볼 자리가 는다. 다시 일으키지 못한 다른 실패(폴더를 통째로 바꾼 뒤 첫 빌드 알림이 거절로 온다)는 이 조건에 들지 않는다. 다시 나면 「1단계에서 미룬 항목」 표대로 그것을 본 PR에서 고친다.
- 화면 규칙: 둥근 모서리 상자에 한쪽 강조선을 달지 않는다. 링크·단추 글 옆에 화살표를 달지 않는다(글 없이 화살표만 있는 조작부는 그 자리에 까닭을 적고 허용). 화면에 만든 쪽의 메모(임시 매체 표시, 예시 데이터 표시, 시안 번호, 기법 설명, '곧 나옴')를 넣지 않는다. 대체 글·`title`·메타에도 같다.
- 사용자가 브라우저로 여는 주소는 테일넷 전용 HTTPS다. `localhost`·`127.0.0.1` 주소는 내부 진단에만 쓴다. Tailscale Funnel은 쓰지 않고, 기존 Serve 설정은 이 허브의 항목만 더하거나 고친다.
- 감시 반영의 합격 기준은 그대로다. 발표용 Mac에서 실제 내용 리포의 워크트리로 네 경우(더하기, 고치기, 이름 바꾸기, 지우기)를 저마다 3회 재어 중앙값이 2초 이하여야 한다. CI에서 잰 값은 기록만 한다.
- 장면 계약, 오프라인 발표, 굽기, 발표자 보기를 건드리는 PR(이 단계에서는 B, D1, D2. C는 「PR 묶음」의 조건대로)은 머지 전에 발표용 Mac에서 `pnpm test:safari --tagsFilter '!observe'` 를 돌리고, 소유자가 `docs/checks/safari-manual.md` 의 수동 체크리스트(`file://` 직접 열기와 네트워크를 끈 확인)를 확인한다(`verification.md` 「오프라인 발표 최소 검증판과 실제 Safari」). 이 단계도 1단계의 최소 검증판으로 확인하고, 전체 예제 덱을 구운 파일은 5단계에서 같은 절차로 본다. 계획을 짓거나 구현하는 에이전트는 네트워크를 끄거나 Safari 설정을 바꾸지 않는다. 그 확인은 소유자가 한다.
- 커밋 메시지는 `<종류>: <한국어 요약>` 꼴이다.

## Review Focus

시험이 따로 겨누지 않으면 놓치기 쉬운 입력 다섯이다. 줄마다 그 시험을 맡은 작업을 적었다.

1. **덱 파일의 가장자리.** 구간이 하나도 없는 덱, 없는 장면을 가리키는 구간, 앞에 원본이 없는 이어 가기, 원본 후보가 여럿인 `part`, 알 수 없는 전환 종류(`"kind": "wipe"`), 허브보다 새 판(`"v": 2`)의 덱. 발표 화면이 죽지 않고, 그릴 수 있는 것은 그리고, 그릴 수 없는 것은 그 자리만 알리며, 덱 파일의 바이트는 그대로다. → 작업 1, 3(단위), 4a, 6(e2e)
2. **빠른 입력.** 클리커를 누른 채로 두기(키 반복), 전환 도중의 다음, 멈춤점 이동 도중의 이전, 장면이 아직 준비되지 않았을 때의 `End`, 한글 입력 상태의 방향키. 한 번 누르면 한 칸만 가고, 늦게 끝난 앞 이동의 준비됨이 지금 화면을 바꾸지 않으며, 마지막에 누른 키의 자리에 선다. → 작업 4b(단위), 6(e2e)
3. **숨은 탭.** 발표 화면을 연 탭이 뒤로 가면 `requestAnimationFrame` 이 멈춘다. 그때 `ready()` 와 `nextFrame()` 이 끝없이 기다리지 않고, 탭이 앞으로 오면 지금 자리를 다시 그린다. → 작업 2, 4a(단위), 6(e2e)
4. **테마와 글꼴의 실패.** 정적 검사에 걸린 내용 테마, 글꼴 파일이 없거나 늦게 오는 테마, 덱이 고른 테마가 세대에 없는 경우. 검사에 걸렸거나 세대에 없는 테마는 기본 테마로 그리고 `theme-unavailable` 을 알린다. 글꼴이 오지 않으면 그 테마의 다음 글꼴 가족으로 그리고 `font-unavailable` 을 알리며, 글꼴 때문에 준비됨이 멈추지 않는다. → 작업 8a, 4a
5. **작업 공간의 이름과 사라짐.** 브랜치 이름에 `/` 가 든 워크트리, 소문자·숫자·하이픈이 아닌 폴더 이름, 열어 둔 사이에 지워진 워크트리, 감시 한도(4)를 넘겨 연 다섯째 작업 공간. 주소가 다른 폴더로 풀리지 않고, 지워진 작업 공간은 '없음'으로 답하며, 가장 오래 열지 않은 것의 감시만 멈춘다. → 작업 11

## 계획에서 정한 것

설계가 만드는 쪽에 맡겼거나 2단계에서 정해야 하는 자리다. 바꿀 수 있다.

| 자리 | 정한 것 | 까닭 |
|---|---|---|
| 이 단계의 슬라이스 | 새로 짓는 것: `timeline`, `playback`, `deck-catalog`, `workspaces`, `hub-shell`(8b), `scene-check`(`check:scenes` 의 그려 보기). 넓히는 것: `stage`, `stage-build`. 당겨 오는 것: `media` 의 최소판(`/media/<sha256>` 내주기와, `check:scenes` 에 넘길 매체 바이트 읽기만. 기기의 매체 폴더와 저장소는 3단계 그대로). 기반 `src/hub-ui/`(ADR-0017)도 8a에서 짓는다 | Handbook 「초기 슬라이스」 표는 단계 세부 계획에서 조정한다. `/media/` 는 로드맵이 2단계에 두었고, 매체를 다루는 자리는 `media` 하나여야 3단계에 두 갈래가 생기지 않는다. 장면을 브라우저로 그려 보는 일은 Playwright를 쓰므로 서버가 불러오는 `stage-build` 와 떼어 둔다 |
| 덱을 읽는 슬라이스 | `deck-catalog`(서버: 파일 읽기, 판 옮기기, 읽기 검사, 안정된 꼴로 쓰기, 목록)와 `timeline`(브라우저: 지금 판의 덱만 받는다). 둘이 저마다 parser를 갖고 계약 시험이 둘을 함께 본다. 테마 id 는 두 parser 가 세대 빌더의 테마 폴더 규칙과 같은 꼴(소문자·숫자·하이픈, 변형 `--` 한 번)로 받는다(PR B) | 로드맵 작업 1. `playback` 과 `stage` 는 덱이 아니라 `timeline` 이 편 결과를 받는다 |
| 덱 판(`v`) 옮기기의 소유 | `deck-catalog`. 판마다 한 걸음씩 가는 함수 표로 짓는다. 지금 판은 1 하나라 제품의 표는 비어 있고, 시험은 시험용 표(0에서 1로)를 넣어 돈다. 허브보다 새 판은 `deck-version-newer` 로 거절한다 | 판 옮기기는 파일을 읽는 자리에서 한 번 한다. 다른 슬라이스는 늘 지금 판을 받으므로 옮기는 코드가 한 곳에만 있다 |
| 장면 판(`sceneVersion`) 옮기기의 소유 | `stage`. 구간을 mount하기 전에 `sceneVersion` 이 장면의 `version` 보다 낮으면 그 장면 모듈의 `migrate(props, from)` 를 부른다. `migrate` 가 없거나 던지면 그 구간만 '그리지 못함'으로 그린다. 높으면 `scene-version-newer` 로 그 구간만 알린다. 구현(작업 4a): `migrate` 에는 `props` 의 복사본(`structuredClone`)을 넘기고, 구간을 띄운 동안 한 번만 옮긴다. JSON 객체가 아닌 것을 돌려줘도 '그리지 못함'이다. '그리지 못함'은 `data-unmigrated-scene` 상자(「장면 <id> 를 그리지 못했습니다」와 까닭 한 줄)이고 답은 `stop` 이다. 판이 높은 구간도 같은 상자이고 까닭이 `[scene-version-newer]` 로 시작한다. 허브에 가는 메시지 종류는 더하지 않았다 | `migrate` 는 장면 모듈의 함수라, 장면 모듈을 불러오는 `stage` 만 부를 수 있다. 옮긴 `props` 를 파일에 쓰는 일은 6단계의 덱 저장이 `stage` 의 결과를 받아 한다. 2단계에는 그 결과를 `deck-catalog` 의 `replaceSegmentProps` 와 `formatDeck` 으로 쓴 글을 통합 시험이 본다 |
| 덱 검사의 자리 | 2단계는 `deck-catalog` 가 읽을 때 검사한다(멈춤점 차례, `range` 안, `range[0]` 과 같은 멈춤점, id 겹침, 장면 칸). 6단계에 `deck-editing` 의 쓰기 검증이 들어오면 이 규칙을 그쪽으로 옮기고, `deck-catalog` 는 배선이 넘긴 검증 결과를 받는다 | 쓰기 검증의 단일 소유는 6단계부터 `deck-editing` 이다(`architecture.md` 「단일 소유」). 2단계에는 쓰기가 없어 읽는 자리에서 거른다 |
| 계약 시험의 모음 | `tests/contract/decks/accept/<이름>.json` 과 `tests/contract/decks/reject/<규칙>--<설명>.json`. 2단계의 계약 시험은 덱을 읽는 두 parser가 `accept/` 를 모두 받는지만 본다. `reject/` 는 `deck-catalog` 의 통합 시험(`tests/integration/deck-catalog.test.ts`. 슬라이스의 단위 시험은 파일을 읽지 못한다)이 덱마다 걸리는 자리까지 보고, `timeline` 이 덱 파일 하나로 가를 수 있는 덱을 같은 규칙 이름으로 거절하는지를 계약 시험이 함께 본다(PR B에서 더했다. 쓰기 검증에는 기대지 않는다). 6단계에 쓰기 검증의 계약 시험이 함께 쓴다 | 로드맵 작업 1. 2단계의 계약 시험은 아직 없는 쓰기 검증에 기대지 않는다 |
| 장면 메타 | 빌더가 세대를 만들 때 장면마다 `scene.ts` 와 `scene-kit/core` 의 `sceneMeta` 를 부르는 진입 모듈을 묶어 Node에서 평가하고, 나온 JSON(정의의 JSON 부분. `color` 칸에는 고를 수 있는 색 이름까지 싣는다. 키는 `id`, `version`, `name`, `kind`, `fields`, `anchors`, `beats`, `beatDur`, `continuable`, `variantOf`)을 세대 목록의 `scenes[<id>].meta` 에 적는다. `migrate` 는 함수라 싣지 않는다. 평가가 던지면 그 장면은 `scene-definition` 으로 빌드를 거절한다 | 덱 검사(장면 칸), `timeline`(`beatDur`, `continuable`), `/scenes/`, `check:scenes` 가 장면 코드를 돌리지 않고 같은 메타를 읽는다. `scene-kit` 을 import할 수 있는 슬라이스는 `stage` 뿐이라(`scene-kit-user` 규칙), `stage-build` 는 묶은 결과의 JSON만 제 `.wire.ts` 로 검사한다 |
| `themeContract` 이름이 닿는 길 | `stage-build`(테마 정적 검사, 장면 CSS 검사)는 이름 목록을 세대를 빌드하는 진입점의 배선이 넘기는 인자로 받는다. 진입점은 셋이다. 빌더 프로세스(`src/apps/builder/main.ts`), 내용 검사(`src/apps/cli/content-check.ts`. 빌더 프로세스를 거치지 않고 세대를 빌드한다), 작업 9의 `check:scenes`(`src/apps/cli/check-scenes.ts`). 셋이 같은 목록을 넘겨 허브와 두 검사 명령의 판정이 같다. 배선은 `scene-kit/core` 의 `THEME_CONTRACT` 를 import할 수 있다 | 같은 `scene-kit-user` 규칙 |
| `scene-kit` 의 두 면 | `@presentation-hub/scene-kit` 은 그대로 두고(장면의 import를 깨지 않는다), Svelte가 없는 면 `@presentation-hub/scene-kit/core` 를 더한다. `core` 는 칸 선언, 이징, 씨앗 난수, 캔버스, `themeContract`, 장면 메타 꼴을 내보내고, `.` 은 `core` 전부와 Svelte 어댑터를 내보낸다. `stage` 는 `core` 와 타입만 import한다 | 들머리가 `svelteScene` 을 다시 내보내 값 import 하나로도 Svelte 런타임이 엔진에 끌려온다(1단계 미룬 항목) |
| 이징 이름 | `linear`, `ease`, `ease-in`, `ease-out`, `ease-in-out`. 곡선은 CSS의 같은 이름과 같은 3차 베지어다. 멈춤점과 전환의 기본은 `ease-in-out` 이다. 곡선은 `timeline`(덱의 움직임)과 `scene-kit`(장면이 쓰는 것)이 저마다 갖고, 계약 시험이 두 표의 이름과 견본 값이 같은지 본다 | `timeline` 은 `scene-kit` 을 import할 수 없다. 같은 이름이 두 곳에서 다른 곡선이 되지 않게 계약 시험으로 묶는다 |
| 기본 이동 시간 | 장면에 `beatDur` 가 없으면 800ms(설계 6.3절의 예). 전환의 `dur` 가 없으면 500ms. 자르기(`cut`)와 `enter` 가 없는 구간(자르기로 읽는다)은 0ms다(PR B에서 정했다) | 기준 시각 계산이 언제나 값을 갖게 한다. 덱 꼴이 `cut` 에 `dur` 를 금지하므로 자르기는 시간이 없는 전환이다. 이동 시간을 소유하는 `timeline` 이 0으로 펴야 재생이 종류를 따로 가르지 않는다 |
| 씨앗 난수 | `scene-kit/core` 의 `seededRandom(seed)` 가 32비트 mulberry32 생성기를 돌려준다. `seed` 는 0 이상 2³²−1 이하의 정수다. 덱 파일을 읽는 `deck-catalog` 와 `timeline`, `stage` 의 `Seed` 가 저마다 이 범위를 지키고, 범위 밖의 덱은 `deck-shape` 로 거절한다(PR B) | 엔진마다 같은 수열이 나온다 |
| 칸 선언 | 1단계의 `text`·`media`·`list` 에 `number({ label, min?, max?, step? })`, `color({ label })`(값은 `themeContract` 의 색 이름 하나), `select({ label, options })` 를 더한다. 덱 검사가 이 선언으로 `props` 를 본다 | 로드맵 작업 2 |
| `themeContract` | `scene-kit/core` 가 이름 목록을 내보낸다. 글자 역할, 색 역할, 간격·반지름 단계이고, 이름은 허브 화면 계획 4.2절대로 앞선 엔진의 테마 변수 이름을 따른다. 배치 값(바깥 여백 넷, 제목 자리와 최대 너비와 제목 아래 간격, 단 수와 단 사이, 쪽 번호·출처 줄의 자리와 글자 역할)과 차트 꼴(축·눈금선의 색과 두께, 계열 색의 차례, 강조 계열의 색, 차트 글자의 역할, 고정폭 숫자 여부)도 이 목록에 넣는다(소유자 결정 2026-12-13, 설계 13절). 작업 2가 짓고, 정확한 이름은 작업 2가 같은 이름 규칙으로 정해 `domain.md` 에 적는다. 차트 꼴의 이름은 2단계에 쓰는 장면이 없으므로, 3단계에 차트 장면을 지을 때 한 번 고칠 수 있다. 그때는 내용 리포의 테마를 먼저 옮긴다 | 장면과 테마가 같은 목록을 본다. `themeContract` 를 지을 때 함께 넣는 것이 가장 싸다. 3단계로 미루면 내용 리포의 테마를 먼저 채우고 기본 장면을 옮기는 단계가 하나 더 생긴다(설계 13절·19절) |
| 기본 테마 | `src/themes/default/theme.css` 가 정본이고, `src/themes/default/tokens.ts` 는 `pnpm themes:tokens` 가 만든다. 시험이 만든 파일이 최신인지 본다 | 내용 리포의 테마와 같은 길(CSS)로 검사하고 싣는다. `tokens.ts` 는 시험과 `check:scenes` 가 기본 테마의 값을 견줄 때 쓴다 |
| 테마 거는 법 | 플레이어 문서의 무대 뿌리 바로 아래 하나뿐인 자식이 `.ph-theme` 이고, `stage` 가 덱의 `theme` 을 `data-theme` 에 단다. 세대 목록의 `themes[<id>]` 에 `css` 와 글꼴 파일 목록을 싣는다. 덱의 테마가 세대에 없거나 검사에 걸렸으면 `default` 로 그리고 `theme-unavailable` 을 알린다 | 허브 화면 계획 4.2절 |
| 테마 정적 검사의 자리 | `stage-build` 가 세대를 만들 때 돈다. 걸린 테마는 세대 목록에서 빼고 빌드 알림의 `themeErrors` 에 싣는다. 세대 자체는 만든다 | "통과하지 못한 테마는 걸지 않고 오류로 보인다"(로드맵 8a). 테마 하나 때문에 장면 화면 전체가 멈추지 않는다 |
| 플레이어 문서의 세 모드 | `embed`(허브 iframe. 1단계의 `load` 메시지를 넓힌다), `present`(발표 주소), `capture`(`check:scenes` 와 5단계). 모드와 덱은 서버가 HTML에 넣은 `<script type="application/json" id="ph-boot">` 로 받는다. 서버는 세대의 `player.html` 에 `<base href="/g/<세대 id>/">` 를 넣어 낸다. `<base>` 가 있으므로 문서 안에서 쓰는 주소는 해시까지 문서 주소를 앞에 붙인 절대 주소로 적는다. 조각(`#…`)만 적으면 `<base>` 기준으로 풀려 주소가 세대 폴더로 바뀐다. 모드를 가르는 일은 `stage` 안에서 한다. 작업 8a가 부트 값의 꼴을 지었다: `{ mode: 'embed' \| 'present' \| 'capture'; fontTimeoutMs?: number }`(`stage/boot.wire.ts`). 덱은 아직 싣지 않는다. 부트 값이 없으면 embed 와 글꼴 한도 15초이고, 꼴이 틀리면(모르는 열쇠 포함) 플레이어가 시작하지 않고 콘솔에 까닭을 남긴다. 8a에서 행동을 갖는 모드는 embed 하나이고, 서버는 아직 부트 값을 넣지 않는다 | 발표 화면은 허브가 넣지 않은 독립 문서다(설계 9절). 플레이어 HTML은 세대 폴더 기준의 상대 주소로 자산을 찾는다. 1단계의 해시 쓰기는 조각만 `history.replaceState` 에 넘긴다(`src/slices/presenter-link/opener.client.ts` 의 `writeHash`). 독립 검토(2026-12-14)가 `<base>` 아래에서 이 주소가 `/g/<세대>/#s=…` 로 바뀌는 것을 Chrome과 WebKit에서 재었다 |
| 정지 자리 번호 | 0부터 센다(1단계 `StopIndex` 와 같다). 해시의 `at`, `window.__deck.seek(n)`, 시험의 번호가 모두 같다. 사람에게 보이는 번호와 문서의 '1에서 9'는 1부터다 | 1단계의 해시 모듈을 그대로 쓴다 |
| 발표 주소 | `/decks/<id>/present`. 해시가 없으면 새 토큰과 `at=0` 을 `history.replaceState` 로 단다. `#s=<맞는 토큰>` 에 `at` 이 없거나 틀리면 토큰을 지키고 `at=0` 으로 본다. 정지 자리에 닿을 때마다 `at` 을 고친다 | 1단계는 이 경우 새 토큰을 만들어 발표자 보기와의 연결이 끊긴다(1단계 미룬 항목) |
| 캡처 창구 | `window.__deck = { stops(): number; seek(at: number): Promise<void>; ready(): Promise<void> }`. `seek` 는 기준 화면으로 가고, `ready` 는 지금 이동 번호의 준비됨을 기다린다. 세 모드 모두에 둔다 | 5단계의 캡처와 이 단계의 시험이 같은 창구를 쓴다(설계 10.2절) |
| 건너뛴 뒤의 시각 | 이전·`Home`·`End`·해시·`seek` 로 선 기준 화면은 다음 앞으로 재생까지 기준 시각에 머문다. 재생의 `time` 도, CSS 애니메이션도 멈춰 있다. 그 자리에서 앞으로 재생을 시작하면 기준 시각에서 흐른다. 구현(작업 4b): 건너뛰어 선 자리는 재생의 `Held`, 앞으로 재생해 닿아 머무는 자리는 `Dwelling` 이다. 다음을 누른 순간 새 이동 번호의 첫 프레임이 나오고, 이동과 장면의 시각은 그 뒤 처음 온 틱에서 흐르기 시작한다. 엔진은 제가 멈춘 CSS 애니메이션만 다시 흐르게 하고, 끝을 지난 한 번짜리 애니메이션은 끝난 채 둔다. 앞으로 가던 중이나 그렇게 닿아 머무는 중에 문서가 숨었다 보이면 무대가 지금 자리로 건너뛰므로 그 자리는 `Held` 가 되고 `stop` 이 다시 간다. 시험용 페이지의 `?at=`(작업 4a)도 그 자리의 기준 화면이다 | 건너뛰기와 이전 화면이 기준 화면과 같아야 한다(verification 「발표」). 흐르게 두면 찍는 때에 따라 화면이 달라진다. 앞으로 재생의 흐름은 domain 「기준 시각과 기준 화면」 그대로다 |
| 준비됨의 시간 한도 | 15초. 넘으면 `ready()` 가 `ready-timeout` 으로 실패하고 화면은 그대로 둔다. 문서가 숨어 있으면 프레임 기다림을 건너뛰고, `scene-kit` 의 `nextFrame()` 도 숨은 문서에서는 `setTimeout` 으로 끝나고, 기다리는 사이에 문서가 숨으면 그때 끝난다. 구현(작업 4a): 한도는 `stage/ready.client.ts` 의 `SETTLE_TIMEOUT_MS`(15초, 기다리기 시작한 때부터)다. 한도는 그 프레임을 그린 뒤부터 센다. 그리기 전의 불러오기에는 한도가 따로 있다. 구간의 장면 청크와 장면 스타일은 그 이동이 불러오기 시작한 때부터 15초(`stage/place.client.ts` 의 `LOAD_TIMEOUT_MS`), 테마 스타일은 읽히기를 기다리기 시작한 때부터 15초(`stage/theme.client.ts` 의 `THEME_STYLE_TIMEOUT_MS`)다. 넘으면 그 불러오기를 그만두게 하고 무엇을 15초 안에 불러오지 못했는지 적은 `stop-failed` 로 답한다(지금 구간을 불러오지 못했으면 화면을 바꾸지 않는다). 늦게 온 청크와 스타일은 화면과 문서의 스타일을 바꾸지 않는다. `load` 길에는 이 한도들이 없다. `ready()` 창구(「캡처 창구」 줄)와 그 실패 `ready-timeout` 은 작업 6이 짓고 아직 없다. 지금 무대는 한도를 넘으면 그린 화면을 둔 채 허브에 `stop-failed`(「15초 안에 준비되지 않았다(장면의 준비 약속, 문서의 글꼴, 프레임 둘)」)로 답하고, 재생에는 `{ settled, result: 'timeout' }` 을 넣는다 | 숨은 탭에서 `requestAnimationFrame` 이 멈춘다(1단계 미룬 항목) |
| 키 반복 | `event.repeat` 인 키는 버린다 | 클리커를 누른 채로 두어도 한 칸만 간다 |
| 진행도로 정해지는 부분 | 장면은 진행도만으로 정해지는 요소에 `data-progress-part` 를 단다. 앞으로 재생해 도착한 화면의 시험은 이 요소들만 견준다 | 로드맵 검사. 상시 모션은 기준 화면과 달라도 된다 |
| 없는 장면 | 엔진이 그 구간 자리에 '없는 장면' 상자(장면 id를 적는다)를 그린다. 기본 장면 `placeholder` 와는 다르다. 구현(작업 4a): `data-missing-scene` 상자에 「장면 <id> 가 없습니다」를 적고, 실패로 치지 않아 답은 `stop` 이다. 앞뒤 구간이어도 같다 | `placeholder` 는 덱을 짓는 쪽이 일부러 두는 장면이다(설계 15.3절). 없는 장면은 사고다 |
| 기본 장면 | `title`(1단계에서 넓힘), `two-column`(2단 장표), `pan-board`(패닝 보드. `continuous`, 멈춤점과 앵커), `placeholder`(올 장면의 이름과 메모를 그린다) | 로드맵 작업 7 |
| 예제 매체 | 직접 만든 작은 PNG 하나와 2초짜리 무음 영상 하나. 1단계의 `scripts/fixtures/make-probe-media.sh` 처럼 `scripts/examples/make-media.sh` 가 ffmpeg로 만들고, 메타 파일의 `source` 에 만든 스크립트를 적는다 | 공개 리포에는 직접 만든 매체만 둔다 |
| `/media/<sha256>` | 64자 소문자 16진수만 받는다(굽기의 `MediaHash` 와 같은 열쇠). 바이트는 `<내용 뿌리>/media/objects/<앞 두 자>/<sha256>`, 형식은 `media/meta/<앞 두 자>/<sha256>.json` 의 `type`. `Range` 요청을 받고 `Cache-Control: public, max-age=31536000, immutable` 을 단다 | Safari의 영상 탐색은 `Range` 응답이 있어야 된다 |
| `check:scenes` | `pnpm check:scenes [--content <폴더>]`. 정적 검사(칸 선언, 미리보기, id, 금지 API, 장면 CSS, 상대 단위)는 빌더의 검사를 넓혀 세대 빌드에서 돌고, 그려 보는 검사는 `scene-check` 가 Playwright Chrome으로 `capture` 모드의 플레이어를 열어 돈다. 경로끼리 견주는 비교는 같은 엔진 안의 완전 일치다. 미리보기(`preview.json`)가 없는 장면은 그려 보는 검사를 건너뛰고 결과의 `skipped` 에 적는다. 내용 폴더의 `.hub/check` 도 이것을 부른다. `stage-build` 는 `scene-check` 를 import할 수 없으므로, `.hub/check` 의 배선 `src/apps/cli/content-check.ts` 가 `checkScenes` 를 포트로 넘긴다 | 금지 API 검사는 1단계 빌더에 이미 있다. 두 번째 검사를 짓지 않는다. 미리보기는 장면 폴더에서 선택이다(`domain.md` 「장면 계약」의 폴더 꼴) |
| 기준 이미지 | 발표 화면과 허브 화면의 기준 이미지는 CI와 같은 OS·브라우저에서 만든다(chrome 프로젝트는 Linux, webkit 프로젝트는 macOS). 기준 이미지 단언은 그 프로젝트의 CI 플랫폼에서만 판정하고, 다른 플랫폼에서는 그 단언만 건너뛴다. 로컬 관문은 나머지 단언으로 통과한다. 수동 실행 워크플로 `snapshots.yml` 이 `--update-snapshots` 로 만들어 올린 것을 받아 커밋한다. 수동 실행 워크플로는 기본 브랜치에 있어야 돌므로 `snapshots.yml` 은 PR A(작업 10)가 먼저 `main` 에 넣는다. e2e 잡과 `snapshots.yml` 의 러너는 판을 적은 이름으로 고정하고(작업 10이 고른 것: 2026-12-14에 `-latest` 가 쓰던 `ubuntu-26.04` 와 `macos-26`), 판을 올리는 PR은 기준 이미지를 함께 다시 만든다. 발표 화면을 찍는 단언은 `animations: 'allow'` 로 두어 엔진이 기준 시각에 멈춰 둔 CSS 애니메이션을 그대로 찍고, 허브 화면은 기본값(`'disabled'`, 움직임을 끈 상태)으로 찍는다. 커밋한 기준 이미지와는 화소 0.1%까지 허용하고, 같은 실행 안에서 경로끼리 견줄 때는 0이다 | 기준 이미지는 글꼴 래스터가 같은 환경에서만 맞는다(허브 화면 계획 10절). `*-latest` 러너는 판이 바뀌면 무관한 PR의 기준 이미지가 깨진다. `toHaveScreenshot` 의 기본값은 CSS 애니메이션을 끝 상태로 보내 엔진이 맞춘 시각을 덮는다 |
| 시험용 페이지 | `/test-pages/embed`. 허브 설정의 `HUB_TEST_PAGES=1` 일 때만 열리고, 아니면 404다. 막는 분기는 배선이 아니라 그 라우트가 부르는 `stage-build` 의 `embedTestPage(settings)` 안에 둔다. 작업 8a에서: 값이 정확히 `1` 일 때만 연다(`true` 나 `yes` 는 닫힌다). 덱은 주소의 `?deck=<덱 id>` 로 고르고, 배선이 `deck-catalog` 의 `openDeck` 에 지금 세대의 장면 메타를 넘겨 연다. 시험은 시험용 내용의 복사본으로 허브를 띄운다. 작업 4a가 `?at=<n>` 을 더했다. 처음 그릴 정지 자리이고, 0 이상의 정수가 아니면 0 이다 | 허브 화면 계획 3.5절의 시험이 화면 없이 돈다 |
| 운영 | `ops/macos/` 의 LaunchAgent 틀과 `ops/macos/install.sh --name <이름> --port <포트> --https-port <포트> [--checkout <경로>]`. 라벨은 `dev.presentation-hub.<이름>`, 로그는 `~/Library/Logs/presentation-hub/<이름>.log`, 상태는 `~/Library/Application Support/presentation-hub/<이름>/`. `RunAtLoad` 와 `KeepAlive` 를 켠다. Tailscale Serve는 이 허브의 HTTPS 포트 하나를 `http://127.0.0.1:<포트>` 로 잇는 항목만 더한다. 같은 설치 스크립트로 P1 후보와 PoC의 브랜치 빌드도 띄운다. 작업 10이 더한 것: 세대 캐시(`HUB_CACHE_DIR`)는 상태 폴더의 `cache/` 다. 설치 기록 `service.json`(포트와, Serve 항목을 이 설치가 만들었는지)도 상태 폴더에 두어, `uninstall.sh` 가 설치가 만든 항목이 지금도 이 서비스로 이어질 때만 그 항목을 걷는다. 같은 이름을 다른 포트로 다시 설치하지 않는다. `--port` 에서 듣는 프로세스가 이 서비스의 pid 인지 확인하고, Serve 를 바꾸기 직전에 상태를 다시 읽으며, 더하기 전에 기록을 먼저 쓴다. Serve 상태를 읽지 못하면 멈춘다. 같은 이름의 설치와 걷기는 상태 폴더의 잠금으로 한 번에 하나만 돈다. 바꿔 끼우기 변수는 `HUB_NODE`·`HUB_PNPM`·`HUB_TAILSCALE` 이다(pnpm 이 스크립트를 돌릴 때 `NODE` 를 넣는다). 서비스의 환경에 `PATH`(Node·`pnpm`·`git` 의 폴더와 시스템 폴더)를 넣는다. 빌더가 내용 폴더의 의존성을 `pnpm` 으로 설치하는데 launchd 의 기본 `PATH` 에는 `pnpm` 이 없다. plist 에는 링크를 푼 Node 의 실제 경로를 적는다 | 경로 접두어로 나누면 SvelteKit의 절대 주소(`/g/`, `/events`)가 깨진다. 호스트 이름과 포트는 리포에 적지 않고 설치할 때 받는다 |
| 작업 공간 | 내용 뿌리에서 `git worktree list --porcelain` 으로 찾는다. 내용 뿌리 자신(라이브)은 목록에 넣지 않는다. 이름은 워크트리 폴더 이름이고, 소문자·숫자·하이픈 꼴이 아니면 목록에 '열 수 없는 이름'으로만 보인다. 주소는 `/w/<이름>/` 아래에 `scenes/`, `decks/`, `decks/<id>/present`, `events` 를 둔다. 세대 파일(`/g/`)은 세대 id로 찾으므로 함께 쓴다. 감시 한도 4를 넘으면 가장 오래 열지 않은 것의 감시를 멈춘다. 오래된 차례는 벽시계가 아니라 여는 차례 번호로 정한다. 감시가 멈춘 작업 공간을 띄운 탭은 그 사실과 다시 읽으면 감시가 이어진다는 것을 화면에 알린다(문구는 작업 11이 정하고 PoC에서 소유자가 본다) | 설계 15.2절과 `domain.md` 「핵심 값」. 연달아 연 작업 공간은 같은 밀리초에 묶일 수 있다 |
| 허브 UI의 자리 | ADR-0017대로 `src/hub-ui/{ui,parts,cn.ts,styles}` 와 `$hub-ui` 별칭. `HubProviders.svelte` 는 `src/hub-ui/parts/` 에 둔다. 허브 틀은 `hub-shell` 슬라이스다 | 허브 화면 계획 8절 '부품과 토큰의 자리' |

## PR 묶음

소유자가 2026-12-13에 아래 안을 골랐고, 2026-12-14에 D(재생과 발표)를 D1과 D2로 나눴다.

| PR | 작업 | 화면 | 기대는 것 |
|---|---|---|---|
| A 운영 | 10(서비스, CI 시간 상한과 러너 판, `snapshots.yml`, 시간에 기대는 통합 시험 셋) | 없음(서비스와 주소) | `main` |
| B 덱과 펴기 | 1, 2, 3(지은 차례는 2, 1, 3. 작업 1의 칸 검사가 작업 2의 칸 꼴에 기댄다) | 없음 | `main` |
| C 허브 스택과 플레이어 넣기 | 8a | 없음(시험용 페이지만) | B |
| D1 무대와 재생 | 4a, 4b(이 차례로. 4a의 CSS 애니메이션 관문 판정까지 든다). 4a와 4b의 구현이 끝났다 | 없음(시험용 페이지만) | C |
| D2 기본 장면과 발표 | 7, 5, 6, 9(이 차례로). 넷의 구현이 끝났다. 지은 차례는 아래 「D2를 지은 차례」 | 발표 화면(정지 자리 아홉) | D1 |
| P1 시안 | P1. 후보 셋을 지어 소유자가 골랐다(2026-12-16) | 후보 셋(`design/p1-ledger`, `design/p1-darkroom`, `design/p1-soft`). 머지하지 않는다 | D2 |
| E 허브 틀과 작업 공간 | 8b, 11, 12 | 허브 틀, `/decks/`, `/scenes/`, 작업 공간 | D2와 P1의 결정 |

- **실제 Safari.** B(작업 2가 장면 계약을 바꾼다), D1(무대), D2(발표)는 저마다 머지 전에 발표용 Mac의 Safari 확인을 거친다(Global Constraints). C(작업 8a)는 굽기와 같은 빌더와 플레이어 파일을 고친다. 작업 8a가 굽기 산출물이나 오프라인 발표에 닿으면 C도 B·D1·D2와 같이 머지 전에 자동 시험(`pnpm test:safari --tagsFilter '!observe'`)과 소유자의 수동 체크리스트를 모두 거친다. 닿지 않으면 무엇을 견주어 그렇게 보았는지(예: 고치기 전과 뒤에 구운 파일이 같다)를 PR에 적는다. B는 소유자 결정(2026-12-14)으로 이 확인 없이 머지했다. `main` 과 견주어 구운 탐침에서 달라진 코드는 장면 선언의 검사(브라우저 기능을 쓰지 않는다)와 `nextFrame`(숨은 문서에서 기다림을 끝낸다) 둘이고, `file://` 로 열 때만 다른 코드(`presenter-link`, `bake`, 시험용 셸)는 B가 건드리지 않았다. `nextFrame` 의 변경은 실제 Safari에서 아직 보지 않았다. C는 굽기 산출물에 닿지 않아 실제 Safari 자동 시험과 수동 체크리스트를 돌리지 않았다. 브랜치 끝과 `main` 에서 저마다 `pnpm build && pnpm safari:bake` 로 구운 세 꼴(`inline-blob`, `inline-data`, `folder` 와 영상 파일)이 바이트까지 같았다(2026-12-15. 굽기는 테마와 테마 뿌리를 싣지 않고, 굽는 셸이 쓰는 코드는 바뀌지 않았다). 그래서 다음에 Safari 확인을 거치는 묶음은 D1이고, D1의 자동 시험이 같은 탐침으로 `nextFrame` 을 함께 본다. D1은 머지 전에 자동 시험을 돌려 통과했고(2026-12-15, Safari 27.2. `inline+blob` 과 `folder` 의 시험 여덟), 그 시험이 `nextFrame` 의 변경이 든 탐침을 실제 Safari에서 돌렸다. 수동 체크리스트는 소유자 결정(2026-12-15)으로 D2의 머지 전으로 미뤘다. 브랜치 끝과 `main` 에서 저마다 구운 세 꼴이 바이트까지 같아, D1이 바꾼 무대와 재생의 코드는 굽기 산출물에 들어가지 않는다. D2는 머지 전에 자동 시험과 수동 체크리스트를 모두 거쳤다(2026-12-16, Safari 27.2. 자동 시험은 `inline+blob` 과 `folder` 의 시험 여덟이고, 수동 체크리스트는 소유자가 네트워크를 끈 채 세 꼴을 보았다. `docs/checks/safari-manual.md`). 이것으로 D1이 미룬 수동 체크리스트도 닫혔다.
- **감시 시험의 선행 조건.** E의 감시에 기대는 시험은 1단계 감시의 중복 빌드 수정이 `main` 에 들어온 뒤에 더한다(Global Constraints). 다시 일으키지 못한 다른 감시 실패는 이 조건에 들지 않는다.
- **까닭.** D2 안에서 작업 7을 5·6 앞에 두는 것은 전환과 발표의 e2e가 예제 덱을 싣기 때문이다. D를 둘로 나눈 것은 작업 4a의 CSS 애니메이션 관문이 통과하지 못해 멈추더라도 뒤의 작업 넷(7·5·6·9)이 같은 PR에 묶이지 않게 하려는 것이다. D1에는 소유자에게 보일 화면이 없고, 발표 화면 PoC와 첫 기준 이미지는 D2에 있다. A를 맨 앞에 두는 것은 D2, P1, E의 PoC를 테일넷 HTTPS로 보여야 하고, D2의 첫 기준 이미지를 만들 `snapshots.yml` 이 그 전에 `main` 에 있어야 하기 때문이다. A의 시험 보강은 2단계 기능과 무관하게 뒤의 모든 PR의 CI를 흔들 수 있어 맨 앞에서 닫는다. C를 D1·D2 앞에 두는 것은 기본 테마와 테마 뿌리(8a)가 있어야 기본 장면과 발표 화면의 기준 이미지를 한 번에 만들기 때문이다. 8a와 8b 사이에 P1을 두는 것은 로드맵 그대로다.
- **D2를 지은 차례.** 작업 7을 먼저 지었다. 그 뒤로는 계획의 차례와 달리 두 줄로 나란히 지었다. 작업 6(발표)과 작업 9(장면 검사)는 저마다 둘로 나눴다. 한 줄은 작업 5(전환의 모양), 발표 화면(세 모드, 키, 캡처 창구, 전체화면, 오류 화면), 그려 보는 검사(`scene-check`, `pnpm check:scenes`)의 차례다. 다른 줄은 발표 문서의 바탕(해시, 배선 논리 규칙, 발표 주소의 문서, 부트 값)과 장면 정적 검사(금지 API, 장면 CSS)의 차례다. 발표 화면은 발표 문서의 바탕 위에, 그려 보는 검사는 발표 화면의 캡처 창구와 장면 정적 검사 위에 지었다. 계획이 작업의 차례를 바꿔도 되는 것으로 두었기 때문이다.
- **쌓는 법.** 기대는 PR이 있으면 그 브랜치 위에 쌓고(1단계와 같다), 앞 PR이 머지되면 다음 PR의 base를 `main` 으로 바꾼다. A와 B는 서로 기대지 않으므로 둘 다 `main` 에서 딴다.
- **다른 안.** 로드맵의 최소(8a까지 한 PR, 8b 한 PR), 작업마다 PR 하나.

## 1단계에서 미룬 항목

1단계 구현이 미뤄 둔 항목을 `7089ba6` 의 코드와 대조한 결과다. 괄호 안 번호는 리포 밖에 있는 1단계 구현 기록에서 그 항목을 찾는 번호다. 그 기록이 없어도 이 표만으로 일할 수 있다. '(시험 감사)'라고 적은 줄은 같은 코드를 본 독립 시험 감사(2026-12-14)가 찾은 것이다. 순위는 그 감사가 매긴 시간·순서 의존의 위험 차례다. 대조한 뒤에 1단계 PR이 머지 전에 고친 것은 '닫힘'으로 적었다.

**2단계가 다루는 것**

| 항목 | 지금 | 맡는 작업 |
|---|---|---|
| `scene-kit` 들머리가 Svelte 어댑터를 다시 내보내, 값 import 하나로 Svelte 런타임이 엔진에 끌려온다. `engine-no-svelte` 는 바로 import한 것만 센다(60) | 열림. `stage` 가 타입만 가져와 지금은 끌려오지 않는다 | 작업 2: `core` 면, 규칙이 `scene-kit` 을 거친 경로도 센다 |
| 하위 경로를 더하면 아키텍처 시험의 `exports` 풀이가 조건 차례에서 실제 풀이와 갈릴 수 있다(47) | 열림 | 작업 2 |
| `defineScene` 이 `anchors`·`continuable`·`migrate` 의 꼴을 보지 않는다(62). 검사가 손으로 쓴 것이다(53c) | 열림 | 작업 2: 새 칸과 함께 검사를 넓힌다 |
| `nextFrame()` 이 숨은 탭에서 끝나지 않고 단위 시험이 없다(53a, 61) | 닫힘. 작업 2가 `nextFrame` 을 고치고 시험(`src/scene-kit/frame.test.ts`)을 두었고, 작업 4a가 준비됨에 15초 한도를 두었다 | 작업 2(`nextFrame`), 작업 4a(`ready()` 시간 한도) |
| `flushSync` 가 전역이라 다른 장면의 잘못된 `useHold` 가 이 장면의 `update` 에서 던져진다(59) | 닫힘(작업 4a). 잘못 부른 `hold` 는 그 장면의 오류로 알리고, mount·update 밖에서 부른 `hold` 는 그 장면의 다음 `update` 를 실패시킨다(`src/scene-kit/svelte-scene.test.ts`) | 작업 4a: 구간 셋을 함께 띄우므로 오류를 맞는 구간에 돌린다 |
| "A의 update 약속이 B보다 늦게 끝난다" 시험이 늘 통과한다(63). 중간에 실패한 mount가 효과를 남긴다(103의 남은 부분) | 닫힘(작업 4a). 시험이 B가 끝난 때 A가 아직 기다리는 중인지 단언하고, mount 도중 던지면 그때까지 만든 효과도 걷는다(`src/scene-kit/svelte-scene.test.ts`) | 작업 4a: 이동 번호와 준비됨이 이 차례에 기댄다. B가 끝난 때 A가 아직 기다리는 중인지도 단언한다 |
| `ready` 는 늘 `Promise` 다(53d) | 설계대로 | 작업 4a가 그대로 받는다 |
| 배율 맞추기가 1px 이하를 자를 수 있다(203c) | 닫힘(작업 4a). 기기 픽셀 비율 1·2·3 과 네 창 크기의 시험(`tests/e2e/stage.spec.ts`)이 무대가 창 밖으로 나간 1px 이하를 넘침으로 치지 않는다 | 작업 4a: 기기 픽셀 비율 시험의 넘침 판정에 넣는다 |
| 금지 API 검사의 빈틈: `new Date()`, `Reflect.get(globalThis, …)`, `eval`·`Function`, 매개변수 구조 분해, 문자열이 아닌 `import()`, `svelte/transition`, `transition:`·`in:`·`out:`·`animate:` 지시자(120). 별칭 학습의 회수 한도(143) | 닫힘(작업 9). 빌더가 이것들을 `forbidden-api` 로 거절하고, 별칭은 더 배울 것이 없을 때까지 배운다(회수 한도를 두지 않는다). 그 비용은 아래 「기본 장면과 발표 묶음이 미룬 것」 | 작업 9: 빌더의 검사를 넓힌다. Svelte 지시자와 `svelte/transition`·`svelte/animate` 는 작업 4a의 확인대로 금지한다 |
| `hub-ui` 가 슬라이스를 import하는지 보는 규칙이 없다(46, 38) | 닫힘(작업 8a). `base-imports` 가 `hub-ui` 밖의 리포 파일과 `$app/*`·`$env/*` 로 가는 import를 막고, `role-imports` 와 `base-imports` 가 `hub-ui` 를 import하는 자리를 보며, `hub-ui-no-io` 가 바깥 통신 API를 막는다. 전역 값을 다른 이름으로 받아 부르는 꼴(`const g = globalThis; g.fetch()` 등)은 `hub-ui-no-io` 가 아직 놓친다 | 작업 8a |
| 배선 논리 규칙이 `&&`·`??`·`{#key}`·`{#snippet}` 을 놓치고, 클래스 식을 '클래스 선언'으로 적는다(51) | 닫힘(작업 6). 단락 평가와 그 복합 대입, 클래스 식, `{#await}`·`{#key}`·`{#snippet}` 을 센다. 세지 않는 꼴은 아래 「기본 장면과 발표 묶음이 미룬 것」 | 작업 6: 첫 새 라우트 전에 |
| `#s=<맞는 토큰>` 에 `at` 이 없거나 틀리면 새 토큰을 만든다(68) | 닫힘(작업 6). 맞는 토큰을 지키고 첫 자리에서 연다 | 작업 6 |
| `/media/` 를 내주지 않는다(203f). 굽기의 매체 열쇠는 64자 sha256이다(203g) | `/media/` 는 닫힘(작업 7). 서버가 `/media/<sha256>` 을 내주고, 플레이어가 매체를 그 주소로 찾는다. 큰 파일을 메모리에 읽는 것은 아래 「기본 장면과 발표 묶음이 미룬 것」 | 작업 7 |
| 열린 플레이어 문서는 플레이어 코드가 바뀌어도 새로 읽지 않는다(203d) | 허브 iframe 쪽은 닫힘(작업 8a). `/scenes/` 와 시험용 페이지가 `scene-catalog` 의 `reloadDecision` 으로 플레이어 파일 이름(`playerFiles`)이 바뀐 세대에서 iframe을 다시 띄운다. 발표 화면 쪽은 맡는 작업 칸의 문장 그대로다 | 작업 8a: 허브의 iframe은 플레이어 파일이 바뀐 세대가 오면 다시 띄운다. 발표 화면은 발표 중에 문서를 새로 읽지 않는다 |
| `realPathLoose` 가 모든 오류를 삼킨다(91) | 닫힘(작업 10). 없는 경로(`ENOENT`)만 넘기고 나머지는 던진다 | 작업 10 |
| 서버를 `SIGKILL` 로 끝내면 돌던 빌더가 남는다(210) | 받아들임. 작업 10의 시험(`ops.test.ts`)이 남은 빌더와 다시 뜬 서버의 빌더를 세대를 내기 직전에 함께 붙잡았다가 남은 빌더부터 내게 한다. 다시 뜬 서버가 이미 있는 세대를 그리고, 세대 하나만 남고 파일이 모두 맞는 것을 본다. 제품 코드는 바꾸지 않았다(세대는 임시 폴더에 쓴 뒤 이름을 바꾸고, 부딪히면 이미 있는 세대를 쓴다). 하면서 안 것: 실제로 남은 빌더는 끝난 서버로 이어진 파이프에 처음 쓸 때 끝날 수 있어, 시험이 쥐는 빌더가 출력을 옮기며 그 빌더를 끝까지 살려 둔다 | 작업 10 |
| 시간에 기대는 통합 시험 셋(시험 감사 순위 1·3·5): `safari-host.test.ts` 의 모의 `ps` 가 1초 안에 pid를 적고 400ms 안에 손자를 띄워야 한다. `builder-process.test.ts` 가 손자 회수, 1초 제한, 5초 기한, 200ms 취소, 500ms 관찰 같은 짧은 시간에 기댄다. `safari-host.test.ts` 가 자식이 끝난(`exit`) 직후 출력을 읽는다 | 닫힘(작업 10). 순위 1은 부모가 받은 자식 핸들의 끝난 신호로, 순위 5는 출력 흐름이 끝난 뒤에 읽는다. 순위 3은 제한 시간의 시계를 가짜 시계로 쥐고 빌더가 끝난 것을 본 뒤에 진행시키며, 그룹 안 손자의 회수는 돌려받은 때에 그 pid가 사라졌는지로 본다. 고치기 전후의 지연 주입 결과는 PR A의 설명에 있다 | 작업 10 |
| CI 세 잡에 시간 상한(`timeout-minutes`)이 없어 GitHub 기본 360분을 쓴다. CI가 쓰는 `reports/watch-latency.json` 을 올리지 않는다(시험 감사) | 닫힘(작업 10). `check` 35분, `e2e-chrome` 10분, `e2e-webkit` 15분. 두 e2e 잡이 잰 시간을 성패와 무관하게 올린다 | 작업 10 |
| 감시: 내용 경로가 링크인 경우의 통합 시험이 미리보기 고치기 하나뿐이고, 링크를 거친 네 동작(더하기, 고치기, 이름 바꾸기, 지우기)의 화면 시험이 없다(시험 감사) | 열림 | 작업 11: 감시를 작업 공간으로 넓히며 `scene-watch.spec.ts` 에 더한다 |
| 장면 목록: 파일 링크의 위치 검사(`src/slices/scene-catalog/scan.server.ts` 의 `isInside`)를 빼도 시험이 통과한다(89의 일부, 시험 감사) | 열림 | 작업 11: 작업 공간 경로를 푸는 일과 같은 성질이라 함께 시험을 더한다. 밖을 가리키는 링크를 조용히 빼는 동작 자체는 아래 표대로 4단계다 |
| `offline.spec.ts` 가 같은 글을 다시 기록하지 않아, 다시 이어진 발표자 보기가 자리 1을 받았는지 보는 단언(`every`)이 빈 기록에서도 참이다(시험 감사) | 닫힘(작업 6). 받을 때마다 남는 수신 기록으로 본다. 연결과 시각 비교는 따로 본다 | 작업 6: 해시와 토큰 동작을 바꾸며 이 시험을 함께 돌린다. 새 상태는 수신 기록으로 본다 |
| 시간·순서 후보 순위 2: `watch.test.ts` 가 다음 알림, 울타리, 알림 없는 구간, 시작·오류 횟수를 조합한다(시험 감사) | 조합은 열림. 작업 8a는 이 파일에서 테마를 쓰는 줄을 바꾸고 테마 검사의 알림을 보는 사례를 더했지만, 이 조합은 다시 보지 않았다. 더한 사례가 `theme.css` 를 쓰는 도중의 빈 파일을 감시 빌드가 읽어 깨질 수 있던 경합은 닫힘(작업 8a). 그 사례는 감시 폴더 밖(같은 파일 시스템의 임시 폴더)에서 다 쓴 테마 폴더를 이름 바꾸기로 넣는다 | 조합은 다음에 그 파일을 고치는 작업에서 함께 본다(지금 계획에는 그 파일을 고치는 작업이 없다) |
| 시간·순서 후보 순위 4: `offline.spec.ts` 가 복원 지연, 색·연결 한도, 다른 창의 밀리초를 견준다(시험 감사) | 열림 | 그 파일을 고치는 작업 6에서 함께 본다 |
| 시간·순서 후보 순위 6: `scene-watch.spec.ts` 가 서버를 공유하며 여러 파일을 차례로 쓰고 DOM과 요청을 견준다(시험 감사) | 열림 | 그 파일을 고치는 작업 11에서 함께 본다 |
| 시간·순서 후보 순위 7: 빈 포트를 돌려받은 뒤 다시 묶기, HTTP·SSE 준비와 프로세스 종료 기다리기(`build-output.test.ts`, `tests/helpers/hub.ts`, `server-modules.test.ts`, `safari-host.test.ts`, `playwright.config.ts`)(시험 감사) | 열림 | 그 파일을 고치는 작업(작업 6의 `server-modules`, 작업 10의 `safari-host`)에서 함께 본다 |
| 허브 서비스의 로그아웃·로그인 확인(작업 10). 작업 10에서 소유자가 한 로그아웃이 끝까지 가지 않아(서비스의 pid와 시작 시각이 그대로였다) 확인하지 못했다 | 열림 | 「2단계를 마치는 기준」의 서비스 확인 네 줄. 서비스가 로그인 때 새 pid로 뜨는지 본다 |
| 시간·순서 후보 순위 8: 실행별 임시 폴더와 같은 경로의 동시 빌드(`tests/helpers/build.ts`, `tests/helpers/content.ts`, `build-snapshot.test.ts`, `build-generation.test.ts`)(시험 감사) | 열림. 작업 8a는 두 통합 시험에서 테마 계약 인자와 테마를 쓰는 줄만 고치고 이 조합은 보지 않았다 | 그 파일을 고치는 작업(작업 4a의 `content.ts`, 다음에 두 통합 시험을 고치는 작업)에서 함께 본다 |

**2단계가 다루지 않는 것**

| 항목 | 지금 | 까닭 |
|---|---|---|
| 발표자 창 연결: 한 토큰의 발표자 창 둘이 번갈아 붙는다(66), 거절한 제안의 포트를 닫지 않는다(67), 게이트 기록이 끝없이 는다(69), 발표 화면이 발표자 보기가 떠난 것을 모른다(70), 같은 창 이름이라 크기를 다시 걸지 않는다(77, 적어 둠) | 열림 | 2단계에는 발표자 창을 여는 화면이 없다. 발표자 보기와 `BroadcastChannel` 을 짓는 4단계에서 다룬다 |
| 장면 목록: 이름이 이상한 파일 하나로 훑기 전체가 일반 오류로 실패한다(86), 뿌리 밖을 가리키는 링크를 조용히 뺀다(89. 파일 링크의 위치 검사 시험은 위 표대로 작업 11), 건너뜀을 `null` 로 알린다(90), 목록이 id 차례다(203b) | 열림 | 2단계는 `/scenes/` 를 틀 안으로 옮기기만 한다. `/scenes/` 를 완성하는 4단계에서 다룬다 |
| 아키텍처 시험: `.values.ts` 의 필드 하나 면제가 interface·타입 리터럴에도 걸렸다(44, 시험 감사) | 닫힘. 면제는 필드 하나를 감싼 값 클래스에만 걸린다 | 1단계 PR이 머지 전에 고쳤다 |
| 실제 내용 시험이 추적하지 않는 파일을 보지 않았다. 허브 패키지 선언 여덟 칸과 금지 API 목록의 항목마다 거절되는지 보는 시험이 없었다(시험 감사) | 닫힘 | 1단계 PR이 머지 전에 시험을 더했다 |
| 감시 통합 시험의 간헐 실패 셋. 저장이 파일을 자른 뒤 내용을 쓰기 전을 본 훑기가 같은 세대로 두 번 빌드한다. 앞 시험의 마지막 변화가 부른 빌드가 늦게 끝나 그 알림이 다음 시험의 첫 알림으로 읽힌다(그 시험이 `package.json` 을 되돌리지 못해 뒤의 두 시험도 함께 실패한다). 폴더를 통째로 바꾼 뒤 첫 빌드 알림이 거절로 온다 | 첫째는 닫힘: 훑어 견주는 감시가 변화가 멎은 것을 본 뒤에 빌드한다. 둘째는 닫힘(PR B): 시험이 알림이 없던 시간(1.5초)을 재지 않고, 감시가 변화를 다 받았고 기다리는 빌드도 도는 빌드도 없다는 신호(`settled()`, 감시 빌드의 `idle()`)를 기다리며, 시험마다 그 신호 뒤에 시작한다. 셋째는 열림: 다시 일으키지 못했고, 둘째와 같은 길이라는 증거도 없다(실패한 자리는 앞 변화의 알림을 받은 뒤였고, 거절은 그 자리 뒤의 저장으로 시작한 빌드가 낼 만한 때에 왔다) | 셋째가 다시 나면 실패 글에 거절된 빌드의 알림 전체가 남는다. 이제 시험이 자리를 적을 때 기다리는 빌드도 도는 빌드도 없으므로, 그 거절은 자리 뒤의 변화로 시작한 빌드의 것이다. 그것을 본 PR에서 원인을 찾아 고치고 이 표를 고친다 |
| 아키텍처 시험: `sveltekit()` 인자의 줄임·펼침에서 던진다(42), 불러온 파일 밖의 import를 풀지 못한 것으로 센다(45), `exports` 패턴의 열쇠 차례(110), 좋은 `.svelte` 예시를 타입 검사하지 않는다(106, 129) | 열림 | 2단계 코드가 이 길을 쓰지 않는다. 어느 작업이든 이 길에 걸리면 그 작업에서 고치고 이 표를 고친다 |
| 빌드: 컴파일 실패에 장면 id가 없다(203a), 잘못된 요청 규칙이 Handbook에 없다(123a), 감시의 시험용 콜백(222a), `resolveId` 의 `null` 대체(144a), `scenes/_shared` 로 가는 링크 거절(144b), 캐시 적중에도 큰 입력을 복사한다(227), 세대 캐시를 지우지 않는다(203e) | 열림 | 기본 장면은 공유 코드를 두지 않는다. 캐시 정리는 3단계의 자동 정리, 나머지는 3단계의 합치기와 `hub check` 가 빌더를 다시 다룰 때 본다 |
| 해체가 던질 때 처음과 끝 사이의 호스트 노드를 지운다(139) | 받아들임 | 1단계에서 받아들인 결정이다 |
| `runJsonChild` 가 프로세스가 끝날 때만 끝난다(122) | 설계대로 | 파일 머리에 적은 대로다 |

**이미 고친 것.** 대조에서 고쳐진 것으로 확인한 항목: 빈 입력에서 멈추던 빌더(36), Vitest의 Svelte 설정 경고(36), `containsPrimitive` 의 빈틈(43, 109), `any` 인자(107), 템플릿 식 줄바꿈과 `import.meta.glob`·제네릭·`ports.ts` 재수출(170–172), 약속 별칭의 오탐(171), `createRequire`(129, 146), 남는 보류(53b), 마운트 실패의 약속(103), 해체의 쓸기 범위(125), 시험용 내용 설치 출력(87, 88), 도움 파일의 임시 폴더(222b, 246), 시간 넘김의 설치 프로세스(119, 240), Linux 감시(203h), 빌드 메시지의 경로 가리기(198), SVG `url()`(199), `scene.id` 바꿔치기(227, 245–248), SvelteKit 모듈과 작업 공간 패키지 풀이(38). 설계대로 둔 것: 값으로 넘기는 `props`·`canvas`(99), 빌더의 `console.log` 돌림(123b), 100단계 한도(146, 166).

**기본 장면과 발표 묶음이 미룬 것**

D2(작업 7, 5, 6, 9)를 지으며 미룬 항목이다. 지은 뒤의 코드와 대조해 아직 열린 것만 적었다.

| 항목 | 지금 | 맡는 작업 |
|---|---|---|
| `/media/` 가 보낼 바이트를 메모리에 한 번에 읽는다. Chrome이 영상의 첫 요청을 `bytes=0-` 로 보내므로 그때도 파일 전체를 읽는다. 416 응답도 매체의 형식과 오래 캐시하는 머리를 단다 | 열림. 예제 매체는 작다 | 큰 영상을 다루기 전에 흐름으로 바꾼다. 맡을 작업은 아직 정하지 않았다 |
| 금지 API 후보: `el.animate(…)`, `new SvelteDate()`, `document.timeline.currentTime`, `crypto.getRandomValues`·`randomUUID`, `queueMicrotask`·`requestIdleCallback` | 열림. 지금 금지 목록에 없다 | 설계의 금지 목록을 정하는 쪽이 정한다 |
| 금지 API 검사의 별칭 배우기가 더 배울 것이 없을 때까지 다시 훑으므로, 비용이 파일 크기의 제곱으로 는다 | 열림 | 아직 정하지 않았다 |
| 굽기는 테마 계약을 받지 않아 장면 CSS 검사를 하지 않는다 | 열림. 세대 빌드와 `.hub/check`·`check:scenes` 는 검사한다 | 아직 정하지 않았다 |
| 장면 CSS에서 `@layer` 를 어디까지 받을지 | 열림. 지금은 이름만 보고 받는다 | 아직 정하지 않았다 |
| 테마 정적 검사의 빈틈 둘: 서술자가 같은 `@font-face`, 이스케이프로 적은 이름과 수 가르기 | 열림. 이 묶음은 테마 검사를 바꾸지 않았다(`domain.md` 「가리지 못하는 것」) | E 묶음이나 3단계 |
| 미리보기의 칸 검사(그려 보는 검사)와 덱의 칸 검사(`deck-catalog`)가 같은 뜻을 두 곳에서 지킨다 | 열림 | 둘을 하나로 묶거나, 같은 입력 표를 두 쪽에 넣는 시험으로 묶는다 |
| 그려 보는 검사가 내용 폴더의 테마로 그리지 않는다 | 열림. 기본 테마로만 그린다. 그 테마는 그 테마를 고른 덱에서 본다 | 아직 정하지 않았다 |
| 캡처 창구의 거절 글이 길마다 다른 꼴이다 | 열림 | 아직 정하지 않았다 |
| 세로로 잘라 내는 블록에서 글이 위로 잘린 때의 `canvas-overflow` 글이 같은 치수 둘을 적는다(`글 400×64, 상자 400×64`). 적는 치수가 스크롤 영역의 크기라 위쪽 잘림을 설명하지 못한다 | 열림. 판정은 맞다 | 걸린 가장자리와 띠의 자리를 글에 덧붙이고 장면 작성 스킬에 예를 든다. 맡을 작업은 아직 정하지 않았다 |
| 배선 논리 규칙이 선택적 연결(`?.`), 매개변수의 기본값, 구조 분해의 기본값을 세지 않는다 | 열림 | 아직 정하지 않았다 |
| 계약 시험 `player-boot.test.ts` 가 `stage` 의 안쪽 파일(`boot.wire.ts`)을 직접 import한다 | 열림 | `stage` 의 공개 면에 부트 값 읽기를 드러내면 공개 면만 본다 |
| `open` 의 `outside` 인자가 문자열 리터럴 둘로 나뉘어 있다 | 열림 | 아직 정하지 않았다 |
| `e2e-webkit` 잡의 시간 상한(15분) | 열림. 이 묶음이 처음 CI에서 돈 실행이 9분 11초였다. 같은 실행에서 10분에 닿은 `e2e-chrome` 은 20분으로 올렸다 | 다음 운영 변경이 최근 실행의 시간을 보고 다시 정한다 |
| 기본 장면이 매체 읽기 실패를 삼킨다. `two-column` 은 그림을 풀지 못해도, `pan-board` 는 영상이 오류를 내도 준비됨으로 끝나고, 캡처 창구의 `ready()` 도 성공으로 끝난다 | 열림. 발표에서 거절된 준비 약속은 그 구간을 거두므로, 발표 중에 화면이 비지 않게 삼킨다 | 캡처로 화면을 굽는 일(3단계)보다 앞서, 캡처에서만 실패를 알릴지 정한다 |
| `pan-board` 의 영상 탐색 확인(`clip.ts`)이 탐색 전에 프레임 콜백을 건다. 앞 프레임의 콜백이 먼저 오면 이 탐색의 프레임이 화면에 나오기 전에 끝날 수 있다 | 열림. 무대가 준비 뒤 프레임을 더 기다려 발표 화면에서는 드러나지 않는다 | 캡처로 화면을 굽는 일보다 앞서, 콜백이 알리는 영상 시각을 실제 Safari에서 재고 고친다 |
| 열린 발표 탭에서 주소의 `at` 을 손으로 고치면 화면은 그대로이고, 다음 이동이 닿는 자리가 마지막으로 적은 자리와 같으면 주소를 다시 쓰지 않아 주소와 화면이 어긋난 채 남는다 | 열림. 해시는 문서를 열 때만 읽는다. 덱 스킬은 새 탭에 열거나 다시 읽으라고 적는다 | 아직 정하지 않았다 |
| 허브 기본 장면의 미리보기 매체(`pan-board` 의 영상, `two-column` 의 그림)가 예제 내용의 매체 폴더에만 있다. 다른 내용 폴더로 띄운 허브의 `/scenes/` 에서는 그 칸이 빈다 | 열림. 그려 보는 검사는 허브의 장면을 예제 내용일 때만 그린다 | 실제 내용 폴더를 붙이기 전에, 허브가 가진 자리에 매체를 둘지 미리보기에서 매체를 뺄지 정한다 |
| 그려 보는 검사의 배선(`draw-scenes.ts`)이 연 덱의 결과 꼴을 손으로 짓는다 | 열림 | `stage-build` 의 공개 면이 캡처 문서를 짓게 한다. 맡을 작업은 아직 정하지 않았다 |
| 발표 문서의 탭 제목이 모든 덱에서 같다(덱 제목을 쓰지 않는다) | 열림 | 아직 정하지 않았다 |

## 화면 작업의 PoC

발표 화면(작업 6. 기본 장면과 예제 덱이 여기서 처음 보인다), P1, 허브 틀(8b), 작업 공간 표시(11)는 머지 전에 소유자에게 PoC를 보인다. 이 절이 그 작업들의 완료 기준에 함께 들어간다.

- **렌더한 화면으로 보인다.** 글 설명이나 도식은 PoC가 아니다. 캡처는 기기 배율 3으로 찍는다.
- **크기.** 발표 화면은 논리 캔버스 크기(1280×720, 예제 덱이 800이면 1280×800)로 정지 자리 아홉을 한 장에 3×3으로 놓는다. 허브 화면은 1440×900(밝게·어둡게), 1100×800, 1920×1080이고, 390px 폭은 가로 넘침이 없는지만 본다(허브 화면 계획 6.1·10절).
- **양옆으로 놓는다.** 바꾸기 전과 후를 같은 배율로 왼쪽 지금, 오른쪽 후보로 놓는다. 후보가 여럿이면 `지금 | A | B` 한 줄이다. 지금 화면이 없는 것(발표 화면, P1)은 후보끼리 같은 자리를 한 줄로 놓는다. 위아래로 쌓지 않는다. 바뀐 자리만 잘라 한 장에 한 자리를 둔다.
- **바뀐 자리를 표시한다.** 지금과 후보 모두에 달라진 요소를 2px 점선 테두리(주황 `#c2410c`, 불투명도 약 90%)로 요소 밖 4–5px에 두르고 번호를 단다. 칠하지 않는다. 공간이 있으면 번호 옆에 무엇이 어떻게 바뀌었는지 짧게 적는다. 표시는 캡처에만 얹고 코드에는 넣지 않는다.
- **차이 목록.** 번호마다 한 줄로 무엇이 어떻게 바뀌었는지와 잰 값(px, 개수, %)을 적는다.
- **주소.** 후보마다 그 브랜치의 프로덕션 빌드를 작업 10의 설치 스크립트로 띄운 테일넷 HTTPS 주소를 준다. 테일넷 호스트 이름이 드러나므로 주소는 소유자와의 대화로만 전하고, 리포·커밋·PR 글에는 적지 않는다. PR 본문에는 확인한 결과와 캡처만 싣는다. 캡처에도 주소 막대나 호스트 이름이 들어가지 않게 페이지 영역만 찍고, 리포에는 커밋하지 않는다.
- **최종판처럼 다룬다.** 화면, 대체 글, `title`, 메타에 만든 쪽의 메모가 없고, 링크·단추 글 옆에 화살표가 없고, 둥근 상자에 한쪽 강조선이 없다. slop·줄바꿈 검사(허브 화면 계획 10절)를 돌려 결과를 PR 본문에 적는다. 화면 PR마다 실제 Safari로 한 번 열어 본다.
- **결정은 하나씩 묻는다.** 후보 사이의 결정은 한 물음에 하나다(허브 화면 계획 9절).

## 파일 구조

```
src/
  scene-kit/
    package.json                                   // exports: "." 와 "./core"
    core.ts                                        // Svelte 없는 면
    easing.ts · random.ts · theme-contract.ts · meta.ts · fields.ts · define.ts · frame.ts · *.test.ts
  themes/default/{theme.css,tokens.ts,fonts/…}     // tokens.ts 는 만든 파일
  hub-ui/                                          // ADR-0017 기반(8a)
    ui/…(shadcn 부품) · parts/HubProviders.svelte · cn.ts · styles/{hub.css,tokens.css,theme.css}
  slices/
    deck-catalog/
      deck-id.values.ts · deck.model.ts · upgrade.decide.ts · check.decide.ts
      deck.wire.ts · format.wire.ts · read.server.ts · DeckList.svelte(8b) · ports.ts · index.ts · index.server.ts · *.test.ts
    timeline/
      progress.values.ts · plan.model.ts · expand.decide.ts · pair.decide.ts · ease.decide.ts
      deck.wire.ts · plan.wire.ts · index.ts · *.test.ts
    playback/
      millis.values.ts · state.model.ts · step.decide.ts · keys.decide.ts · step.wire.ts · index.ts · *.test.ts
    stage/                                         // 1단계 파일에 더한다
      segment.model.ts · transition.decide.ts · deck-player.client.ts · animations.client.ts · ready.client.ts
      webgl.client.ts · migrate.client.ts · scene-version.decide.ts · theme.client.ts · input.client.ts · capture.client.ts · boot.wire.ts · ports.ts
    stage-build/                                   // 1단계 파일에 더한다
      scene-meta.server.ts · theme-check.decide.ts · theme-css.server.ts · scene-css.decide.ts · generation-pool.server.ts
    media/
      media-hash.values.ts · serve.server.ts · index.server.ts · *.test.ts
    scene-check/
      check.model.ts · compare.decide.ts · capture-server.server.ts · render.server.ts · run.server.ts · ports.ts · index.server.ts · *.test.ts
    workspaces/
      workspace-name.values.ts · worktree.model.ts · worktrees.server.ts · gate.server.ts · evict.decide.ts · ports.ts
      WorkspaceBadge.svelte · index.ts · index.server.ts · *.test.ts
    hub-shell/                                     // 8b
      pages.values.ts · shortcuts.values.ts · view-state.svelte.ts
      HubShell.svelte · Sidebar.svelte · Header.svelte · CommandPalette.svelte · ShortcutTable.svelte · index.ts · *.test.ts
  apps/
    player/main.ts                                 // timeline·playback·stage 를 잇는다
    hub-server/compose.ts                          // 덱, 매체, 작업 공간을 더한다
    cli/check-scenes.ts
  routes/
    decks/[id]/present/+server.ts · media/[sha]/+server.ts
    (hub)/+layout.svelte · (hub)/decks/+page.server.ts · (hub)/decks/+page.svelte · (hub)/scenes/…   // 8b
    w/[name]/{+layout.server.ts,+page.server.ts,scenes/…,decks/…,decks/[id]/present/+server.ts,events/+server.ts}  // 11
    test-pages/embed/{+page.server.ts,+page.svelte}     // 8a
  scenes/{title,two-column,pan-board,placeholder}/
examples/content/
  decks/demo/deck.json · media/meta/… · media/objects/…
scripts/examples/make-media.sh · scripts/themes/tokens.ts
lint/{eslint-rules/…,stylelint-rules/…}            // 디자인 규칙 린트(8a)
ops/macos/{presentation-hub.plist.template,install.sh,uninstall.sh} · ops/README.md
tests/
  contract/{decks/accept/…,decks/reject/…,decks.test.ts,easing.test.ts,scene-meta.test.ts}
  fixtures/content/scenes/{css-motion,webgl-probe,progress-part} · fixtures/content/themes/{plain,escape-*,…}/
  fixtures/extra-scenes/svelte-transition/ · fixtures/bad-scenes/{bad-*,rewind-break,overflow,forbidden-*}/   // 시험마다 복사본에 하나씩 넣는다
  integration/ · e2e/ · real-content/
docs/checks/{hub-service.md,css-motion.md,watch-latency.md}
skills/authoring-scenes/SKILL.md · skills/authoring-decks/SKILL.md
.github/workflows/{ci.yml,snapshots.yml} · .github/dependabot.yml
```

---

### 작업 1: 덱 읽기와 검사

> **PR B에서 바뀐 것.** 파일을 읽는 시험(`accept/` 열기, `reject/` 의 규칙과 자리, `openDeck`·`listDecks`, 바이트까지 같은 `formatDeck`)은 `tests/integration/deck-catalog.test.ts` 에 두었다. 슬라이스의 `.test.ts` 는 같은 슬라이스 파일과 `vitest` 만 import하기 때문이다(`architecture.md` 「역할 접미사」). 슬라이스 안의 시험은 덱을 글로 직접 적는다. 장면 메타를 다시 읽는 파일(`scene-meta.wire.ts`, `scene-meta.model.ts`)과 값 파일을 더 나눴다. `seed` 의 범위와 테마 id 의 꼴은 「계획에서 정한 것」에 적었다. 덱 값의 범위도 여기서 정했다. 유한하지 않은 수는 덱 어디에 있든 `deck-shape` 이고, 길이(ms)인 `dur`·`auto` 의 상한은 `Number.MAX_SAFE_INTEGER` 이며, 값 하나(`props` 의 칸, 전환 매개변수, 모르는 전환의 열쇠에 적은 값)는 배열과 객체를 64겹까지 겹친다(`domain.md` 「덱 파일」). 덱의 크기에는 상한을 두지 않았다. 쓴 글이 엔진의 문자열 길이 한도를 넘는 덱(값 수백만 개를 깊이 겹친 수 MB 의 덱)에서 `formatDeck` 이 던지는 것은 6단계의 쓰기 검증이 크기 한도를 정할 때 함께 본다. 덱 하나의 파일을 읽지 못하면 그 덱만 `deck-unreadable` 로 답한다.

**Files:**
- Create: `src/slices/deck-catalog/{deck-id.values.ts,deck.model.ts,upgrade.decide.ts,check.decide.ts,deck.wire.ts,format.wire.ts,read.server.ts,ports.ts,index.ts,index.server.ts}` 와 `*.test.ts`
- Create: `tests/contract/decks/accept/*.json`, `tests/contract/decks/reject/*.json`, `tests/contract/decks/scenes.json`(시험용 장면 메타 목록), `tests/contract/decks.test.ts`
- Modify: `vitest.config.ts`(프로젝트 `contract`), `package.json`(`check` 에 `vitest run --project contract` 를 더한다)
- Modify: `docs/handbook/verification.md`(계약 테스트 문구), `docs/handbook/domain.md`(「파일 형식과 도메인 타입」 끝 문장, 「하위 호환성과 장기 보존」의 소유 슬라이스)
- Create: `skills/authoring-decks/SKILL.md`(덱 파일의 꼴과 검사 규칙). Modify: `tests/integration/skills.test.ts`(새 스킬의 명령이 `package.json` 에 있고, 스킬의 예제 덱이 `deck-catalog` 의 검사를 통과한다)

**Interfaces:**
- Consumes: 작업 2의 장면 메타 꼴(`SceneMetaListJson`, `deck-catalog` 의 `.wire.ts` 가 제 꼴로 다시 선언한다).
- Produces(`index.server.ts`):
  - `openDeck(o: { contentRoot: string; id: string; scenes: SceneMetaListJson }): Promise<OpenDeckJson>`. `OpenDeckJson = { ok: true; deck: DeckJson; warnings: DeckIssueJson[] } | { ok: false; errors: DeckIssueJson[] }`. `deck` 은 지금 판이다.
  - `listDecks(o: { contentRoot: string; scenes: SceneMetaListJson }): Promise<DeckListJson>`. `DeckListJson = { decks: { id: string; title: string; canvas: { w: 1280; h: 720 | 800 }; theme: string; warnings: DeckIssueJson[] }[]; unreadable: { id: string; errors: DeckIssueJson[] }[] }`. 읽지 못한 덱은 제목이나 캔버스를 지어내지 않고 `unreadable` 에 싣는다.
  - `formatDeck(deck: DeckJson): string`. 들여쓰기 2칸, 설계 6.2절의 키 차례, 끝 줄바꿈 하나.
  - `replaceSegmentProps(deck: DeckJson, segment: number, next: { props: JsonValue; sceneVersion: number }): DeckJson`. 한 구간의 `props` 와 `sceneVersion` 만 바꾼 새 덱이다. 6단계의 덱 저장도 이것을 쓴다.
  - `DeckIssueJson = { rule: string; path: string; message: string }`. `path` 는 JSON 포인터(`/segments/2/beats/0`)다.
- Produces(`index.ts`): `DeckJson`, `DeckListJson`, `DeckIssueJson` 타입(8b의 화면이 쓴다).
- 규칙 이름: `invalid-deck-id`(id 꼴이 아니다), `deck-not-found`(그 id의 덱 파일이 없다), `deck-unreadable`(덱 파일이 있으나 읽지 못했다), `deck-shape`, `deck-version-newer`, `beat-order`, `beat-out-of-range`, `beat-at-range-start`, `duplicate-segment-id`, `prop-field`, `unknown-scene`(경고), `scene-version-newer`(경고).

- [x] **Step 1: 실패하는 시험을 쓴다**

```ts
// src/slices/deck-catalog/read.test.ts
it('accept/ 의 덱을 모두 열고 errors 가 없다', …)                     // 장면 메타는 decks/scenes.json
it('reject/<규칙>--… 의 덱은 파일 이름의 규칙 하나로 거절한다', …)       // 규칙 이름을 파일 이름에서 읽는다
it('v 가 낮은 덱은 시험용 표로 옮겨 지금 판을 돌려주고, formatDeck 은 지금 판의 v 로 쓴다', …)   // 제품의 표는 비어 있다
it('openDeck 은 id 꼴이 아니면 invalid-deck-id, 그 id의 파일이 없으면 deck-not-found 로 답한다', …)
it('v 가 허브보다 크면 deck-version-newer', …)
it('없는 장면을 가리키는 구간은 unknown-scene 경고만 내고 구간을 그대로 둔다', …)
it('sceneVersion 이 장면보다 낮은 구간은 칸 검사를 건너뛴다', …)          // 옮기기는 stage 가 한다
it('알 수 없는 전환 종류는 거절하지 않는다', …)                           // "kind": "wipe" 는 그대로 남는다
it('listDecks 는 읽지 못한 덱을 unreadable 에 싣고 나머지를 decks 에 보인다', …)
// src/slices/deck-catalog/format.test.ts
it('formatDeck 은 accept/ 의 파일을 바이트까지 같게 다시 쓴다', …)       // accept/ 는 안정된 꼴로 둔다
it('키 차례가 섞인 덱도 설계 6.2절의 차례로 쓴다', …)
// tests/contract/decks.test.ts
it('accept/ 의 모든 덱을 deck-catalog 와 timeline 이 받는다', …)          // timeline 은 작업 3에서 붙는다. 그 전에는 deck-catalog 만
```

`accept/` 와 `reject/` 의 덱은 `tests/contract/decks/scenes.json` 의 장면 메타를 가리킨다. 그래서 기본 장면(작업 7)이 생기기 전에도 돈다. `accept/` 에는 적어도 예제 덱과 같은 꼴(아홉 정지 자리), 구간이 없는 덱, 캔버스 800, `part` 세 조각, 원본 후보가 여럿인 덱, 앞에 원본이 없는 이어 가기, 알 수 없는 전환 종류, 없는 장면을 가리키는 구간을 둔다.

- [x] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm test:unit deck-catalog`
Expected: FAIL(모듈이 없다)

- [x] **Step 3: 짓는다**

`deck.wire.ts` 가 Valibot으로 파일 꼴을 읽어 경우별 클래스(`Cut`·`Fade`·`Crossfade`·`Push`·`Zoom`·`Morph`·`Continue`·`UnknownTransition`, `StandaloneSegment`·`PartSegment`, `ManualBeat`·`AutoBeat`)와 값 클래스(`DeckId`, `SegmentId`, `SceneId`, `ThemeId`, `Progress`, `ProgressRange`, `Millis`, `Seed`)로 바꾼다. 경우별 클래스는 `deck.model.ts`, 값 클래스는 `deck-id.values.ts` 와 그 곁의 `.values.ts` 에 둔다(클래스는 `.values.ts`·`.model.ts` 에만, `nominal-class` 규칙). 판 옮기기는 `upgrade.decide.ts`, 검사는 `check.decide.ts` 다. 파일을 읽는 일과 덱 폴더 훑기(`decks/<id>/deck.json`, id 꼴이 아닌 폴더는 건너뜀)는 `read.server.ts` 다.

- [x] **Step 4: Handbook 문구를 맞춘다**

`verification.md` 「1단계 관문」의 계약 테스트 줄과 합격 기준을 "덱을 읽는 모든 슬라이스의 parser가 받아야 할 덱 모음(`tests/contract/decks/accept/`)을 받는다. 거절해야 할 덱 모음과 쓰기 검증의 대조는 6단계에 더한다"로, `domain.md` 「파일 형식과 도메인 타입」의 끝 문장을 같은 뜻으로 고친다. 「하위 호환성과 장기 보존」의 "소유 슬라이스는 2단계 세부 계획에서 정한다"를 "덱 판은 `deck-catalog`, 장면 판은 `stage` 가 옮긴다"로 고친다.

- [x] **Step 5: 통과하는지 본다**

Run: `pnpm test:unit deck-catalog && pnpm vitest run --project contract && pnpm check`
Expected: PASS

- [x] **Step 6: 커밋한다**

```bash
git add -A && git commit -m "feat: 덱을 읽어 판을 옮기고 검사하는 deck-catalog 와 계약 시험 모음을 더한다"
```

---

### 작업 2: scene-kit 넓히기와 장면 메타

> **PR B에서 바뀐 것.** 작업 1보다 먼저 지었다. `THEME_CONTRACT` 의 이름은 120개로 정했다(`domain.md` 「테마」). 아키텍처 검사가 패키지의 `exports`·`imports` 를 푸는 코드를 `tests/architecture/package-map.ts` 로 나눴고, 검사 대상 안의 심볼릭 링크와 CommonJS 파일, 환경에 따라 다른 파일로 풀리는 `#` 별칭을 위반으로 잡는다. 감시 통합 시험은 빌드가 다 끝났다는 신호를 기다리게 고쳤다(「1단계에서 미룬 항목」).

**Files:**
- Create: `src/scene-kit/{core.ts,easing.ts,random.ts,theme-contract.ts,meta.ts}` 와 `*.test.ts`
- Modify: `src/scene-kit/{package.json,index.ts,fields.ts,define.ts,frame.ts}`
- Create: `src/slices/stage-build/scene-meta.server.ts`; Modify: `src/slices/stage-build/{builder.server.ts,generation.values.ts,generation.wire.ts,index.server.ts}`
- Modify: `tests/architecture/{rules.ts,source-files.ts}`(`engine-no-svelte` 넓히기, `scene-kit-user` 가 `stage` 에 `src/scene-kit/core.ts` 도 공개 진입점으로 허용) 와 위반 예시 `tests/architecture/fixtures/{engine-no-svelte,scene-kit-user}/…`
- Create: `tests/contract/{easing.test.ts,scene-meta.test.ts}`
- Modify: `skills/authoring-scenes/SKILL.md`

**Interfaces:**
- Produces(`@presentation-hub/scene-kit/core`):
  - `number(o: { label: string; min?: number; max?: number; step?: number }): NumberField`, `color(o: { label: string }): ColorField`, `select<T extends string>(o: { label: string; options: readonly T[] }): SelectField<T>`. 1단계의 `text`, `media`, `list` 도 이 면에 있다.
  - `EASE_NAMES: readonly ['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out']`, `ease(name: EaseName, t: number): number`.
  - `seededRandom(seed: number): () => number`.
  - `THEME_CONTRACT: readonly string[]`(변수 이름, `--` 를 붙인 꼴). 글자 역할, 색 역할, 간격·반지름 단계에 더해 배치 값과 차트 꼴의 이름이 있다(「계획에서 정한 것」의 `themeContract` 줄).
  - `CANVASES: readonly [{ width: 1280; height: 720 }, { width: 1280; height: 800 }]`.
  - `SceneMetaJson = { id: string; version: number; name: string; kind: 'continuous' | 'slide'; fields: Record<string, FieldJson>; anchors: string[]; beats: number[] | null; beatDur: number; continuable: boolean; variantOf: string | null }`, `sceneMeta(def: SceneDef): SceneMetaJson`(`beatDur` 가 없으면 800).
- Produces(세대 목록): `scenes[<id>].meta: SceneMetaJson`. `stage-build` 의 `index.server.ts` 가 `sceneMetasOf(current: GenerationsJson): SceneMetaListJson`(`{ scenes: SceneMetaJson[] }`)를 내보낸다. 세대가 아직 없으면(첫 빌드가 실패한 경우) `{ scenes: [] }` 다. 배선이 세대 유무로 가르지 않게 하려는 것이다.

- [x] **Step 1: 실패하는 시험을 쓴다**

```ts
// src/scene-kit/define.test.ts 에 더한다
it('number·color·select 칸을 받고, select 의 options 가 비면 던진다', …)
it('anchors 는 겹치지 않는 문자열 배열, continuable 은 boolean, migrate 는 함수다', …)
it('version 이 1보다 크면 migrate 가 있어야 한다', …)
// src/scene-kit/random.test.ts
it('같은 seed 는 같은 수열을 내고 값은 [0, 1) 이다', …)
it('seed 0 과 2**32-1 을 받고 그 밖은 던진다', …)
// src/scene-kit/theme-contract.test.ts
it('THEME_CONTRACT 에 설계 13절의 배치 값과 차트 꼴 항목마다 이름이 있고, 이름이 겹치지 않는다', …)
// src/scene-kit/easing.test.ts
it('다섯 이름의 곡선이 t=0 에서 0, t=1 에서 1 이고 견본 값이 CSS 곡선과 1e-6 안에서 같다', …)
// src/scene-kit/frame.test.ts
it('nextFrame 은 다음 프레임 뒤에 끝난다', …)
it('문서가 숨어 있으면 rAF 를 기다리지 않고 끝난다', …)
it('rAF 를 기다리는 사이에 문서가 숨으면(visibilitychange) 끝나고 건 듣기를 걷는다', …)
// tests/architecture/rules.test.ts 의 위반 예시
// engine-no-svelte: 엔진 슬라이스가 '@presentation-hub/scene-kit' 에서 값을 import 하면 실패하고, '/core' 는 통과한다
// tests/contract/scene-meta.test.ts
it('시험용 내용의 세대 목록에 장면마다 meta 가 있고 sceneMeta(def) 와 같다', …)
// tests/contract/easing.test.ts — timeline 의 표는 작업 3에서 붙는다
```

- [x] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm test:unit scene-kit && pnpm check`
Expected: FAIL

- [x] **Step 3: 짓는다**

`package.json` 의 `exports` 에 `"./core": "./core.ts"` 를 더한다. 아키텍처 시험의 `exports` 풀이가 열쇠 둘을 실제 풀이와 같은 차례로 고르게 고친다. `engine-no-svelte` 가 `scene-kit` 을 거쳐 `svelte` 에 닿는 import 경로도 세게 하고, `scene-kit-user` 가 `stage` 의 `core.ts` import를 받게 한다. 빌더는 장면마다 `scene.ts` 와 `sceneMeta` 를 부르는 진입 모듈을 Node에서 평가할 묶음으로 하나 더 만들어 메타 JSON을 얻고, `stage-build` 의 `.wire.ts` 가 그 값을 제 꼴로 검사해 세대 목록에 싣는다. 평가가 던지거나 꼴이 틀리면 `scene-definition` 으로 그 장면을 거절한다. `nextFrame()` 은 부를 때 문서가 숨어 있으면(`document.visibilityState === 'hidden'`) `setTimeout(resolve, 16)` 으로 끝나고, 프레임을 기다리는 사이에 문서가 숨으면(`visibilitychange`) 그때 끝난다. 끝나면 건 듣기를 걷는다. 스킬에 새 칸, 씨앗 난수, 이징 이름, 두 캔버스를 적는다.

- [x] **Step 4: 통과하는지 본다**

Run: `pnpm check && pnpm test:unit scene-kit stage-build && pnpm build && pnpm test:integration build-generation && pnpm vitest run --project contract`
Expected: PASS

- [x] **Step 5: 커밋한다**

```bash
git add -A && git commit -m "feat: scene-kit 에 칸·이징·씨앗 난수·core 면을 더하고 세대 목록에 장면 메타를 싣는다"
```

---

### 작업 3: 펴기와 기준 시각(`timeline`)

> **PR B에서 바뀐 것.** 파일 둘(`segment.values.ts`, `scene-meta.wire.ts`)을 더 두었고, `expandDeck` 의 조립은 `index.ts` 에 있다(`.wire.ts` 끼리는 import하지 못한다). `index.ts` 는 계약 시험이 쓰는 `EASE_NAMES` 와 장면 메타의 타입도 내보낸다. 자르기의 이동 시간은 0이다(「계획에서 정한 것」의 「기본 이동 시간」). 계약 시험은 `reject/` 가운데 덱 파일 하나로 가를 수 있는 덱도 `timeline` 에 넣는다(「계약 시험의 모음」). 장면 메타의 `continuable` 을 도메인에 두어, `false` 인 장면의 이어 가기는 다른 조건보다 먼저 짝이 맞지 않는 것으로 본다(장면이 메타 목록에 없으면 설계의 조건 셋으로만 본다).

**Files:**
- Create: `src/slices/timeline/{progress.values.ts,plan.model.ts,expand.decide.ts,pair.decide.ts,ease.decide.ts,deck.wire.ts,plan.wire.ts,index.ts}` 와 `*.test.ts`
- Modify: `tests/contract/{decks.test.ts,easing.test.ts}`, `skills/authoring-decks/SKILL.md`(정지 자리 세기, `part` 와 이어 가기의 짝, 기준 시각)

**Interfaces:**
- Consumes: 작업 1의 `DeckJson` 꼴(제 parser로 다시 읽는다), 작업 2의 `SceneMetaListJson`.
- Produces(`index.ts`):
  - `expandDeck(deck: JsonValue, scenes: SceneMetaListJson): TimelineJson | TimelineRejectedJson`.
  - `TimelineJson = { canvas: { w: 1280; h: 720 | 800 }; theme: string; segments: SegmentPlanJson[]; stops: StopJson[] }`.
  - `SegmentPlanJson = { id: string; scene: string; sceneFound: boolean; sceneVersion: number; seed: number; props: JsonValue; range: [number, number]; enter: { kind: string; dur: number; ease: string; params: JsonValue | null }; continueFrom: number | null; warnings: string[] }`. `continueFrom` 은 짝이 맞는 이어 가기의 원본 구간 번호다.
  - `StopJson = { segment: number; progress: number; at: number; dur: number; ease: string; autoAfter: number | null }`. `at` 은 기준 시각(초), `dur` 는 앞 자리에서 여기까지의 이동 시간(ms)이다. 구간의 첫 자리(도착 화면)는 전환으로 들어오므로, 그 자리의 `dur`·`ease` 는 그 구간 `enter` 의 것이다(`dur` 가 없으면 500. 자르기와 `enter` 가 없는 구간은 0). 구간이 다른데 `at` 이 같은 자리가 있으므로(4와 7), 자리는 늘 번호로 가린다.
  - `moveProgress(timeline: TimelineJson, to: number, t: number): number`. 같은 구간 안에서 `to` 앞 자리에서 `to` 까지 가는 도중 `t`(0–1)의 진행도.
  - `ease(name: string, t: number): number`(알 수 없는 이름은 `ease-in-out`).
  - `TimelineRejectedJson = { errors: { rule: string; path: string; message: string }[] }`.

- [x] **Step 1: 실패하는 시험을 쓴다**

```ts
// src/slices/timeline/expand.test.ts
it('예제 덱을 정지 자리 아홉으로 편다', …)                                 // 구간마다 1 + beats.length
it('4와 7은 기준 시각과 진행도가 같다(0-기준 번호 3과 6)', …)
it('기준 시각은 같은 part 를 이어 붙인 이동 시간의 합 / 1000 이다', …)      // dur 가 없으면 장면의 beatDur
it('part 가 없는 구간은 제 구간 안에서만 센다', …)
it('낱장에서 머문 시간은 뒷부분으로 넘어가지 않는다', …)
it('구간이 없는 덱은 정지 자리 0개다', …)
// src/slices/timeline/pair.test.ts
it('이어 가기의 원본은 앞쪽의 가장 가까운 같은 part 구간이다', …)
it('장면 id 가 다르거나 원본 끝 진행도가 range[0] 과 다르면 continueFrom 은 null 이고 경고가 붙는다', …)
it('앞에 원본이 없는 이어 가기는 continueFrom 이 null 이다', …)
it('원본 후보가 여럿이면 가장 가까운 것 하나만 고른다', …)
// src/slices/timeline/ease.test.ts
it('moveProgress 는 t=0 에서 앞 자리, t=1 에서 to 자리의 진행도다', …)
// tests/contract/decks.test.ts, easing.test.ts 에 timeline 을 붙인다
```

- [x] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm test:unit timeline`
Expected: FAIL

- [x] **Step 3: 짓는다**

`deck.wire.ts` 는 지금 판의 덱만 받는다(판 옮기기는 `deck-catalog` 몫). 펴기와 기준 시각은 `expand.decide.ts`, 짝 검사는 `pair.decide.ts`, 이징 곡선은 `ease.decide.ts` 다. 없는 장면의 구간은 `sceneFound: false`, `beatDur` 800으로 편다.

- [x] **Step 4: 통과하는지 본다**

Run: `pnpm test:unit timeline && pnpm vitest run --project contract && pnpm check`
Expected: PASS

- [x] **Step 5: 커밋한다**

```bash
git add -A && git commit -m "feat: 덱을 정지 자리와 기준 시각으로 펴는 timeline 을 더한다"
```

---

### 작업 8a: 허브 스택, 플레이어 넣기, 테마

> **PR C에서 바뀐 것.** 지은 차례는 허브 스택(부품은 shadcn-svelte CLI 1.8.2 로 받은 `button`·`dialog`·`dropdown-menu`·`sonner`), `hub-ui` 아키텍처 규칙, 디자인 규칙 린트, 테마 정적 검사와 세대의 테마, 기본 테마, 플레이어, 허브 쪽(시험용 페이지)이다. 아래 Files와 다른 것은 이렇다.
> - **새 파일.** `stage-build` 에는 테마의 `theme-build.server.ts`, `theme-css.{values,model,server}.ts`, `theme-check.{model,decide,wire}.ts`, `theme-selector.decide.ts`, `theme-value.decide.ts` 와 시험용 페이지의 `embed-page.server.ts`(`embedTestPage`)를 더했다. `tokens.ts` 는 `scripts/themes/tokens.ts` 가 `scripts/themes/tokens-module.ts` 의 함수로 만든다. `stage` 는 `boot.{model,wire}.ts`, `deck.{model,decide}.ts`, `deck-plan.wire.ts`, `theme.client.ts` 를 더했다. iframe을 다시 띄우는 판정(`reloadDecision`)과 시험용 페이지의 화면은 `scene-catalog` 의 `player-frame.{values,model,decide,wire}.ts`, `cover-keys.client.ts`, `embed.wire.ts`, `embed-player.svelte.ts`, `EmbedPage.svelte` 이고, 덮개는 `src/hub-ui/parts/CoveredFrame.svelte`, 라우트의 틀은 `src/routes/test-pages/+layout.svelte` 다. 시험은 위 목록에 `tests/contract/{theme-tokens,player-messages}.test.ts` 와 `tests/integration/test-pages.test.ts` 가 더해졌다. `src/hub-ui/hooks/` 는 두지 않았다(`components.json` 의 별칭만 있다). 두 화면이 플레이어 문서를 세는 판정은 `scene-catalog` 의 `player-documents.svelte.ts` 하나로 모았고, 덱 거절 뒤의 화면은 `tests/e2e/embed-deck.spec.ts` 가 본다. 계약 시험이 `scene-catalog` 의 공개 면을 Node 에서 읽도록 `vitest.config.ts` 의 `contract` 프로젝트에 `$app/navigation`(시험용 대역 `tests/helpers/app-navigation.ts`)과 `$hub-ui` 별칭을 걸었다.
> - **플레이어 문서.** `tokens.css` 는 `player.html` 이 아니라 `src/apps/player/main.ts` 가 import한다. 테마 뿌리는 `stage/mount.client.ts` 가 둔다. 1단계의 `load` 길(`/scenes/`)은 테마를 걸지 않는다.
> - **메시지.** `deck` 의 `scenes[<id>].css` 는 1단계 `load` 처럼 문자열 배열이다. 플레이어 → 허브 답에 `deck-rejected`(덱을 받지 못함)와 `stop-failed`(정지 자리를 그리지 못함. 작업 4a·4b 뒤의 뜻은 「그 자리의 준비됨이 실패했다」이고 화면은 그려져 있을 수 있다)를 더했고, 계획이 꼴을 정하지 않은 알림은 `{ type: 'theme-unavailable', seq, theme }`, `{ type: 'font-unavailable', seq, theme, fonts }` 로 그 자리의 `stop` 보다 먼저 보낸다. 「준비됨」은 `deck`·`key`·`theme` 의 답 `stop` 이다. `key` 는 다음·이전·처음·끝 정지 자리로 건너뛰기만 한다. 부트 값은 `{ mode, fontTimeoutMs? }` 다(「계획에서 정한 것」의 세 모드 줄).
> - **테마 검사.** `@media`·`@supports` 안의 `@font-face`·`@keyframes` 는 `theme-at-rule` 로 건다. 플레이어는 스타일시트 최상위의 `@font-face` 만 보므로, 플레이어를 넓히지 않고 검사가 막는다(허브 화면 계획 4.2절은 조건 블록 안에 선택자 규칙만 둔다). 뿌리의 글자 속성은 `var()` 를 펼친 후보와 `all` 선언도 `theme-root-type` 으로 보고, 문자열을 파일로 읽는 함수(`image-set()` 등) 안의 `var()` 는 `theme-url` 로 건다.
> - **글꼴 한도와 테마 스타일.** 글꼴 파일의 판정은 그 파일을 싣는 `FontFace` 가 모두 끝난 뒤에 낸다. 한도에 걸린 글꼴 파일은 그 파일을 싣는 `@font-face` 규칙 가운데 아직 받지 못한 `FontFace` 의 규칙만 테마 스타일에서 떼어, 그 스타일이 걸려 있는 동안 다음 글꼴 가족으로 굳는다(같은 파일을 적은 규칙이라도 받은 것은 남는다). 늦게 와도 `stop` 뒤에 화면이 바뀌지 않고, 뒤의 `key`·`theme`·`deck` 에서도 바로 `font-unavailable` 이 간다. 테마 이름마다 걸린 스타일은 하나이고, 새 세대의 주소가 읽히면 앞의 것을 뗀다. 그만둔 일만 기다리던 스타일은 읽혀도 걸지 않는다. 테마를 걸다 던지면 `stop-failed` 로 답한다.
> - **덱 거절 뒤의 입력.** 시험용 페이지는 `deck-rejected` 를 받으면 다음 `deck` 까지 `key`·`theme` 을 보내지 않는다. 새 플레이어 문서를 기다리는 동안도 같고, 그동안 앞 문서의 답은 읽지 않는다. 보내지 않은 테마는 메뉴의 테마 표시를 바꾸지 않는다. 실패 글은 `deck` 을 보낼 때와 새 `stop` 에서만 지우고, 알림은 그 동작의 답에서 바꾼다(작업 4a·4b 뒤로는 끝 답이 올 때마다 그 앞에 받은 알림들로 바꾼다. 작업 4a의 「PR C에서 넘긴 것」). 화면은 그리는 중·그린 자리·거절·그리지 못함(첫 자리의 `stop-failed`. 작업 4a·4b 뒤의 이름은 「준비 실패」다)을 가르고, 세대가 없다는 글과 덱 오류를 따로 보인다. 화면이 쓰지 않는 `EmbedPageJson.lastBuild` 는 뺐다.
> - **시험용 페이지.** 덱은 주소의 `?deck=<덱 id>` 로 고르고 서버가 `deck-catalog` 의 `openDeck` 으로 연다. 정지 자리가 여럿이거나 다른 테마의 덱이 필요한 시험은 시험용 내용의 복사본에 덱을 써 넣고 제 허브를 띄운다. `HUB_TEST_PAGES` 는 값이 정확히 `1` 일 때만 연다.
> - **아키텍처 규칙.** `hub-ui` 가 바깥 통신 API를 쓰지 않는다는 것을 따로 규칙 `hub-ui-no-io` 로 두어 규칙이 열일곱이 되었다.
> - **의존성.** 아래 Files 에 없던 `shadcn-svelte`(기본 프리셋 부품이 쓰는 `shadcn-svelte/tailwind.css`)와 `@internationalized/date`(`bits-ui` 의 필수 peer), 테마 검사의 `postcss-selector-parser` 7.2.1·`postcss-value-parser` 4.2.0, 린트의 `stylelint`·`postcss-html`·`svelte-eslint-parser` 를 더했다. `@axe-core/playwright` 는 쓰는 시험이 8b에 있어 8b로 미뤘다.
> - **가운데 커밋.** 브랜치 안의 커밋 `b60d6d4`·`e370696`·`c8df8a9`·`1bd3ffb` 의 트리에서는 통합 시험 일부가 깨진다(뒤 커밋이 고친다). 머지 커밋으로 머지하므로 `main` 의 첫 부모 줄기에는 서지 않는다. 브랜치 안을 bisect 할 때 걸린다.

**Files:**
- Modify: `package.json`, `pnpm-workspace.yaml`(`peerDependencyRules.allowedVersions` 에 `runed>@sveltejs/kit: '3'`), `vite.config.ts`(`@tailwindcss/vite`, `$hub-ui` 별칭), `.github/dependabot.yml`(`hub-ui` 묶음, `tailwind-variants` 큰 판 거르기)
- Create: `components.json`, `src/hub-ui/{cn.ts,styles/hub.css,styles/tokens.css,styles/theme.css,parts/HubProviders.svelte,ui/…}`
- Create: `src/themes/default/{theme.css,fonts/…}`, `scripts/themes/tokens.ts`, `src/themes/default/tokens.ts`
- Create: `src/slices/stage-build/{theme-check.decide.ts,theme-css.server.ts}`; Modify: `builder.server.ts`, `generation.wire.ts`
- Create: `src/slices/stage/{theme.client.ts,boot.wire.ts}`; Modify: `src/slices/stage/{player.client.ts,message.wire.ts}`, `src/apps/player/player.html`(`tokens.css` 와 테마 뿌리. PR C에서는 `src/apps/player/main.ts` 가 `tokens.css` 를 import하고 `stage/mount.client.ts` 가 테마 뿌리를 둔다. `player.html` 은 고치지 않았다)
- Create: `src/routes/test-pages/embed/{+page.server.ts,+page.svelte}`
- Create: `lint/eslint-rules/…`, `lint/stylelint-rules/…`, `stylelint.config.js`; Modify: `eslint.config.js`, `package.json`(`lint` 에 `stylelint`)
- Modify: `tests/architecture/rules.ts`(`hub-ui` 가 슬라이스를 import하지 않는다, `hub-ui` 를 import하는 파일은 엔진이 아닌 슬라이스의 화면 파일과 `src/routes/` 의 `.svelte` 뿐)
- Create: `tests/fixtures/content/themes/{escape-ancestor,escape-sibling,escape-is,escape-has,hub-token,inherit-alias,cycle,at-import,scene-var,font-alias,keyframes-alias}/theme.css`, 글꼴 파일을 싣는 `tests/fixtures/content/themes/with-font/`(PR C에서 걸리는 열하나는 `tests/fixtures/themes-rejected/<이름>/theme.css` 에 두었다. `tests/fixtures/content/` 는 `.hub/check` 가 통과해야 하는 시험용 내용이라(`skills.test.ts`) 걸리는 테마를 둘 수 없다. 시험이 내용 복사본의 `themes/` 에 넣어 쓴다)
- Modify: `tests/fixtures/content/themes/plain/theme.css`(`:root` 대신 `.ph-theme[data-theme="plain"]` 와 `THEME_CONTRACT` 이름 전부), `tests/integration/{build-generation.test.ts,build-snapshot.test.ts,watch.test.ts,builder-process.test.ts}`(`:root` 로 테마를 쓰는 시험. 걸린 테마는 세대 목록에서 빠지므로 `rg -n ":root" tests/` 로 모두 찾아 새 도움 함수로 바꾼다), `tests/helpers/e2e-server.ts`(`sharedServerEnv` 에 `HUB_TEST_PAGES: '1'`)
- Create: `tests/helpers/theme.ts`(`themeCss(id: string, extra?: string): string`. `THEME_CONTRACT` 이름을 모두 정의하고 뿌리에 `font-family`·`font-size`·`color` 를 둔 `.ph-theme[data-theme="<id>"]` 꼴을 만든다. PR C에서는 `themeCss(id, extra = '', omit = [])` 로 빼 둘 이름을 받고, 선택자를 만드는 `themeRoot(id)` 와 빌드에 넘기는 계약 `HUB_THEME_CONTRACT` 도 내보낸다)
- Test: `tests/integration/{theme-check.test.ts,player-no-hub-stack.test.ts,design-lint.test.ts}`, `tests/e2e/{embed-input.spec.ts,theme-scope.spec.ts,shadcn-smoke.spec.ts}`, `tests/integration/package-policy.test.ts`(넓힘)

**Interfaces:**
- Consumes: 작업 2의 `THEME_CONTRACT`. `stage-build` 는 `scene-kit` 을 import할 수 없으므로 `src/apps/builder/main.ts` 가 이름 목록(문자열 배열)을 빌더에 넘긴다(Modify: `src/apps/builder/main.ts`). 내용 검사는 빌더 프로세스를 거치지 않고 `contentCheckMain` 에서 `buildGeneration` 을 바로 부르므로, `src/apps/cli/content-check.ts` 도 같은 목록을 `contentCheckMain` 에 넘긴다(Modify: `src/apps/cli/content-check.ts`, `src/slices/stage-build/content-check.server.ts`). `buildGeneration` 은 이 목록을 꼭 받는 인자로 두어, 목록 없이 부르는 길이 타입 검사에 걸리게 한다. 부르는 곳은 `rg -n "buildGeneration\(" src tests` 로 모두 찾아 같은 목록을 넘기고, 기존 인자(`log`, 시험만 주는 `afterHash`)의 자리도 새 시그니처에 맞춘다. `tests/integration/build-snapshot.test.ts` 가 자식 Node 에 `-e` 로 보내는 문자열 안의 호출은 타입 검사가 보지 않으므로 따로 찾아 고친다.
- Produces: 세대 목록 `themes[<id>] = { css: string; fonts: string[] }`, 빌드 결과의 `themeErrors: { theme: string; rule: string; message: string }[]`.
- Produces: 허브 → 플레이어 메시지 넓힘. `{ type: 'deck', seq, deck: DeckJson, sceneMetas: SceneMetaListJson, scenes: { [id]: { js, css } }, themes: { [id]: { css, fonts } }, at: number }`(`sceneMetas` 는 `expandDeck` 이 받는다), `{ type: 'key', code: string, shiftKey: boolean }`, `{ type: 'theme', theme: string }`(테마 범위 시험용). 플레이어 → 허브: 1단계의 `mounted`·`failed` 에 `{ type: 'stop', seq, at: number }` 를 더한다.
- Produces: `HubProviders.svelte`(mode-watcher 설정과 `svelte-sonner` 의 `Toaster`). 8b의 레이아웃이 같은 것을 쓴다.
- Produces: 덮개의 꼴. 허브 화면이 iframe 위에 투명한 덮개를 두고 `keydown`·포인터·`drop` 을 받아 필요한 것만 위 메시지로 넘긴다. '상호작용 모드'에서만 덮개를 걷는다.

- [x] **Step 1: 실패하는 시험을 쓴다**

```ts
// tests/integration/theme-check.test.ts — 허브 화면 계획 4.2절
it('기본 테마와 fixtures 의 plain 은 통과한다', …)
it.each(['escape-ancestor', 'escape-sibling', 'escape-is', 'escape-has'])('%s 는 선택자 규칙에 걸린다', …)
it.each(['hub-token', 'inherit-alias', 'cycle'])('%s 는 테마 뿌리 밖 값을 끌어온다', …)   // 무대 안 요소에서 허브 토큰을 부르는 테마 포함
it('뿌리에 font-family·font-size·color 가 없으면 걸린다', …)
it('THEME_CONTRACT 의 이름이 하나라도 빠지면 걸린다', …)
it('내용 검사(contentCheckMain)의 빌드도 THEME_CONTRACT 의 이름이 빠진 내용 테마를 거절한다', …)   // 내용 검사는 빌더 프로세스를 거치지 않고 세대를 빌드한다
it('@font-face·@keyframes 이름에 테마 id 가 없으면 걸린다', …)
it('허용하지 않는 at 규칙(at-import)과 --scene-* 선언(scene-var)은 걸린다', …)
it('font·animation 줄임 속성과 사용자 정의 속성 값은 var() 를 풀어서 본다(font-alias, keyframes-alias)', …)
it('걸린 테마는 세대 목록에서 빠지고 themeErrors 에 실린다. 세대는 만들어진다', …)
// tests/integration/player-no-hub-stack.test.ts — 허브 화면 계획 3.5절
it('세대의 플레이어 문서가 싣는 CSS·JS 에 --tw- 와 hub-ui 코드가 없다', …)
// tests/integration/design-lint.test.ts — 허브 화면 계획 10절 '디자인 규칙 린트'
it('토큰 파일 밖의 색 리터럴과 px 글자 크기, 둥근 모서리와 한쪽 강조선을 함께 건 요소, 링크·단추 글 옆 화살표, --scene-* 선언을 위반 예시에서 잡는다', …)
it('부품 파일이 400줄을 넘으면 경고한다', …)
// iframe 을 다시 띄울지 가르는 함수(두 세대 목록의 플레이어 파일을 견준다)의 단위 시험
it('플레이어 파일 이름이 같으면 다시 띄우지 않고, 하나라도 다르면 다시 띄운다', …)
// tests/integration/package-policy.test.ts 에 더한다
it('허브 토큰 두 파일만 값을 가진다', …)
it('0.x 판 의존성(cn 등)은 범위 기호 없이 정확한 판이다', …)
// tests/e2e/embed-input.spec.ts — Chrome·WebKit, /test-pages/embed
test('무대를 누른 뒤 허브 단축키가 듣는다', …)
test('무대 위를 지나는 끌기가 끊기지 않는다', …)
test('메뉴를 연 채 무대를 누르면 메뉴가 닫힌다', …)
test('무대에 떨어뜨린 파일로 플레이어 문서가 바뀌지 않는다', …)
test('허브를 밝게·어둡게로 바꿔도 넣은 플레이어의 화면이 같다', …)
test('옮겨 붙은 대화창에 허브 스타일과 어두운 모드가 걸린다(OS 설정과 반대로 고른 경우 포함)', …)
test('한글 입력 상태의 방향키가 플레이어에 한 번만 간다', …)
test('플레이어 파일이 바뀐 세대가 오면 iframe 을 다시 띄운다', …)   // 감시는 플레이어 파일을 보지 않고 세대 id 는 커밋하지 않은 플레이어 변경을 담지 않는다. /events 와 /g/ 응답을 page.route 로 바꿔 플레이어 파일 이름이 다른 세대를 흉내 낸다
// tests/e2e/theme-scope.spec.ts — 허브 화면 계획 4.2절. fixtures 테마(with-font 등)를 쓰므로 css-motion.spec.ts 처럼 시험용 내용의 복사본으로 제 허브를 띄운다
test('두 테마를 함께 실은 플레이어에서 덱의 테마를 바꿔도 THEME_CONTRACT 변수의 계산 값이 그 테마의 것이다', …)
test('문서 뿌리의 허브 토큰을 눈에 띄는 값으로 바꿔도 무대 요소의 계산 값이 그대로다', …)
test('검사에 걸렸거나 세대에 없는 테마를 고른 덱은 default 로 그리고 theme-unavailable 을 알린다', …)
test('글꼴 파일이 오지 않거나 늦게 와도 준비됨이 시간 한도 안에 끝난다', …)   // 실제 15초는 기다리지 않는다. 한도는 부트 값으로 줄이거나 page.clock 으로 당긴다
test('글꼴 파일이 오지 않으면 그 테마의 다음 글꼴 가족으로 그리고 font-unavailable 을 알린다', …)
test('with-font 테마의 글꼴이 실제로 받아져 무대 글자에 걸린다', …)   // document.fonts 와 계산된 font-family
// tests/e2e/shadcn-smoke.spec.ts — 커밋한 부품 소스로
test('dialog 를 열면 허브 스타일과 animate-in·animate-out 이 걸린다', …)
```

- [x] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm check && pnpm build && pnpm test:integration theme-check`
Expected: FAIL

- [x] **Step 3: 허브 스택을 들인다**

허브 화면 계획 8절의 '`init` 이 하는 일을 손으로 한다'를 그대로 한다. 부품은 `pnpm dlx shadcn-svelte@<판> add <부품…> --yes --overwrite` 로 들이고, PR에 CLI 판, 받은 날짜, 스타일 프리셋(기본)을 적는다. 허브 토큰 두 파일은 shadcn-svelte 기본 프리셋의 중립 값으로 시작한다. 허브 CSS는 허브 화면 계획 3.2절의 꼴이다.

- [x] **Step 4: 테마를 짓는다**

기본 테마 `src/themes/default/theme.css` 는 `.ph-theme[data-theme="default"]` 에 `THEME_CONTRACT` 의 이름을 모두 정의하고 글꼴을 싣는다. 글꼴 파일은 공개 라이선스(OFL)의 것만 쓰고 라이선스 파일을 함께 둔다. `pnpm themes:tokens` 가 `tokens.ts` 를 만든다. 테마 정적 검사는 `postcss` 로 중첩을 펼친 뒤 선택자를 하나씩 푼다. 플레이어 문서는 `tokens.css` 를 싣고, 무대 뿌리 아래에 `.ph-theme` 를 하나 두며, `stage` 가 덱의 테마 CSS와 글꼴을 걸고 `data-theme` 을 단다.

- [x] **Step 5: 플레이어를 넣고 시험용 페이지를 짓는다**

`/test-pages/embed` 는 `HubProviders`, 메뉴 하나, 대화창 하나, 덮개를 얹은 iframe(세대의 플레이어)을 띄운다. 플레이어는 `embed` 모드에서 `deck`·`key`·`theme` 메시지를 받는다. 이 단계의 `deck` 메시지는 정지 자리 하나를 그리는 데까지만 쓰고, 재생은 작업 4b가 붙인다.

- [x] **Step 6: 아키텍처 규칙과 린트를 더한다**

`hub-ui` 의 import 규칙 둘을 `rules.ts` 에 더하고 위반 예시를 둔다. 디자인 규칙 린트는 `lint/` 의 리포 안 규칙으로 짓는다. 글 없이 화살표만 있는 조작부는 그 줄의 주석에 까닭을 적으면 통과한다.

- [x] **Step 7: 통과하는지 본다**

Run: `pnpm check && pnpm lint && pnpm test:unit && pnpm build && pnpm test:integration && pnpm test:e2e --project=chrome --project=webkit --grep-invert @observe`
Expected: PASS

- [x] **Step 8: 커밋한다**

```bash
git add -A && git commit -m "feat: 허브 UI 스택과 테마 뿌리를 들이고 플레이어를 iframe 과 덮개로 넣는다"
```

---

### 작업 4a: 무대(`stage`)

> **PR B에서 넘긴 것.** `expandDeck` 은 장면 메타 목록의 꼴이 틀리면 던지고, 덱이 거절이면 메타를 읽지 않는다. 덱 판정과 무관하게 먼저 던지게 할지, 발표 화면이 죽지 않게 어디서 받을지 여기서 정한다. 편 결과의 `props`·`params` 는 받은 덱의 객체를 그대로 가리킨다. 엔진이 그 값을 고치지 않는다는 것을 시험으로 묶는다. 편 결과에는 구간의 `sceneVersion` 이 그대로 실리지만, 장면보다 새 판인지 견준 결과는 없다. `stage` 가 장면 모듈의 판과 견준다. 이어 가기의 짝은 씨앗을 보지 않는다(설계 6.4절의 조건대로다. 6.3절은 씨앗이 같다는 것을 전제로 둔다). 씨앗이 다른 짝을 어떻게 그릴지 여기서 정한다. `stage/player.client.ts` 의 계산된 import 한 개는 아키텍처 검사가 값을 보지 못하므로 그 파일을 고칠 때 다시 본다.

> **PR C에서 넘긴 것.** 작업 8a의 `deck` 길은 받은 `at` 의 정지 자리 하나를 기준 화면으로 다시 올리는 가장 단순한 길이다. 플레이어 배선이 `timeline` 의 `expandDeck` 을 포트로 넘기고 `stage/deck.decide.ts` 가 그 자리를 고른다. 이 작업이 구간과 전환을 붙이며 이 길을 다시 쓸 수 있다. 지금 「준비됨」은 `deck`·`key`·`theme` 의 답 `stop` 이고 `ready()` 창구는 아직 없다. 알림 `theme-unavailable`·`font-unavailable` 과 답 `deck-rejected`·`stop-failed` 의 꼴은 `ready()` 에 넣으며 바꿀 수 있다(정본은 `stage/message.wire.ts`, 허브 쪽 꼴은 `tests/contract/player-messages.test.ts` 가 맞춘다). `key` 는 다음·이전·처음·끝 정지 자리로 건너뛰기만 하고, 재생은 작업 4b가 붙인다. `key`·`theme` 마다 테마 판정과 글꼴 확인을 다시 한다. 없는 테마면 키마다 `theme-unavailable` 이 가고, 받지 못한 글꼴은 키마다 `font-unavailable` 에 든다. 받지 못한 것으로 판정이 난 글꼴(받기가 실패한 것과 한도에 걸린 것)은 그 스타일이 걸려 있는 동안 다시 판정하지 않고 바로 받지 못한 글꼴로 센다. 한 덱의 연속 `key`·`theme` 은 같은 `seq` 를 쓰므로, 허브는 알림을 보낸 동작과 짝짓지 못한다. 답(이 작업에서): 플레이어는 판정이 난 때에 알림을 따로 보내지 않고, 끝 답(`stop`·`stop-failed`)을 보낼 때마다 그 답 바로 앞에 그때 유효한 알림을 모두 보낸다. 덱을 내리는 실패의 답(`deck-rejected`)에는 붙이지 않는다. 그래서 알림은 늘 바로 뒤의 끝 답의 것이다(`architecture.md` 「플레이어의 답과 차례」). 허브는 무엇을 보냈는지로 알림을 읽지 않는다. 끝 답과 끝 답 사이에 받은 알림을 모았다가 끝 답(`stop`·`stop-failed`·`deck-rejected`)이 올 때 화면의 알림을 그 모음으로 바꾸고(빈 모음이면 비운다), 같은 알림은 겹쳐 담지 않으며, 모으던 것은 새 `deck` 을 보낼 때와 덱을 걷을 때 버린다(`scene-catalog/embed-player.svelte.ts`, `architecture.md` 「답과 부품의 자리」). `stage/canvas.values.ts` 가 덱·테마 값까지 맡아 354줄이 되었다. 나눌지 이 작업에서 본다. 기준 화면의 입력은 phase `active`(멈춰 선 다 들어온 상태. `entering`·`leaving` 은 전환의 몫)와 mode `edit`(허브에 넣은 플레이어. 1단계 장면 목록의 `load` 와 같다)로 골랐다. 같은 구간 안에서 옮겨도 장면을 늘 다시 mount 한다. WebKit은 스크립트로 만든 `FontFace` 의 `unicodeRange` 를 소문자로, CSS가 만든 것은 대문자로 적는다. `stage/theme.client.ts` 의 짝짓기가 대문자로 맞춘다(`stage/theme.test.ts` 가 막는다).

**Files:**
- Create: `src/slices/stage/{segment.model.ts,deck-player.client.ts,animations.client.ts,ready.client.ts,webgl.client.ts,migrate.client.ts,scene-version.decide.ts,ports.ts}` 와 `*.test.ts`
  - 구현에서 더한 파일: `segment.decide.ts`(구간 셋과 phase와 보일지), `frame.wire.ts`(재생이 낸 프레임과 진행도 읽기), `place.client.ts`(`load` 길과 덱 길이 함께 쓰는 장면 놓기·거두기와 준비됨의 결과 글), `effects.client.ts`(시계·타이머·프레임·문서 가시성·글꼴 준비의 묶음 `StageEffects`), `ready.model.ts`·`ready.wire.ts`(준비됨의 결과와 그 사건 JSON), `scene-input.values.ts`·`deck.values.ts`(`canvas.values.ts` 에서 장면 입력 값과 덱·테마 값을 떼어 냈다). 무대의 시험은 `deck-player.test.ts`·`deck-player-key.test.ts`·`deck-player-settle.test.ts`·`deck-player-auto.test.ts`·`deck-player-forward.test.ts`·`deck-player-draws.test.ts`(준비됨이 기다리는 그리기 약속, 첫 그리기의 약속, 느린 약속과 움직임, 실패로 답한 뒤 늦게 실패한 구간)·`deck-player-loads.test.ts`(그리기 전 불러오기의 한도)·`deck-player-motions.test.ts`(구간이 본 `@keyframes` 애니메이션의 기억) 여덟과 함께 쓰는 띄우기 `deck-player-harness.client.ts`, 재생의 가짜 `playback-fake.client.ts` 로 나눴다. 구간 셋의 시험은 `segments.test.ts`, 타이머 한도의 시험은 `effects.test.ts` 다.
- Modify: `src/slices/stage/{player.client.ts,mount.client.ts,fit.decide.ts,canvas.values.ts,index.ts}`, `src/scene-kit/svelte-scene.svelte.ts`(오류를 맞는 장면에 돌린다), `src/scene-kit/svelte-scene.test.ts`
  - 구현에서 더 고친 것: 시험용 페이지의 `?at=`(`src/slices/stage-build/generation.wire.ts` 의 `startStopOf`, `src/slices/stage-build/embed-page.server.ts`, 배선 `src/apps/hub-server/compose.ts` 의 `embedTestPage(deck, at)`, `src/routes/test-pages/embed/+page.server.ts`, `src/slices/scene-catalog/{EmbedPage.svelte,embed.wire.ts}`), 무대 포트의 계약 시험 `tests/contract/stage-ports.test.ts`(새 파일).
- Create: `tests/fixtures/content/scenes/{css-motion,webgl-probe,progress-part}/`, `tests/fixtures/extra-scenes/svelte-transition/`(관찰용이다. 작업 9가 지시자를 막으면 정적 검사가 세대 전체를 거절하므로, 공용 시험용 내용에 두지 않고 그 시험의 복사본에만 넣는다). 구현에서 `tests/fixtures/extra-scenes/css-once/`(1.5초에 한 번 오르고 끝 상태에 머무는 `@keyframes`)도 더했다. `css-motion` 에는 끝없이 도는 것과 30초 호버 전환에 더해, 1.5초에 한 번 들어오고 끝난 뒤 효과를 남기지 않는 `@keyframes`(`data-motion="enter"`)를 둔다.
- Modify: `tests/integration/{scene-scan.test.ts,build-generation.test.ts}`(시험용 내용의 장면 목록 단언에 새 장면 셋), `tests/helpers/content.ts`(`addFixtureScene(root: string, dir: string): Promise<void>`. `tests/fixtures/<dir>` 의 장면 폴더 하나를 복사본의 `scenes/` 에 넣는다)
- Test: `tests/e2e/{css-motion.spec.ts,stage.spec.ts}`, `tests/integration/scene-migrate.test.ts`
- Create: `docs/checks/css-motion.md`
- Modify: `skills/authoring-scenes/SKILL.md`(되감기 불변식과 기준 시각, 움직임의 규칙, 준비됨, `data-progress-part`, `isActive` 대신 `progress`·`phase`)

**Interfaces:**
- Consumes: 작업 3의 `TimelineJson`, 작업 2의 `ease`·장면 메타, 작업 8a의 테마 거는 법.
- Produces(`stage/ports.ts`): `ExpandDeck = (deck: JsonValue, scenes: SceneMetaListJson) => TimelineJson | TimelineRejectedJson`, `MoveProgress = (timeline: TimelineJson, to: number, t: number) => number`, `Ease = (name: string, t: number) => number`, 작업 4b의 `PlaybackInitial`·`PlaybackStep`·`KeyCommand`. 모두 JSON만 오간다.
- Produces: 재생이 무대에 넘기는 한 장면의 꼴 `FrameJson = { move: number; stop: number; t: number; time: number; transition: { from: number; t: number } | null }`. 꼴은 `stage/ports.ts` 가 선언하고, 값은 작업 4b의 `playback` 이 낸다. `stop` 은 가는 정지 자리, `t` 는 그 자리까지의 이동이 시간으로 얼마나 왔는지(0–1, 도착하면 1)이고, `time` 은 장면에 줄 시각(초)이다. 진행도는 무대가 `MoveProgress` 포트로 얻는다. `transition` 은 구간이 바뀌는 이동에서 나가는 구간 번호와 전환의 `t`(이징 전)다.
- Produces: 무대는 지금 구간과 그 앞뒤 구간을 띄우고 그 밖은 내린다. 장면의 `phase` 는 무대가 정한다. 들어오는 구간이 `entering`, 지금 구간이 `active`, 나가는 구간이 `leaving`, 미리 띄운 구간이 `idle` 이다. 구현: `segment.decide.ts` 의 `frameSegments(plan, frame, progress)` 가 지금 구간과 앞뒤 구간, 전환 중이면 나가는 구간을 덱 차례로 돌려준다. 전환이 있는 프레임에서 지금 구간이 `entering` 이고, 전환이 없으면 `active` 다. 보일지(`visibility`)는 `entering`·`active` 만 보인다. 숨긴 구간은 `opacity: 0` 과 `inert` 이고, 띄운 구간마다 제 무대 틀(`.ph-stage > .ph-theme`)을 갖는다. 앞 구간은 마지막 정지 자리의, 뒤 구간은 첫 정지 자리의 기준 화면으로 띄운다.
- Produces: `settle(move: number): Promise<Settled | SettleCancelled | SettleTimedOut>`. 그 이동 번호의 모든 장면 `ready`·`update` 약속, `document.fonts.ready`, 프레임 둘을 기다린다. 더 큰 이동 번호가 오면 `SettleCancelled`, 15초를 넘으면 `SettleTimedOut` 이다. 재생에 돌려줄 때는 `{ settled: number; result: 'ready' | 'cancelled' | 'timeout' }` 사건으로 바꾼다. 구현: `ready.client.ts` 의 `createReadiness(effects: StageEffects): Readiness` 가 `begin(move)`·`settle(move, pending): Promise<SettleResult>`·`close()` 를 준다. 결과는 `Settled`·`SettleCancelled`·`SettleTimedOut`·`SettleFailed`(약속 하나가 거절됐다. 까닭을 싣는다) 넷이고(`ready.model.ts`), 사건은 `{ settled: number; result: 'ready' | 'cancelled' | 'timeout' | 'failed' }`(`ready.wire.ts`)다. 기다리는 약속은 그 이동이 준비됨을 기다리기 시작한 때까지 그 구간들에서 시작해 아직 끝나지 않은 것 모두다(가는 도중의 프레임에서 `update` 가 돌려준 약속도 든다). 그 뒤 머무는 프레임의 `update` 가 돌려준 약속은 기다리지 않는다. `mount` 의 `ready` 에는 올릴 때 한 번만 처리를 건다. 실패로 답한 이동에서 그 뒤 실패한 구간도 거두고(답은 하나다), `stop` 이나 시간 넘김으로 답한 뒤의 늦은 실패는 화면을 두고 콘솔에만 적는다. 약속이 모두 끝난 뒤에 글꼴 준비를 묻는다. 글꼴 준비는 `document.fonts.ready` 와 문서의 글꼴 목록에 남은 받는 중인 `FontFace` 가 다 끝난 때 가운데 먼저 오는 것이다(`effects.client.ts`).
- Produces: 판 비교는 경우별 클래스(`SameVersion`·`OlderVersion`·`NewerVersion`)로 한다. 클래스는 `segment.model.ts` 에 두고(`.decide.ts` 에는 클래스를 선언하지 않는다, `nominal-class` 규칙), 비교 함수만 `scene-version.decide.ts` 에 둔다. 장면 모듈의 `migrate` 를 부르고 JSON을 오가는 일은 `migrate.client.ts` 가 한다. `migrateSegment(module: SceneModule, segment: SegmentPlanJson): { props: JsonValue; sceneVersion: number } | { error: string }`. 구현: 첫 인자는 `{ readonly scene: unknown }`(장면 청크의 `scene` 만 본다)이고, 돌려주는 꼴은 `MigratedJson | MigrateErrorJson` 이다.
- 구현에서 더한 것: 구간을 내릴 때 장면의 `destroy()` 전에 그 구간의 `<canvas>` 를 모으고 `destroy()` 뒤에 WebGL 컨텍스트를 놓는다(`place.client.ts` 의 `removePlaced`·`discardFrame`, `webgl.client.ts`). 2D 를 먼저 물어 2D·빈 캔버스에 WebGL 컨텍스트를 만들지 않는다. 배율 맞추기(`fit.decide.ts` 의 `fitCanvas`)는 창의 기기 픽셀 비율을 받아 여백이 남는 축의 자리를 기기 픽셀 격자에 놓고, 잘리는 축은 그대로 둔다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// src/slices/stage/ready.test.ts(jsdom)
it('settle 은 장면들의 약속과 fonts.ready 를 모두 기다린다', …)
it('더 큰 이동 번호가 오면 앞 settle 은 cancelled 로 끝나고 화면을 바꾸지 않는다', …)
it('15초를 넘으면 timeout', …)
it('문서가 숨어 있으면 프레임을 기다리지 않는다', …)
it('프레임을 기다리는 사이에 문서가 숨어도 settle 이 끝난다', …)
// src/slices/stage/migrate.test.ts
it('sceneVersion 이 낮으면 migrate 로 옮기고, migrate 가 없거나 던지면 error', …)
// tests/integration/scene-migrate.test.ts
it('sceneVersion 이 낮은 구간을 migrateSegment 로 옮겨 replaceSegmentProps·formatDeck 으로 쓰면 새 sceneVersion 과 옮긴 props 가 된다', …)
// src/scene-kit/svelte-scene.test.ts — 미룬 항목 59, 63, 103
it('B 의 잘못된 useHold 는 A 의 update 가 아니라 B 의 오류로 알린다', …)
it('A 의 update 약속이 B 보다 늦게 끝나는 경우를 실제로 만든다', …)   // 지금의 시험은 늘 통과한다. B 가 끝난 때 A 가 아직 끝나지 않았음을 단언한다(시험 감사)
it('mount 도중 던지면 그때까지 만든 효과도 걷는다', …)
// src/slices/stage/segments.test.ts
it('지금 구간이 바뀌면 앞·지금·다음만 남기고 나머지를 destroy 한다', …)
it('phase 는 들어오는 구간 entering, 지금 active, 나가는 구간 leaving, 미리 띄운 구간 idle 이다', …)
it('FrameJson 의 stop·t 로 MoveProgress 포트를 불러 진행도를 얻는다', …)
it('없는 장면의 구간은 장면 id 를 적은 상자로 그린다', …)
// tests/e2e/css-motion.spec.ts — Chrome·WebKit, 설계 17절. 공유 서버는 예제 내용을 쓰므로 fixtures 장면이 없다.
// 감시 시험처럼 시험용 내용의 복사본으로 제 허브를 띄우고(startHub({ content, env: { HUB_TEST_PAGES: '1' } })),
// 시험용 페이지(작업 8a)에 그 장면으로 지은 덱을 실어 덱 메시지의 at 으로 자리를 옮긴다
test('@keyframes 를 쓴 장면을 기준 시각으로 건너뛴 화면이 경로와 무관하게 같다', …)
test('호버 transition 이 걸린 채 건너뛰면 끝 상태로 넘긴 화면이다', …)   // 시험용 장면의 전환을 30초로 두고, 건너뛰기 전에 getAnimations() 에 도는 전환이 있음을 단언한다. 짧으면 finish() 를 거치지 않고 통과한다
test('덱 메시지의 at 으로 건너뛴 기준 화면은 애니메이션이 멈춰 있다', …)   // 시간을 두고 두 장을 견주지 않는다. playState 가 paused 이고 currentTime 이 기준 시각 값이다. 다시 흐르는 쪽은 키 입력이 생기는 작업 4b 가 본다
test('끝을 넘는 자리에 멈춰 세워 목록에서 빠진 유한 애니메이션도, 같은 구간의 앞 자리로 건너뛰면 그 자리를 바로 연 화면과 같다', …)
test('앞으로 가는 동안 끝난 유한 애니메이션도, 같은 구간의 앞 자리로 건너뛰면 그 자리를 바로 연 화면과 같다', …)
test('svelte-transition 장면의 transition:fade 가 getAnimations 에 잡히는지 기록한다', { tag: '@observe' }, …)   // 결과로 정한다. 이 시험만 복사본에 extra-scenes/svelte-transition 을 넣는다
// tests/e2e/stage.spec.ts — css-motion.spec.ts 처럼 제 허브를 띄운다
test('기기 픽셀 비율 1·2·3 에서 무대가 창 안에 들고 창이 스크롤되지 않으며, 캔버스의 비를 지키고 창 안에 든 왼쪽·위 가장자리가 기기 픽셀 격자에 놓인다', …)          // 1px 이하 자름(SNAP_PX)을 넘침으로 치지 않는다
test('webgl-probe 의 두 구간을 스무 번 옮기며 마흔 번 올렸다 내려도 WebGL 컨텍스트 경고가 Chrome 에는 없고 WebKit 에는 정해진 짝으로만 있다', …)
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm test:unit stage scene-kit`
Expected: FAIL

- [ ] **Step 3: 짓는다**

움직임 제어는 `animations.client.ts` 다. 기준 화면으로 갈 때 무대 뿌리 안 요소의 `CSSAnimation` 은 `pause()` 한 뒤 `currentTime` 을 기준 시각에 맞추고, `CSSTransition` 은 `finish()` 한다. 기준 화면은 어느 모드에서든 멈춘 채 두고(「계획에서 정한 것」의 '건너뛴 뒤의 시각'), 그 자리에서 앞으로 재생을 시작할 때 `play()` 로 다시 흐르게 한다. 앞으로 재생하는 동안에는 건드리지 않는다. 구현: 멈추는 쪽(`holdMotions`)은 그 구간의 가장 새 그리기가 끝난 때 그 입력의 시각에 멈추고, 장면이 스스로 멈춰 둔 애니메이션의 시각도 그 시각에 맞춘다. 흐르게 하는 쪽(`resumeMotions`)은 앞으로 가는 이동이 시작한 그리기 약속 가운데 어느 것이든 처음 끝난 때, 엔진이 멈춘 것만 가장 새 프레임의 시각에 맞춘 뒤 흐르게 한다(이동마다 한 번). 끝난 뒤 효과를 남기지 않는 유한 애니메이션은 끝나면 `getAnimations` 의 목록에서 빠지므로, 무대가 구간마다 본 `CSSAnimation` 을 기억해(`noteMotions`. 올릴 때와 `update` 할 때마다 목록을 읽어 더한다) 목록의 것과 함께 다룬다. 취소된 것(`idle`)은 건드리지 않고 기억에서 지우며, 구간을 내리면 기억을 버린다. 구간을 내릴 때 `webgl.client.ts` 가 그 구간의 캔버스마다 `WEBGL_lose_context` 로 컨텍스트를 놓는다. 배율 맞추기는 `devicePixelRatio` 를 반영해 논리 캔버스를 화면에 맞춘다.

- [ ] **Step 4: CSS 애니메이션 관문을 판정한다**

두 엔진에서 `css-motion.spec.ts` 가 통과하면 `docs/checks/css-motion.md` 에 엔진별 결과를 적는다. Svelte 지시자는 관문에서 빠지는 관찰 시험이므로 따로 돌린다: `pnpm test:e2e --project=chrome --project=webkit --grep @observe css-motion`(관찰 시험은 `css-motion.spec.ts` 안에 `{ tag: '@observe' }` 로 둔다). 통과하지 못하면 여기서 멈추고 소유자에게 알린다. 대안(`animation-play-state: paused` 와 음수 `animation-delay` 만 허용)은 설계를 바꾸는 일이라 결정 기록이 필요하다. Svelte 지시자의 결과도 같은 파일에 적고, 다룰 수 있으면 `domain.md` 「움직임과 시계」의 '아직 정하지 않은 것'을 고친다. 다룰 수 없으면 작업 9의 금지 목록에 넣는다.

판정: 관문은 Chrome과 WebKit에서 통과했다(`docs/checks/css-motion.md`). Svelte 지시자의 움직임은 두 엔진 모두 `getAnimations()` 에 잡히지만 `CSSAnimation`·`CSSTransition` 이 아닌 `Animation` 이라 엔진이 다루지 못한다. 그래서 장면에서 쓰지 않는 것으로 정해 `domain.md` 「움직임과 시계」의 '아직 정하지 않은 것'을 「Svelte 지시자」로 고쳤고, 작업 9의 금지 목록에 넣었다.

- [ ] **Step 5: 통과하는지 본다**

Run: `pnpm check && pnpm test:unit && pnpm build && pnpm test:e2e --project=chrome --project=webkit --grep-invert @observe css-motion stage`
Expected: PASS

- [ ] **Step 6: 커밋한다**

```bash
git add -A && git commit -m "feat: 무대가 구간 셋을 띄우고 준비됨과 CSS 움직임을 다룬다"
```

---

### 작업 4b: 재생(`playback`)

> **PR B에서 넘긴 것.** 자르기와 `enter` 가 없는 구간의 이동 시간은 0ms 이고 멈춤점의 `dur: 0` 도 받는다. 이동 시간이 0이면 경과 시간을 나누지 않고 `t = 1` 로 본다(0/0 을 `moveProgress`·`ease` 에 넘기면 던진다). 이 규칙의 시험을 둔다. `t` 가 NaN 이면 `timeline` 의 `ease` 는 던지고 `scene-kit` 의 `ease` 는 NaN 을 돌려준다(무한대는 두 쪽 모두 0 과 1 로 자른다). 모르는 이징 이름은 `timeline` 이 `ease-in-out` 으로 셈하고 `scene-kit` 은 던진다. 두 쪽을 맞출지 여기서 정한다.

**Files:**
- Create: `src/slices/playback/{millis.values.ts,state.model.ts,step.decide.ts,keys.decide.ts,step.wire.ts,index.ts}` 와 `*.test.ts`. 구현에서 키의 값(`KeyCode`·`PressedKey`·`RepeatedKey`)을 `keys.values.ts` 로 떼었다.
- Create: `src/slices/stage/{input.client.ts,deck-player.test.ts}`; Modify: `src/slices/stage/deck-player.client.ts`, `src/apps/player/main.ts`. 구현: `deck-player.test.ts` 는 작업 8a에 이미 있었고, 무대의 시험은 작업 4a에서 적은 여덟 파일과 `deck-player-harness.client.ts` 로 나눴다.
- Modify: `tests/e2e/css-motion.spec.ts`(작업 4a의 제 허브와 시험용 페이지를 쓴다). 구현에서 `tests/e2e/stage.spec.ts`(끝까지 다음 키로 가며 정지 자리마다 `stop` 이 차례대로 오는지, 구간을 넘는 다음 키)도 고쳤다.
- 구현에서 더한 것: 계약 시험 `tests/contract/playback.test.ts`(새 파일. 재생과 무대의 프레임 꼴, `timeline` 이 편 덱을 재생이 끝까지 도는지, 무대가 받는 키를 재생이 모두 사건으로 읽는지, 자동 넘김 대기)와 `tests/contract/easing.test.ts`(두 `ease` 가 모르는 이름과 NaN 을 다르게 다루는 지금의 차이와 무한대 자르기를 고정한다), `tests/contract/player-messages.test.ts`(허브가 보내는 `key` 를 무대가 건너뛰기 종류가 아니라 받은 `code` 를 그대로 실은 키 누름으로 읽는지 본다. 무슨 사건인지는 재생의 `keyCommand` 가 정한다), `tests/contract/playback-fake.test.ts`(무대 시험이 쓰는 재생의 가짜 `stage/playback-fake.client.ts` 와 실제 재생에 같은 사건 열을 넣어 낸 효과를 견준다. 같은 구간 안의 다음은 출발 자리의 시각이나 흐르던 시각을 잇고, 구간을 넘을 때만 도착 자리의 기준 시각에서 출발한다).

**Interfaces:**
- Consumes: 작업 3의 `TimelineJson`(정지 자리의 `segment`·`at`·`dur`·`autoAfter` 를 읽는다. 다음 자리의 `segment` 가 지금과 다르면 그 이동이 전환이고, `FrameJson.transition.from` 은 지금 자리의 `segment` 다. 진행도 보간은 무대가 `timeline` 에 맡긴다), 작업 4a의 `FrameJson` 꼴과 `settle` 사건.
- Produces(`index.ts`):
  - `initialPlayback(timeline: TimelineJson, at: number, now: number): PlaybackJson`.
  - `stepPlayback(state: PlaybackJson, event: PlaybackEventJson): { state: PlaybackJson; effects: PlaybackEffectJson[] }`.
  - `PlaybackEventJson`: `{ next: true }`, `{ prev: true }`, `{ first: true }`, `{ last: true }`, `{ seek: number }`, `{ tick: number }`(지금 시각 ms), `{ settled: number; result: 'ready' | 'cancelled' | 'timeout' }`, `{ autoDue: number }`.
  - `PlaybackEffectJson`: `{ frame: FrameJson }`, `{ settle: number }`, `{ autoAfter: { move: number; ms: number } }`, `{ arrived: number }`(정지 자리 번호).
  - `keyCommand(key: { code: string; repeat: boolean }): PlaybackEventJson | null`. `ArrowRight`·`ArrowDown`·`Space`·`PageDown` 은 다음, `ArrowLeft`·`ArrowUp`·`PageUp` 은 이전, `Home`·`End` 는 처음·끝(설계 6.5절). `repeat` 이면 `null`.
  - 구현에서 달라진 것: `initialPlayback`·`stepPlayback` 은 상태와 펴 놓은 덱을 넓은 JSON(`JsonValue`)으로 받아 스스로 읽는다(무대는 상태를 뜻 모르는 JSON 으로 들고 있다가 그대로 돌려준다). 처음 상태는 효과를 내지 않고, 무대가 곧 `{ seek: at }` 을 넣어 첫 프레임을 얻는다. `settled` 의 `result` 에 `'failed'` 를 더했고, `arrived` 는 `result` 가 `'ready'` 일 때만 난다. 끝에서 다음, 처음에서 이전은 상태를 바꾸지 않고 효과도 없다. 마지막 정지 자리로 가는 이동 도중의 다음은 그 이동을 끝낸다. 전환 정보(`transition`)는 이동 도중(`t` < 1)의 프레임에만 실린다. 모르는 `code` 는 `null` 이다. 무대의 포트 꼴(`PlaybackInitial`·`PlaybackStep`·`KeyCommand`)은 `stage/ports.ts` 에 있다.
- 배선: `src/apps/player/main.ts` 가 `startPlayer(document.body, window, { expandDeck, moveProgress, ease, initialPlayback, stepPlayback, keyCommand, media: hubMediaResolver() })` 를 부른다. 효과를 실제로 하는 일(타이머, 프레임, `settle`)은 `stage` 의 `deck-player.client.ts` 다. 구현: `ease` 는 넘기지만 전환을 그리지 않아 무대가 아직 부르지 않는다(작업 5). 틱은 앞으로 가는 동안과 그렇게 닿아 머무는 동안, 보이는 문서에서만 프레임마다 넣는다. 재생이 던지거나 맞지 않는 프레임·도착을 내면 무대는 덱을 내리고 그 까닭으로 `deck-rejected` 를 보낸다(알림은 붙이지 않는다). 정지 자리가 하나도 없는 덱은 「이 덱에는 정지 자리가 하나도 없다」로 거절한다. 무대의 타이머(`effects.client.ts` 의 `after`)는 브라우저 타이머의 한도(2,147,483,647ms)를 넘는 대기를 그 한도로 낮춰 건다. 덱의 자동 넘김이 그보다 큰 ms 를 받을 수 있기 때문이다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// src/slices/playback/step.test.ts
it('다음은 그 멈춤점의 dur 동안 t 를 0에서 1로 올리고, 마지막 멈춤점이면 다음 구간의 전환을 시작한다', …)
it('이동 도중의 다음은 지금 이동을 목표 진행도로 끝내고 곧바로 다음 이동을 시작한다', …)
it('이전은 이동 도중이어도 앞 정지 자리의 기준 화면으로 바로 간다. 역재생하지 않는다', …)
it('Home·End·seek 은 기준 화면으로 바로 가고 이동 번호를 올린다', …)
it('앞으로 재생하는 동안 time 은 도착 화면의 기준 시각에서 실제 경과만큼 흐른다', …)
it('이전·Home·End·seek 으로 선 자리의 time 은 기준 시각에 머물고, 그 자리에서 다음을 누르면 기준 시각에서 흐르기 시작한다', …)
it('낱장에서 머문 시간은 뒷부분으로 넘어가지 않는다', …)
it('auto 멈춤점은 도착 뒤 대기 시간이 지나면 다음으로 가고, 그 사이 다음을 누르면 바로 간다', …)
it('지난 이동 번호의 settled 는 아무것도 바꾸지 않는다', …)
it('정지 자리 0개인 덱에서 모든 입력은 효과가 없다', …)
// src/slices/playback/keys.test.ts
it('event.code 로 고르므로 한글 입력 상태의 방향키도 같다', …)
it('repeat 인 키는 null', …)
// src/slices/stage/deck-player.test.ts — 효과를 실제로 하는 쪽. 작업 4a가 둔 가짜 창과 가짜 타이머(Global Constraints)
it('autoAfter 효과의 대기 시간이 지나면 autoDue 사건이 한 번 온다', …)
it('건너뛰면 걸려 있던 autoAfter 타이머가 풀린다', …)
it('문서가 숨은 사이에는 tick 을 보내지 않고, 다시 보이면 지금 자리의 기준 화면을 그린다', …)
// tests/e2e/css-motion.spec.ts 에 더한다
test('건너뛴 자리에서 다음 키를 보내면 애니메이션이 기준 시각에서 다시 흐른다', …)   // playState 가 running 이 되고 currentTime 이 기준 시각에서 커지는 것을 본다. 기준 시각이 2초인 자리에서 보내, 키를 보낸 때부터 다시 흐를 때까지의 여유가 2초다
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm test:unit playback deck-player`
Expected: FAIL

- [ ] **Step 3: 짓는다**

`step.decide.ts` 는 시계를 읽지 않는다. 지금 시각은 `tick` 사건으로만 들어온다. 클래스는 `AtStop`, `Moving`, `Transitioning`, `WaitingAuto` 처럼 경우마다 따로 `state.model.ts` 에 두고, `step.wire.ts` 가 JSON과 오간다. 구현: 자리의 경우는 `Empty`(정지 자리가 없는 덱), `Held`(건너뛰어 선 자리), `Dwelling`(앞으로 와서 머무는 자리), `Moving`(구간 안의 이동), `Transitioning`(구간을 넘는 이동) 다섯이고, 자동 진행 대기는 따로 된 경우가 아니라 정지 자리(`Stop`)의 `AutoWait`·`NoAutoWait` 이고, 재생은 그것을 `autoAfter` 효과로 낸다.

- [ ] **Step 4: 통과하는지 본다**

Run: `pnpm check && pnpm test:unit playback stage && pnpm build && pnpm test:e2e --project=chrome --project=webkit --grep-invert @observe css-motion`
Expected: PASS

- [ ] **Step 5: 커밋한다**

```bash
git add -A && git commit -m "feat: 입력과 시계를 받아 다음 상태를 정하는 playback 을 더하고 무대에 잇는다"
```

---

### 작업 7: 기본 장면 셋, 예제 덱, `/media/`

> **작업 4a·4b에서 넘긴 것.** 예제의 영상 장면은 프레임마다 탐색하지 않게 짓는다. 앞으로 가는 동안과 그렇게 닿아 머무는 동안 `update` 가 화면 프레임마다 오므로, 입력을 받을 때마다 영상의 `currentTime` 을 넣으면 앞 탐색이 끝나기 전에 다음 탐색이 덮어 준비 약속이 끝나지 않고, 그 자리의 준비됨이 15초를 넘겨 `stop-failed` 가 된다. 영상의 시각이 장면 시각과 크게 어긋났을 때만 탐색하고, 넘긴 약속은 다음 입력이 와도 제 일이 끝날 때 끝낸다(`skills/authoring-scenes/SKILL.md` 「준비 신호」).

**Files:**
- Create: `src/scenes/{two-column,pan-board,placeholder}/{scene.ts,Scene.svelte,preview.json}`; Modify: `src/scenes/title/`
- Modify: `examples/content/decks/demo/deck.json`
- Create: `scripts/examples/make-media.sh`, `examples/content/media/meta/…`, `examples/content/media/objects/…`
- Create: `src/slices/media/{media-hash.values.ts,serve.server.ts,index.server.ts}` 와 시험, `src/routes/media/[sha]/+server.ts`; Modify: `src/apps/hub-server/compose.ts`
- Modify: 장면 목록을 고정한 단언을 새 기본 장면까지 넓힌다. `rg -n "'title'" tests/` 로 모두 찾는다. 지금 아는 자리는 `tests/integration/scene-scan.test.ts`(35–38·64·102–109행), `tests/integration/build-snapshot.test.ts`(174행), `tests/integration/build-generation.test.ts`(89·286·293행), `tests/e2e/scene-list.spec.ts`(10행)다
- Test: `tests/integration/media-serve.test.ts`, `tests/e2e/default-scenes.spec.ts`

**Interfaces:**
- Consumes: 작업 2의 칸 선언과 `THEME_CONTRACT`, 작업 8a의 기본 테마.
- Produces: 예제 덱. 구간 넷 — `pan-board` 앞부분(`range [0, 0.6]`, 멈춤점 0.2·0.4·0.6, `part: "a"`), `title`(`enter: morph`), `two-column`, `pan-board` 뒷부분(`range [0.6, 1]`, 멈춤점 0.8·1, `part: "a"`, `enter: continue`). 정지 자리 아홉이다(`domain.md` 「예제 덱」).
- Produces: `GET /media/<sha256>`(「계획에서 정한 것」). `media/index.server.ts` 의 `serveMedia(o: { contentRoot: string; sha: string; range: string | null }): Promise<Response>`.
- Produces: `media/index.server.ts` 의 `readMedia(o: { contentRoot: string; sha: string }): Promise<{ bytes: Uint8Array; type: string } | null>`. 64자 소문자 16진수가 아니거나 매체가 없으면 `null` 이다. 작업 9의 `check:scenes` 가 포트로 받는다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// tests/integration/media-serve.test.ts
it('예제 매체를 바이트와 형식 그대로 낸다', …)
it('Range 요청에 206 과 Content-Range 로 답한다', …)
it('64자 소문자 16진수가 아니면 404, 내용 뿌리 밖으로 풀리는 링크는 404', …)
it('readMedia 는 serveMedia 와 같은 바이트와 형식을 주고, 없는 해시는 null 이다', …)
// tests/e2e/default-scenes.spec.ts — /scenes/ 의 미리보기와 시험용 페이지로
test('기본 장면 넷이 두 캔버스에서 진행도 0·0.5·1 을 넘침 없이 그린다', …)   // 작업 9 의 check:scenes 도 같은 것을 본다
test('two-column 의 제목과 단이 테마의 배치 값 자리에 놓인다', …)            // 계산된 위치를 배치 값과 견준다
test('예제 매체(그림·영상)가 무대에 그려진다', …)
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm build && pnpm test:integration media-serve`
Expected: FAIL

- [ ] **Step 3: 짓는다**

장면 스타일은 Svelte 범위 스타일이고 `THEME_CONTRACT` 의 변수와 제 `--scene-*` 만 쓴다. 낱장 장면(`title`, `two-column`, `placeholder`)은 테마의 배치 값(바깥 여백, 제목 자리, 단 격자)으로 자리를 잡는다. `pan-board` 처럼 이어지는 장면은 맞는 값만 쓴다(설계 13절). 진행도로 정해지는 요소에 `data-progress-part` 를 단다. `pan-board` 는 `continuable: true` 와 앵커를 선언한다. 예제 매체는 `make-media.sh` 가 만들고 메타의 `source` 에 그 스크립트를 적는다.

- [ ] **Step 4: 통과하는지 본다**

Run: `pnpm check && pnpm lint && pnpm test:unit && pnpm build && pnpm test:integration && pnpm test:e2e --project=chrome --project=webkit --grep-invert @observe`
Expected: PASS

- [ ] **Step 5: 커밋한다**

```bash
git add -A && git commit -m "feat: 기본 장면 셋과 아홉 정지 자리 예제 덱, /media/ 를 더한다"
```

---

### 작업 5: 전환

> **PR B에서 넘긴 것.** `sceneMetasOf` 는 부를 때마다 메타를 다시 파싱한다. 배선이 부르는 빈도를 보고 한 번만 읽게 할지 정한다. 장면 메타의 꼴은 `deck-catalog` 의 `ports.ts` 와 `scene-meta.wire.ts` 에 두 번 적혀 있고 타입으로 묶이지 않는다(계약 시험이 대입을 본다).

> **작업 4a·4b에서 넘긴 것.** 씨앗이 다른 이어 가기 짝은 짝이 맞지 않는 것으로 보아 교차로 그린다. `timeline` 의 짝 조건(`pair.decide.ts`)은 씨앗을 보지 않고 그대로 둔다. 지금은 무대도 씨앗을 견주지 않으므로, 이 작업이 `continueFrom` 이 있는 구간에서 원본 구간과 `seed` 를 견주어 다르면 교차로 그린다(`SegmentPlanJson` 에 두 값이 다 있다). 무대가 이미 지은 것은 이렇다. 재생은 구간을 넘는 이동 도중(`t` < 1)의 프레임에만 `transition: { from, t }`(나가는 구간 번호와 이징 전의 `t`)를 싣고, 이동 시간이 0인 이동(자르기)은 전환 프레임 없이 바로 닿는다. 전환 도중의 다음은 재생이 그 전환을 끝내고 다음 이동을 시작한다(`step.decide.ts` 의 `next`). `segment.decide.ts` 의 `frameSegments` 가 프레임마다 지금 구간과 앞뒤 구간, 전환 중이면 나가는 구간을 돌려주고 phase 를 정한다(전환 중 지금 구간 `entering`, 나가는 구간 `leaving`, 미리 띄운 구간 `idle`, 전환이 없으면 지금 구간 `active`). 나가는 구간은 그 구간의 마지막 정지 자리의 진행도와 기준 시각을 입력으로 받는다. 보일지는 `visibility(phase)` 가 정하고(`entering`·`active` 만 보인다), 무대 틀의 `setVisibility` 가 숨긴 구간에 `opacity: 0` 과 `inert` 를 건다. 그래서 지금은 전환의 시간 동안 들어오는 구간만 보인다. 이 작업이 받을 자리는 셋이다. `deck-player.client.ts` 가 구간마다 보일지를 거는 자리에 `transitionLook` 의 불투명도와 쌓는 차례를 건다. 넘겨만 두고 부르지 않는 `Ease` 포트로 전환의 `t` 를 굽힌다. 이어 가기에서 원본 장면을 기준 시각으로 다시 띄우는 일은 구간 셋의 규칙(`frameSegments`)을 넓혀 한다.

**Files:**
- Create: `src/slices/stage/transition.decide.ts` 와 시험; Modify: `src/slices/stage/deck-player.client.ts`
- Test: `tests/e2e/transitions.spec.ts`

**Interfaces:**
- Consumes: `SegmentPlanJson.enter`, `continueFrom`.
- Produces: `transitionLook(enter: Transition, continueFrom: SegmentIndex | NoSource, t: Progress): TransitionLook`. 나가는 구간과 들어오는 구간의 불투명도와 쌓는 차례. 자르기는 `t` 와 무관하게 들어오는 구간만, 페이드는 앞이 0까지 사라진 뒤 뒤가 나타나고, 교차는 둘을 겹쳐 바꾸며, 이어 가기는 기준 시각으로 다시 띄운 원본 장면 위에서 앞 구간이 물러난다. 짝이 안 맞는 이어 가기와 아직 없는 종류(`morph`, `push`, `zoom`, 알 수 없는 종류)는 교차다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// src/slices/stage/transition.test.ts
it('cut 은 t 와 무관하게 들어오는 구간만 보인다', …)
it.each(['fade', 'crossfade', 'continue'])('%s 는 t=0 에서 앞 화면, t=1 에서 뒤 화면이다', …)
it('같은 t 로 다시 가면 같은 모습이다', …)                                    // 되감기
it('짝이 없는 continue, morph, push, zoom, wipe 는 crossfade 로 그린다', …)
// tests/e2e/transitions.spec.ts — 시험용 페이지(작업 8a)에 예제 덱(작업 7)을 싣는다
test('예제 덱의 모핑 자리(5번)는 교차로 그려진다', …)
test('짝이 안 맞는 이어 가기를 둔 덱이 교차로 그려진다', …)
test('전환 도중의 다음은 전환을 끝내고 다음 이동을 시작한다', …)
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm test:unit transition`
Expected: FAIL

- [ ] **Step 3: 짓는다**

전환은 `t` 의 함수다. View Transitions API는 쓰지 않는다.

- [ ] **Step 4: 통과하는지 본다**

Run: `pnpm test:unit stage && pnpm build && pnpm test:e2e --project=chrome --project=webkit --grep-invert @observe transitions`
Expected: PASS

- [ ] **Step 5: 커밋한다**

```bash
git add -A && git commit -m "feat: 자르기·페이드·교차·이어 가기를 t 의 함수로 그린다"
```

---

### 작업 6: 발표 주소와 캡처 창구

> **PR C에서 넘긴 것.** 플레이어가 문서의 부트 값 `<script type="application/json" id="ph-boot">` 를 읽는다. 꼴은 `{ mode: 'embed' | 'present' | 'capture'; fontTimeoutMs?: number }`(`stage/boot.wire.ts`)이고 덱은 싣지 않는다. 부트 값이 없으면 embed 와 글꼴 한도 15초다. 8a에서 행동을 갖는 모드는 embed 하나이고 `present`·`capture` 는 읽어 두기만 한다. 발표 주소의 플레이어 HTML에 서버가 부트 값을 넣는 일이 이 작업의 몫이다. 꼴이 틀린 부트 값(모르는 열쇠 포함)이면 플레이어는 시작하지 않고 까닭을 문서의 콘솔에 남긴다. 기본값으로 가면 present 나 capture 를 뜻한 문서가 embed 로 떠서 결함이 숨기 때문이다. 「계획에서 정한 것」대로 덱도 부트 값으로 받으려면 이 작업이 꼴을 넓힌다(모르는 열쇠는 거절되므로 `boot.wire.ts` 와 그 시험을 함께 고친다). 플레이어는 읽지 못한 테마 스타일을 그 문서에서 그 주소로 다시 걸지 않고(`default` 로 간다), 받지 못한 글꼴(받기가 실패한 것과 한도에 걸린 것)은 그 스타일이 걸려 있는 동안 다시 판정하지 않는다. 한도에 걸린 것은 다음 글꼴 가족으로 굳힌다(`stage/theme.client.ts`). 허브 화면에서는 새 세대가 오면 주소가 바뀌어 다시 시도되지만, 발표 중에 문서를 새로 읽지 않는 발표 화면에서는 일시 실패(잠깐 끊긴 연결로 스타일이나 글꼴을 받지 못한 것)가 발표 내내 남는다. 발표 화면에서 다시 시도할지와 그 때를 이 작업이 정한다.

> **작업 4a·4b에서 넘긴 것.** `ready()` 계약을 정할 때 둘을 다시 정한다. 첫째, 숨겨 미리 띄운 앞뒤 구간의 실패와 시간 넘김을 그 자리의 실패로 칠지다. 지금은 실패로 친다. 지금 구간이 멀쩡히 그려져 있어도 앞뒤 구간 하나가 불러오지 못하거나 준비 약속이 거절되면 그 자리의 답이 `stop-failed` 다(까닭에 그 구간 번호와 장면이 실린다). 둘째, 닿은 프레임의 준비됨이 끝날 때까지 머무는 틱의 `update` 를 미룰지다. 지금은 앞으로 가는 동안과 그렇게 닿아 머무는 동안 `update` 가 프레임마다 간다. 그래서 뒤 `update` 가 앞 `update` 의 약속을 대신하는 장면은 닿은 프레임의 약속이 끝나지 않아 준비됨이 15초를 넘길 수 있다(`architecture.md` 「한계」). 무대는 이것을 막지 않는다. 덱 길에는 그리기 전 불러오기의 한도(장면 청크와 장면 스타일 15초, 테마 스타일 15초)가 있지만 `load` 길에는 없다.

**Files:**
- Create: `src/routes/decks/[id]/present/+server.ts`, `src/slices/stage/capture.client.ts`
- Modify: `src/apps/hub-server/compose.ts`(덱 열기, 발표 문서 내기), `src/slices/stage-build/{serve.server.ts,generation.wire.ts,index.server.ts}`(부트 JSON과 `<base>` 를 넣은 `player.html`)
- Modify: `src/slices/presenter-link/{link.wire.ts,link.test.ts}`(미룬 항목 68), `src/apps/player/main.ts`(발표 화면의 해시를 `presenter-link` 에 잇는다)
- Modify: `src/slices/presenter-link/{opener.client.ts,opener.test.ts}`(해시를 `withoutHash(win.location.href) + stageHash(token, at)` 의 절대 주소로 쓴다. 「계획에서 정한 것」의 '플레이어 문서의 세 모드')
- Modify: `tests/e2e/offline.spec.ts`(다시 이어진 발표자 보기의 자리를 수신 기록으로 본다. 미룬 항목 표의 시험 감사 줄)
- Modify: `skills/authoring-decks/SKILL.md`(발표 주소)
- Create: `tests/e2e/present.spec.ts-snapshots/…`(엔진별 기준 이미지. 만드는 `snapshots.yml` 은 작업 10이 먼저 넣는다)
- Modify: `tests/architecture/rules.ts`(미룬 항목 51: `&&`·`||`·`??`·`{#key}`·`{#snippet}` 도 배선 논리로 세고, 클래스 식은 '클래스 식'으로 적는다) 와 위반 예시
- Modify: `src/apps/player/player.html`(전체화면 바탕색)
- Test: `tests/integration/present-route.test.ts`, `tests/e2e/present.spec.ts`

**Interfaces:**
- Consumes: 작업 1의 `openDeck`, 작업 2의 `sceneMetasOf`, 작업 7의 예제 덱, `presenter-link` 공개 면의 `startStageLink`. 해시의 토큰과 자리를 읽고 쓰는 일은 `presenter-link` 만 한다. `parseHash`·`stageHash` 는 공개 면이 아니고 도메인 클래스를 주고받으므로 배선이 부르지 않는다.
- 배선: `src/apps/player/main.ts` 가 분기 없이 셋을 잇는다. `const player = startPlayer(document.body, window, ports)`, `const link = startStageLink(window, player.linkSource)`, `player.start(link.initialAt, link.remember)`. `player.linkSource` 는 1단계 `StageSource`(`state()`·`onCommand()`) 꼴이다. `stage` 는 `present` 모드에서만 정지 자리에 닿을 때 `remember` 를 부르고, 시작할 때 한 번 불러 해시가 없던 주소에 토큰과 `at=0` 을 단다. `embed`·`capture` 모드는 부르지 않는다. 발표자 보기와 잇는 `publish`·`openPresenter` 는 4단계에 붙인다.
- Produces: `GET /decks/<id>/present` 는 지금 세대의 `player.html` 에 `<base href="/g/<세대>/">` 와 `#ph-boot` 의 `{ mode: 'present', deck: DeckJson, sceneMetas: SceneMetaListJson, generation: string, scenes: { [id]: { js, css } }, themes: { [id]: { css, fonts } } }` 를 넣어 낸다. `capture` 모드의 부트 JSON도 같은 꼴이다. 덱을 열지 못하면 같은 문서에 `{ mode: 'present', errors: DeckIssueJson[] }` 를 넣고, 플레이어가 오류 화면을 그린다. 없는 덱 id나 id 꼴이 아닌 것은 404.
- Produces: 발표 문서는 내용 뿌리와 세대를 인자로 받는 배선 함수 하나로 낸다. `compose.ts` 의 `present(o: { contentRoot: string; generations: GenerationsJson; id: string }): Promise<Response>` 가 `openDeck({ contentRoot, id, scenes: sceneMetasOf(generations) })` 와 `stage-build` 의 `presentDocument(o: { generations: GenerationsJson; opened: OpenDeckJson }): Response` 를 분기 없이 잇는다. 세대가 아직 없을 때(503과 마지막 빌드의 오류를 적은 글)와 덱을 연 결과에 따른 갈림은 `presentDocument` 가 한다. 오류가 `invalid-deck-id`·`deck-not-found` 이면 404, 그 밖의 오류면 오류를 실은 발표 문서다. `OpenDeckJson` 은 JSON 꼴이라 `stage-build` 가 제 `.wire.ts` 로 다시 읽는다. 라이브는 설정의 내용 뿌리와 `generations.current()` 를 넘기고, 작업 11이 같은 함수에 작업 공간의 것을 넘긴다.
- Produces: `window.__deck`(「계획에서 정한 것」).
- Produces: 전체화면. `F` 키(`event.code === 'KeyF'`)와 화면의 전체화면 단추가 `requestFullscreen` 을 부르고, 없으면 `webkitRequestFullscreen` 을 부른다. `:fullscreen`·`::backdrop` 의 바탕은 무대 바깥색(검정)이다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// src/slices/presenter-link/link.test.ts — 1단계 시험을 바꾼다
it('#s=<맞는 토큰> 에 at 이 없거나 틀리면 토큰을 지키고 at 0 이다', …)   // 지금의 link.test.ts:102 는 반대 동작을 굳혀 두었다
// src/slices/presenter-link/opener.test.ts
it('<base> 가 있는 문서에서 remember() 뒤에도 경로가 그대로다', …)   // replaceState 에 넘긴 주소가 문서 주소로 시작한다
// tests/e2e/offline.spec.ts — 1단계 시험을 고친다
test('다시 이어진 발표자 보기가 자리 1을 받았는지 수신 기록으로 본다', …)   // 같은 글을 거르는 기록은 다시 보낸 같은 값을 남기지 않아 빈 기록에서도 every 가 참이다
// tests/integration/present-route.test.ts
it('/decks/demo/present 가 base 와 ph-boot 를 넣은 플레이어 문서를 낸다', …)
it('id 꼴이 아니거나 없는 덱은 404, 읽지 못한 덱은 오류를 실은 문서', …)
it('첫 빌드가 실패해 세대가 없으면 503 과 빌드 오류를 적은 글이다', …)
it('서버 프로세스에 vite 모듈이 없다', …)                                     // 1단계 server-modules 시험을 이 라우트까지 넓힌다
// tests/architecture — wiring-logic 위반 예시에 && · ?? · {#key} · {#snippet} 를 더한다
// tests/e2e/present.spec.ts — Chrome·WebKit
test('키로 1에서 9까지 갔다가 1로 돌아온다', …)
test('해시로 아무 자리나 바로 연다(앞뒤 양쪽으로 멀리)', …)
test('Home·End 가 처음과 끝으로 간다', …)
test('건너뛰기·이전으로 선 화면이 기준 이미지와 같다', …)                     // toHaveScreenshot, 엔진별
test('앞으로 재생해 도착한 화면의 data-progress-part 영역이 기준 화면과 같다', …)
test('4와 7이 같은 화면이다', …)
test('빈 화면·콘솔 오류·캔버스 밖 넘침이 없다', …)
test('정지 자리에 닿을 때마다 해시의 at 이 바뀌고, 다시 읽으면 그 자리로 연다', …)
test('정지 자리를 옮긴 뒤에도 location.pathname 이 /decks/<id>/present 다', …)   // <base> 아래의 해시 쓰기
test('클리커를 누른 채로 두어도 한 칸만 간다', …)
test('한글 입력 상태의 방향키도 한 칸만 간다', …)                        // event.code 로 읽는다
test('탭을 숨겼다 다시 보이면 지금 자리의 기준 화면이다', …)              // visibilitychange 를 일으킨다
test('준비되기 전에 누른 End 도 마지막 자리의 기준 화면에 선다', …)
test('구간이 없는 덱과 허브보다 새 판의 덱은 빈 화면이 아니라 오류 화면을 그린다', …)
test('없는 장면을 가리키는 구간이 자리 표시로 그려지고 덱 파일의 바이트가 그대로다', …)
test('__deck.seek 와 __deck.ready 로 아홉 자리를 차례로 찍는다', …)
test('전체화면에 들어가고 나온다', …)                                          // WebKit 은 접두어 대체
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm test:unit presenter-link && pnpm build && pnpm test:integration present-route`
Expected: FAIL

`offline.spec.ts` 를 고친 시험은 고치기 전 코드에서도 통과할 수 있다. 바꾼 단언이 실제로 거르는지는 다시 이어진 발표자 보기가 자리를 받지 못하게 한 상태에서 실패하는 것으로 본다.

- [ ] **Step 3: 짓는다**

플레이어는 `#ph-boot` 의 모드를 읽어 `present` 면 덱을 펴고 해시의 `at` 자리에서 시작한다. 숨은 탭이 다시 보이면(`visibilitychange`) 지금 자리를 기준 화면으로 다시 그린다.

- [ ] **Step 4: 통과하는지 본다**

기준 이미지는 작업 10이 `main` 에 넣은 `snapshots.yml`(수동 실행)이 Linux Chrome과 macOS WebKit에서 만든 것을 받아 커밋한다. 이 작업의 브랜치와 `present` 시험을 골라 돌리고, 두 러너의 산출물에 PNG가 올라온 것을 여기서 처음 확인한다(작업 10에서는 올릴 이미지가 없었다). 처음에는 실패한 CI 실행의 `test-results` 산출물에서 받아도 된다. 로컬 관문에서는 그 플랫폼이 아닌 프로젝트의 기준 이미지 단언만 건너뛴다(「계획에서 정한 것」의 '기준 이미지').

Run: `pnpm check && pnpm lint && pnpm test:unit && pnpm build && pnpm test:integration && pnpm test:e2e --project=chrome --project=webkit --grep-invert @observe present offline`
Expected: PASS

- [ ] **Step 5: 발표 화면 PoC를 보인다**

「화면 작업의 PoC」대로, 작업 10의 설치 스크립트로 이 브랜치를 띄우고 정지 자리 아홉을 3×3으로 놓은 캡처와 차이 목록(처음이므로 장면과 전환의 목록)을 PR 본문에, 테일넷 주소는 소유자와의 대화에 낸다. 고친 것이 있으면 기준 이미지를 다시 만든다.

- [ ] **Step 6: 커밋한다**

```bash
git add -A && git commit -m "feat: 발표 주소와 캡처 창구를 더한다"
```

---

### 작업 9: `pnpm check:scenes`

> **PR C에서 넘긴 것.** 계약의 글꼴 가족 변수 이름(`--font-sans`, `--font-heading`, `--font-mono`)은 `scene-kit` 이 `THEME_FONT_FAMILY_NAMES` 로 내보내고, 배선이 계약 이름과 함께 세대 빌드와 `.hub/check` 에 넘긴다. 장면 CSS의 글꼴 검사(장면은 이 변수로만 글꼴을 부른다)가 같은 목록을 쓴다. 테마 정적 검사가 가리지 못하는 것은 `docs/handbook/domain.md` 「테마」 절의 「가리지 못하는 것」에 있다. 형이 맞지 않는 `var()` 대입, 뿌리의 `font-size` 를 `em`·`%` 로 적는 것, 이스케이프로 적은 숫자로 시작하는 이름(`animation: 1s \31 s`)을 수로 읽는 것이다(`var()` 를 거친 `currentColor`·전역 키워드는 `theme-root-type` 이 건다). 장면 CSS 검사가 같은 빈틈을 두지 않게 이 목록과 견준다. 이 작업이 함께 정할 후보가 둘 있다.
> - 서술자(가족·굵기·기울기·폭·`unicode-range`)가 같은 `@font-face` 규칙을 정적 검사로 막을지. 지금은 막지 않고, 플레이어가 그 규칙들을 가르지 못해 하나만 받지 못해도 모두 받지 못한 글꼴로 알린다(`docs/handbook/architecture.md` 「테마 스타일과 글꼴의 수명」).
> - 이스케이프로 적은 이름과 수를 가르게 값 낱말의 꼴을 바꿀지. 지금은 이스케이프를 푼 글자로 낱말을 읽어 `\31 s` 를 시간 `1s` 로 본다(`stage-build/theme-value.decide.ts` 의 `isName`).

> **작업 4a에서 넘긴 것.** 금지 목록에 Svelte 의 움직임 지시자(`transition:`·`in:`·`out:`·`animate:`)와 `svelte/transition`·`svelte/animate` import 를 더한다. 이 지시자가 만드는 움직임은 `getAnimations()` 에 잡히지만 `CSSAnimation`·`CSSTransition` 이 아닌 `Animation` 이라 엔진이 기준 시각에 맞추지 못하고, 0 으로 돌아온 기준 화면에 나가는 전환의 요소가 남는다(`docs/checks/css-motion.md` 「Svelte 전환 지시자(관찰)」). 장면 작성 스킬과 `domain.md` 「움직임과 시계」는 이미 쓰지 않는 것으로 적었다. 관찰용 장면 `tests/fixtures/extra-scenes/svelte-transition/` 은 공용 시험용 내용 밖에 있으므로 이 금지로 다른 시험이 깨지지 않는다. 다만 그 장면을 복사본에 넣는 `@observe` 시험(`tests/e2e/css-motion.spec.ts`)은 금지 뒤에 세대 빌드가 거절하므로, 이 작업이 그 시험을 걷거나 거절을 단언하는 시험으로 바꾼다.

**Files:**
- Modify: `src/slices/stage-build/{scene-source.server.ts,import-rule.decide.ts}`(금지 API 넓힘), Create: `src/slices/stage-build/scene-css.decide.ts`
- Create: `src/slices/scene-check/{check.model.ts,compare.decide.ts,capture-server.server.ts,render.server.ts,run.server.ts,ports.ts,index.server.ts}` 와 시험
- Create: `src/apps/cli/check-scenes.ts`(배선. `check:scenes` 도 세대를 내용 검사와 같은 길로 얻는다. `stage-build` 가 임시 캐시에 빌드하고, 그려 보는 검사를 기다린 뒤 지운다. 두 명령이 함께 쓰는 것은 이 임시 빌드 절차(지금의 `buildStep`)다. `check:scenes` 는 `contentCheckMain` 전체를 부르지 않는다. 그 함수는 작업 폴더의 `.hub/check` 링크부터 확인해, 링크가 없는 폴더(`--content` 없이 보는 `examples/content` 등)에서는 종료 코드 2로 끝난다. 임시 캐시를 만들고 지우는 일은 배선이 아니라 `stage-build` 가 한다. 배선은 `THEME_CONTRACT` 와, `expandDeck`·`readMedia` 를 묶은 `checkScenes` 를 넘긴다); Modify: `vite.builder.config.ts`(진입점 `check-scenes`), `package.json`(`check:scenes`)
- Modify: `src/slices/stage-build/content-check.server.ts`(`contentCheckMain` 이 그려 보는 검사를 포트로 받는다. 이 포트는 검사 입력(세대 폴더, 세대 목록, 장면 id의 JSON)만 받아 `SceneCheckJson` 을 돌려주는 함수다. `buildStep` 은 빌드가 성공하면 임시 캐시를 지우기 전에 그 함수를 기다린다. 지금은 돌려주기 전에 지운다), `src/apps/cli/content-check.ts`(`.hub/check` 의 배선. `expandDeck` 과 그 내용 뿌리의 `readMedia` 를 묶은 `checkScenes` 를 그 포트에 넣는다. `stage-build` 는 `scene-check` 를 import할 수 없다)
- Modify: `tests/fixtures/content/scenes/media-card/preview.json`(그림을 시험용 매체 `PROBE_IMAGE`(`tests/helpers/media.ts`)의 해시로 바꾼다. 지금의 해시는 시험용 매체 어디에도 없어, 서버를 고쳐도 깨진 그림인 채 통과한다)
- Modify: `.github/workflows/ci.yml`(`e2e-chrome` 잡에 `pnpm check:scenes`. `check` 잡에는 브라우저가 없으므로 그려 보는 검사를 넣지 않는다), `skills/authoring-scenes/SKILL.md`(`check:scenes`)
- Modify: `tests/integration/skills.test.ts`. `.hub/check` 를 실제로 돌리는 시험 다섯(지금 313·325·355·371·393행에서 시작하는 `it`. `hubCheck(` 를 부르는 것 모두)은 `.hub/check` 가 `check:scenes` 를 부르게 되면 Chrome이 필요하므로 `tests/e2e/check-scenes.spec.ts` 로 옮긴다. 통합 시험에는 `content:link` 가 건 `.hub/check` 링크와 실행 파일 검사(349행)만 남긴다. Create: `tests/helpers/skill-content.ts`(스킬 예제 폴더를 내용 뿌리로 복사하고, `package.json`·`pnpm-lock.yaml` 이 없으면 `examples/content` 의 것을 둔다. 지금 `skills.test.ts` 131–140행의 절차를 옮겨 두 시험이 함께 쓴다)
- Create: `tests/fixtures/bad-scenes/{bad-units,bad-css-var,bad-font,bad-keyframes,rewind-break,overflow,forbidden-*}/`. 공용 시험용 내용(`tests/fixtures/content/`)에 두면 정적 검사가 세대 전체를 거절해 다른 시험이 깨진다. 시험마다 복사본에 `addFixtureScene(root, 'bad-scenes/<이름>')` 으로 하나씩 넣는다
- Test: `src/slices/stage-build/scene-css.test.ts`, `src/slices/stage-build/import-rule.test.ts`(넓힘), `src/slices/scene-check/compare.test.ts`(브라우저 없음), `tests/e2e/check-scenes.spec.ts`(Chrome 프로젝트에서만 돈다. 다른 프로젝트에서는 `test.skip`)

**Interfaces:**
- Consumes: 작업 2의 장면 메타, 작업 8a가 세대 빌드의 진입점마다 넘기는 `themeContract` 이름 목록(장면 CSS 검사. 「계획에서 정한 것」의 '`themeContract` 이름이 닿는 길'), 작업 3의 `expandDeck`(포트로), 작업 6의 `capture` 모드와 `window.__deck`, 작업 7의 `readMedia`(포트로).
- Produces(`scene-check/index.server.ts`): `checkScenes(o: { generationDir: string; manifest: ManifestJson; scenes: string[] }, ports: { expandDeck: ExpandDeck; readMedia: ReadMedia }): Promise<SceneCheckJson>`. `SceneCheckJson = { ok: boolean; failures: { scene: string; rule: string; canvas: string | null; message: string; image: string | null }[]; skipped: string[] }`. `skipped` 는 미리보기가 없어 그려 보지 않은 장면 id다.
- Produces(`scene-check/ports.ts`): `ReadMedia = (sha256: string) => Promise<{ bytes: Uint8Array; type: string } | null>`. 굽기의 포트(`src/slices/bake/ports.ts` 의 `ReadMedia`)와 같은 꼴이다. 배선이 작업 7의 `readMedia` 에 내용 뿌리를 묶어 넣는다.
- 규칙 이름: 정적(빌더) `field-declaration`, `preview-data`, `scene-id`, `forbidden-api`, `scene-css-var`, `scene-css-font`, `scene-css-keyframes`, `scene-css-global`, `scene-font-face`, `relative-unit`. 그려 보기(`scene-check`) `render-failed`, `rewind-mismatch`, `path-mismatch`, `canvas-overflow`, `preview-media-missing`(미리보기가 가리키는 매체가 매체 폴더에 없다).
- 명령: `pnpm check:scenes [--content <폴더>]`. `--content` 가 없으면 허브의 `examples/content` 를 본다. 종료 코드는 실패가 있으면 1이다. 실패한 화면은 `reports/check-scenes/` 에 PNG로 남긴다(리포가 무시한다).

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// src/slices/stage-build/import-rule.test.ts — 미룬 항목 120, 143
it.each(['new Date()', 'Reflect.get(globalThis, "setTimeout")', 'eval("1")', 'new Function("")', 'function f({ now } = Date) {}', 'import(name)'])('%s 를 forbidden-api 로 거절한다', …)
it("'svelte/transition'·'svelte/animate' import 와 transition:·in:·out:·animate: 지시자를 forbidden-api 로 거절한다", …)   // 작업 4a 의 결정: 엔진이 다루지 못하므로 금지한다
it('별칭을 13번 거친 시계도 잡는다', …)
// src/slices/stage-build/scene-css.test.ts — 허브 화면 계획 10절 '장면 CSS'
it('var() 는 THEME_CONTRACT 의 이름이나 그 장면이 선언한 --scene-* 만 부른다', …)
it('font-family 와 font 는 테마 글꼴 변수와 일반 가족만, --scene-* 를 거친 값도 풀어서 본다', …)
it('animation-name 과 animation 은 그 장면의 @keyframes 이름을 바로 적는다', …)
it(':global 은 장면 뿌리 안에서만, @font-face 는 쓰지 않는다', …)
it('vw·vh·rem·em 을 거절한다', …)
// src/slices/scene-check/compare.test.ts — 그린 결과를 판정하는 순수 함수
it('경로끼리는 화소가 하나라도 다르면 path-mismatch, 되감은 화면이 다르면 rewind-mismatch', …)
// tests/e2e/check-scenes.spec.ts — CLI 를 시험용 내용의 복사본에 돌린다(Chrome). 실패 장면은 시험마다 bad-scenes 에서 하나씩 넣는다
test('기본 장면 넷과 시험용 내용의 좋은 장면이 통과한다', …)
test('미리보기의 그림이 실제로 받아진다(media-card 의 naturalWidth > 0)', …)
test('없는 매체를 가리키는 미리보기는 preview-media-missing 으로 실패한다', …)
test('미리보기가 없는 장면(probe-media, raw-canvas)은 skipped 에 실리고 실패하지 않는다', …)
test('등록되지 않은 테마 변수를 쓴 장면(bad-css-var)은 허브의 세대 빌드, .hub/check, check:scenes 가 모두 scene-css-var 로 거절하고, 허용한 변수만 쓴 장면은 셋 다 통과한다', …)
test('rewind-break 는 rewind-mismatch, overflow 는 canvas-overflow 로 실패하고 PNG 를 남긴다', …)
test('정지 자리로 바로 간 화면과 다른 자리를 거쳐 온 화면이 다르면 path-mismatch', …)
test('내용 폴더에서 .hub/check 가 check:scenes 를 돌린다', …)   // skills.test.ts 에서 옮긴 다섯 시험도 여기 둔다
test('스킬 예제 장면이 check:scenes 를 통과한다', …)              // tests/helpers/skill-content.ts 로 복사한 폴더
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm test:unit stage-build scene-check && pnpm build && pnpm test:e2e --project=chrome check-scenes`
Expected: FAIL

- [ ] **Step 3: 짓는다**

정적 검사는 빌더의 검사에 더해 세대 빌드에서 함께 돈다. `scene-check` 는 세대 폴더와 `/media/<sha256>`(포트 `readMedia` 로 읽은 바이트. 없는 해시는 404)를 `127.0.0.1` 의 빈 포트로 내주는 작은 서버를 띄우고, Playwright Chrome으로 `capture` 모드의 플레이어를 연다. 플레이어는 모드와 무관하게 매체를 `/media/<sha256>` 로 찾는다(`hubMediaResolver`). 미리보기가 가리키는 매체(장면 메타의 `media` 칸으로 찾는다)는 그리기 전에 `readMedia` 로 있는지 보고, 없으면 `preview-media-missing` 이다. 미리보기가 있는 장면마다 미리보기 `props` 로 한 구간짜리 덱을 만들어 두 캔버스에서 진행도 0·0.5·1을 찍는다. 되감기 불변식은 다른 진행도를 거친 뒤 같은 값을 다시 찍어 견주고, 여러 길은 바로 가기·뒤에서 오기·앞에서 오기를 견준다. Playwright는 함수 안에서 `import()` 로 불러온다. 서버가 불러오는 면에 `@playwright/test` 가 들어가지 않는다. 스킬에 `check:scenes` 가 보는 것과 실패를 읽는 법을 적는다.

- [ ] **Step 4: 통과하는지 본다**

Run: `pnpm check && pnpm test:unit && pnpm build && pnpm test:e2e --project=chrome check-scenes && pnpm check:scenes`
Expected: PASS

- [ ] **Step 5: 커밋한다**

```bash
git add -A && git commit -m "feat: 장면 계약 검사 check:scenes 를 더하고 금지 API 검사를 넓힌다"
```

---

### 작업 10: 운영

**Files:**
- Create: `ops/macos/{presentation-hub.plist.template,install.sh,uninstall.sh,common.sh}`, `ops/README.md`, `tests/helpers/swap-builder.ts`(허브 서버가 띄우는 빌더를 시험이 쥐는 빌더로 바꾼다)
- Modify: `src/platform/settings.server.ts`(미룬 항목 91), `tests/integration/settings.test.ts`
- Create: `docs/checks/hub-service.md`
- Modify: `.github/workflows/ci.yml`(세 잡에 `timeout-minutes`. 값은 최근 성공한 실행 시간의 약 세 배로 정하고 PR에 근거를 적는다. e2e 잡의 러너를 판을 적은 이름으로 고정한다. `e2e-chrome`·`e2e-webkit` 이 `reports/watch-latency.json` 을 실패와 무관하게 올린다)
- Create: `.github/workflows/snapshots.yml`, `.github/scripts/collect-snapshots.sh`(수동 실행. 고른 프로젝트와 시험 거르개로 `pnpm test:e2e --update-snapshots` 를 돌려 바뀐 기준 이미지를 산출물로 올린다. 바뀐 이미지가 없으면 산출물 없이 성공으로 끝난다. 돌릴 브랜치는 실행할 때 고른다. 러너는 e2e 잡과 같은 판이다. 「계획에서 정한 것」의 '기준 이미지')
- Modify: `tests/integration/safari-host.test.ts`(모의 `ps` 의 pid는 부모가 받은 pid로 확인하고, 자식의 출력은 `exit` 이 아니라 `close` 까지 기다려 읽는다. '출력을 붙든 손자' 사례는 부모가 받은 pid만으로는 손자가 출력을 넘겨받았는지 알 수 없다. 400ms 안에 셸이 손자를 띄우지 못하면 보려던 조건을 보지 못한다. 손자가 뜬 것을 확인한 뒤에 제한이 지나게 한다. 손자가 뜨기 전에 `execFile` 의 강제 종료와 거절 시계가 먼저 지나면, 거절된 뒤에 표식을 읽어도 되돌릴 수 없고 부하가 걸린 러너에서 시험이 실패한다. 그래서 표식은 거절된 뒤의 단언이 아니라 제한을 진행시키기 전에 기다리는 사건으로 쓴다. 손자가 뜨는 것을 400ms보다 늦춰도 제한 값을 바꾸지 않고 통과해야 한다. 방법은 작업이 정한다(예: 모의 `ps` 가 손자를 띄운 뒤 적는 표식을 기다린 다음에 두 제한을 함께 진행시킨다. 또는 출력이 열린 채 남는 대역을 써서 끊기와 거절의 차례를 시험이 정한다)), `tests/integration/builder-process.test.ts`(사례 둘을 가른다. 첫째, 기존의 '빌더가 끝난 뒤 그룹 밖의 자식이 표준 출력을 쥐고 있어도, 제한 시간에 compile-failed 로 돌려준다'는 1초 제한이 손자의 pid 적기보다 먼저 지날 수 있다. 제품의 제한 타이머가 자식을 띄울 때 돌기 시작하기 때문이다. 이 사례를 고쳐, 손자의 pid와 빌더의 종료를 확인한 뒤에 부모의 제한 타이머가 지나게 한다(방법은 작업이 정한다. 예: 부모 쪽 타이머를 가짜 타이머로 쥔다). 돌려받을 때 그룹 밖의 손자가 살아 있다는 단언은 그대로 둔다. 둘째, 그룹 안의 손자 회수('빌더가 띄운 자식이 도는 채로 빌더가 끝나도, 돌려받을 때 그 자식은 이미 끝났다')는 기한을 재지 않고, 돌려받은 때에 그 pid가 사라졌는지로 본다. 제품의 제한 시간과 기한 값은 바꾸지 않는다). 미룬 항목 표의 시험 감사 줄
- Test: `tests/integration/ops.test.ts`

**Interfaces:**
- Produces: `ops/macos/install.sh --name <이름> --port <포트> --https-port <포트> [--checkout <경로>] [--content <경로>] [--dry-run]`. `--dry-run` 은 확인만 하고 바꿀 일과 쓸 plist 를 낸다(통합 시험이 가짜 `tailscale` 로 쓴다). 하는 일: 체크아웃의 Node가 `.node-version` 과 같은지 확인, `pnpm install --frozen-lockfile && pnpm build`, plist를 `~/Library/LaunchAgents/dev.presentation-hub.<이름>.plist` 로 쓰고 `launchctl bootstrap gui/$(id -u)`, `tailscale serve status --json` 을 읽어 그 HTTPS 포트를 이미 다른 대상이 쓰면 멈춤, 아니면 `tailscale serve --bg --https=<포트> http://127.0.0.1:<포트>` 로 항목 하나만 더함, 끝에 프로세스 상태와 HTTPS 응답을 확인해 주소를 출력. `uninstall.sh --name <이름>` 은 그 항목과 서비스만 걷는다.
- Produces: plist. `ProgramArguments` 는 `<node 절대 경로> build/index.js`, `WorkingDirectory` 는 체크아웃, `EnvironmentVariables` 에 `HOST=127.0.0.1`, `PORT`, `PRESENTATION_CONTENT`, `HUB_CACHE_DIR`, `RunAtLoad` 와 `KeepAlive` 는 참, 표준 출력·오류는 로그 파일.

- [x] **Step 1: 실패하는 시험을 쓴다**

```ts
// tests/integration/ops.test.ts
it('plist 틀을 채우면 RunAtLoad·KeepAlive 가 참이고 HOST 가 127.0.0.1 이며 리포에 박힌 기기 경로가 없다', …)
it('install.sh --dry-run 은 이미 다른 대상이 쓰는 HTTPS 포트에서 멈추고, 아니면 그 항목 하나만 더하는 명령을 낸다', …)   // tailscale 은 가짜 명령으로 바꿔 끼운다
it('install.sh 는 Node 판이 .node-version 과 다르면 멈춘다', …)
it('서버를 SIGKILL 로 끝내고 다시 띄워도, 남은 빌더와 겹쳐 만든 세대가 깨지지 않는다', …)   // 미룬 항목 210. tests/helpers/builder-barrier.ts 로 빌더를 막아 둔 채 서버를 끝낸다
// tests/integration/safari-host.test.ts, builder-process.test.ts — 고친 시험은 지연을 넣어도 통과한다
it('모의 ps 를 늦게 시작시켜도 SIGTERM 을 무시하는 ps 를 SIGKILL 로 내린 것을 부모가 받은 pid 로 확인한다', …)
it('출력 중계가 늦어도 잠금을 넘겨받지 못한 자식의 출력을 close 뒤에 읽는다', …)
it('출력을 붙든 손자가 뜬 것을 확인한 뒤에 제한이 지나고, 기한에 맞춘 시계로 끝낸다', …)   // safari-host 의 기존 사례를 고친다. 모의 ps 가 손자를 띄운 뒤 적는 표식을 기다린 다음에 제한을 진행시킨다
it('빌더가 끝난 뒤 그룹 밖의 자식이 표준 출력을 쥐고 있어도, 제한 시간에 compile-failed 로 돌려준다', …)   // builder-process 의 기존 사례를 고친다. 손자의 pid 와 빌더의 종료를 확인한 뒤에 제한 타이머가 지나게 한다. 예방 보강이라 고치기 전에도 통과한다
// tests/integration/settings.test.ts
it('캐시 경로의 조상이 권한 오류로 읽히지 않으면 삼키지 않고 던진다', …)              // 미룬 항목 91
```

- [x] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm test:integration ops settings safari-host builder-process`
Expected: FAIL(`ops`·`settings` 의 새 시험과, 지연을 넣은 `safari-host` 의 두 시험). `builder-process` 의 고친 사례와 `safari-host` 의 손자 사례는 기존 동작을 지키는 예방 보강이라 이 단계에서도 통과한다

- [x] **Step 3: 짓는다**

설치 스크립트는 `set -eu` 로 쓰고, 지우는 명령의 변수는 `${VAR:?}` 로 감싼다. 기존 Serve 설정을 지우거나 초기화하는 명령(`tailscale serve reset`)은 쓰지 않는다.

시간에 기대는 통합 시험 셋은 시간 한도를 늘리지 않고, 기다릴 사건(pid를 받음, 자식 준비, `close`)으로 바꾼다. 시험 감사가 실패를 재현한 것은 `safari-host.test.ts` 의 둘(순위 1·5)이다. 그 조건(자식을 늦추는 주입, 출력 중계를 늦추는 주입)을 PR에서 다시 돌려, 고치기 전에는 실패하고 고친 뒤에는 통과하는 것을 적는다. `builder-process.test.ts`(순위 3)는 재현한 실패가 없는 예방 보강이므로, 고친 시험이 제품의 제한 시간과 회수 단언을 그대로 지키는 것을 적는다. CI와 시험 설정에 자동 재시도는 넣지 않는다(Global Constraints).

- [x] **Step 4: 발표용 Mac에서 확인한다**

소유자가 쓰는 Mac에서 라이브 허브를 설치하고 `docs/checks/hub-service.md` 에 결과를 적는다. 호스트 이름, 주소, 기기 경로는 적지 않는다.

| 확인 | 방법 | 합격 |
|---|---|---|
| 강제 종료 | `kill -9 <pid>` | 몇 초 안에 새 pid로 다시 뜨고 HTTPS 주소가 답한다 |
| 로그아웃·로그인 | 사용자 세션을 다시 연다 | 서비스가 저절로 켜진다 |
| 다른 테일넷 기기 | 다른 기기의 브라우저로 주소를 연다 | `/`, `/scenes/` 와 그 자원(CSS·JS·장면 세대)이 받아진다. 발표 주소, `/decks/`, `/media/`, `/w/<이름>/` 는 그것이 생긴 뒤 「2단계를 마치는 기준」에서 다시 본다 |
| Vite 없음 | 서비스 프로세스의 열린 파일과 모듈 | `vite` 가 없다 |

- [x] **Step 5: 통과하는지 본다**

Run: `pnpm test:integration ops settings safari-host builder-process && bash -n ops/macos/install.sh && bash -n ops/macos/uninstall.sh`
Expected: PASS. 이 PR의 CI에서 세 잡이 시간 상한 안에 끝나고, `e2e-chrome`·`e2e-webkit` 의 산출물에 `watch-latency.json` 이 있다. 머지한 뒤 `snapshots.yml` 을 `main` 에서 한 번 손으로 돌려, 두 러너에서 끝까지 돌고 바뀐 이미지 0장으로 성공하는지 본다. 1단계의 e2e에는 기준 이미지 단언이 없어 이때는 올라올 이미지가 없다. 산출물이 실제로 올라오는지는 작업 6이 발표 시험을 올린 뒤 그 브랜치와 시험을 골라 돌려 확인한다

하면서 안 것: Node 26.5의 `execFile` 은 시간 넘김에 표준 출력을 먼저 닫으므로, 손자가 출력을 붙들어도 `ps` 를 끊은 직후에 돌아온다(재어 보니 400ms 제한에서 404ms). 그래서 `safari-host` 의 손자 사례는 `ps` 끊기를 시험이 쥐었다가 손자의 표식을 본 뒤에 보내고 기한 시계를 같은 때에 진행시켜, 읽기가 끝나지 않은 채 기한 시계가 이기는 차례를 본다. 기한 시계를 빼면 이 사례가 실패하는 것을 확인했다. `execFile` 의 시간 넘김은 Node 안의 시계라 가짜 시계로 바꿔 끼울 수 없다

- [x] **Step 6: 커밋한다**

```bash
git add -A && git commit -m "feat: 허브를 사용자 LaunchAgent 와 테일넷 HTTPS 로 띄우는 ops 를 더하고 CI 시간 상한과 기준 이미지 워크플로를 둔다"
```

---

### P1: 시각 방향 시안

**Files:** 후보마다 브랜치 하나(`design/p1-<후보>`). 머지하지 않는다. 고른 값은 8b가 들인다.

- [x] **Step 1: 후보를 짓는다**

허브 화면 계획 9절대로, 좋은 웹 페이지와 발표 자료에서 색, 밀도, 강조색을 쓰는 법을 재어 후보 둘이나 셋을 서로 다른 방향으로 짓는다. 대표 화면은 허브 틀 + `/decks/` + 예제 덱을 띄운 편집기 세 칸(움직이지 않는 판)이다. 고르는 것은 shadcn 스타일 프리셋, 밀도(글자와 줄 높이), 강조색을 쓰는 자리, 어두운 모드다. 참고 자료 자체는 공개 리포에 넣지 않는다.

지은 후보는 셋이다. A 선 구획(`design/p1-ledger`), B 작업대(`design/p1-darkroom`), C 둥근 판(`design/p1-soft`).

- [x] **Step 2: 보인다**

「화면 작업의 PoC」대로 후보마다 1440×900 캡처(밝게·어둡게, 1100px도 함께), 차이 목록, 테일넷 주소를 낸다. 지금 화면이 없으므로 `A | B (| C)` 를 한 줄로 놓는다. 첫 화면에서 다름이 보이지 않으면 새로 짓는다. 먼저 큰 방향 하나를 고르고, 다듬을 것은 하나씩 묻는다.

소유자가 2026-12-16에 A 선 구획을 골랐다. 그 뒤 다듬을 것 셋을 하나씩 정했다. 덱 목록은 카드 격자가 기본이고 표로 바꿔 본다. 지금 위치와 초점의 색은 파랑 그대로 둔다. 페이지 제목은 15px, 칸 제목은 13px다.

- [x] **Step 3: 고른 것을 적는다**

고른 결과와 까닭을 허브 화면 계획의 해당 절(9절, 13절의 2)과 설계 19절에 적는다.

허브 화면 계획 9.1절에 결과와 까닭을, 4.1절·5절·6.2절·8절에 값을 적었다. 설계는 14절과 19절이다. 다음 묶음이 넘겨받을 것은 아래 작업 8b의 「P1에서 넘긴 것」에 적었다.

---

### 작업 8b: 허브 틀과 `/decks/`

> **PR B에서 넘긴 것.** 덱 목록은 읽지 못한 덱을 `unreadable` 에 규칙 이름(`deck-unreadable` 포함)과 함께 싣는다. 목록 화면이 그 덱을 보여 준다. Handbook 은 "정지 지점", 스킬·설계·계획·코드 주석은 "정지 자리"를 쓴다. 화면에 이 말이 처음 나오는 이 작업에서 한쪽으로 정해 함께 옮긴다(스킬의 표 머리는 `tests/integration/skills.test.ts` 가 묶고 있다).

> **PR C에서 넘긴 것.** 세대 빌드는 걸린 테마를 빌드 결과, 빌드 알림, 장면 화면이 받는 마지막 빌드 값, 내용 검사의 출력에 `themeErrors` 로 싣지만, 화면에 그리지는 않는다. 틀이 테마 오류를 보인다. `/scenes/` 미리보기는 세대의 기본 테마(`default`)를 `load` 에 실어 장면을 기본 테마로 그린다. 콘텐츠 리포지토리의 테마를 골라 미리보기에 걸게 할지는 이 작업(허브 틀)이 정한다. 토큰 정책 시험(`tests/integration/package-policy.test.ts` 의 `STAGE_1_SCREENS`)과 디자인 린트(`lint/design-scope.ts` 의 `RAW_VALUE_EXCEPTIONS`)가 1단계 화면 `SceneList.svelte` 를 예외로 둔다. `/scenes/` 를 허브 스택으로 다시 지으며 두 예외를 지운다. `@axe-core/playwright` 는 PR C에서 들이지 않았다(아래 Files대로 이 작업이 들인다). `/scenes/` 가 하이드레이션 때와 `load` 이벤트 때 같은 문서를 두 번 세어 첫 `load` 를 두 번 보내던 것(1단계부터)과, 플레이어 파일이 바뀐 세대에서 새 문서를 기다리지 않고 앞 문서에 `load` 를 보내던 것은 PR C에서 고쳤다. 두 화면이 `scene-catalog` 의 `player-documents.svelte.ts` 로 같은 판정을 쓰고, `tests/e2e/scene-list.spec.ts` 가 새 문서의 응답을 붙잡아 둔 동안 `load` 가 늘지 않는지 본다. 틀로 옮길 때 이 판정을 그대로 쓴다. 디자인 규칙 린트와 `hub-ui-no-io` 가 보지 않는 자리(`docs/handbook/verification.md` 의 두 규칙 자리)는 이 작업이 화면을 늘리기 전에 넓힐 후보다. 표본은 이렇다. 이름 있는 색과 Tailwind 기본 팔레트 클래스(`bg-red-500`, `text-white`, `style:color="red"`), 부품이 따로 받는 클래스 속성(`contentClass="rounded-md border-l-4"`)과 `tv()` 가 지은 클래스(`class={box()}`)의 둥근 모서리·한쪽 강조선·화살표, 전역 값을 다른 이름에 담아 부르는 통신 API(`const w = window; w.fetch(…)`)와 목록 밖의 통신 API(`XMLHttpRequest`). 시험용 페이지의 화면 부품(`EmbedPage.svelte`, `embed-player.svelte.ts`, `cover-keys.client.ts`)과 다시 띄우기 판정(`player-frame.*`)은 `scene-catalog` 에 있다. 틀을 지을 때 자리를 다시 본다. bits-ui의 메뉴류는 기본값(`preventScroll` 참)으로 열린 동안 문서 본문에 `overflow: hidden` 과 `pointer-events: none` 을 걸어 포인터를 잠근다. 그대로 두면 「메뉴를 연 채 무대를 누른다」에서 덮개가 하는 일이 없고, 그 시험이 덮개 없이도 통과한다. 시험용 페이지는 메뉴에 `preventScroll={false}` 를 주어 잠금을 풀었고(그래서 덮개를 걷으면 입력 시험 넷이 모두 실패한다), 그 대가로 메뉴가 열린 동안 페이지가 굴러간다. 허브 틀의 메뉴를 어느 쪽으로 둘지 여기서 정한다. 덮개(`src/hub-ui/parts/CoveredFrame.svelte`)는 Svelte가 역할 `application` 을 상호작용 역할로 보지 않아 내는 a11y 경고 둘을 까닭을 적은 `svelte-ignore` 로 막았다(리포에서 처음이다). 지금 허브 스택(`hub.css`, `HubProviders`)은 `src/routes/test-pages/+layout.svelte` 만 싣고 뿌리 레이아웃은 그대로다. 틀의 레이아웃으로 올린다. 기본 테마의 차트 계열 색은 3단계에 차트 장면을 지을 때 다시 고를 수 있다.

> **P1에서 넘긴 것.** 소유자가 2026-12-16에 A 선 구획을 골랐다(허브 화면 계획 9.1절). 값은 브랜치 `design/p1-ledger` 에 있고, 그 브랜치는 머지하지 않는다. 이 작업이 값을 `main` 으로 옮긴다. 옮길 파일은 넷이다. `components.json`(프리셋 `mira`, 기본 색 `neutral`), `src/hub-ui/styles/tokens.css`(색, 반지름, shadcn의 역할 이름에 없는 역할 다섯), `src/hub-ui/styles/theme.css`(글자 크기 사다리와 밀도), `src/hub-ui/styles/hub.css` 다. 그 브랜치의 부품 스물둘은 shadcn-svelte CLI 1.8.2로 2026-12-16에 `mira` 로 받은 것이다(`main` 에는 넷이 있다). 이 작업은 쓰는 부품만 다시 받고, Handbook `operations.md` 의 부품 받기 줄(지금은 `nova`)을 함께 고친다. `mira` 의 부품은 본문과 조작부에 `text-xs` 를 쓴다. 그래서 사다리는 `text-xs` 를 13px에 두고 나머지 이름을 그에 맞췄다(허브 화면 계획 5절). 허브 CSS를 싣는 시험용 페이지(`/test-pages/embed`)의 글자 크기도 따라 바뀌는데, 후보에서는 그 화면을 보지 않았다. 그 브랜치의 화면 코드는 그대로 옮기지 않는다. 화면 파일이 슬라이스가 아니라 `src/routes/(hub)/screens/` 에 있어 아키텍처 시험의 `wiring-logic` 규칙에 걸린다. 아래 Files대로 슬라이스에 새로 짓고, 그 브랜치는 생김새의 기준으로 쓴다. 그 브랜치의 편집기 화면(`/decks/<id>/edit`)과 그것이 쓰는 `paneforge` 는 6단계의 것이라 이 작업에 들이지 않는다. 덱 목록은 카드 격자가 기본이고 표로 바꿔 본다(허브 화면 계획 6.2절). 그 브랜치는 표가 기본이고(`?view=grid` 가 카드 격자다) 보기를 바꾸는 조작부가 없다. 조작부의 꼴과 자리는 Step 4의 PoC에서 소유자에게 보인다. 그 브랜치의 카드 그림은 미리 찍어 둔 파일(`static/thumbs/`)이라 옮기지 않는다. 썸네일이 생기는 5단계 전에는 화면에 보이는 카드만 살아 있는 플레이어로 띄우고 한 번에 띄우는 수에 한도를 둔다(아래 Produces의 「카드의 그림」). 후보 브랜치에는 이 길의 구현이 없다. 한도의 값, 한도를 넘은 카드·플레이어가 그리지 못한 카드·구간이 없는 덱의 카드의 모습도 PoC에서 보인다. 1440px의 카드 격자는 slop 검사의 '내용을 전부 카드에' 신호에 걸렸다. 덱마다 그림이 붙는 목록이라 카드가 내용인 자리로 보았고, 화면을 지은 뒤 다시 돌려 판단을 PR에 적는다. 그 브랜치는 `/` 를 `/decks/` 로 보낸다(307). 시안을 띄우려고 둔 것이고 정한 것이 아니다. `ops/macos/install.sh` 는 설치 끝에 HTTPS 주소의 `/` 가 200으로 답하는지 보므로, 후보의 서비스 설치는 서비스와 Serve 항목을 만든 뒤 종료 코드 1로 끝났다. `/` 를 보내기로 하면 그 확인과 `tests/helpers/hub.ts`, `tests/e2e/home.spec.ts` 를 함께 고친다.

**Files:**
- Modify: `components.json`(P1의 프리셋), `src/hub-ui/ui/…`(다시 만든 부품), `src/hub-ui/styles/tokens.css`(P1의 값), `src/hub-ui/styles/theme.css`(P1의 글자 크기 사다리와 밀도), `src/hub-ui/styles/hub.css`
- Create: `src/slices/hub-shell/{pages.values.ts,shortcuts.values.ts,view-state.svelte.ts,HubShell.svelte,Sidebar.svelte,Header.svelte,CommandPalette.svelte,ShortcutTable.svelte,index.ts}` 와 시험
- Create: `src/slices/deck-catalog/DeckList.svelte`; Modify: `src/slices/deck-catalog/index.ts`
- Create: `src/routes/(hub)/+layout.svelte`, `src/routes/(hub)/decks/{+page.server.ts,+page.svelte}`; Move: `src/routes/scenes/` → `src/routes/(hub)/scenes/`, `src/routes/+page.svelte` → `src/routes/(hub)/+page.svelte`
- Modify: `package.json`(`@axe-core/playwright`)
- Test: `tests/e2e/{hub-shell.spec.ts,decks.spec.ts,hub-a11y.spec.ts,view-state.spec.ts}` 와 엔진별 기준 이미지

**Interfaces:**
- Consumes: 작업 8a의 `HubProviders.svelte`, 작업 1의 `listDecks`·`DeckListJson`, 작업 2의 `sceneMetasOf`(세대가 없으면 빈 목록이므로 배선이 가르지 않는다).
- Produces: `pages.values.ts` 의 페이지 목록(데이터 한 파일. 이 단계는 `/decks/`, `/scenes/`). `shortcuts.values.ts` 의 페이지별 단축키 표를 단축키 표 화면과 처리기가 함께 읽는다.
- Produces: 보기 상태. 주소의 `?` 뒤가 정본이고 `page.shallow?.url ?? page.url` 에서 읽는다. 바꿀 때는 `goto(url, { replace: true, reset: false })`, `load` 가 읽지 않는 것은 `shallow: true` 를 더한다. 허브 화면은 해시를 쓰지 않는다.
- Produces: `/decks/` 는 읽기만 한다. 목록은 카드 격자가 기본이고 표로 바꿔 볼 수 있다(P1의 결정. 허브 화면 계획 6.2절). 어느 꼴인지는 다른 보기 상태처럼 주소에 둔다(허브 화면 계획 6.1절. 후보 브랜치는 그 이름을 `view` 로 썼다). 덱을 고르면 `/decks/<id>/present` 를 새 창으로 연다. 거르개 한 줄이 제목과 id로 목록을 거르고, 거르개의 글은 보기 상태 `q` 로 주소에 둔다(`?q=<글>`). 목록을 300ms 안에 받지 못할 때만 자리 잡은 뼈대를 띄운다(허브 화면 계획 6.2절). 읽지 못한 덱은 그 카드(표에서는 그 줄)에서 알리고 나머지를 보인다. 덱이 없으면 내용 리포의 `decks/` 에 덱을 두는 법을 적은 문서 링크를 보인다. 새 세대 알림을 받으면 목록을 조용히 다시 읽는다. 덱 파일의 바뀜 알림은 1단계 감시가 덱 경로를 보지 않으므로 없다. 3단계 작업 3(바뀜 알림)이 더한다.
- Produces: 카드의 그림. 썸네일이 생기는 5단계 전에는 화면에 보이는 카드만 살아 있는 플레이어로 그 덱의 첫 정지 자리를 그리고, 한 번에 띄우는 수에 한도를 둔다. 화면 밖으로 나간 카드, 거르개에 걸러진 카드, 표로 바꾼 뒤의 카드는 플레이어를 걷는다. 목록 값 `DeckListJson` 에는 덱의 구간이 없으므로 카드마다 덱을 따로 연다. `main` 에는 덱을 플레이어에 건네는 길이 둘 있다. 발표 주소(`/decks/<id>/present`)는 덱 하나를 플레이어 문서로 바로 연다. 시험용 페이지(`/test-pages/embed`)는 배선이 `openDeck` 으로 연 덱을 세대의 장면·테마 값과 함께 `deck` 메시지로 보낸다. 어느 길로 할지는 이 작업이 정하고, 그 파일을 Files에 더한다. 작업 공간의 목록(작업 11)에서는 같은 길이 그 작업 공간의 덱을 열어야 한다(작업 11이 `DeckList` 에 넘기는 `presentBase` 와 같은 까닭이다). 구간이 없는 덱은 정지 자리가 없고 플레이어가 거절하므로, 플레이어를 띄우지 않고 그림 자리에 구간이 없다고 적는다. 플레이어가 그리지 못한 카드는 그 카드에서만 알린다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// tests/e2e/hub-shell.spec.ts — Chrome·WebKit, 허브 화면 계획 6.1·6.4·10절
test('/decks/ 와 /scenes/ 의 기준 이미지가 1440 밝게·어둡게, 1100, 1920 에서 맞는다', …)
test('390px 폭에서 가로로 넘치지 않고 사이드바가 시트로 바뀐다', …)
test('키보드만으로 사이드바 → 페이지 → 동작 → 대화창 열고 Esc → 초점이 연 요소로 돌아온다', …)
test('한글 입력 상태에서 ? 로 단축키 표를 연다', …)
test('⌘K·Ctrl+K 로 명령 팔레트를 열어 페이지와 덱으로 간다', …)
test('사이드바 너비를 끌어 200–420px 로 바꾸고 다시 읽어도 남는다', …)
test('어두운 모드 단추가 고른 값을 기억한다', …)
test('실패 토스트는 오른쪽 아래에 남고 다시 하기를 준다', …)
// tests/e2e/hub-a11y.spec.ts
test('화면마다 밝게·어둡게, 대화창·메뉴·명령 팔레트를 연 상태에서 axe serious·critical 이 0 이다', …)
// tests/e2e/view-state.spec.ts — /decks/ 거르개의 보기 상태 q 로 본다
test('보기 상태를 주소로 바꿔도 기록이 쌓이지 않고 초점이 남는다', …)
test('얕게 바꾼 보기 상태가 화면에 바로 보이고 다시 읽은 뒤에도 같다', …)
// 뼈대를 띄울지 가르는 함수의 단위 시험(가짜 타이머)
it('목록이 300ms 안에 오면 뼈대를 띄우지 않고, 넘으면 띄운다', …)
// tests/e2e/decks.spec.ts
test('덱을 고르면 발표 화면이 새 창으로 열린다', …)
test('거르개에 쓴 글로 목록이 걸러지고 주소의 q 에 남는다', …)
test('목록 요청을 page.route 로 붙잡아 둔 동안 뼈대가 보이고, 풀면 목록으로 바뀐다', …)   // 300ms 문턱 자체는 위 단위 시험이 본다
test('읽지 못한 덱은 그 카드(표에서는 그 줄)만 오류로 보이고 나머지는 보인다', …)
test('카드 격자가 기본이고, 표로 바꾼 보기가 주소에 남아 다시 읽어도 같다', …)
test('덱이 없는 목록은 덱이 없다는 문장과 덱을 두는 법을 적은 문서 링크를 보인다', …)
test('한도보다 덱이 많은 목록에서 처음 열었을 때와 스크롤한 뒤에 플레이어가 붙은 카드가 모두 화면 안에 있고, 그 수가 한도를 넘지 않는다', …)
test('스크롤·거르기·표로 바꾸기 뒤에 화면 밖 카드와 걸러진 카드의 플레이어가 걷힌다', …)
test('카드의 플레이어가 그 덱의 첫 정지 자리를 그린다', …)
test('구간이 없는 덱의 카드는 플레이어를 띄우지 않고 그림 자리에 구간이 없다고 적는다', …)
test('플레이어가 그리지 못한 카드는 그 카드만 알리고 나머지 카드는 그린다', …)
test('새 세대 알림을 받으면 목록이 조용히 다시 읽힌다', …)                 // 장면을 고쳐 새 세대를 만든다. 감시에 기대므로 Global Constraints 의 선행 조건을 따른다
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm build && pnpm test:e2e --project=chrome hub-shell`
Expected: FAIL

- [ ] **Step 3: 짓는다**

P1에서 고른 프리셋으로 부품을 다시 만들고(PR에 CLI 판, 날짜, 프리셋을 적는다), 그 방향으로 틀을 짓는다. 우리 쪽 고침은 생성된 부품이 아니라 감싼 부품에 둔다. 라우트 묶음 `(hub)` 의 레이아웃이 `HubProviders` 와 `HubShell` 을 띄운다.

- [ ] **Step 4: PoC를 보인다**

「화면 작업의 PoC」대로 보인다. `/scenes/` 는 지금(1단계 최소판)과 후보를 양옆으로, `/decks/` 와 틀은 후보만 놓는다.

- [ ] **Step 5: 통과하는지 본다**

Run: `pnpm check && pnpm lint && pnpm test:unit && pnpm build && pnpm test:integration && pnpm test:e2e --project=chrome --project=webkit --grep-invert @observe`
Expected: PASS

- [ ] **Step 6: 커밋한다**

```bash
git add -A && git commit -m "feat: 허브 틀과 읽기 전용 /decks/ 를 짓고 /scenes/ 를 틀 안으로 옮긴다"
```

---

### 작업 11: 작업 공간 보기(`workspaces`)

**Files:**
- Create: `src/slices/workspaces/{workspace-name.values.ts,worktree.model.ts,worktrees.server.ts,gate.server.ts,WorkspaceBadge.svelte,index.ts,index.server.ts}` 와 시험
- Create: `src/routes/w/[name]/{+layout.server.ts,+page.server.ts,scenes/…,decks/…,decks/[id]/present/+server.ts,events/+server.ts}`(`/w/<이름>/` 는 그 작업 공간의 `decks/` 로 보낸다)
- Create: `src/slices/stage-build/generation-pool.server.ts`, `src/slices/workspaces/{evict.decide.ts,ports.ts}`; Modify: `src/slices/stage-build/index.server.ts`
- Modify: `src/apps/hub-server/compose.ts`, `src/platform/settings.server.ts`(감시 한도 `HUB_WATCH_LIMIT`, 기본 4), `src/slices/hub-shell/Header.svelte`(작업 공간 이름과 작업 공간 목록 메뉴)
- Modify: `src/slices/scene-catalog/SceneList.svelte`, `src/slices/deck-catalog/DeckList.svelte`(지금은 `/events` 를 고정해 구독한다. `eventsUrl` 속성을 받고 기본값은 `/events` 다. 값이 바뀌면 앞 구독을 닫고 새로 연다. 작업 공간 화면은 `/w/<이름>/events` 를 넘긴다. `DeckList` 는 발표 주소의 앞부분 `presentBase`(기본 `/decks/`)도 받고, 작업 공간 화면은 `/w/<이름>/decks/` 를 넘긴다. 그러지 않으면 작업 공간 목록에서 고른 덱이 라이브 덱으로 열린다)
- Test: `tests/integration/workspaces.test.ts`, `tests/e2e/workspaces.spec.ts`
- Modify: `tests/e2e/scene-watch.spec.ts`(작업 공간의 감시 반영 시간도 잰다. 내용 경로가 링크인 허브에서 네 동작이 화면에 따라오는 시험을 더한다), `tests/integration/scene-scan.test.ts`(파일 링크의 위치 검사), `docs/checks/watch-latency.md`. 감시에 기대는 시험은 Global Constraints 의 선행 조건을 따른다

**Interfaces:**
- 세대 핸들의 자리: `createGenerations` 가 돌려주는 핸들(메서드와 `Response` 를 가진다)은 포트로 넘길 수 없으므로 `stage-build` 안에 둔다. `stage-build` 의 `index.server.ts` 가 `createGenerationPool(o: { settings; builderJs: string; onBuild }): GenerationPool` 을 내보낸다. `GenerationPool = { start(o: { name: string; contentRoot: string }): Promise<{ ok: true } | { ok: false; message: string }>; stop(o: { name: string }): Promise<void>; current(o: { name: string }): Promise<GenerationsJson>; events(o: { name: string }): Response; file(generation: string, path: string): Promise<Response>; closeStreams(): void; close(): Promise<void> }`. `start` 는 처음 열 때 의존성을 설치하고, 작업 공간마다 1단계 `createGenerations` 를 그대로 쓴다(감시를 첫 빌드보다 먼저 건다). 이미 시작한 이름이면 바로 `ok` 다. `current` 는 1단계 `Generations.current()` 처럼 첫 빌드를 기다린 뒤 그 작업 공간의 세대를 준다. `events` 는 그 작업 공간의 빌드 알림을 1단계 `/events` 와 같은 꼴로 흘린다(작업 공간마다 `platform/notify.server.ts` 의 알림 하나). `stop` 은 그 작업 공간의 알림 스트림도 닫는다. `closeStreams` 는 모든 작업 공간의 알림 스트림을 닫고, `compose.ts` 의 `closeStreams` 가 라이브 알림과 함께 부른다(종료 신호에서 스트림부터 닫는 1단계 차례). `current` 는 시작하지 않은 이름이면 던진다. 아래 `requireWorkspace` 가 늘 먼저 연다. `events` 는 작업 공간을 열지 않는다. 시작하지 않았거나 감시 한도로 멈춘 이름이면 204를 돌려준다. 브라우저의 `EventSource` 는 끊기면 저절로 다시 붙는데, 204를 받으면 다시 붙지 않는다(HTML 표준의 SSE 재연결 규칙). 그래서 밀려난 작업 공간을 연 탭이 감시를 되살려 다른 작업 공간을 연달아 밀어내지 않는다. 그 탭은 화면을 다시 읽을 때 페이지의 load가 `requireWorkspace` 로 다시 연다. `file` 은 라이브와 모든 작업 공간이 만든 세대를 세대 id로 찾는다. 라이브는 1단계의 `createGenerations` 를 그대로 쓴다.
- `workspaces` 의 포트(`ports.ts`, JSON만): `StartWorkspaceBuild = (o: { name: string; contentRoot: string }) => Promise<{ ok: true } | { ok: false; message: string }>`, `StopWorkspaceBuild = (o: { name: string }) => Promise<void>`. 배선이 `GenerationPool` 의 `start`·`stop` 을 넣는다.
- Produces(`workspaces/index.server.ts`): `listWorkspaces(contentRoot: string): Promise<WorkspaceListJson>`, `WorkspaceListJson = { workspaces: { name: string; path: string; branch: string | null; openable: boolean }[] }`. `createWorkspaceGate(o: { contentRoot: string; limit: number }, ports: { start: StartWorkspaceBuild; stop: StopWorkspaceBuild }): WorkspaceGate`, `WorkspaceGate = { open(name: string): Promise<{ name: string; path: string } | null>; close(): Promise<void> }`. `open` 은 이름을 목록에서 찾아 경로로 풀고, 한도를 넘으면 가장 오래 열지 않은 것을 `evict.decide.ts` 가 골라 `stop` 한다. 오래된 차례는 `open` 마다 올리는 차례 번호로 정하고 벽시계를 읽지 않는다. 감시 한도의 결정은 `workspaces` 가, 감시와 세대는 `stage-build` 가 갖는다.
- `workspaces/index.server.ts` 는 `requireWorkspace(gate: WorkspaceGate, name: string): Promise<{ name: string; path: string }>` 도 내보낸다. `open` 이 `null` 이면 `@sveltejs/kit` 의 `error(404)` 를 던진다. 배선에는 분기가 없으므로 404 판단은 이 함수가 한다. `.server.ts` 는 바깥 패키지를 import할 수 있으므로 규칙을 고치지 않는다.
- 배선: `/w/[name]/` 아래의 load와 `+server.ts` 는 `events/+server.ts` 만 빼고 저마다 먼저 `requireWorkspace(gate, name)` 을 부른다. 레이아웃의 load와 페이지의 load는 함께 돌고, `+server.ts` 는 레이아웃을 거치지 않기 때문이다. `events/+server.ts` 는 작업 공간을 열지 않고 `pool.events` 만 부른다. 그다음 `scenes/` 는 1단계 `/scenes/` 의 화면 함수에 `await pool.current({ name })` 을 넘기고, `events/+server.ts` 는 `pool.events({ name })` 을 돌려준다. `decks/[id]/present/+server.ts` 는 작업 6의 `present` 에 그 작업 공간의 경로와 `pool.current({ name })` 을, `decks/` 는 `listDecks({ contentRoot: <그 작업 공간의 경로>, scenes: sceneMetasOf(await pool.current({ name })) })` 를 부른다. 작업 공간 목록은 허브 틀 머리줄의 메뉴가 `listWorkspaces` 로 보인다.
- Produces: `/w/<이름>/…` 화면은 머리줄에 작업 공간 이름을 보인다. 라이브 화면에는 보이지 않는다.
- Produces: 감시가 멈춘 작업 공간의 탭은 그 사실과 다시 읽으면 감시가 이어진다는 것을 화면에 알린다. 화면은 응답 코드를 볼 수 없다(`EventSource` 가 알려 주지 않는다). `SceneList`·`DeckList` 는 구독의 `error` 사건에서 `readyState` 가 `CLOSED` 이면 구독이 끝난 것으로 보고 알린다(204를 받으면 브라우저가 다시 붙지 않고 닫는다). `CONNECTING` 이면 다시 붙는 중이므로 알리지 않는다. `CLOSED` 는 204가 아닌 실패 응답에서도 오므로, 문구는 알림이 끊겼다는 것과 다시 읽으면 이어진다는 것을 말하고 감시 한도 때문이라고 단정하지 않는다. 문구는 이 작업이 정하고, Step 4의 PoC에서 소유자가 본다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// tests/integration/workspaces.test.ts — 예제 내용을 복사해 git init 한 임시 내용 리포
it('git worktree list 로 찾은 워크트리가 목록에 나오고 라이브는 빠진다', …)
it('브랜치 이름에 / 가 든 워크트리도 폴더 이름으로 연다', …)
it('폴더 이름이 소문자·숫자·하이픈 꼴이 아니면 openable 이 false 이고 /w/ 로 열리지 않는다', …)
it('다섯째 작업 공간을 열면 가장 오래 열지 않은 것의 감시만 멈춘다', …)   // 같은 밀리초에 연달아 열어도 여는 차례로 고른다
// tests/integration/scene-scan.test.ts 에 더한다(시험 감사)
it('장면 폴더 안의 파일 링크는 목록에 들고, 장면 폴더 밖을 가리키는 파일 링크는 들지 않는다', …)
it('열어 둔 사이에 지워진 워크트리는 null 로 답하고 감시를 걷는다', …)
it('목록에 없는 이름, .. 이나 % 로 감싼 / 가 든 이름은 어느 폴더로도 풀리지 않는다', …)
it('장면·테마·잠금 파일이 라이브와 같은 작업 공간은 라이브의 세대를 그대로 쓴다', …)
// tests/e2e/workspaces.spec.ts
test('머리줄의 작업 공간 메뉴에 워크트리가 나오고, 고르면 /w/<이름>/ 이 그 작업 공간의 덱 목록으로 열린다', …)
test('/w/<이름>/scenes/ 가 열리고 머리줄에 작업 공간 이름이 있다', …)
test('워크트리의 장면을 고치면 그 화면이 따라오고 라이브의 화면은 그대로다', …)   // 작업 공간의 /scenes/ 는 /w/<이름>/events 를 구독한다
test('작업 공간을 바꿔 열면 앞 작업 공간의 알림 구독이 닫힌다', …)
test('작업 공간 다섯을 탭 다섯에 열어 두면 첫째의 감시가 멈추고, 그 탭의 알림 재연결이 204 를 받아 감시를 되살리지 않으며, 그 탭에 감시가 멈췄다는 알림이 보인다', …)   // HUB_WATCH_LIMIT 4. 다섯째 탭을 열기 전에, 첫째 탭에서 그 작업 공간의 events 주소로 가는 204 응답을 기다리는 waitForResponse 를 걸어 둔다(연 뒤에 걸면 놓친다). 서버가 retry: 를 보내지 않아 브라우저 기본 간격만큼 걸리므로 이 시험의 시간 한도를 그만큼 둔다
// tests/e2e/scene-watch.spec.ts 에 더한다(시험 감사)
test('내용 경로가 링크인 허브에서 더하기·고치기·이름 바꾸기·지우기가 화면에 따라온다', …)
test('/w/<이름>/decks/demo/present 가 그 작업 공간의 덱으로 열린다', …)
test('작업 공간의 덱 목록에서 덱을 고르면 새 창이 그 워크트리의 덱을 연다', …)
test('작업 공간의 덱 목록에서 카드의 그림이 라이브의 덱이 아니라 그 워크트리의 덱을 그린다', …)   // 라이브와 워크트리에 id 가 같고 첫 정지 자리가 다른 덱을 둔다. 작업 8b가 고른 카드 그림의 길을 따른다
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm build && pnpm test:integration workspaces scene-scan`
Expected: FAIL(`workspaces`). `scene-scan` 의 파일 링크 시험은 지금 동작을 굳히는 시험이라 고치지 않은 코드에서 통과한다. `scan.server.ts` 의 `isInside` 검사를 뺀 상태에서 실패하는 것으로 그 시험이 거르는지 본다

- [ ] **Step 3: 짓는다**

이름은 `workspace-name.values.ts` 가 꼴을 지키고, 주소의 이름은 목록에 있는 이름일 때만 경로로 푼다. 실제 경로가 내용 리포의 워크트리 목록 밖으로 풀리면 거절한다.

- [ ] **Step 4: PoC를 보이고 감시 반영을 잰다**

작업 공간 이름이 보이는 머리줄을 「화면 작업의 PoC」대로 보인다. 발표용 Mac에서 실제 내용 리포의 워크트리로 라이브와 작업 공간 하나의 감시 반영(네 경우, 3회 중앙값)을 재어 `docs/checks/watch-latency.md` 를 고친다. 2초를 넘는 값이 있으면 머지하지 않고 원인을 찾는다.

- [ ] **Step 5: 통과하는지 본다**

Run: `pnpm check && pnpm lint && pnpm test:unit && pnpm build && pnpm test:integration && pnpm test:e2e --project=chrome --project=webkit --grep-invert @observe`
Expected: PASS

- [ ] **Step 6: 커밋한다**

```bash
git add -A && git commit -m "feat: 워크트리를 작업 공간으로 읽기 전용으로 여는 workspaces 를 더한다"
```

---

### 작업 12: 스킬, Handbook, 진행 기록

**Files:**
- Modify: `skills/authoring-scenes/SKILL.md`, `skills/authoring-decks/SKILL.md`
- Modify: `AGENTS.md`(관문 명령에 `pnpm check:scenes` 를 더할 때만)
- Modify: `docs/handbook/{purpose,architecture,domain,verification,operations,index}.md`, `docs/superpowers/plans/2026-12-11-presentation-hub-roadmap.md`, `docs/superpowers/plans/2026-12-11-hub-interface-and-design-stack.md`(P1의 결정, 10절의 실행 자리)
- Test: `tests/integration/skills.test.ts`(1단계 시험이 새 스킬도 보고, 스킬에 실린 예제 장면이 빌더의 정적 검사를, 예제 덱이 `deck-catalog` 의 검사를 통과하는지 본다. 그려 보는 검사는 작업 9의 `tests/e2e/check-scenes.spec.ts` 가 본다. 설계 15.3절)

각 PR은 그 PR이 바꾼 현재 상태를 같은 PR에서 Handbook에 맞춘다(`AGENTS.md`). 이 작업은 마지막 PR에서 남은 것을 맞추고 단계를 닫는다.

- [ ] **Step 1: 스킬을 맞춘다**

스킬은 그것을 바꾼 PR이 함께 고쳤다(작업 1·3·6은 `authoring-decks`, 작업 2·4a·9는 `authoring-scenes`). 이 작업은 두 스킬이 지금 구현과 맞는지 다시 읽고, 전환 종류와 2단계에 교차로 그리는 것처럼 여러 작업에 걸친 줄을 맞춘다. 스킬에는 git 명령과 기기 경로를 적지 않는다.

- [ ] **Step 2: Handbook과 로드맵을 맞춘다**

| 파일 | 고칠 곳 |
|---|---|
| `purpose.md` | 「지금 어디까지 왔나」의 `main` 줄과 2단계 줄 |
| `architecture.md` | 「초기 슬라이스」 표(`media` 최소판과 `scene-check` 를 2단계에), 「2단계에서 들어온 것」, `scene-kit` 의 두 면, `hub-ui` 규칙 |
| `domain.md` | 판 옮기기의 소유, 이징 이름과 기본 이동 시간, 캡처 창구, 작업 4a가 정한 움직임 규칙 |
| `verification.md` | 「현재 `main`의 관문」, 「2단계 재생」의 '채택한 목표' 문장을 현재 실재로 |
| `operations.md` | 「허브 서비스 운영」의 2단계 부분을 현재 실재로, `ops/` 의 자리 |
| `index.md` | catalog의 해당 줄 |
| 로드맵 | 진행 기록의 2단계 줄, 2단계 절의 세부 계획 문장 |
| 허브 화면 계획 | P1의 결정. 10절 표의 실행 자리 칸에서 shadcn 연기 시험(설치·`svelte-check`·빌드는 `check`, 대화창은 e2e 잡)과 장면 CSS(정적 규칙은 `check`, 그려 보기는 `e2e-chrome`) |

- [ ] **Step 3: 관문 전체를 돌린다**

Run: `pnpm check && pnpm lint && pnpm test:unit && pnpm build && pnpm test:integration && pnpm test:e2e --project=chrome --project=webkit --grep-invert @observe && pnpm check:scenes`
Expected: 모두 통과

- [ ] **Step 4: 커밋한다**

```bash
git add -A && git commit -m "docs: 2단계가 바꾼 현재 상태를 스킬과 Handbook, 로드맵에 맞춘다"
```

---

## 로드맵 대조표

로드맵 「2단계 재생」의 줄마다 이 계획에서 맡는 자리다.

**작업**

| 로드맵 | 맡는 곳 |
|---|---|
| 1 덱 읽기와 검사: Valibot 스키마와 도메인 타입 | 작업 1(`deck-catalog`), 작업 3(`timeline` 의 parser) |
| 1 슬라이스마다 제 해석 코드, 계약 시험, `accept`/`reject` 모음, 2단계는 받기만 | 작업 1, 작업 3(계약 시험에 `timeline` 을 붙임) |
| 1 `v` 판 옮기기, `sceneVersion` 과 `migrate` | 작업 1(`v`), 작업 2(`migrate` 꼴 검사), 작업 4a(`migrate` 부르기) |
| 1 검사(멈춤점 순서, `range` 안, `range[0]` 과 같은 멈춤점, id 겹침, 장면 칸) | 작업 1 |
| 1 안정된 꼴로 쓰기 | 작업 1(`formatDeck`) |
| 1 없는 장면의 구간을 지우지 않는다 | 작업 1(`unknown-scene` 경고), 작업 6(파일 바이트 시험) |
| 2 칸 `number`·`color`·`list`·`select`, 씨앗 난수, 이징 이름표, 캔버스 둘 | 작업 2 |
| 3 펴기, `part` 기준 시각, 진행도 보간, 이어 가기 짝 | 작업 3 |
| 4 엔진은 `svelte` 를 import하지 않는다 | Global Constraints, 작업 2(`core` 면과 규칙) |
| 4 앞·지금·다음 구간, `getAnimations()`, 배율과 기기 픽셀 비율 | 작업 4a |
| 4 `phase`, 이동 번호와 `ready()`(취소, 시간 넘김, `fonts.ready`) | 작업 4a(`settle`, `phase`), 작업 4b(이동 번호) |
| 4 흐르는 시계와 건너뛸 때의 기준 시각 | 작업 4b |
| 4 입력 규칙(`event.code`, 움직이는 중의 다음, 바로 가는 이전, `Home`·`End`, `auto`) | 작업 4b |
| 4 WebGL 컨텍스트 놓기, '없는 장면' 자리 표시 | 작업 4a |
| 5 자르기·페이드·교차·이어 가기, 짝 없는 이어 가기와 없는 종류는 교차 | 작업 5 |
| 6 발표 화면은 세대의 정적 파일, `/decks/<id>/present`, 전체화면과 Safari 접두어, `:fullscreen`·`::backdrop`, 해시, `window.__deck` | 작업 6 |
| 7 기본 장면 셋과 `placeholder`, 아홉 정지 자리 예제 덱, 예제 매체, `/media/<sha256>` | 작업 7(`check:scenes` 에 넘기는 `readMedia` 포함) |
| 8 허브 토큰은 이 리포가 갖는다, 8a는 기본 프리셋, P1 값은 8b | 작업 8a, 작업 8b |
| 8a 스택, `components.json`·`cn`, 허브 토큰 두 파일, `HubProviders.svelte`, iframe과 덮개, `@scope` 없음, 기본 테마와 `themeContract`, 내용 테마·글꼴, 세대 빌드의 테마 정적 검사 | 작업 8a(`themeContract` 이름 목록은 작업 2). PR C로 들어왔다. 덮개는 `src/hub-ui/parts/CoveredFrame.svelte` 이고, 시험용 페이지의 화면 부품은 `scene-catalog` 에 있다 |
| P1 시안 | P1 |
| 8b 프리셋으로 다시 만들기, 사이드바, 머리줄, 명령 팔레트, 단축키 표, 토스트, 어두운 모드 단추, `/decks/`, `/scenes/` 옮기기, 읽기만 하는 `/decks/` | 작업 8b(허브 화면 계획 6.2절의 거르개 한 줄과 뼈대 포함) |
| 9 `check:scenes` 의 모든 항목 | 작업 9(장면 CSS 규칙은 `scene-css.decide.ts`, 금지 API는 빌더의 검사를 넓힌다. 매체는 `readMedia` 포트로 내주고, 미리보기가 없는 장면은 `skipped` 로 적는다. `.hub/check` 는 배선 `src/apps/cli/content-check.ts` 가 포트로 잇는다) |
| 10 운영 | 작업 10(CI 시간 상한과 러너 판, `snapshots.yml`, 시간에 기대는 통합 시험 셋도 PR A에서) |
| 11 작업 공간 보기(목록은 머리줄 메뉴), 감시 한도 4 | 작업 11 |

**검사**

| 로드맵 검사 | 맡는 곳 |
|---|---|
| 1–3 단위 시험(아홉 자리, 4와 7, 원본 없는 이어 가기, 원본 후보 여럿) | 작업 3 |
| 판 옮기기 단위 시험(읽으면 옮겨지고 저장하면 새 판) | 작업 1(`v` 와 `formatDeck`), 작업 4a(`sceneVersion` 과 통합 시험 `scene-migrate`). 덱 저장 API는 6단계 |
| 키로 1에서 9까지와 1로, 바로 건너뛰기(해시, `Home`·`End`, 앞뒤로 멀리) | 작업 6 |
| 건너뛰기·이전 화면이 기준 화면과 같다(엔진별 기준 이미지와 허용 오차) | 작업 6(기준 이미지. `animations: 'allow'`), 작업 10(`snapshots.yml` 과 러너 판 고정) |
| 앞으로 재생해 도착한 화면의 진행도 부분 | 작업 6(`data-progress-part`) |
| 4와 7이 같은 화면, 빈 화면·콘솔 오류·넘침 없음 | 작업 6 |
| 짝이 안 맞는 이어 가기가 교차로 | 작업 5 |
| 없는 장면이 자리 표시로, 덱 파일 바이트 그대로 | 작업 4a(자리 표시), 작업 6(e2e와 파일 바이트) |
| 내용 리포의 테마와 글꼴이 무대에 | 작업 8a(`theme-scope.spec.ts`) |
| WebGL 스무 번 | 작업 4a(e2e `stage`. 두 구간을 스무 번 옮기며 마흔 번 올렸다 내린다. 컨텍스트 경고가 Chrome 에는 없고 WebKit 에는 정해진 짝으로만 남는다) |
| 허브 화면(허브 화면 계획 10절) | 아래 표 |
| CSS 애니메이션 다루기(Chrome·WebKit) | 작업 4a |
| 8a: 입력 시험 넷, 테마 범위, 테마 정적 검사, shadcn 연기 시험, 디자인 규칙 린트, 토큰·패키지 정책 | 작업 8a. PR C로 들어왔다 |
| 8b: 기준 이미지(1440 밝게·어둡게, 1100, 1920), 390px, axe(`@axe-core/playwright` 는 PR C에서 8b로 미뤘다), 키보드(한글 `?`), 보기 상태 주소, 얕은 이동 | 작업 8b |
| `check:scenes` 가 기본 장면 셋에서 통과 | 작업 9 |
| 운영: 강제 종료, 로그아웃·로그인, 다른 테일넷 기기, Vite 없음 | 작업 10 |
| 작업 공간: 임시 내용 리포의 워크트리, `/w/<이름>/`, 고치면 따라오고 라이브는 그대로 | 작업 11 |

**소유자에게 보일 것, 문서**

| 로드맵 | 맡는 곳 |
|---|---|
| P1 시안 후보(8a와 8b 사이) | P1 |
| 발표 화면(정지 자리 아홉) | 작업 6 Step 5 |
| `/decks/` 와 허브 틀 | 작업 8b Step 4 |
| 테일넷 주소 | 작업 10, 「화면 작업의 PoC」 |
| 스킬: 덱 파일, 되감기 불변식과 기준 시각, 움직임, 준비됨, `check:scenes`, `progress`·`phase` | 바꾼 PR이 함께 고친다. 덱 파일은 작업 1·3·6, 칸과 이징은 작업 2, 되감기·움직임·준비됨·`progress`·`phase` 는 작업 4a, `check:scenes` 는 작업 9. 작업 12가 마지막에 맞춘다 |

**허브 화면 계획 10절에서 2단계인 검사**

| 검사 | 맡는 곳 |
|---|---|
| 허브에 넣은 플레이어(입력 넷, 밝게·어둡게, 옮겨 붙은 대화창) | 작업 8a |
| 플레이어에 허브 스택 없음 | 작업 8a |
| 테마 범위(브라우저, 정적 검사와 실패 예) | 작업 8a |
| shadcn 연기 시험 | 작업 8a. 설치·`svelte-check`·빌드는 CI `check` 잡, 대화창을 여는 부분은 브라우저가 있는 e2e 잡에서 돈다. 작업 12가 허브 화면 계획 10절의 실행 자리 칸을 이 나눔에 맞춘다 |
| 디자인 규칙 린트, 토큰, 패키지 정책 | 작업 8a |
| 장면 CSS | 작업 9. 정적 규칙은 빌더의 검사라 CI `check` 잡(단위·통합 시험)에서, 그려 보는 `check:scenes` 는 `e2e-chrome` 잡에서 돈다 |
| 허브 화면 기준 이미지, 접근성, 보기 상태 주소, 키보드만으로 걷기(틀) | 작업 8b. 기준 이미지를 만드는 `snapshots.yml` 은 작업 10 |
| slop·줄바꿈 검사, 실제 Safari | 「화면 작업의 PoC」(작업 6, P1, 8b, 11) |

**설계 항목 표에서 2단계인 줄**

| 설계 항목 | 맡는 곳 |
|---|---|
| 2절 기준 1·7, 기준 4(검사) | 작업 6, 7, 9 |
| 5.2절 서비스 | 작업 10 |
| 5.5절 Tailwind·shadcn-svelte, 허브 토큰 | 작업 8a, 8b |
| 9절 발표 화면, 9.2절 넣은 플레이어와 덮개 | 작업 6, 8a |
| 13절 테마 뿌리와 `themeContract`, 배치 값과 차트 꼴, 내용 테마·글꼴 | 작업 2(이름. 배치 값과 차트 꼴 포함, 소유자 결정 2026-12-13), 8a(기본 테마의 값), 7(기본 장면이 배치 값을 쓴다) |
| 17절 테마 범위(공개 CI, 세대 빌드), 허브 화면 검사 | 작업 8a, 8b |
| 허브 화면 계획의 P1 | P1 |
| 6.2절 덱 파일, 16절 판 옮기기, 없는 장면 | 작업 1, 4a, 6 |
| 6.3절 움직임과 시계, 기준 시각, 준비됨, 캔버스 | 작업 2, 3, 4a, 4b |
| 6.4절 자르기·교차·이어 가기 | 작업 5 |
| 6.5절 입력 | 작업 4b |
| 6.6절 `part` 짝 검사 | 작업 3 |
| 9절 발표 주소와 전체화면, 10.2절 `seek`·`ready` 창구 | 작업 6 |
| 12절 `/media/` 와 예제 매체 | 작업 7 |
| 14절 틀과 `/decks/`, 라우트 묶음, 명령 팔레트 | 작업 8b |
| 15.1절 운영, 서비스 설치 | 작업 10 |
| 15.2절 작업 공간(목록과 읽기 전용 보기) | 작업 11 |

## 2단계를 마치는 기준

- CI의 `check`, `e2e-chrome`(`check:scenes` 포함), `e2e-webkit` 이 통과한다. 아키텍처 시험의 규칙이 모두 위반 예시에서 걸리고(이 단계에 더한 `hub-ui` 규칙, 넓힌 `engine-no-svelte`·`wiring-logic` 포함), `src/` 의 위반이 0이다. 계약 시험이 통과한다.
- Handbook 「2단계 재생」의 관문 열 줄이 모두 통과한다. CSS 애니메이션 관문이 통과하지 못했으면 설계를 다시 정한 결정 기록이 있다.
- 발표용 Mac에서 서비스 확인 네 줄(`docs/checks/hub-service.md`)을 마지막 PR까지 들어간 빌드로 다시 돌려 통과한다. 로그아웃·로그인은 작업 10에서 확인하지 못했으므로 이때 처음 확인한다(서비스가 로그인 때 새 pid로 뜬다). 이때는 발표 주소, `/decks/`, `/media/`, `/w/<이름>/` 와 그 자원까지 받아지는지 본다. 또 실제 내용 리포의 워크트리로 잰 감시 반영(라이브와 작업 공간, 네 경우 3회 중앙값)이 모두 2초 이하다.
- 발표용 Mac의 실제 Safari로 발표 주소와 허브 화면을 한 번씩 열어 본 결과를 PR에 적었다.
- 소유자가 P1에서 방향을 골랐고, 발표 화면(정지 자리 아홉), `/decks/` 와 허브 틀, 작업 공간 표시의 PoC와 테일넷 주소를 보았다.
- 스킬, Handbook, 로드맵의 진행 기록이 2단계의 현재 실재와 맞는다.

## 이 단계에서 하지 않는 것

- 전체 예제 덱을 구운 파일의 실제 Safari 확인은 5단계다. 이 단계의 PR B·D1·D2는 1단계의 최소 검증판으로 확인한다(Global Constraints).
- 모핑, 밀기·확대, 발표자 보기와 `BroadcastChannel`, 미리 불러오기의 완성은 4단계다. 덱 파일이 바뀌었다는 알림과 그에 따른 `/decks/` 다시 읽기는 3단계의 바뀜 알림이다. 덱 저장과 편집기, 새 덱·덱 복제는 6단계다.
- 내용 리포는 이 단계의 작업이 고치지 않는다. 실제 내용 리포의 워크트리로 도는 시험은 1단계처럼 그 시험만의 이름으로 더한 파일만 다루고 끝에 지운다.
