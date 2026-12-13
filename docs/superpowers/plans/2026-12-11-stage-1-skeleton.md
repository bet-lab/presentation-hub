# 1단계 골격 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 슬라이스 구조의 리포 골격을 세우고, 설계가 가장 먼저 확인하라고 한 두 가지를 실제로 돌려 본다. 하나는 장면 빌드와 감시이고, 다른 하나는 오프라인 발표의 최소판이다.

**Architecture:** 코드는 서로 import하지 않는 슬라이스(`src/slices/`)로 나누고 배선(`src/apps/`, `src/routes/`)만 잇는다. 허브는 `adapter-node` 프로덕션 빌드를 `node` 로 띄운다. 장면은 서버가 띄운 빌더 프로세스가 플레이어와 함께 프로덕션 조건으로 묶어 세대로 내주고, 감시 빌드가 새 세대를 만들면 화면이 따라온다. 굽기는 같은 빌더로 청크 하나를 받아 HTML 한 파일로 조립한다. 발표 화면과 발표자 보기는 세션 토큰과 재시작 번호로 잇고, 이 단계에서는 `file://` 에서 쓰는 운반(`MessageChannel` 포트)만 짓는다.

**Tech Stack:** SvelteKit 3.5.2(`@sveltejs/adapter-node`), Svelte 5.60, Vite 8.4(rolldown), TypeScript 6.0, pnpm, Valibot, Vitest 5, Playwright 1.65(Chrome 채널·WebKit), ESLint 10 + typescript-eslint, jsdom, acorn, pngjs, safaridriver(W3C WebDriver), ffmpeg(시험 매체를 만들 때만)

**Spec:** `docs/superpowers/specs/2026-12-11-presentation-hub-design.md` 의 18절 1단계. 구조는 5.2절·6.3절·7절·9.1절·10.1절, 검사는 17절이다. 단계 전체의 순서는 `docs/superpowers/plans/2026-12-11-presentation-hub-roadmap.md` 에 있다.

**승인 근거:** 설계 문서의 '승인' 절(재설계의 고침, 2026-12-12). 이 계획은 2026-12-12에 다시 썼다. 재설계보다 먼저 쓴 옛 판과 그 초안 구현(PR #3, 브랜치 `feat/stage-1-skeleton`)은 머지하지 않는다. PR #3의 코드는 참고 자료다. 작업마다 '참고할 원본'에 같은 일을 하던 파일을 적었다. 옮겨 쓸지 새로 쓸지는 짓는 쪽이 파일마다 정한다. 원본은 `git show origin/feat/stage-1-skeleton:<경로>` 로 읽는다.

## 넘겨받는 사람에게

이 계획은 설계를 맡은 세션이 쓰고, 구현은 다른 세션이 이어받아 짓는다. 읽는 차례와 손댈 수 있는 범위는 이렇다.

- **먼저 읽을 것.** `AGENTS.md`, `docs/handbook/index.md`, 그리고 Handbook의 `architecture.md` 와 `verification.md` 「1단계 관문」. 설계 문서는 작업이 가리키는 절만 읽는다.
- **바꿀 수 없는 것.** 「Global Constraints」와 Handbook의 불변식이다. 이것과 부딪히면 구현을 멈추고 소유자에게 알린다. 결정을 바꾸려면 새 결정 기록이 필요하다.
- **바꿔도 되는 것.** 「계획에서 정한 것」의 값, 파일 이름과 쪼갬, 함수 시그니처, 작업의 차례다. 지으면서 더 나은 길이 보이면 바꾸고, 바꾼 것을 그 PR의 설명과 이 표에 적는다.
- **합격 기준.** 「1단계를 마치는 기준」과 Handbook의 「1단계 관문」이다. 작업마다의 시험 목록은 그 기준에 닿는 한 가지 길이다.
- **시작하는 조건.** 이 계획과 그것이 전제하는 문서(PR #8–#11)가 `main` 에 머지된 뒤에 작업 1을 시작한다. 이 계획이 따르는 결정 기록 ADR-0019(구조 규칙의 세부: 공개 면 둘, 배선이 import할 수 있는 것, 이름으로 구분되는 클래스)는 2026-12-12 승인됐다. 역할 표가 패키지에 거는 범위와 브라우저에 실리는 배선의 범위를 적은 ADR-0021도 같은 날 승인됐다.
- **시작하는 곳.** 위 조건이 맞은 `main` 에서 새 브랜치를 딴다. PR #3의 브랜치 위에 쌓지 않는다.
- **PR #3의 코드.** 살려야 하는 것이 아니다. 그대로 쓸 만한 것은 실제 Safari 시험의 하네스(`tests/safari/`), 굽기의 글 가리기와 매체 계획, 발표자 연결의 판정과 시험 목록이다. 개발 서버에 맞춘 Vite 플러그인(`vite/scenes/`)은 새 빌더와 구조가 달라 옮길 것이 적다.

## Handbook에서 이어받는 것

- **현재 권위와 상태.** `main` 에는 문서만 있다. 코드, 패키지 매니페스트, CI 설정이 없다(`docs/handbook/purpose.md` 「지금 어디까지 왔나」). 이 계획의 작업은 모두 새 파일을 만든다. 고칠 기존 파일은 `AGENTS.md` 와 Handbook뿐이다.
- **지켜야 할 현재 불변식.** 슬라이스 사이 import 0과 배선 규칙, 역할 접미사, 타입 규칙 여섯(`docs/handbook/architecture.md` 「1차 구조」, 「파일 역할과 타입 모델링」). 장면의 import 규칙(같은 문서 「장면의 import 규칙」). 구운 HTML은 실행 코드를 모두 품고 네트워크를 쓰지 않는다(같은 문서 「불변식」). 발표 화면이 두 창의 정본이다(`docs/handbook/domain.md` 「발표 화면과 발표자 보기 통신 프로토콜」). 공개 리포 위생(`docs/handbook/operations.md` 「공개 리포지토리 위생」).
- **설계 이유와 제약.** 이 단계의 두 확인 가운데 하나라도 통과하지 못하면 그 부분의 설계부터 다시 정한다(설계 18절). 합격 기준은 `docs/handbook/verification.md` 「1단계 관문」이 정본이다.
- **충돌·미확인.** 감시 빌드가 화면에 닿는 시간의 합격 기준은 이 단계에서 잰 값으로 정한다(작업 6, 작업 12). Safari가 data URL 영상을 탐색하는지는 돌려 봐야 안다(작업 9, 작업 10).

## Global Constraints

- 이 리포는 공개다. 비공개 발표 내용, 모은 참고 자료, 다른 곳의 발표 자료를 넣지 않는다. 커밋 메시지와 문서에 작업 기록(대화 원문, 기기의 작업 경로, 생성 비용)을 적지 않는다. 비공개 내용 리포의 이름도 적지 않는다. 시험 오류 원문을 문서에 옮길 때는 기기 경로와 비공개 리포의 식별자를 지운다(설계 4절).
- 판: SvelteKit 3.5.2 이상, Svelte 5.60 이상, Vite 8.4 이상, Node 22.17 이상(`engines.node` 는 `>=22.17`), TypeScript는 6.0대(`~6.0.3`). 쓰는 판은 `pnpm-lock.yaml` 로 고정한다(설계 5.5절). 검사를 돌리는 Node는 26.x의 정확한 판 하나(26.5.0)다. 허브를 돌리고 발표하는 Mac의 Node와 같은 판이고, 22는 2027-04에 지원이 끝나기 때문이다(소유자 결정, 2026-12-12). `.node-version` 과 CI가 같은 판을 쓰고, `package.json` 의 `packageManager` 에 pnpm의 정확한 판을 적는다. `engines.node` 의 범위에 드는 다른 판(22, 24와 23, 25 같은 홀수 판)은 시험하지 않으므로 된다고 적지 않는다.
- SvelteKit의 설정은 `vite.config.ts` 의 `sveltekit()` 에 둔다. SvelteKit 3은 `svelte.config.js` 를 읽지 않는다(설계 5.5절).
- 운영하는 서버 프로세스에 Vite 개발 서버가 없고, 서버 프로세스는 `vite` 모듈을 불러오지 않는다. `vite` 는 빌더 프로세스만 불러온다. 브라우저 시험은 `pnpm build` 가 만든 프로덕션 빌드를 `node` 로 띄워 돈다(설계 5.2절).
- 슬라이스는 다른 슬라이스를 import하지 않는다. `platform` 이나 `scene-kit` 을 거치는 길도 센다. 배선 파일은 슬라이스에서 공개 면(`index.ts`, `index.server.ts`)만 import하고 `if`, `switch`, 삼항 연산, 반복문, `try`, 클래스 선언이 없다. 배선 `.svelte` 에는 `{#if}` 와 `{#each}` 가 없다(설계 7.1절).
- 슬라이스 안의 모든 파일은 역할 접미사를 가진다. `.values.ts` `.model.ts` `.decide.ts` `.wire.ts` `.server.ts` `.client.ts` `.svelte` `.svelte.ts` `ports.ts` `index.ts` `index.server.ts` `.test.ts`(설계 7.1절, ADR-0019). 접미사마다 import할 수 있는 리포 안의 대상은 Handbook 「역할 접미사」 표가, 패키지와 Node 내장 모듈은 ADR-0021의 표가 정한다. `.values.ts` `.model.ts` `.decide.ts` `ports.ts` `index.ts` 는 바깥 패키지를 import하지 않고, `.wire.ts` 는 Valibot만, `.test.ts` 는 `vitest` 만 import한다. `scene-kit` 은 리포 안의 기반이라 이 표가 아니라 `scene-kit-user` 규칙을 따른다.
- 도메인 타입에 `status`, `kind`, `type`, `reason`, `code` 필드와 상태를 가르는 enum·boolean을 두지 않는다. `.model.ts` 와 `.decide.ts` 는 원시 타입을 받지도 돌려주지도 않는다. 예상된 실패는 값으로 돌려준다. `as`(`as const` 는 뺀다), `any`, `!`, `@ts-ignore`, `@ts-expect-error` 를 쓰지 않는다. 값 클래스와 경우별 클래스는 그 클래스만의 비공개 멤버를 가져 구조가 같아도 서로 대입되지 않는다(설계 7.3절, ADR-0019).
- 엔진 슬라이스(`stage`, `presenter-link`)에는 `.svelte` 파일과 `.svelte.ts` 파일이 없고 `svelte` 와 `svelte/*` 를 import하지 않는다(ADR-0021). `scene-kit` 을 import하는 슬라이스는 `stage` 뿐이다.
- 상대 경로 import에는 언제나 확장자를 붙인다(`./scene-id.values.ts`). 패키지 이름과 SvelteKit이 내주는 모듈(`$app/state`)에는 붙이지 않는다.
- 장면은 `mount(target, input)` 을 내보내는 모듈이다. 장면은 `setTimeout`, `setInterval`, `requestAnimationFrame`, `Date.now`, `performance.now`, `Math.random`, `svelte/motion` 의 `tweened`·`spring` 을 쓰지 않는다. 한 번만 부르는 것과 별칭이나 `window.`·`globalThis.` 를 거쳐 부르는 것도 같다. 한 프레임을 기다려야 하면 `scene-kit` 의 `nextFrame()` 을 쓴다. 매체를 `fetch` 로 읽지 않고, 넘김 키를 처리하지 않으며, `vw`·`vh`·`rem`·`em` 을 쓰지 않는다(설계 6.3절).
- `@presentation-hub/scene-kit` 과 `svelte` 는 허브의 것 하나로 푼다. 내용 폴더의 `package.json` 이 이 둘을 적으면 거절한다(설계 7.2절).
- 논리 캔버스는 폭 1280, 높이 720 또는 800이다. 영상은 무음으로 재생한다.
- 구운 HTML은 바깥 모듈이나 스타일시트를 하나도 요청하지 않는다(설계 10.1절).
- 화면 규칙: 둥근 모서리 상자에 한쪽 강조선을 달지 않는다. 링크·버튼 글 옆에 화살표를 달지 않는다. 화면에 제작 메모를 넣지 않는다.
- 시험 명령에서 파일 거르개는 `--` 없이 넘긴다(`pnpm test:unit scene-id`).
- 커밋 메시지는 `<종류>: <한국어 요약>` 꼴이다(`feat:`, `test:`, `chore:`, `docs:`, `ci:`).

## Review Focus

시험이 따로 겨누지 않으면 놓치기 쉬운 입력 다섯이다. 줄마다 그 시험을 맡은 작업을 적었다.

1. **반쯤 쓰인 장면 폴더.** `scene.ts` 만 있는 폴더, 이름 규칙에 맞지 않는 폴더(대문자·공백·한글), `.DS_Store` 나 편집기 임시 파일이 생겨도 목록에 유령 항목이 생기지 않고 빌드가 멈추지 않는다. 파일이 다 갖춰지면 그때 나타난다. → 작업 4(단위), 작업 6(e2e)
2. **깨진 장면과 멈춘 빌더.** 문법이 깨진 바깥 장면을 저장해도 서버가 살아 있고 앞 세대를 계속 내준다. 고치면 새 세대가 온다. 빌더 프로세스가 죽거나 제한 시간을 넘겨도 서버는 요청에 답한다. → 작업 5(통합), 작업 6(e2e)
3. **심볼릭 링크.** 내용 경로를 링크·상대 경로·끝 슬래시로 줘도 같은 폴더로 푼다. 장면 폴더 안의 링크가 장면 뿌리 밖을 가리키면 빌드가 그 import를 거절한다. → 작업 4, 작업 5
4. **구운 파일에 넣는 글에 `</script>` 나 `<!--` 가 든 경우.** HTML이 깨지지 않고 글이 그대로 보인다. → 작업 7(단위), 작업 9(브라우저)
5. **발표자 보기를 두 번 열거나 팝업이 막힌 경우, 한글 입력 상태에서 `P` 를 누른 경우.** 창은 하나만 뜬다. 막히면 '발표자 보기 열기' 버튼이 보인다. `key` 가 `ㅔ` 여도 `code` 가 `KeyP` 면 연다. → 작업 8, 작업 9

## 계획에서 정한 것

설계가 만드는 쪽에 맡겼거나 1단계에서 정해야 하는 자리다. 바꿀 수 있다.

| 자리 | 정한 것 | 까닭 |
|---|---|---|
| `stage` 슬라이스의 최소판 | 장면 하나를 mount하고 논리 캔버스의 배율을 맞추는 부분만 1단계에 짓는다. 준비됨 알림, 전환, 재생 시계는 2단계다 | 설계 7.1절의 표는 `stage` 를 2단계에 두었다. 그러나 `scene-kit` 을 import할 수 있는 슬라이스가 `stage` 뿐이라, 장면을 화면에 띄우는 두 확인이 이 슬라이스 없이는 성립하지 않는다. Handbook의 「초기 슬라이스」 표는 이 조정을 이미 담았다 |
| `src/hooks.server.ts` | 배선으로 본다. `src/apps/hub-server/hooks.ts` 를 다시 내보내는 한 줄만 둔다 | SvelteKit이 이 자리에서 찾는다. 배선은 다른 배선 파일을 import할 수 있고, 다시 내보내기도 import로 센다(ADR-0019). 아키텍처 시험의 배선 목록에 더한다 |
| 슬라이스의 공개 면 | 브라우저에 실릴 수 있는 면은 `index.ts`, 서버 면은 `index.server.ts` 다. `index.ts` 에서 `.server.ts` 로 닿는 import 경로가 없다. 브라우저에 실리는 배선(작업 2의 `public-face` 가 적은 진입점에서 닿는 배선)은 `index.ts` 만 import한다 | SvelteKit은 브라우저 코드에서 서버 전용 모듈에 닿는 import 경로를 빌드에서 거절한다. 쓰지 않는 export여도 같다(ADR-0019) |
| 단위 시험의 자리 | 슬라이스 안에 `<이름>.test.ts` 로 둔다. 여러 슬라이스나 서버를 함께 띄우는 시험은 `tests/integration/`, 구조 시험은 `tests/architecture/` 다 | 설계 7.1절의 접미사 표에 `.test.ts` 가 있다 |
| `scene-kit` 을 푸는 법 | `src/scene-kit/` 에 `package.json`(이름 `@presentation-hub/scene-kit`, `exports` 는 `./index.ts`)을 두고 pnpm 작업 공간 패키지로 잇는다 | Node, Vite, TypeScript가 별칭 없이 같은 파일로 푼다. 모듈이 한 벌이다 |
| 내용 폴더의 설치 | `pnpm install --frozen-lockfile --ignore-workspace --dir <내용 폴더>`. `examples/content` 는 허브의 pnpm 작업 공간에 넣지 않는다. 설치를 마치면 `package.json` 과 잠금 파일을 합친 해시를 `node_modules/.hub-install-hash` 에 적고, 빌드마다 세대를 찾기 전에 이 해시를 견준다. 다르면 다시 설치한다 | 내용 리포는 제 잠금 파일을 가진 패키지다(설계 7.2절). `examples/content` 가 허브 폴더 안에 있어도 따로 설치되게 한다 |
| Svelte 없이 쓰는 장면의 파일 | `mount.ts` 가 `mount` 를 내보낸다. `Scene.svelte` 와 `mount.ts` 가 함께 있으면 거절한다 | 설계 6.3절은 '`mount` 모듈을 둔다'까지만 정했다 |
| 장면 id | 폴더 이름이 id다. 꼴은 `^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$` 다. `scene.ts` 의 `id` 가 폴더 이름과 다르면 빌드가 거절한다 | 목록을 만들 때 장면 코드를 돌리지 않아도 된다. `--` 는 변형이다(설계 6.3절) |
| 무시하는 폴더 | `.` 나 `_` 로 시작하는 항목과 `node_modules` 는 조용히 건너뛴다. `scene.ts` 가 없거나 그리는 파일이 없는 폴더도 건너뛴다 | 운영체제 파일과 쓰다 만 폴더를 목록에서 뺀다 |
| 세대의 자리와 id | `<HUB_CACHE_DIR>/generations/<세대 id>/`. `HUB_CACHE_DIR` 이 없으면 운영체제의 사용자 캐시 폴더 아래 `presentation-hub/` 다. 세대 id는 허브 판(허브 체크아웃의 커밋, 없으면 `package.json` 의 판), 두 장면 뿌리와 두 테마 뿌리(`src/themes/`, 내용 폴더의 `themes/`)의 파일, 내용 폴더의 잠금 파일을 합쳐 sha256한 앞 16자다. 파일마다 뿌리의 역할(허브 장면, 내용 장면, 허브 테마, 내용 테마), 뿌리 기준의 상대 경로, 길이, 바이트를 경로 차례로 넣는다. 기기의 절대 경로는 넣지 않는다. 없는 뿌리는 빈 것으로 본다. 뿌리 아래에서 `.` 으로 시작하는 항목과 `node_modules` 는 넣지 않는다. 무엇을 넣는지는 parser 하나(`generation.values.ts` 의 `TrackedPath.parse`)가 정하고 세대 id와 감시가 그 parser를 함께 쓴다. `.model.ts` 에 두면 글자 경로를 받는 시그니처가 `no-primitive` 에 걸린다. 설치가 맞는지는 세대를 찾기 전에 따로 본다(아래 '내용 폴더의 설치') | 설계 5.2절. 같은 소스는 같은 세대다. 경로를 넣지 않으면 폴더 이름만 바꾼 변화가 같은 id가 되어, 앞 세대가 그대로 나가고 id 검사가 돌지 않는다 |
| 세대의 목록 파일 | `manifest.json`: `{ "id", "player": { "html", "js", "css" }, "scenes": { "<장면 id>": { "js", "css": [], "preview": <preview.json 의 내용 또는 null> } }, "themes": { "<테마 id>": { "css" } } }`. 경로는 세대 폴더 기준의 상대 경로다. 세대 빌드는 허브의 Vite 설정을 읽지 않는다(`configFile: false`). `root` 는 플레이어 HTML이 있는 폴더(`src/apps/player/`)이고 장면 진입점은 절대 경로로 준다. `base: './'` 를 주어 플레이어 HTML과 CSS가 세대 폴더 기준으로 자산을 찾게 한다. 그래서 `player.html` 이 세대 폴더의 맨 위에 놓인다. 두 테마 뿌리의 `<테마 id>/theme.css` 는 해시 이름으로 세대에 싣고 목록에 적는다. 두 뿌리에 같은 테마 id가 있으면 장면과 같이 빌드를 거절한다(`duplicate-theme-id`). 목록의 열쇠가 하나라 둘을 함께 실을 수 없다. 테마를 골라 무대에 거는 일은 테마가 들어오는 단계에 정한다. 허브 화면은 `load` 를 보낼 때 장면의 `js`·`css` 를 그 세대의 절대 주소(`/g/<세대 id>/…`)로 바꿔 보낸다 | 허브 화면과 굽기가 이 파일 하나로 장면을 찾는다. 열려 있는 플레이어 문서가 앞 세대의 것이어도 새 세대의 파일을 찾는다 |
| 장면 진입 모듈 | 빌더가 장면마다 가상 진입 모듈을 만든다. Svelte 장면은 `export const mount = svelteScene(Scene)`, 모듈 장면은 `export { mount } from './mount.ts'` 이고, 둘 다 `export { default as scene } from './scene.ts'` 와 `export { configureMedia } from '@presentation-hub/scene-kit'` 를 더한다. 세대 빌드는 `build.rolldownOptions.preserveEntrySignatures: 'strict'` 를 준다 | 플레이어가 장면을 쓰는 법이 한 가지다. `configureMedia` 는 그 장면 청크가 실제로 묶인 `scene-kit` 인스턴스의 것이다. 플레이어는 장면 모듈을 주소로 불러오므로 묶는 쪽이 보기에 쓰는 곳이 없다. 이 옵션이 없으면 진입점의 export가 지워진다 |
| 빌더 프로세스 | `src/apps/builder/main.ts` 를 `pnpm build` 가 `build/builder.js` 로 함께 빌드한다. 서버는 `process.execPath` 로 이 파일을 자식 프로세스로 띄우고, 요청과 결과를 표준 입출력의 JSON 한 줄씩으로 주고받는다. 요청은 줄바꿈이나 입력의 끝으로 끝나는 한 줄이고, 빌더는 결과 한 줄을 쓰고 끝난다. 표준 출력에는 그 한 줄만 쓴다. Vite의 기록과 설치 명령의 출력은 표준 오류로 보낸다. 제한 시간은 120초다. 서버가 import하는 `builder-process.server.ts` 는 `vite` 를 import하지 않고, `vite` 와 Svelte 플러그인은 빌드 함수 안에서 `import()` 로 불러온다 | 컴파일이 실패하거나 멈춰도 서버가 계속 돈다(설계 5.2절). 운영 프로세스가 TypeScript 소스를 직접 돌리지 않는다. 공개 면 한 파일이 빌드 함수와 프로세스를 띄우는 함수를 함께 내보내므로, 맨 위에서 `vite` 를 import하면 서버 번들에 그 import가 남는다 |
| 1단계의 감시 | 서버는 가리키는 내용 폴더 하나를 감시해 다시 빌드한다. 변화가 멈춘 지 150ms 뒤에 빌드한다. 감시는 늘 있는 위쪽 폴더(허브의 `src/`, 내용 뿌리)에 걸고, 바뀐 경로가 세대 id와 설치 표식에 드는 것(`scenes/`, `themes/`, `package.json`, 잠금 파일)일 때만 빌드한다. 폴더째 지우거나 다시 만들면 바뀐 경로가 `themes` 나 `scenes` 그 자체로 오므로 그것도 받는다. `node_modules` 와 `.` 으로 시작하는 폴더의 변화는 버린다. 세대 id가 넣지 않는 것과 같다 | 작업 공간은 2단계에 들어온다. 설계 5.2절의 '서버를 워크트리 하나만 가리키게 띄운다'에 해당한다. 아직 없는 폴더에는 감시를 걸 수 없고, 파일 하나에 건 감시는 편집기가 임시 파일의 이름을 바꿔 저장하면 두 번째 저장부터 놓친다 |
| 빌드 알림 | `GET /events` 가 SSE로 `build` 이벤트를 보낸다. 성공은 `{ "ok": true, "generation": "<id>" }`, 실패는 `{ "ok": false, "errors": [...] }` 다. 서버는 마지막으로 성공한 세대와 마지막 빌드 시도의 결과를 따로 갖고, 새로 붙은 화면에 둘 다 보낸다 | 실패한 빌드는 새 세대를 만들지 않으므로, 실패와 복구를 따로 알려야 열려 있는 화면이 오류를 보이고 지운다 |
| 허브 화면과 플레이어의 메시지 | 허브 → 플레이어: `{ "type": "load", "seq": <n>, "scene": { "id", "js", "css": [] }, "input": { … } }`. 플레이어 → 허브: `{ "type": "mounted", "seq", "scene": "<id>" }`, `{ "type": "failed", "seq", "scene": "<id>", "message" }`. `seq` 는 허브 화면이 보낼 때마다 올린다. 플레이어는 가장 큰 `seq` 의 `load` 만 화면에 올리고, 늦게 끝난 앞 `load` 의 결과는 버린다. 새 `load` 를 화면에 올릴 때 앞 `load` 가 건 장면 스타일(`<link>`)을 문서에서 뗀다. 플레이어는 `event.source === window.parent` 이고 출처가 같은 메시지만 받는다. `scene.js` 와 `css` 는 플레이어 문서와 출처가 같고 경로가 `/g/<세대 id>/` 로 시작하는 주소만 받는다. 아니면 불러오지 않고 `failed` 로 답한다 | 설계 9.2절. 덮개는 2단계다 |
| 장면의 매체 주소 | 장면은 `scene-kit` 의 `mediaUrl('media:<sha256>')` 로 주소를 얻는다. `stage` 는 장면을 mount하기 전마다 그 장면 모듈이 내보낸 `configureMedia` 로 해석기를 건다. 허브에서는 `/media/<sha256>`, 구운 파일에서는 HTML에 넣은 표다 | `mount(target, input)` 의 인자를 늘리지 않고, Svelte 장면과 모듈 장면이 같은 함수를 쓴다. 세대가 바뀌면 `scene-kit` 청크의 주소가 달라져 다른 모듈 인스턴스가 될 수 있으므로, 문서에 한 번 거는 것으로는 부족하다. 장면은 `mediaUrl()` 을 `mount` 가 불린 뒤에만 부른다. 모듈을 평가하는 동안 부르면 해석기가 아직 없어 던진다. `/media/` 주소를 내주는 서버 쪽은 2단계다 |
| 굽기 최소판이 굽는 것 | 시험용 셸(`tests/fixtures/probe-shell/`)을 진입점으로 받아 굽는다. 발표 앱 셸과 `pnpm bake` 명령은 5단계다 | 재생 엔진이 2단계에 들어온다. 이 단계는 굽는 경로와 두 꼴만 확인한다 |
| 구운 셸이 장면을 얻는 법 | 셸의 진입 모듈은 `boot(scenes)` 를 내보낸다. 어느 장면을 그릴지는 셸이 `ph-data` 의 `data.scene`(장면 id)에서 읽는다. 굽는 쪽이 `sceneIds` 와 함께 준다. `buildSingleFile` 은 가상 진입점 하나를 만들어 묶는다. 그 진입점은 셸의 `boot` 와 `sceneIds` 의 장면 진입 모듈을 정적으로 import하고 `boot({ '<장면 id>': <장면 모듈>, … })` 를 부른다. 장면 모듈의 꼴은 세대의 장면 청크와 같다(`mount`, `scene`, `configureMedia`). 구운 HTML은 묶은 코드를 `<script type="module">` 하나로 넣는다 | 청크를 하나로 합치는 빌드는 진입점을 하나만 받는다. 셸만 진입점으로 주면 셸이 import하지 않은 장면 코드가 빠진다. 셸이 장면 id를 제 코드에 박으면 다른 장면을 굽는 시험이 같은 셸을 쓸 수 없다 |
| 굽기의 매체 읽기 | `bake` 는 `ReadMedia` 포트로 해시의 바이트를 받고 sha256을 다시 계산해 견준다. 이 단계의 구현은 시험 도움 파일이 `media/objects/<앞 두 자>/<sha256>` 에서 읽는 것이다 | 기기의 매체 폴더를 읽는 `media` 슬라이스는 3단계다 |
| 넣는 글 가리기 | JSON은 글자 `<` 를 여섯 글자 `\u003c` 로, JS는 파서(`acorn`, 모듈 모드)의 토큰으로 문맥을 갈라 바꾼다. 날것 글에 `</script`(대소문자를 가리지 않는다)나 `<!--` 가 든 토큰만 바꾸고 나머지는 그대로 둔다. 문자열은 파서가 읽은 값에서 다시 쓰고 `<` 를 `\x3C` 로 적는다. 꼬리표 없는 템플릿과 정규식에서는 그 `<` 를 `\x3C` 로 바꾼다. `<` 앞에 백슬래시가 홀수 개면 이미 가린 `\<` 이므로 백슬래시까지 함께 `\x3C` 로 바꾼다. 정규식의 `<` 가 `(?<` 의 일부면(뒤돌아보기, 이름 붙은 그룹) 문법 기호이므로 그대로 두고, 바로 뒤 `!--` 의 첫 `-` 를 `\x2D` 로 바꾼다. 주석 안에서는 `</script` 를 `<\/script` 로, `<!--` 를 `<\!--` 로 바꾼다. `<` 로 끝나는 연산자(`<`, `<<`) 바로 뒤에 `/script` 로 시작하는 정규식이나 `!--` 가 오면 그 연산자 뒤에 빈칸을 넣는다. 두 글이 토큰 하나 안이 아니라 두 토큰의 경계에 걸쳐 생기는 경우다. 토큰을 다 바꾼 뒤에 글 전체에서 두 글을 다시 찾고, 가린 글을 모듈로 다시 파싱한다. 두 글이 남았거나 파싱되지 않으면 굽기가 `unsafe-script` 로 실패한다. 꼬리표 붙은 템플릿 안에 있으면 굽기가 실패한다. CSS는 바꾸지 않는다. 셸과 장면의 CSS를 합친 글 전체에서 `</style` 을 대소문자를 가리지 않고 찾아, 있으면 굽기가 `unsafe-style` 로 실패한다. 그 말은 처음 찾은 자리(1부터 센 줄:칸)와 둘레 글, 같은 값을 `</style` 없이 적는 꼴(`content` 의 문자열은 `"<" "/style>"` 처럼 나누고, `url()` 의 주소는 `<` 를 `%3C` 로 적는다)을 알린다. 없으면 합친 글을 그대로 넣는다 | 글자만 보고 바꾸면 `0</script/.test(x)` 같은 유효한 코드가 깨진다. `1<</script>/.test(x)` 는 `<<` 와 정규식의 두 토큰이라, 토큰 안만 보면 지나치고 HTML 파서가 코드를 `1<` 에서 끊는다. 원문의 일부만 바꾸면 `"\<!--"` 처럼 앞에 백슬래시가 있는 글의 값이 달라진다. 모든 문자열을 다시 쓰면 `"\x75se strict"` 같은 글이 지시문으로 바뀌므로 필요한 토큰만 바꾼다. 묶은 코드는 모듈이라 HTML식 주석(`<!--` 로 여는 줄 주석)이 올 수 없다. 남는 차이는 `RegExp.source` 와 함수의 `toString()` 이 내는 글자이고, 값과 일치 결과는 같다. JS는 문맥을 가르면 값이 같고 HTML 파서가 요소를 일찍 닫지 않는다. 꼬리표 붙은 템플릿은 날것 값(`String.raw`)이 달라져 바꾸지 않고 막는다. CSS는 브라우저 밖의 토큰 나누기로 문맥을 가르면 브라우저와 어긋나 가린 값이 달라질 수 있고, 빌드(lightningcss)는 `\3c ` 같은 이스케이프를 `</style` 로 되돌리므로 가리지 않고 막는다. 권하는 두 꼴은 실제 빌드를 거쳐도 남고 Chrome과 WebKit에서 값이 같다 |
| `inline` 의 영상 주소 | data URL과 blob URL을 둘 다 굽는다. blob 쪽은 HTML에 바이트(base64)와 형식을 담고, 창이 열릴 때마다 그 창이 blob URL을 만든다. 작업 9와 작업 10은 두 꼴을 세 엔진에서 따로 돌려 결과를 모두 적고, 작업 10이 그 표로 고른다. 세 엔진 모두에서 통과한 쪽만 고를 수 있고, 둘 다 통과하면 blob URL이다. 고른 뒤에 고르지 않은 쪽을 `@observe` 시험으로 남긴다 | Safari가 data URL 영상을 탐색하는지는 돌려 봐야 안다 |
| 토큰 | `crypto.getRandomValues` 로 만든 128비트를 16진수 32자로 적는다 | `crypto.randomUUID` 는 보안 컨텍스트를 요구한다 |
| 연결 유지 | 서로 `ack` 를 주고받으면 발표 화면이 바로 상태를 보낸다. 다만 셸이 `publish()` 를 처음 부르기 전에는 이 첫 상태와 1초마다의 상태를 모두 보내지 않는다. 발표자 보기는 그 첫 상태를 받아야 연결이 열린 것으로 보고 명령을 보낸다. 발표 화면은 바뀔 때마다와 1초마다 상태를 보낸다. 발표자 보기는 3초 동안 상태를 못 받으면 끊긴 것으로 보고, 끊긴 동안 1초마다 다시 제안한다 | 쉬고 있는 연결과 끊긴 연결을 가른다 |
| 발표자 창 이름 | `ph-presenter-<토큰>` | 두 번 열어도 같은 창을 다시 쓴다 |
| 명령 재전송 | 하지 않는다. 연결이 열렸을 때만 보내고, 끊긴 동안 누른 것은 버린다 | 설계 9.1절 |
| 맨 이름 import 시험 | 시험용 내용의 장면이 `d3-interpolate` 를 import한다. 허브는 이 패키지에 의존하지 않는다 | 내용 폴더의 의존성에서 풀리는지가 드러난다 |
| 관문 명령의 차례 | `pnpm check && pnpm lint && pnpm test:unit && pnpm build && pnpm test:integration`. 빌드가 통합 시험보다 앞이다 | 통합 시험이 `build/builder.js` 와 `build/index.js` 를 쓴다. Handbook 「1단계 관문」의 명령도 이 차례로 맞췄다 |
| 겹친 재연결 | 발표 화면은 토큰이 맞는 새 제안을 받으면 쓰던 포트를 닫고 새 포트로 바꾼다. 닫은 포트로 늦게 온 메시지는 버린다 | 발표자 보기가 1초마다 다시 제안하므로 제안이 겹칠 수 있다 |
| 시험용 내용 | 내용이 필요한 모든 시험은 `copyFixtureContent()` 하나로 내용 뿌리를 얻는다. 평소에는 `tests/fixtures/content/` 를 리포 밖 임시 폴더로 복사하고 의존성을 설치한다. `HUB_TEST_CONTENT` 는 `real-content` 프로젝트(작업 11)와 e2e의 `scene-watch` 가운데 `@real` 꼬리표를 단 시험만 읽는다. `@real` 시험은 제 이름(`hub-test-<무작위>`)으로 더한 장면만 다룬다. 이 둘은 차례로 돌고(Vitest는 `fileParallelism: false`, Playwright는 작업자 하나), 이 시험만의 이름으로 더한 파일만 고치고 끝에 지운다. 있는 파일을 고치는 시험과 거절 시험은 언제나 복사본에서 돈다 | 평소에는 리포를 더럽히지 않고, 작업 11에서는 실제 내용 리포의 워크트리로 같은 시험을 돈다 |
| 내용 폴더에 허브의 것을 잇는 법 | `pnpm content:link <내용 폴더>` 가 두 가지를 한다. 이 리포의 `skills/` 에서 `SKILL.md` 가 있는 스킬 폴더마다 `<내용 폴더>/.agents/skills/presentation-hub-<스킬>` 과 `.claude/skills/presentation-hub-<스킬>` 에 그 폴더로 가는 심볼릭 링크를 건다. 스킬의 `name` 도 `presentation-hub-<스킬>` 이다. 허브의 `skills/` 를 가리키는 `presentation-hub-*` 링크 가운데 가리키는 스킬이 없어진 것은 지운다. 링크가 아닌 것이 자리에 있으면 아무것도 바꾸지 않고 실패한다. `<내용 폴더>/.hub/` 에 허브의 `scene-kit` 과 `svelte` 로 가는 링크, 그리고 `.hub/check` 를 건다. `.hub/check` 는 허브의 `build/content-check.js` 로 가는 링크다. 이 파일은 `#!/usr/bin/env node` 로 시작하고 실행 권한(0755)을 가진다. `vite.builder.config.ts` 의 작은 플러그인이 쓰고 난 뒤(`writeBundle`) 첫 줄을 확인하고 권한을 준다. 내용 폴더에서 실행하면 그 폴더를 빌더에 넣어 빌드하고 `svelte-check` 를 돌린다. `scenes/` 아래에 `.ts`·`.svelte` 가 하나도 없으면 타입 검사는 건너뛰고 통과로 친다. 3단계의 `hub check` 가 이것을 대신한다. 내용 폴더의 `tsconfig.json` 은 `paths` 로 `.hub/` 를 가리킨다. 스킬 링크와 `.hub/` 는 내용 리포의 git이 무시한다(`.agents/skills/presentation-hub-*`, `.claude/skills/presentation-hub-*`, `.hub/`) | 내용에 허브의 경로를 적지 않는다(설계 15.1절). 에이전트 하네스는 스킬 자리의 한 단계 아래(`.claude/skills/<이름>/SKILL.md`)만 찾고, 스킬의 `name` 은 폴더 이름과 같아야 하므로 스킬마다 링크를 건다. 내용 폴더의 타입 검사가 빌더와 같은 `svelte`·`scene-kit` 을 본다(설계 5.5절). 3단계의 `hub try` 가 작업 사본을 만들 때 같은 일을 한다(설계 15.2절) |
| `/scenes/` 페이지 | 목록과 미리보기만 있는 최소판이다. Tailwind·shadcn-svelte는 2단계의 허브 틀에서 들인다 | 화면을 꾸미는 일은 허브 틀과 함께 한다 |

## 파일 구조

```
package.json · pnpm-lock.yaml · pnpm-workspace.yaml · .node-version
vite.config.ts · vite.builder.config.ts · vitest.config.ts · playwright.config.ts
eslint.config.js · tsconfig.json
src/
  app.html · app.d.ts · hooks.server.ts            // hooks.server.ts 는 한 줄 재수출
  platform/
    settings.server.ts                             // 환경 변수 → 허브 설정(내용 폴더, 캐시 폴더)
    notify.server.ts                               // SSE 구독자 관리
    child-json.server.ts                           // 자식 프로세스와 JSON 한 줄씩 주고받기, 제한 시간
  scene-kit/                                       // @presentation-hub/scene-kit
    package.json · index.ts · contract.ts · define.ts · fields.ts · media.ts · frame.ts · svelte-scene.svelte.ts
  slices/
    scene-catalog/                                 // 장면 찾기와 목록
      scene-id.values.ts · catalog.model.ts · collect.decide.ts · catalog.wire.ts
      scan.server.ts · SceneList.svelte · index.ts · index.server.ts · *.test.ts
    stage-build/                                   // 플레이어와 장면을 세대로 빌드
      generation.values.ts · build.model.ts · import-rule.decide.ts · generation.wire.ts
      content-package.server.ts · scene-source.server.ts · resolve-plugin.server.ts
      builder.server.ts · watch.server.ts · builder-process.server.ts · serve.server.ts
      ports.ts · index.server.ts · *.test.ts
    stage/                                         // 장면 mount와 캔버스 배율(최소판)
      canvas.values.ts · load.model.ts · fit.decide.ts · message.wire.ts
      mount.client.ts · media.client.ts · player.client.ts · index.ts · *.test.ts
    bake/                                          // HTML 한 파일 조립
      bake.values.ts · bake.model.ts · media-plan.decide.ts · html.wire.ts
      inline-code.server.ts · bake.server.ts · ports.ts · index.server.ts · *.test.ts
    presenter-link/                                // 두 창의 약속과 file:// 운반
      session.values.ts · command.model.ts · message.model.ts · gate.model.ts · gate.decide.ts
      link.wire.ts · port-transport.client.ts · opener.client.ts · index.ts · *.test.ts
  apps/
    hub-server/compose.ts · hub-server/hooks.ts    // 서버를 시작할 때 자원을 한 곳에서 만든다
    builder/main.ts                                // 빌더 프로세스의 진입점
    player/player.html · player/main.ts            // 플레이어 문서
    cli/content-link.ts · cli/content-check.ts
  routes/
    +layout.svelte · +page.svelte
    scenes/+page.server.ts · scenes/+page.svelte
    events/+server.ts
    g/[generation]/[...path]/+server.ts            // 세대의 정적 파일
  scenes/title/{scene.ts,Scene.svelte,preview.json}
  themes/.gitkeep                                  // 허브 테마 뿌리. 테마는 3단계에 들어온다
examples/content/                                  // 기본 예제 내용. 제 package.json 과 잠금 파일
  package.json · pnpm-lock.yaml
  scenes/sample-card/ · decks/demo/deck.json · themes/.gitkeep
  media/meta/ · media/objects/
tests/
  architecture/{rules.ts,*.test.ts,fixtures/<규칙>/…}
  fixtures/content/                                // 바깥 내용 체크아웃 흉내
    package.json · pnpm-lock.yaml · tsconfig.json  // d3-interpolate, .hub/ 를 가리키는 paths
    scenes/{sample-card,lerp-card,probe-media,raw-canvas}/
    media/meta/… · media/objects/…
  fixtures/probe-shell/{main.ts,probe.ts,presenter.ts,probe.css}
  helpers/{hub.ts,content.ts,media.ts,bake-probe.ts,color.ts,png.ts}
  integration/ · e2e/ · safari/
scripts/safari/manual-bake.ts                      // 손 점검용 파일을 굽는 스크립트
skills/authoring-scenes/SKILL.md · skills/authoring-scenes/examples/scenes/hello/
docs/checks/safari-manual.md · docs/checks/inline-video.md
.github/workflows/ci.yml · .github/dependabot.yml
AGENTS.md
```

---

### Task 1: 리포 골격과 검사 명령

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `.node-version`, `vite.config.ts`, `vite.builder.config.ts`, `vitest.config.ts`, `playwright.config.ts`, `eslint.config.js`, `tsconfig.json`, `.gitignore`
- Create: `src/app.html`, `src/app.d.ts`, `src/routes/+layout.svelte`, `src/routes/+page.svelte`
- Create: `.github/workflows/ci.yml`, `.github/dependabot.yml`
- Test: `tests/integration/package-policy.test.ts`, `tests/integration/build-output.test.ts`, `tests/e2e/home.spec.ts`

참고할 원본: PR #3의 `package.json`, `playwright.config.ts`, `.github/`, `tests/unit/package-policy.test.ts`, `tests/e2e/home.spec.ts`.

**Interfaces:**
- Produces: `package.json` 의 스크립트. 뒤 작업이 이 이름으로 부른다.

  | 스크립트 | 하는 일 |
  |---|---|
  | `check` | `svelte-kit sync && svelte-check --tsconfig ./tsconfig.json && vitest run --project architecture`. 작업 1에서는 앞 둘만 넣고, 아키텍처 시험은 작업 2가 더한다 |
  | `lint` | `eslint .` |
  | `test:unit` | `vitest run --project unit`(`src/**/*.test.ts`) |
  | `test:integration` | `vitest run --project integration`(`tests/integration/**/*.test.ts`) |
  | `build` | `vite build && vite build --config vite.builder.config.ts`. 결과는 `build/index.js` 와 `build/builder.js`. adapter-node가 `build/` 를 비우고 쓰므로 이 차례를 지키고, 두 번째 빌드는 `build.emptyOutDir: false` 로 같은 폴더에 더한다 |
  | `start` | `node build/index.js` |
  | `test:e2e` | `playwright test`. `webServer` 가 `pnpm start` 를 띄운다 |
  | `test:safari` | `vitest run --project safari` |
  | `content:link` | 작업 12 |
  | `safari:bake` | 작업 10 |

- [ ] **Step 1: 실패하는 시험을 쓴다**

`tests/integration/package-policy.test.ts`:

```ts
it('engines.node 는 >=22.17 이다', …)                       // package.json 을 읽는다
it('typescript 는 ~6.0 범위다', …)
it('0.x 판 의존성에는 범위 기호가 없다', …)
it('pnpm 작업 공간은 src/scene-kit 하나만 담는다', …)        // examples/content 가 없어야 한다
it('dependencies 에 vite 가 없다', …)                        // 빌더가 쓰는 vite 는 작업 5에서 예외로 옮긴다
it('.node-version, CI 의 node-version, packageManager 가 정확한 판 하나씩이고 서로 맞는다', …)
```

`tests/integration/build-output.test.ts`: `pnpm build` 뒤에 `build/index.js` 와 `build/builder.js` 가 함께 있다. 서버를 띄우면 `/` 에 답한다. 빌더를 띄워 `{}` 한 줄을 넣고 입력을 닫으면 표준 출력 전체가 JSON 한 줄이고 그 값에 `ok` 가 있다. 두 번째 빌드가 첫 번째 산출물을 지우지 않는지와 빌더가 말을 주고받는 꼴을 보는 시험이다.

`tests/e2e/home.spec.ts`: `/` 가 200이고 `h1` 이 `Presentation Hub` 다.

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm test:integration package-policy`
Expected: FAIL(`package.json` 이 없다)

- [ ] **Step 3: 골격을 짓는다**

`vite.config.ts` 의 `sveltekit()` 설정에 `@sveltejs/adapter-node` 를 준다. `svelte.config.js` 는 만들지 않는다. `vitest.config.ts` 는 프로젝트 넷(`unit`, `architecture`, `integration`, `safari`)을 둔다. `unit` 은 Svelte 컴포넌트를 jsdom에서 mount하므로 `@sveltejs/vite-plugin-svelte` 의 `svelte()` 플러그인, `resolve.conditions: ['browser']`, `environment: 'jsdom'` 을 준다. 플러그인이 없으면 `.svelte` 를 읽지 못하고, 브라우저 조건이 없으면 Svelte의 서버용 `mount` 가 풀려 던진다. `integration` 은 Node 환경 그대로다. `tsconfig.json` 과 `eslint.config.js` 는 일부러 틀리게 쓴 예시와 제 의존성을 가진 바깥 내용을 뺀다(`tests/architecture/fixtures/`, `tests/fixtures/content/`, `examples/content/`, `skills/*/examples/`). 이것들이 들어가면 `svelte-check` 가 아키텍처 시험보다 먼저 실패한다. `playwright.config.ts` 는 프로젝트 둘(`chrome` 은 `channel: 'chrome'`, `webkit`)과 `webServer`(`pnpm start`, `HOST=127.0.0.1`)를 둔다. `vite.builder.config.ts` 는 이 단계에서 진입점 `src/apps/builder/main.ts` 를 SSR 빌드로 `build/builder.js` 에 낸다(의존성은 external, `build.emptyOutDir: false`). 이 단계의 진입점은 요청 한 줄을 읽고 `{"ok":false,"errors":[{"rule":"not-implemented","scene":null,"message":"…"}]}` 한 줄을 쓰고 끝나는 최소 응답기다. 작업 5가 이것을 진짜 빌더로 바꾸고, 잘못된 요청에도 같은 꼴(`ok: false`)로 답하게 한다.

- [ ] **Step 4: CI를 짓는다**

`ci.yml` 의 잡 셋. `check`(ubuntu): `pnpm check && pnpm lint && pnpm build && pnpm test:integration`. 캐시가 없는 러너에서 이 한 줄이 그대로 통과해야 한다. Vitest는 시험 파일이 없으면 실패하므로, `pnpm test:unit` 은 첫 단위 시험이 생기는 작업 3에서 `pnpm lint` 뒤에 더한다. 그때부터 Handbook의 관문 명령과 같다. `e2e-chrome`(ubuntu, 공식 Chrome 채널)과 `e2e-webkit`(macOS): `pnpm build && pnpm test:e2e --project=<chrome|webkit> --grep-invert @observe`. `dependabot.yml` 은 npm과 GitHub Actions를 주마다 묶어서 올리고, TypeScript 7 이상은 받지 않는다.

- [ ] **Step 5: 검사를 돌린다**

Run: `rm -rf build && pnpm check && pnpm lint && pnpm build && pnpm test:integration package-policy build-output && pnpm test:e2e --project=chrome`
Expected: 모두 통과. `build/index.js` 와 `build/builder.js` 가 있다.

- [ ] **Step 6: 커밋한다**

```bash
git add -A && git commit -m "chore: 리포 골격과 검사 명령을 세운다"
```

---

### Task 2: 아키텍처 시험

**Files:**
- Create: `tests/architecture/rules.ts`, `tests/architecture/source-files.ts`
- Create: `tests/architecture/fixtures/<규칙 id>/…`
- Test: `tests/architecture/rules.test.ts`, `tests/architecture/repo.test.ts`

**Interfaces:**
- Produces: `rules.ts` 의 규칙 함수. 모두 같은 꼴이다.

  ```ts
  export type SourceFile = { path: string; text: string };      // 리포 뿌리 기준 경로
  export type Violation = { rule: string; path: string; line: number; message: string };
  export type Rule = (files: SourceFile[]) => Violation[];
  export const RULES: Record<string, Rule>;
  ```

  | 규칙 id | 걸리는 것 |
  |---|---|
  | `slice-imports` | 슬라이스에서 다른 슬라이스로 가는 import. `platform`·`scene-kit` 을 거쳐 닿는 길도 센다 |
  | `base-imports` | `src/platform/`·`src/scene-kit/` 이 슬라이스를 import. `src/platform/` 이 배선을 import(ADR-0021). 다시 내보내기와 타입만 가져오는 import도 센다 |
  | `wiring-imports` | 배선(`src/apps/**`, `src/routes/**`, `src/hooks.server.ts`, `src/hooks.client.ts`, `src/hooks.ts`)이 슬라이스에서 공개 면(`index.ts`, `index.server.ts`)이 아닌 파일을 import. 다시 내보내기(`export … from`)와 타입만 가져오는 import도 센다. 배선은 다른 배선 파일과 패키지를 import할 수 있고, 서버 쪽 배선은 `platform` 도 import할 수 있다 |
  | `public-face` | `index.ts` 에서 `.server.ts` 나 `platform` 으로 닿는 import 경로. 브라우저 진입점에서. 진입점은 라우트의 page·layout·error 컴포넌트(`+page@…` 꼴 포함), `+page.ts`, `+layout.ts`, `src/hooks.client.ts`, `src/hooks.ts`, 매처 파일, `src/service-worker`, `src/apps/player/**`, 굽기에 넘기는 셸(`tests/fixtures/probe-shell/main.ts`)이다. 매처 파일은 SvelteKit이 `files.params` 로 푸는 파일 하나다. 기본 자리는 `src/params` 이고 3.5.2는 이것을 `src/params.ts` 나 `src/params/index.ts` 로 푼다. `src/params/` 폴더의 다른 파일은 매처 파일이 import할 때만 본다. hooks, 매처, 서비스 워커의 자리는 글로 박지 않고 SvelteKit 설정의 `files` 에서 얻는다. 셸은 `src/` 밖에 있으므로 그래프의 시작점으로 따로 넣고, 셸이 import하는 제 폴더의 파일도 따라간다. 셸과 그 파일들은 슬라이스에서 `index.ts` 만 import한다. 셸에는 `wiring-logic` 을 걸지 않는다. 역할을 고르는 분기가 있기 때문이다. 라우트 폴더의 그 밖의 `.svelte` 는 진입점에서 닿을 때 본다. 이 진입점에서 `index.server.ts` 나 `platform` 으로 닿는 import 경로. 다른 배선을 거치는 경로도 센다(ADR-0021). 따로 빌드하는 플레이어에는 SvelteKit의 서버 전용 검사가 없어 이 규칙이 유일한 검사다 |
  | `wiring-logic` | 배선의 `if`, `switch`, 삼항 연산, 반복문, `try`, 클래스 선언. 배선 `.svelte` 의 `{#if}`, `{#each}` |
  | `role-suffix` | 슬라이스 안에서 접미사가 없는 파일 |
  | `role-imports` | 접미사가 허락하지 않은 import. 리포 안의 대상은 Handbook 「역할 접미사」 표로, 패키지와 Node 내장 모듈은 ADR-0021의 표로 본다. `.server.ts` 와 `index.server.ts` 만 `platform` 을 import한다. `stage` 의 `scene-kit` import는 이 규칙이 아니라 `scene-kit-user` 가 본다 |
  | `scene-kit-user` | `stage` 가 아닌 슬라이스가 `scene-kit` 을 import. `stage` 가 `scene-kit` 의 공개 진입점(`src/scene-kit/index.ts`)이 아닌 파일을 import. 적힌 이름이 아니라 풀린 파일로 본다 |
  | `engine-no-svelte` | 엔진 슬라이스(`timeline`, `playback`, `stage`, `presenter-link`)의 `.svelte` 파일, `.svelte.ts` 파일, `svelte` 와 `svelte/*` import. 슬라이스 밖의 `src/scene-kit/svelte-scene.svelte.ts` 는 걸리지 않는다 |
  | `no-discriminant` | `.values.ts`·`.model.ts`·`.decide.ts` 의 `status`·`kind`·`type`·`reason`·`code` 필드, 문자열 리터럴 union 필드, enum. `.model.ts`·`.decide.ts` 의 boolean 필드. `.values.ts` 에서는 데이터 필드가 boolean 하나이거나 문자열 리터럴 union 하나뿐인 클래스가 통과한다. 값의 범위를 감싼 것이기 때문이다. 다른 데이터 필드와 함께 있으면 걸린다. 데이터 필드를 셀 때 빼는 것은 값 없이 `declare` 로만 선언한 비공개 표식 멤버뿐이다. 생성자 매개변수로 선언한 비공개 필드와 초기값이 있는 비공개 필드는 데이터로 센다. 필드가 여럿인 값에 단위 같은 문자열 union이 필요하면 그 union 하나를 감싼 값 클래스를 따로 두고 그 클래스를 필드로 갖는다. `.model.ts`·`.decide.ts` 에서 경우를 가를 때는 문자열 union이 아니라 경우별 클래스를 쓴다 |
  | `no-primitive` | `.model.ts`·`.decide.ts` 의 시그니처와 필드에 든 `string`·`number`·`boolean`·`Date` 와 그 배열·`Record`·`Map`·`Set` |
  | `value-construction` | `.values.ts`·`.wire.ts` 밖에서 값 클래스(`.values.ts` 에 선언한 클래스)의 생성자에 원시 타입의 인자를 넘기는 `new`. 인자가 리터럴이든 변수든 같고, 인자의 타입은 타입 검사기로 읽는다. 값 객체만 받아 조합하는 `new` 와 `.model.ts` 클래스의 `new` 는 걸리지 않는다. 시험도 parser로 값을 만든다 |
  | `nominal-class` | `.values.ts`·`.model.ts` 의 클래스에 그 클래스가 직접 선언한 비공개 인스턴스 멤버가 없음. `static` 멤버와 물려받은 멤버는 세지 않는다. 클래스 선언이 `.values.ts`·`.model.ts` 밖의 슬라이스 파일에 있으면 그것도 걸린다 |
  | `no-escape` | 슬라이스의 `as`(`as const` 제외), `any`, `!` 단언, `@ts-ignore`, `@ts-expect-error` |
  | `unresolved-import` | 풀리지 않는 import. 확장자가 없는 상대 경로, 없는 파일, 없는 패키지, SvelteKit이 내주지 않는 `$app/*`·`$env/*` 이름. 글자로 적은 `import('vite')` 도 푼다. 계산한 주소의 `import()` 는 세대의 장면 청크를 불러오는 `stage` 의 `player.client.ts` 의 호출 하나만 통과한다. 다른 파일의 것도, 그 파일의 두 번째 것도 걸린다 |
  | `port-data` | `ports.ts` 의 함수 타입에서 인자와 돌려주는 값(`Promise` 는 벗긴다)에 든 함수, 클래스 인스턴스, `unknown`, `any`. JSON 꼴의 값, `Uint8Array`, 바이트 스트림, 필드가 이것들뿐인 평범한 객체만 통과한다(ADR-0019 「포트로 오가는 값」) |

- [ ] **Step 1: 규칙마다 위반 예시와 통과 예시를 둔다**

`tests/architecture/fixtures/<규칙 id>/bad/` 와 `good/` 에 가짜 `src/` 트리를 둔다. 예: `slice-imports/bad/src/slices/a/x.server.ts` 가 `../b/index.ts` 를 import한다. `slice-imports/bad-via-platform/` 은 `a` 가 `platform/p.server.ts` 를, 그 파일이 `slices/b/` 를 import한다. `slice-imports/bad-via-alias/` 는 `package.json` 의 `imports` 별칭으로, `wiring-imports/bad-reexport/` 는 `export … from` 으로, `value-construction/bad-variable/` 은 변수를 넘긴 `new` 로 어긴다. `nominal-class/` 에는 타입 시험도 둔다. 구조가 같은 두 클래스 사이의 대입이 컴파일되지 않아야 한다. `public-face/bad-via-svelte/` 는 `index.ts → X.svelte → y.server.ts` 로, `public-face/bad-via-wiring/` 는 `apps/player/main.ts → 다른 배선 → index.server.ts` 로, `slice-imports/bad-svelte-reexport/` 는 `.svelte` 의 모듈 스크립트가 다른 슬라이스를 다시 내보내 어긴다. `public-face/bad-hooks-universal/` 은 `src/hooks.ts` 에서, `public-face/bad-error-page/` 는 `+error.svelte` 에서 `index.server.ts` 로 닿고, `public-face/bad-wiring-platform/` 은 `apps/player/main.ts → 다른 배선 → platform` 으로 닿는다. `role-imports/good/` 에는 `stage` 의 `.client.ts` 가 `scene-kit` 을, `.server.ts` 가 `node:fs` 와 패키지를, `.test.ts` 가 `vitest` 를 import하는 예를 두고, `bad-core-package/` 는 `.model.ts` 가 패키지를, `bad-client-node/` 는 `.client.ts` 가 `node:fs` 를 import한다. `no-escape/good/` 에는 `as const` 를 둔다. `no-discriminant/` 에는 비공개 멤버와 boolean 하나를 가진 값 클래스(good. `nominal-class` 도 통과한다), 문자열 union 하나를 감싼 값 클래스(good), 비공개 멤버와 수치와 boolean을 함께 가진 값 클래스(bad)를, `value-construction/good/` 에는 값 객체만 받아 조합하는 `new` 를 둔다. `port-data/bad/` 는 `errors: unknown[]` 과 함수를 담은 객체를 돌려주는 포트다. `unresolved-import/` 는 짝을 둔다. `$app/state` 와 글자로 적은 `import('vite')` 는 통과하고, 없는 `$app/stat`, 그 이름을 리포 안의 `.d.ts` 에 선언한 경우, 없는 패키지 이름, 확장자가 없는 상대 경로, `player.client.ts` 밖의 계산한 `import()` 는 걸린다. `engine-no-svelte/bad-rune/` 은 `stage/counter.svelte.ts` 다. `public-face/` 에는 매처 파일(`src/params.ts` 와 `src/params/index.ts` 두 꼴)과 서비스 워커에서 `index.server.ts` 로 닿는 bad와, `src/params/` 폴더에 있지만 매처 파일이 import하지 않는 파일이 서버 면을 import해도 걸리지 않는 good과, 라우트 폴더에 있지만 어느 진입점에서도 닿지 않는 `.svelte` 가 서버 면을 import해도 이 규칙에 걸리지 않는 good을 더한다. `role-imports/` 에는 `index.ts` 가 `scene-kit` 의 타입을 다시 내보내는 good(`stage`)과 바깥 패키지의 타입을 다시 내보내는 bad, `.test.ts` 가 `node:fs` 를 import하는 bad, `.client.ts` 가 접두사 없는 `fs/promises` 를 import하는 bad를 더한다. `public-face/bad-shell-helper/` 는 셸 → 셸 폴더의 도움 파일 → `index.server.ts` 로 닿고, `public-face/bad-shell-internal/` 은 셸이 슬라이스의 `index.ts` 가 아닌 파일을 import한다. `base-imports/bad-platform-wiring/` 은 `platform/p.server.ts` 가 `apps/hub-server/` 의 파일을 import하고, `bad-platform-wiring-type/` 은 타입만 가져온다. `scene-kit-user/good/` 에는 `stage/index.ts` 가 패키지 이름으로 타입을 다시 내보내는 예를, `bad-deep/` 에는 `stage` 의 파일이 상대 경로로 `src/scene-kit/contract.ts` 를 import하는 예를 둔다. `no-discriminant/bad-private-data/` 는 표식 없이 `private readonly count: number` 와 boolean을 가진 값 클래스다. `unresolved-import/bad-second-dynamic/` 은 `player.client.ts` 안의 두 번째 계산한 `import()` 다.

bad 폴더마다 `expect.json` 에 걸려야 할 것을 적는다(`[{ "rule": "<규칙 id>", "path": "src/…" }]`). 컴파일되지 않아야 하는 타입 시험은 그 폴더만으로 `ts.Program` 을 따로 만들어 기대한 파일과 줄에서 진단(TS2322)이 나는지 본다. 이 폴더들은 리포의 `tsconfig.json` 과 ESLint에 들어가지 않는다(작업 1).

- [ ] **Step 2: 실패하는 시험을 쓴다**

`rules.test.ts` 는 규칙마다 둘을 본다.

```ts
const RULE_IDS = [/* 위 표의 열여섯 id 를 글자로 적는다 */] as const;
it('규칙 목록, RULES 의 열쇠, fixtures 의 폴더 이름이 같은 집합이다', …);     // 규칙 하나가 빠지면 여기서 걸린다
it.each(RULE_IDS)('%s: bad 에서 기대한 것이 걸리고 good 에서 통과한다', (id) => {
	expect(RULES[id](load(`fixtures/${id}/good`))).toEqual([]);
	for (const bad of badDirs(id)) expect(RULES[id](load(bad))).toEqual(expect.arrayContaining(expected(bad).map((e) => expect.objectContaining(e))));
});
it('모든 규칙에 bad 예시가 하나 이상 있다', …);
it('no-discriminant/good 의 값 클래스는 nominal-class 도 통과한다', …);       // 위 루프는 폴더의 규칙 하나만 돌린다
it('nominal-class 의 타입 시험: 구조가 같은 두 클래스의 대입이 TS2322 다. 빈 클래스 둘과 비공개 static 만 가진 둘은 진단이 없어 bad 다', …);
```

`repo.test.ts` 는 실제 `src/` 와 굽기에 넘기는 셸의 폴더(`tests/fixtures/probe-shell/`)를 읽어 모든 규칙의 위반이 0인지 본다. 셸은 작업 7에서 생긴다. 그 전에는 없는 폴더를 빈 것으로 본다.

- [ ] **Step 3: 시험이 실패하는지 본다**

Run: `pnpm vitest run --project architecture`
Expected: FAIL(`RULES` 가 없다)

- [ ] **Step 4: 규칙을 짓는다**

`.ts` 는 TypeScript 컴파일러 API로, `.svelte` 는 `svelte/compiler` 의 `parse` 로 AST를 읽는다. import 그래프는 TypeScript의 모듈 해석(`ts.resolveModuleName`, 이 리포의 `tsconfig.json`)으로 만든다. 상대 경로, `package.json` 의 `imports` 별칭, 작업 공간 패키지 이름이 모두 같은 파일로 풀린다. `.svelte` 파일을 가리키는 import는 TypeScript가 풀지 못하므로 그래프를 만드는 코드가 실제 파일로 직접 푼다. `.svelte` 파일 안의 import(인스턴스 스크립트와 모듈 스크립트, 다시 내보내기, 타입만 가져오는 것)도 간선으로 넣는다. import는 넷으로 가른다. 상대 경로(확장자가 있어야 하고 파일이 있어야 한다), `package.json` 의 `imports` 별칭과 작업 공간 패키지(리포 안의 파일로 풀려야 한다), 설치된 패키지와 Node 내장 모듈, SvelteKit이 내주는 모듈(`$app/*`, `$env/*`)이다. 마지막 것은 `ts.resolveModuleName` 이 풀지 못하므로, 타입 검사기가 아는 ambient 모듈 선언(`checker.getAmbientModules()`)에 그 이름이 있고, 그 선언의 원본 파일이 설치된 `@sveltejs/kit` 이나 `svelte-kit sync` 의 산출물(`.svelte-kit/`)인지로 본다. 리포가 제 `.d.ts` 에 적은 이름은 세지 않는다. 넷 어디에도 풀리지 않는 import는 리포 안팎을 가리지 않고 `unresolved-import` 로 실패한다. `slice-imports` 와 `public-face` 는 그 그래프에서 닿는 파일을 따라간다. `public-face` 의 시작점 가운데 hooks, 매처, 서비스 워커는 SvelteKit 설정의 `files` 값(없으면 기본 자리)에 `.ts`·`.js` 와 폴더의 `index` 를 붙여 있는 파일로 찾는다. 셸의 폴더도 같은 그래프에 넣는다. `no-primitive` 는 타입 검사기(`ts.TypeChecker`)로 시그니처의 타입을 읽는다.

- [ ] **Step 5: 시험이 통과하는지 본다**

Run: `pnpm check`
Expected: PASS. 규칙 열여섯이 모두 bad에서 걸리고, `src/` 의 위반은 0이다. 이 작업에서 `check` 스크립트에 아키텍처 시험을 더한다.

- [ ] **Step 6: 커밋한다**

```bash
git add -A && git commit -m "test: 슬라이스 구조와 타입 규칙의 아키텍처 시험을 더한다"
```

---

### Task 3: scene-kit과 장면 계약

**Files:**
- Create: `src/scene-kit/package.json`, `index.ts`, `contract.ts`, `define.ts`, `fields.ts`, `media.ts`, `frame.ts`, `svelte-scene.svelte.ts`
- Modify: `.github/workflows/ci.yml`(`check` 잡에 `pnpm test:unit` 을 더한다)
- Create: `src/scenes/title/{scene.ts,Scene.svelte,preview.json}`
- Modify: `package.json`(의존성에 `@presentation-hub/scene-kit: workspace:*`), `pnpm-workspace.yaml`
- Test: `src/scene-kit/define.test.ts`, `src/scene-kit/svelte-scene.test.ts`, `src/scene-kit/media.test.ts`

참고할 원본: PR #3의 `src/lib/scene-kit/{define,fields,media,types}.ts`, `src/scenes/title/`, `tests/unit/define-scene.test.ts`.

**Interfaces:**
- Produces:

  ```ts
  // contract.ts — 플러그인 경계의 꼴이라 원시값이다(설계 6.3절)
  export type Canvas = { width: 1280; height: 720 | 800 };
  export type SceneInput<P = Record<string, unknown>> = {
  	progress: number; time: number; props: P;
  	phase: 'entering' | 'active' | 'leaving' | 'idle';
  	mode: 'present' | 'edit' | 'capture';
  	seed: number; canvas: Canvas;
  };
  // update 는 그 값으로 다 그렸을 때 끝나는 약속을 돌려줄 수 있다. 돌려주지 않으면 돌아온 순간 준비된 것이다.
  // ready 는 첫 그리기의 약속이다. 거절은 실패다. 기다리는 쪽(무대의 ready())은 2단계에 짓는다(설계 6.3절).
  export type MountedScene<P> = { ready?: Promise<void>; update(input: SceneInput<P>): void | Promise<void>; destroy(): void };
  export type Mount<P = Record<string, unknown>> = (target: HTMLElement, input: SceneInput<P>) => MountedScene<P>;

  // define.ts
  export function defineScene<F extends Fields>(def: SceneDef<F>): SceneDef<F>;   // id·version·name·kind·props·anchors·beats·beatDur·continuable·variantOf·migrate
  // fields.ts
  export function text(o: { label: string }): TextField;
  export function media(o: { label: string; pixels?: boolean }): MediaField;
  export function list<T extends Field>(item: T): ListField<T>;
  // media.ts
  export type MediaResolver = (ref: string) => string;
  export function configureMedia(resolver: MediaResolver): void;
  export function mediaUrl(ref: string): string;           // 'media:<sha256 64자>' 가 아니면 던진다. 해석기가 걸리기 전에 불러도 던진다
  // frame.ts
  export function nextFrame(): Promise<void>;               // 다음 프레임이 그려진 뒤 끝난다. 장면이 rAF 대신 쓴다
  // svelte-scene.svelte.ts — `$state` 를 쓰므로 `.svelte.ts` 여야 한다
  export function svelteScene<P>(component: Component<SceneInput<P>>): Mount<P>;
  // svelteScene 의 mount 와 update 는 입력을 넣은 뒤 flushSync() 로 DOM 까지 맞추고 돌아온다.
  // 그동안 등록된 약속이 있으면 모두 끝났을 때 끝나는 약속을 돌려준다(mount 는 ready 로). 하나라도 거절되면 거절된다.
  export function useHold(): (pending: Promise<void>) => void;   // 컴포넌트를 만들 때 불러 그 인스턴스의 등록 함수를 얻는다(Svelte context).
  // 돌려받은 함수는 그 인스턴스의 mount·update 가 도는 동안(그 안에서 도는 효과 포함)에만 부른다. 그 밖에서 부르면 던진다
  ```

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// define.test.ts
it('id 가 꼴에 맞지 않으면 던진다', () => expect(() => defineScene({ ...base, id: 'Title' })).toThrow());
it('beats 가 오름차순이 아니거나 1 로 끝나지 않으면 던진다', …);
// svelte-scene.test.ts (jsdom)
it('mount 는 컴포넌트를 target 에 그리고 update 는 같은 인스턴스의 입력을 바꾼다', () => {
	const scene = svelteScene(Probe)(target, input({ progress: 0 }));
	expect(target.textContent).toBe('0');
	scene.update(input({ progress: 0.5 }));   // update 가 DOM 까지 맞추고 돌아온다
	expect(target.textContent).toBe('0.5');
	scene.destroy();
	expect(target.childNodes.length).toBe(0);
});
// media.test.ts
it('해석기를 걸기 전에 mediaUrl 을 부르면 던진다', …);
it('mediaUrl 은 걸어 둔 해석기의 답을 돌려준다', …);
it('media:<64자 16진수> 가 아닌 참조는 던진다', …);
it('configureMedia 전에 mediaUrl 을 부르면 던진다', …);
// svelte-scene.test.ts 에 더한다
it('효과 안에서 hold(약속) 을 부르면 update 가 그 약속이 끝난 뒤 끝나는 약속을 돌려준다', …);
it('hold 를 부르지 않으면 update 는 아무것도 돌려주지 않는다', …);
it('첫 그리기에서 부른 hold 는 ready 에 들어간다', …);
it('한 update 에서 hold 를 여러 번 부르면 모두 끝나야 끝나고, 하나가 거절되면 거절된다', …);
it('두 장면을 같은 턴에 update 해도 저마다의 hold 는 저마다의 약속에만 들어간다', …);
it('update A 의 약속이 update B 의 약속보다 늦게 끝나도 DOM 은 B 의 값이다', …);
it('update 가 돌아온 뒤에 hold 를 부르면 던진다', …);
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm test:unit scene-kit`
Expected: FAIL

- [ ] **Step 3: scene-kit을 짓는다**

`svelteScene` 은 Svelte의 `mount`·`unmount` 와 `$state` 로 감싼 입력 객체를 쓴다. `src/scenes/title/` 는 제목 하나를 그리는 Svelte 장면이다.

- [ ] **Step 4: 시험과 검사가 통과하는지 본다**

Run: `pnpm test:unit scene-kit && pnpm check`
Expected: PASS. `base-imports` 위반이 없다.

- [ ] **Step 5: 커밋한다**

```bash
git add -A && git commit -m "feat: 장면 계약과 scene-kit 최소판을 더한다"
```

---

### Task 4: 장면 목록(`scene-catalog`)과 내용 경로

**Files:**
- Create: `src/platform/settings.server.ts`
- Create: `src/slices/scene-catalog/{scene-id.values.ts,catalog.model.ts,collect.decide.ts,catalog.wire.ts,scan.server.ts,index.ts,index.server.ts}`
- Create: `examples/content/{package.json,pnpm-lock.yaml,scenes/sample-card/,decks/demo/deck.json,themes/.gitkeep}`
- Create: `tests/fixtures/content/{package.json,pnpm-lock.yaml,tsconfig.json,scenes/sample-card/}`, `tests/helpers/content.ts`
- Test: `src/slices/scene-catalog/{scene-id,collect,catalog}.test.ts`, `tests/integration/scene-scan.test.ts`, `tests/integration/settings.test.ts`

참고할 원본: PR #3의 `vite/scenes/collect.ts`, `vite/content.ts`, `vite/scenes/real-path.ts`, `tests/unit/{collect-scenes,content-paths}.test.ts`, `tests/helpers/content.ts`, `examples/content/`.

**Interfaces:**
- Produces:

  ```ts
  // platform/settings.server.ts
  export type HubSettings = { hubRoot: string; contentRoot: string; cacheDir: string };
  export function readHubSettings(env: NodeJS.ProcessEnv): HubSettings;   // PRESENTATION_CONTENT, HUB_CACHE_DIR. 경로는 실제 경로로 푼다

  // scene-id.values.ts
  export class SceneId { static parse(raw: string): SceneId | InvalidSceneId; readonly text: string }
  // catalog.model.ts
  export class HubRoot {}  export class ContentRoot {}          // 장면이 속한 뿌리
  export class SvelteEntry {}  export class ModuleEntry {}      // Scene.svelte | mount.ts
  export class SceneEntry { id: SceneId; root: HubRoot | ContentRoot; dir: FolderPath; entry: SvelteEntry | ModuleEntry; preview: PreviewFile | NoPreview }
  export class Catalog { readonly scenes: readonly SceneEntry[] }
  export class DuplicateSceneId { id: SceneId }                 // 두 뿌리에 같은 id
  export class AmbiguousEntry { id: SceneId }                   // Scene.svelte 와 mount.ts 가 함께 있다
  // collect.decide.ts
  export function collect(listing: RootListing): Catalog | CatalogRejected;   // CatalogRejected 는 거절을 모두 담는다
  // index.ts — 브라우저에 실릴 수 있는 면. SceneList.svelte(작업 6)와 아래 JSON 타입
  export type SceneListJson = { scenes: { id: string; root: 'hub' | 'content'; dir: string; entry: 'svelte' | 'module'; preview: string | null }[] };
  export type ScanResult = { ok: true; list: SceneListJson } | { ok: false; errors: string[] };
  // index.server.ts — 서버 면
  export function scanScenes(roots: { hubScenes: string; contentScenes: string }): Promise<ScanResult>;
  ```

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// scene-id.test.ts
it.each(['title', 'two-col', 'panning-board--dense'])('%s 는 받는다', …);
it.each(['Title', 'two col', '제목', '-x', 'a--', 'a--b--c'])('%s 는 거절한다', …);
// collect.test.ts — Review Focus 1
it('scene.ts 만 있는 폴더는 건너뛴다', …);
it('.DS_Store, _draft, node_modules 는 건너뛴다', …);
it('이름 규칙에 맞지 않는 폴더는 건너뛴다', …);
it('두 뿌리에 같은 id 가 있으면 DuplicateSceneId 를 돌려준다', …);
it('Scene.svelte 와 mount.ts 가 함께 있으면 AmbiguousEntry 를 돌려준다', …);
it('거절이 여럿이면 모두 돌려준다', …);
// tests/integration/scene-scan.test.ts — Review Focus 3
it('내용 경로가 심볼릭 링크, 상대 경로, 끝 슬래시여도 같은 목록을 얻는다', …);
it('기본 예제 폴더에서 title 과 sample-card 를 얻는다', …);
// tests/integration/settings.test.ts
it('PRESENTATION_CONTENT 가 없으면 examples/content 를 쓴다', …);
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm test:unit scene-catalog`
Expected: FAIL

- [ ] **Step 3: 슬라이스를 짓는다**

`scan.server.ts` 는 두 뿌리의 폴더와 그 안의 파일 이름만 읽어 `RootListing` 을 만든다. 장면 코드를 돌리지 않는다. 시험용 내용의 `package.json`(`dependencies` 에 `d3-interpolate` 3.0.1, `devDependencies` 에 판을 고정한 `@types/d3-interpolate`)과 잠금 파일은 이 작업에서 커밋한다. `d3-interpolate` 는 타입 선언을 싣지 않으므로 선언 패키지가 없으면 작업 12의 타입 검사가 통과할 수 없다. `copyFixtureContent()` 가 설치할 때 쓰기 때문이다. `tests/helpers/content.ts` 의 `copyFixtureContent(): Promise<{ root: string; cleanup(): Promise<void> }>` 는 '계획에서 정한 것'의 시험용 내용 줄대로 짓는다.

- [ ] **Step 4: 시험과 검사가 통과하는지 본다**

Run: `pnpm test:unit scene-catalog && pnpm test:integration scene-scan settings && pnpm check`
Expected: PASS

- [ ] **Step 5: 커밋한다**

```bash
git add -A && git commit -m "feat: 두 장면 뿌리를 훑어 장면 목록을 만든다"
```

---

### Task 5: 세대 빌더(`stage-build`)

**Files:**
- Create: `src/platform/child-json.server.ts`
- Create: `src/slices/stage-build/{generation.values.ts,build.model.ts,import-rule.decide.ts,generation.wire.ts,content-package.server.ts,scene-source.server.ts,resolve-plugin.server.ts,builder.server.ts,builder-process.server.ts,ports.ts,index.server.ts}`
- Modify: `src/apps/builder/main.ts`(작업 1의 최소 응답기를 바꾼다)
- Create: `src/apps/player/{player.html,main.ts}`(이 작업에서는 빈 문서와 빈 진입점), `src/themes/.gitkeep`
- Create: `tests/fixtures/content/{scenes/lerp-card/,scenes/raw-canvas/,themes/plain/theme.css}`
- Test: `src/slices/stage-build/{import-rule,generation}.test.ts`, `tests/integration/{build-generation,build-rejections,builder-process}.test.ts`

참고할 원본: PR #3의 `vite/scenes/{plugin,module-kind,real-path,css,asset-ref}.ts`, `vite/svelte-options.ts`, `tests/integration/scene-resolve.test.ts`, `tests/unit/scene-plugin-hooks.test.ts`.

**Interfaces:**
- Consumes: 작업 4의 `SceneListJson`. `ports.ts` 의 `ListScenes = (roots: { hubScenes: string; contentScenes: string }) => Promise<ScanResult 와 같은 JSON 꼴>` 로 받는다. 빌더가 요청에서 읽은 뿌리를 넘긴다.
- Produces:

  ```ts
  // build.model.ts — 거절은 경우마다 클래스다
  export class Built { generation: Generation }
  export class ImportOutsideSceneRoot { scene; importPath }      // 실제 경로가 장면 뿌리 밖
  export class HubInternalImport { scene; importPath }
  export class ForbiddenApi { scene; file; api }                 // 금지한 시계·난수 API
  export class ContentDeclaresHubPackage { packageName }         // svelte, @presentation-hub/scene-kit
  export class SceneIdMismatch { scene }                         // scene.ts 의 id 가 폴더 이름과 다르다
  export class DuplicateThemeId { theme }                        // 두 테마 뿌리에 같은 id
  export class InstallFailed { detail }  export class CompileFailed { detail }
  export class CatalogInvalid { detail }                         // 작업 4의 거절
  export type BuildOutcome = Built | BuildRejected;              // BuildRejected 는 위 거절들의 목록

  // generation.values.ts — 세대 id와 감시가 함께 쓰는 포함 판정
  export class TrackedPath { static parse(base: 'hub-src' | 'content', relative: string): TrackedPath | null }
  // relative 는 허브 src/ 나 내용 뿌리 기준의 상대 경로다. 장면·테마 뿌리(뿌리 폴더 그 자체도)와 그 아래의 파일, 내용의 package.json·잠금 파일이면 값을 준다.
  // .으로 시작하는 항목이나 node_modules 를 지나는 경로와 그 밖의 경로는 null 이다. 값은 뿌리의 역할과 그 뿌리 기준의 상대 경로를 가진다
  // index.server.ts — JSON 꼴
  export type ManifestJson = { id: string; player: { html: string; js: string; css: string[] };
  	scenes: Record<string, { js: string; css: string[]; preview: unknown }>; themes: Record<string, { css: string }> };
  export type BuildErrorJson = { rule: string; scene: string | null; message: string };
  export type BuiltGenerationJson = { dir: string; manifest: ManifestJson };
  export type BuildJson = ({ ok: true } & BuiltGenerationJson) | { ok: false; errors: BuildErrorJson[] };
  export type BuildRequestJson = { hubRoot: string; contentRoot: string; cacheDir: string };
  export function buildGeneration(req: BuildRequestJson, listScenes: ListScenes): Promise<BuildJson>;
  export function buildSingleFile(req: BuildRequestJson & { entry: string; sceneIds: string[] }, listScenes: ListScenes):
  	Promise<{ ok: true; js: string; css: string; leftovers: string[] } | { ok: false; errors: BuildErrorJson[] }>;   // 작업 7이 쓴다. entry 는 boot(scenes) 를 내보내는 모듈의 절대 경로다
  export function runBuilderProcess(req: BuildRequestJson, o: { builderJs: string; timeoutMs: number }): Promise<BuildJson>;
  export function builderMain(stdin, stdout, listScenes: ListScenes): Promise<void>;                     // apps/builder/main.ts 가 부른다
  ```

- [ ] **Step 1: 시험용 장면을 둔다**

`tests/fixtures/content/scenes/lerp-card/` 는 `d3-interpolate` 를 import하는 Svelte 장면이다. `raw-canvas/` 는 `mount.ts` 로 2D 캔버스를 직접 그리는 모듈 장면이다. `themes/plain/theme.css` 는 세대 id가 테마를 따라 바뀌는지와 테마가 세대에 실리는지 보는 데 쓴다.

- [ ] **Step 2: 실패하는 시험을 쓴다**

```ts
// import-rule.test.ts — 설계 7.2절의 해석 규칙 넷
it('svelte 와 @presentation-hub/scene-kit 은 허브의 것으로 푼다', …);
it('그 밖의 맨 이름은 그 장면이 속한 뿌리의 의존성에서 푼다', …);
it('실제 경로가 장면 뿌리 밖인 상대 경로는 ImportOutsideSceneRoot 다', …);
it('허브 내부 모듈($app, #lib, src/slices 의 경로)은 HubInternalImport 다', …);

// tests/integration/build-generation.test.ts
it('기본 예제 폴더를 빌드하면 manifest 에 title 과 sample-card 가 있다', …);
it('리포 밖 복사본에서 lerp-card 의 d3-interpolate 가 내용 폴더의 node_modules 에서 풀린다', …);
it('세대의 JS 에 svelte 런타임이 한 벌만 든다', …);            // 청크에서 svelte 내부 표식을 센다
it('raw-canvas 의 장면 청크는 svelte 를 import 하지 않는다', …);
it('같은 소스를 두 번 빌드하면 세대 id 가 같고, 장면 파일을 고치면 달라진다', …);
it('테마 파일만 고쳐도 세대 id 가 달라지고, 새 세대의 manifest.themes.plain.css 가 가리키는 파일에 고친 값이 있다', …);
it('세대를 만든 뒤 장면 폴더의 이름만 바꾸면(scene.ts 의 id 는 그대로) scene-id-mismatch 로 거절되고 앞 세대 폴더가 남는다', …);   // 캐시가 앞 성공을 내주지 않는다. 세대 id 가 달라지는 것은 generation.test.ts 가 본다
it('허브와 내용의 테마 뿌리에 같은 id 가 있으면 duplicate-theme-id 로 거절된다', …);
it('장면 뿌리 아래 .으로 시작하는 폴더와 node_modules 의 파일을 고쳐도 세대 id 가 같다', …);
it('허브 테마 뿌리나 내용의 themes 폴더가 없어도 빌드된다', …);
it('세대 폴더의 맨 위에 player.html 이 있고 허브의 .svelte-kit/ 와 build/ 에 새 파일이 없다', …);   // 허브의 Vite 설정을 읽지 않는다
it('설치를 한 번 한 뒤 package.json 의 의존성만 고치면(잠금 파일은 그대로) install-failed 로 거절된다', …);   // 설치 표식이 낡은 것을 믿지 않는다
it('빌드된 장면 청크를 import 하면 mount, scene, configureMedia 가 있다', …);          // 소스가 아니라 출력 모듈을 본다
it('한 세대의 출력을 서로 다른 두 주소로 불러 저마다 해석기를 걸면 같은 장면이 저마다의 주소를 낸다', …);
it('플레이어 HTML 의 script 와 link 주소가 ./ 로 시작한다', …);
it('서로 다른 내용 뿌리 둘을 차례로 요청해도 같은 빌더 진입점이 저마다의 장면 목록을 낸다', …);
it('세대 폴더가 cacheDir 아래에 있고 내용 폴더에는 node_modules 밖에 새 파일이 없다', …);

// tests/integration/build-rejections.test.ts — 거절마다 errors[].rule 을 본다
it.each([
	['장면이 ../../decks/demo/deck.json 을 import', 'import-outside-scene-root'],
	['장면 폴더 안의 링크가 뿌리 밖 파일을 가리킴', 'import-outside-scene-root'],   // Review Focus 3
	['장면이 $app/state 를 import', 'hub-internal-import'],
	['장면이 setTimeout 을 부름', 'forbidden-api'],
	['장면이 Math.random 을 부름', 'forbidden-api'],
	['장면이 requestAnimationFrame 을 한 번만 부름', 'forbidden-api'],
	['장면이 const raf = window.requestAnimationFrame 으로 별칭을 만듦', 'forbidden-api'],
	['장면이 globalThis.setTimeout 을 부름', 'forbidden-api'],
	['장면이 svelte/motion 의 spring 을 import', 'forbidden-api'],
	['내용 package.json 이 svelte 를 적음', 'content-declares-hub-package'],
	['scene.ts 의 id 가 폴더 이름과 다름', 'scene-id-mismatch'],
	['Scene.svelte 의 문법이 깨짐', 'compile-failed'],
	['잠금 파일과 맞지 않는 package.json', 'install-failed']
])('%s → %s', …);
it('거절된 빌드는 세대 폴더를 남기지 않는다', …);

// tests/integration/builder-process.test.ts — Review Focus 2. build/builder.js 를 쓴다(관문 명령에서 빌드가 앞이다)
it('빌더 프로세스가 같은 manifest 를 돌려준다', …);
it('설치가 도는 빌드에서도 빌더의 표준 출력 전체가 JSON 한 줄이다', …);        // Vite 와 설치의 기록은 표준 오류로 간다
it('JSON 이 아닌 요청에는 ok: false 한 줄로 답한다', …);
it('빌더가 제한 시간을 넘기면 프로세스를 끝내고 compile-failed 를 돌려준다', …);   // timeoutMs: 1
it('빌더 프로세스가 죽어도 부른 쪽은 던지지 않고 ok: false 를 받는다', …);
```

- [ ] **Step 3: 시험이 실패하는지 본다**

Run: `pnpm test:unit stage-build && pnpm test:integration build-`
Expected: FAIL

- [ ] **Step 4: 빌더를 짓는다**

차례는 이렇다. 내용 폴더의 `package.json` 검사 → `package.json` 이나 잠금 파일이 바뀌었으면 설치(`node_modules/.hub-install-hash` 에 적어 둔, 두 파일을 합친 해시와 견준다) → 장면 목록 → 장면 파일의 AST에서 금지 API 찾기(`scene-source.server.ts`. TypeScript 컴파일러 API와 `svelte/compiler`) → Vite `build()`. Vite에는 `@sveltejs/vite-plugin-svelte`, `enforce: 'pre'` 인 해석 플러그인(`resolve-plugin.server.ts`. 판정은 `import-rule.decide.ts`), 장면 진입 가상 모듈을 건다. `configFile: false`, `root`(플레이어 HTML의 폴더), `base: './'`, `build.rolldownOptions.preserveEntrySignatures: 'strict'` 를 주고, 기록은 표준 오류로 가는 `customLogger` 로 보낸다. 자식으로 띄우는 설치 명령의 출력도 표준 오류로 잇는다. 테마 뿌리의 `theme.css` 는 해시 이름으로 `themes/` 에 내고 목록에 적는다. 세대 id는 '계획에서 정한 것'대로 역할, 상대 경로, 길이, 바이트로 계산하고, 캐시를 찾는 것은 그 뒤다. 출력 이름은 `scenes/[name]-[hash].js` 이고 임시 폴더에 쓴 뒤 세대 폴더로 이름을 바꾼다. `buildSingleFile` 은 같은 플러그인과 같은 Svelte 옵션을 쓰고 `write: false`, `build.rolldownOptions.output.codeSplitting: false` 로 청크 하나를 돌려준다. 진입점은 빌더가 만든 가상 모듈 하나다. `import { boot } from '<entry>'`, `sceneIds` 마다 `import * as s<n> from '<그 장면의 진입 가상 모듈>'`, 끝에 `boot({ '<장면 id>': s<n>, … })` 로 이루어진다. 진입점을 둘 이상 주면 이 설정의 빌드가 거절된다. `apps/builder/main.ts` 는 `builderMain(process.stdin, process.stdout, scanScenes)` 한 줄이다. 어느 뿌리를 훑을지는 `builderMain` 이 요청을 읽은 뒤 `scanScenes` 에 넘긴다.

`vite` 와 `@sveltejs/vite-plugin-svelte` 는 빌더가 실행 중에 쓰므로 `dependencies` 로 옮긴다. `builder.server.ts` 는 이 둘을 파일 맨 위에서 import하지 않고 빌드 함수 안에서 `await import('vite')` 로 불러온다. 서버가 쓰는 `builder-process.server.ts` 와 같은 공개 면에서 나가기 때문이다. 세대 빌드와 굽기는 Vite 설정을 만드는 함수 하나를 함께 쓴다(`configFile: false`, 플러그인, 기록을 보내는 곳). 작업 1의 `package-policy` 에서 'dependencies 에 vite 가 없다'는 지운다. 서버 프로세스가 `vite` 를 불러오지 않는지는 서버가 이 슬라이스를 쓰기 시작하는 작업 6의 `server-modules` 시험이 본다. 이 작업에서는 서버 번들에 이 슬라이스가 아직 없다.

- [ ] **Step 5: 시험과 검사가 통과하는지 본다**

Run: `pnpm test:unit stage-build && pnpm build && pnpm test:integration build- builder-process package-policy && pnpm check`
(`generation.test.ts` 에는 '폴더 이름만 다른 두 목록의 세대 id 가 다르다'와 '`TrackedPath.parse` 는 `scenes/a/Scene.svelte` 와 `themes` 를 받고 `scenes/.tmp/x`, `scenes/a/node_modules/y`, `decks/demo/deck.json` 에는 `null` 을 준다'를 둔다.)
Expected: PASS

- [ ] **Step 6: 커밋한다**

```bash
git add -A && git commit -m "feat: 플레이어와 장면을 세대로 묶는 빌더를 더한다"
```

---

### Task 6: 플레이어 최소판, 감시 빌드, `/scenes/`

**Files:**
- Create: `src/platform/notify.server.ts`
- Create: `src/slices/stage/{canvas.values.ts,load.model.ts,fit.decide.ts,message.wire.ts,mount.client.ts,media.client.ts,player.client.ts,index.ts}`
- Create: `src/slices/stage-build/{watch.server.ts,serve.server.ts}`, `src/slices/scene-catalog/SceneList.svelte`
- Create: `src/apps/hub-server/{compose.ts,hooks.ts}`, `src/hooks.server.ts`
- Modify: `src/apps/player/{player.html,main.ts}`
- Create: `src/routes/scenes/{+page.server.ts,+page.svelte}`, `src/routes/events/+server.ts`, `src/routes/g/[generation]/[...path]/+server.ts`
- Create: `tests/helpers/hub.ts`, `tests/fixtures/content/scenes/media-card/`, `tests/fixtures/media/dot.png`
- Test: `src/slices/stage/{fit,message}.test.ts`, `tests/integration/watch.test.ts`, `tests/integration/server-modules.test.ts`, `tests/e2e/scene-list.spec.ts`, `tests/e2e/scene-watch.spec.ts`

참고할 원본: PR #3의 `src/lib/engine/SceneView.svelte`(배율 계산), `tests/helpers/hub.ts`, `tests/integration/scene-watch.test.ts`, `tests/e2e/scene-list.spec.ts`.

**Interfaces:**
- Consumes: 작업 4의 `scanScenes`, 작업 5의 `runBuilderProcess`·`ManifestJson`.
- Produces:

  ```ts
  // stage/index.ts
  export function startPlayer(root: HTMLElement, win: Window, resolver: (ref: string) => string): void;   // 'load' 메시지를 받아 mount. apps/player/main.ts 가 부른다
  export function hubMediaResolver(): (ref: string) => string;              // '/media/<sha256>'
  export type BakedMediaJson = Record<string, { url: string } | { type: string; base64: string }>;   // 구운 HTML 의 ph-data.media. bake 도 같은 꼴을 제 .wire.ts 에 선언한다
  export function bakedMediaResolver(table: BakedMediaJson): (ref: string) => string;   // message.wire.ts 로 읽는다. base64 는 처음 쓰일 때 그 창의 blob URL 로 바꾸고, 같은 해시에는 같은 주소를 준다. pagehide 에서 푼다. 작업 7·9
  export type SceneModule = { mount: Mount; scene: unknown; configureMedia(resolver: (ref: string) => string): void };   // 세대의 장면 청크와 구운 셸의 boot 가 받는 장면의 꼴
  export type BootScenes = Record<string, SceneModule>;                      // 구운 셸의 boot(scenes) 인자. 열쇠는 장면 id
  // SceneInput 과 Mount 는 scene-kit 의 것을 다시 내보낸다(props 는 Record<string, unknown>). 장면 청크는 빌더가 만든 JS라 타입 검사를 받지 않고,
  // 플레이어는 import() 한 값의 mount·configureMedia 가 함수인지 message.wire.ts 로 확인해 SceneModule 로 읽는다. props 가 그 장면의 칸에 맞는지는
  // 덱을 읽는 쪽이 보고(2단계), 1단계의 화면과 셸은 preview.json 이나 시험이 준 props 를 그대로 넘긴다. 맞지 않는 props 로 mount 가 던지면 플레이어는 failed 로 답하고 셸은 까닭을 화면에 적는다. 구체 props 타입의 Mount<P> 를 SceneModule 에 넣는 코드는 두지 않는다
  export function mountSceneModule(root: HTMLElement, module: SceneModule, input: SceneInput, resolver: (ref: string) => string):
  	{ ready?: Promise<void>; update(input: SceneInput): void | Promise<void>; destroy(): void };   // mount 전에 module.configureMedia(resolver) 를 부른다. 장면이 돌려준 약속을 그대로 넘긴다. 작업 9의 시험용 셸이 쓴다
  // stage-build/index.server.ts 에 더한다
  export type BuildEventJson = { ok: true; generation: string } | { ok: false; errors: BuildErrorJson[] };
  export function createGenerations(o: { settings: BuildRequestJson; builderJs: string; onBuild(event: BuildEventJson): void }):
  	{ current(): Promise<{ generation: BuiltGenerationJson | null; lastBuild: BuildEventJson | null }>; file(generation: string, path: string): Promise<Response>; close(): Promise<void> };   // generation 은 마지막으로 성공한 세대
  // apps/hub-server/compose.ts
  export function compose(env: NodeJS.ProcessEnv): HubApp;    // 설정, 알림, createGenerations 를 한 번 만든다
  ```

  플레이어 문서의 주소는 `/g/<세대 id>/player.html` 이다. `/scenes/` 는 `data-testid="scene-item"`(장면마다), `data-testid="scene-player"`(iframe), `data-testid="build-error"`(빌드가 거절됐을 때)를 가진다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// stage/fit.test.ts
it('1280×720 캔버스를 1920×1080 화면에 맞추면 배율이 1.5 다', …);
it('1280×800 캔버스를 1920×1080 화면에 맞추면 배율이 1.35 이고 가로 가운데에 놓인다', …);
// stage/message.test.ts
it('type 이 load 가 아니거나 input.canvas 가 1280×720|800 이 아니면 거절을 돌려준다', …);
it('거절은 틀린 필드를 모두 담는다', …);
it('seq 가 작은 load 의 결과가 늦게 와도 화면에 올리지 않는다', …);      // player.client 의 시험. import 를 늦춘 가짜 장면으로
it('새 load 를 올리면 앞 load 가 건 스타일 노드가 문서에 없다', …);       // player.client 의 시험
it('load 의 scene.js 나 css 가 같은 출처의 /g/<세대 id>/ 아래 주소가 아니면 불러오지 않고 failed 로 답한다', …);   // message.wire.ts 가 가린다
it('장면의 mount 가 던지면 failed 와 그 까닭으로 답하고, 다음 load 는 그대로 받는다', …);   // props.title 이 없으면 던지는 가짜 장면으로

// tests/integration/watch.test.ts — 서버 없이 createGenerations 만
it('장면 파일을 고치면 onBuild 가 ok:true 와 새 세대 id 로 한 번 불린다', …);
it('문법이 깨진 장면을 저장하면 onBuild 가 ok:false 로 불리고, current().generation 은 앞 세대 그대로이며 그 파일을 내준다', …);   // Review Focus 2
it('고치면 onBuild 가 ok:true 로 다시 불린다', …);
it('처음부터 깨진 내용으로 시작하면 current().generation 이 null 이고 lastBuild 가 ok:false 다', …);
it('내용에 themes 폴더가 없다가 생겨 theme.css 가 들어오면 onBuild 가 새 세대 id 로 불린다', …);
it('package.json 을 임시 파일의 이름을 바꾸는 식으로 두 번 저장해도 두 번 다 빌드가 돈다', …);   // 잘못 고친 뒤 되돌리기
it('node_modules 안의 변화로는 빌드가 돌지 않는다', …);
it('themes 폴더를 통째로 지웠다가 다시 만들어도 그때마다 빌드가 돈다', …);
it('폴더 이름만 바꾸고 scene.ts 의 id 를 그대로 두면 ok:false(scene-id-mismatch) 이고 앞 세대가 남는다', …);
it('내용 경로가 복사본을 가리키는 심볼릭 링크여도 감시가 돈다', …);     // Review Focus 3
it('허브의 테마 파일만 고쳐도 onBuild 가 새 세대 id 로 불린다', …);     // 시험은 허브 테마 뿌리를 임시 폴더로 준다
it('내용 package.json 의 의존성만 잘못 고치면 onBuild 가 ok:false(install-failed) 로 불리고, 되돌리면 ok:true 로 불린다', …);

// tests/integration/server-modules.test.ts — node --import <모듈 해석을 적는 훅> build/index.js 로 서버를 띄운다(node:module 의 registerHooks)
it('/scenes/ 가 200 이고 빌더 자식이 세대를 만든 뒤에도, 서버 프로세스가 푼 모듈 이름에 vite 가 없다', …);   // 진입 파일의 글만 봐서는 청크에 남은 import 가 드러나지 않는다. 빌더 자식이 vite 를 불러오는 것은 통과다

// tests/e2e/scene-list.spec.ts
test('/scenes/ 에 title 과 sample-card 가 보이고, 고르면 플레이어가 그 장면을 그린다', …);
test('플레이어 문서가 받는 응답에 Tailwind 변수(--tw-)가 없다', …);

// tests/e2e/scene-watch.spec.ts — 서버를 다시 띄우지 않는다. 내용은 리포 밖 복사본이다(기본 예제 폴더는 고치지 않는다. 목록과 빌드만 작업 4·5가 본다)
// 제 이름(hub-test-<무작위>)으로 더한 장면만 다루는 시험에는 @real 을 단다. 더하기, 고치기, 이름 바꾸기, 지우기, 반쯤 쓰인 폴더, 깨진 장면, 걸린 시간이다. 있는 장면(media-card)을 고치는 시험에는 달지 않는다
test('장면 폴더를 더하면 목록에 나타난다', …);
test('Scene.svelte 의 글을 고치면 플레이어의 글이 바뀐다', …);
test('폴더 이름과 scene.ts 의 id 를 함께 바꾸면 옛 id 가 사라지고 새 id 가 나타난다', …);
test('폴더를 지우면 목록에서 사라진다', …);
test('scene.ts 만 있는 폴더는 나타나지 않다가 Scene.svelte 를 더하면 나타난다', …);     // Review Focus 1
test('같은 탭에서 문법이 깨진 장면을 저장하면 build-error 가 보이고 다른 장면은 그대로 그려지며, 고치면 build-error 가 사라진다', …);   // Review Focus 2
test('매체를 쓰는 장면(media-card)의 글을 고쳐 새 세대가 와도 같은 플레이어 문서에서 그림이 디코딩되고 고친 글이 보인다', …);
// 시험이 /media/<해시> 요청에 작은 PNG(tests/fixtures/media/dot.png)로 답한다. /media/ 를 내주는 서버 쪽은 2단계다. 문서가 그대로인지는 iframe 창에 심은 표식으로 본다
test('그때 장면의 JS·CSS 는 새 세대의 주소(/g/<새 id>/…)에서 받는다', …);
test('장면 CSS 에서 색 규칙을 지워 저장하면 같은 플레이어 문서에서 그 요소의 계산된 색이 바뀐다', …);   // 앞 세대의 스타일이 남지 않는다
test('저장에서 화면까지 걸린 시간을 reports/watch-latency.json 에 적는다', …);      // 재기만 하고 막지 않는다
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm test:unit stage && pnpm test:integration watch`
Expected: FAIL

- [ ] **Step 3: `stage` 최소판과 플레이어를 짓는다**

`player.client.ts` 는 `message` 를 받아 `message.wire.ts` 로 읽고(장면 주소가 `/g/<세대 id>/` 아래인지도 여기서 본다), 장면 청크를 한 곳의 `import()` 로 불러온 뒤 CSS를 `<link>` 로 걸고, 그 모듈의 `configureMedia` 를 부른 다음 `mount` 한다. 같은 장면의 `load` 가 다시 오면 `destroy` 한 뒤 새 청크로 다시 mount한다. 플레이어는 `load` 마다 건 `<link>` 노드를 기억했다가, 새 `load` 를 화면에 올릴 때 앞의 것을 문서에서 뗀다. 장면의 `destroy` 는 플레이어가 건 스타일을 지우지 않기 때문이다. `import()` 가 끝났을 때 더 큰 `seq` 의 `load` 가 와 있으면 그 결과를 버린다. `import()` 나 `mount` 가 던지면 `failed` 에 까닭을 담아 답한다. `apps/player/main.ts` 는 `startPlayer(root, window, hubMediaResolver())` 한 줄이다. 플레이어 문서는 빌더의 진입점 가운데 하나로 세대에 들어간다.

- [ ] **Step 4: 감시와 서버 배선을 짓는다**

`watch.server.ts` 는 세대 id와 설치 표식에 들어가는 것을 모두 감시한다(`node:fs` 의 `watch`, recursive). 두 장면 뿌리, 두 테마 뿌리, 내용 폴더의 `package.json` 과 잠금 파일이다. 감시는 이 경로들에 직접 걸지 않고 늘 있는 위쪽 폴더(허브의 `src/`, 내용 뿌리)에 걸어, 바뀐 상대 경로가 위 목록에 들 때만 빌드를 잡는다('계획에서 정한 것'의 1단계의 감시). 이 목록은 `generation.values.ts` 의 `TrackedPath.parse` 한 곳에 두고 세대 id 계산, 설치 표식, 감시가 함께 쓴다. 변화가 멈춘 지 150ms 뒤 `runBuilderProcess` 를 부르고, 끝나면 성공이든 실패든 `onBuild` 를 부른다. 빌드는 한 번에 하나만 돌고, 도는 동안 온 변화는 끝난 뒤 한 번 더 빌드한다. `serve.server.ts` 는 세대 폴더 밖으로 나가는 경로를 404로 답한다. `routes/` 의 파일은 `event.locals.hub` 의 함수를 부르는 한두 줄이다. `scenes/+page.svelte` 는 `SceneList` 를 그리고, `SceneList.svelte` 가 `EventSource('/events')` 로 `build` 이벤트를 받는다. 성공이면 목록을 다시 읽고 iframe에 `load` 를 다시 보내며 `build-error` 를 지운다. 실패면 `build-error` 에 오류를 보이고 화면은 그대로 둔다.

- [ ] **Step 5: 시험과 검사가 통과하는지 본다**

Run: `pnpm build && pnpm test:unit stage && pnpm test:integration watch server-modules && pnpm test:e2e --project=chrome scene- && pnpm check`
Expected: PASS. `reports/watch-latency.json` 에 더하기·고치기·이름 바꾸기·지우기의 ms가 있다. Playwright는 돌 때마다 제 출력 폴더(`test-results/`)를 비우므로 그 밖에 적는다. `reports/` 는 git이 무시한다. 있는 파일에 제 열쇠만 고쳐 쓴다. 재는 내용은 기본 예제 내용의 복사본과 시험용 내용의 복사본 둘이다. 값은 내용마다 다른 열쇠(`example`, `fixture`, 작업 11의 `real`)에 적어 서로 덮어쓰지 않는다.

- [ ] **Step 6: 커밋한다**

```bash
git add -A && git commit -m "feat: 감시 빌드가 만든 세대를 플레이어에 띄운다"
```

---

### Task 7: 굽기 최소판(`bake`)

**Files:**
- Create: `src/slices/bake/{bake.values.ts,bake.model.ts,media-plan.decide.ts,html.wire.ts,inline-code.server.ts,bake.server.ts,ports.ts,index.server.ts}`
- Create: `tests/helpers/{media.ts,bake-probe.ts}`, `tests/fixtures/probe-shell/main.ts`(이 작업에서는 `boot(scenes)` 가 `ph-data` 의 `data.scene` 이 가리키는 장면을 `mountSceneModule` 로 그리는 진입점)
- Create: `tests/fixtures/content/media/{meta,objects}/…`, `scripts/fixtures/make-probe-media.sh`
- Test: `src/slices/bake/{media-plan,inline-code}.test.ts`, `tests/integration/bake.test.ts`, `tests/e2e/bake-mount.spec.ts`

참고할 원본: PR #3의 `scripts/bake/{assemble,build,media-plan,video-as}.ts`, `tests/unit/{bake-escape,media-plan}.test.ts`, `tests/integration/bake.test.ts`, `tests/helpers/bake-probe.ts`, `scripts/fixtures/make-probe-media.sh`.

**Interfaces:**
- Consumes: 작업 5의 `buildSingleFile`, 작업 6의 `mountSceneModule`·`BootScenes`(시험용 셸이 쓴다). `ports.ts` 가 함수 타입으로 받는다. 포트는 인자가 하나다. 부르는 쪽(시험 도움 파일, 5단계의 배선)이 허브 설정과 장면 목록 함수를 묶어 넘긴다.

  ```ts
  // ports.ts
  export type BuildSingleFile = (req: { entry: string; sceneIds: string[] }) => Promise<{ ok: true; js: string; css: string; leftovers: string[] } | { ok: false; errors: { rule: string; scene: string | null; message: string }[] }>;
  export type ReadMedia = (sha256: string) => Promise<{ bytes: Uint8Array; type: string } | null>;
  ```

- Produces:

  ```ts
  // bake.model.ts
  export class InlineMode {}  export class FolderMode {}
  export class EmbedDataUrl {}  export class EmbedBlobUrl {}  export class SideFile {}   // 매체 하나를 넣는 법
  export class LeftoverAsset { names }        // HTML 안에 넣지 못한 JS·CSS·워커 산출물
  export class MediaMissing { hash }  export class MediaHashMismatch { hash }  export class BuildFailed { detail }
  // media-plan.decide.ts
  export function planMedia(refs: readonly MediaUse[], mode: InlineMode | FolderMode, video: EmbedDataUrl | EmbedBlobUrl): MediaPlan;
  // index.server.ts — JSON 꼴
  export type BakeRequestJson = { entry: string; sceneIds: string[]; mode: 'inline' | 'folder'; inlineVideo: 'data' | 'blob';
  	media: { ref: string; pixels: boolean }[]; data: unknown; outDir: string };
  export type BakeJson = { ok: true; html: string; files: string[] } | { ok: false; errors: { rule: string; message: string }[] };
  export function bake(req: BakeRequestJson, ports: { build: BuildSingleFile; readMedia: ReadMedia }): Promise<BakeJson>;
  export type { BuildSingleFile, ReadMedia } from './ports.ts';   // 포트를 채우는 쪽이 이 이름으로 쓴다
  ```

  구운 HTML은 `<script type="application/json" id="ph-data">` 에 `{ data, media }` 를 담는다. `media` 의 값은 넣는 법마다 다르다. data URL과 옆 파일은 `{ "url": "<주소>" }`(`folder` 의 주소는 `media/<sha256>.<확장자>`), blob은 `{ "type": "video/mp4", "base64": "…" }` 다. blob URL은 HTML에 적지 않는다. 창이 열릴 때 `bakedMediaResolver` 가 바이트로 만들고, 그 창이 닫히면 사라진다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// media-plan.test.ts
it('inline 은 모든 매체를 넣는다', …);
it('folder 는 pixels:true 인 매체만 넣고 나머지는 옆 파일로 둔다', …);
it('같은 해시가 한 곳에서라도 pixels:true 면 넣는다', …);
it('같은 해시는 처음 나온 차례로 한 번만 둔다', …);
// inline-code.test.ts — Review Focus 4. 가리는 코드는 acorn 을 쓰므로 inline-code.server.ts 에 둔다. html.wire.ts 는 ph-data 의 꼴만 맡는다
it('JSON 의 < 는 \\u003c 가 된다', …);
it('가린 JS 의 글에 </script 와 <!-- 가(대소문자를 가리지 않고) 남지 않는다', …);          // 철자가 아니라 남지 않음을 본다
it('CSS 의 </StYlE 은 <\\/StYlE 이 된다', …);          // 찾을 때만 대소문자를 가리지 않고 글자는 그대로 둔다
it('가린 글을 다시 풀면 원래 값과 같다', …);
it('JS 의 꼬리표 붙은 템플릿 안에 </script 나 <!-- 가 있으면 unsafe-template 으로 실패한다', …);
it('0</script/.test("script") 처럼 연산자 뒤에 정규식이 오는 코드를 가려도 실행한 값이 같다', …);
it('1<</script>/.test("script>") 를 가려도 실행한 값이 2 다', …);        // << 와 정규식. 두 토큰의 경계에 </script 가 생긴다
it('</ScRiPt> 가 든 문자열을 가려도 실행한 값이 같고, HTML 로 파싱하면 뒤에 둔 요소가 남는다', …);
it('가린 JS 를 넣은 HTML 을 파싱하면 script 요소가 하나이고, 그 요소의 글이 가린 JS 전체와 같으며, 실행한 값이 원본과 같다', …);   // 요소 수만 보면 중간에서 끊긴 것을 놓친다
it('원문이 "\\<!--" 인 문자열을 가려도 실행한 값이 <!-- 다', …);            // 앞에 백슬래시가 있는 글
it('템플릿과 정규식 안의 \\</script 도 가린 뒤 값과 일치 결과가 같다', …);
it('/(?<!--)x/.test("x") 를 가려도 문법 오류가 없고 결과가 true 다', …);     // (?< 의 < 는 문법 기호다
it('가릴 것이 없는 토큰은 글자 그대로다("\\x75se strict" 가 지시문으로 바뀌지 않는다)', …);
it('CSS 의 사용자 정의 속성 값에 </style 이 있으면 unsafe-style 로 실패한다', …);
it('blob 으로 넣은 매체는 ph-data 에 type 과 base64 로 들고 blob: 주소가 없다', …);
// tests/integration/bake.test.ts
it('inline: 결과가 HTML 한 파일이고 <script src>, <link rel=stylesheet>, import( 주소가 없다', …);
it('folder: index.html 과 media/<sha256>.mp4 가 있고 pixels 그림은 HTML 안에 있다', …);
it('leftovers 가 하나라도 있으면 leftover-asset 으로 실패하고 outDir 에 아무것도 쓰지 않는다', …);
it('ReadMedia 가 준 바이트의 sha256 이 다르면 media-hash-mismatch 다', …);
it('ReadMedia 가 null 을 주면 media-missing 이다', …);
it('data 에 </script><!-- 가 들어도 ph-data 를 JSON.parse 한 값이 원래와 같다', …);
it('구운 뒤 소스 폴더와 내용 폴더에 새 파일이 없다', …);
it('굽기가 받은 장면 목록이 같은 내용 폴더로 빌드한 세대 manifest 의 장면 목록과 같다', …);
it('구운 HTML 의 실행 코드는 <script type="module"> 하나에 있다', …);
it('sceneIds 에 없는 장면의 코드는 구운 HTML 에 없다', …);
// tests/e2e/bake-mount.spec.ts — jsdom 은 모듈 스크립트를 돌리지 않으므로 실제 브라우저로 연다
test('sceneIds 와 data.scene 을 sample-card 로 구운 inline HTML 을 file:// 로 열면 그 장면이 그린 글이 보인다', …);   // 셸이 장면을 받아 mount 한다
test('sceneIds 를 sample-card 와 title 로, data.scene 을 title 로 구우면 title 이 그린 글이 보인다', …);   // 첫 장면을 그리는 셸은 여기서 걸린다
test('data.scene 이 sceneIds 에 없는 id(no-such-scene, constructor)면 까닭이 보이고 장면은 그려지지 않는다', …);   // 제 열쇠만 본다
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm test:unit bake && pnpm test:integration bake`
Expected: FAIL

- [ ] **Step 3: 슬라이스와 시험 도움 파일을 짓는다**

`tests/helpers/media.ts` 의 `readFixtureMedia(contentRoot): ReadMedia` 는 `media/meta/<앞 두 자>/<sha256>.json` 에서 형식을, `media/objects/<앞 두 자>/<sha256>` 에서 바이트를 읽는다. `tests/helpers/bake-probe.ts` 의 `bakeProbe(o: { mode; inlineVideo; scene?: string; sceneIds?: string[] }): Promise<{ dir: string; html: string }>` 는 `scanScenes`, `buildSingleFile`, `bake` 를 이어 시험용 셸을 굽는다. 작업 5의 두 인자 함수를 포트의 한 인자 함수로 묶는 자리가 여기다. `const build: BuildSingleFile = (req) => buildSingleFile({ ...settings, ...req }, scanScenes)` 이고 `settings` 는 시험용 내용 뿌리를 가리키는 `BuildRequestJson` 이다. 시험용 셸의 `main.ts` 는 `export function boot(scenes: BootScenes): void` 를 내보낸다. `boot` 는 `ph-data` 의 `data.scene` 을 읽고, 그 id가 `scenes` 에 없으면 까닭을 화면에 적고 멈춘다. 있는지는 제 열쇠로만 본다(`Object.hasOwn`). `constructor` 같은 이름이 물려받은 속성으로 통과하지 않게 한다. `bakeProbe` 는 `o.scene`(기본값 `sample-card`)을 `data.scene` 에 넣고, `sceneIds` 는 `o.sceneIds`(기본값 `[o.scene]`)로 준다. 둘을 따로 줄 수 있어야 여러 장면 가운데 고르는 것과 없는 id를 시험한다. 시험 매체(4초 H.264 무음 영상 하나. 1초마다 화면 전체가 다른 단색이다. 색 칸 넷으로 된 PNG 하나)는 `make-probe-media.sh` 로 만들어 커밋하고, 메타 파일에 직접 만든 것임을 적는다.

- [ ] **Step 4: 시험과 검사가 통과하는지 본다**

Run: `pnpm test:unit bake && pnpm build && pnpm test:integration bake && pnpm test:e2e --project=chrome bake-mount && pnpm check`
Expected: PASS. `slice-imports` 위반이 없다(`bake` 는 `stage-build` 를 import하지 않고 포트로 받는다).

- [ ] **Step 5: 커밋한다**

```bash
git add -A && git commit -m "feat: 실행 코드를 모두 품은 HTML로 굽는 최소판을 더한다"
```

---

### Task 8: 발표자 연결의 약속과 `file://` 운반(`presenter-link`)

**Files:**
- Create: `src/slices/presenter-link/{session.values.ts,command.model.ts,message.model.ts,gate.model.ts,gate.decide.ts,link.wire.ts,port-transport.client.ts,opener.client.ts,index.ts}`
- Test: `src/slices/presenter-link/{session,gate,link,opener,port-transport}.test.ts`, `tests/integration/gate-types.test.ts`

참고할 원본: PR #3의 `src/lib/engine/presenter-link/{hash,token,protocol,gate,opener,keys}.ts` 와 `tests/unit/presenter-link/*.test.ts`. 원본의 `kind` 필드 union은 경우별 클래스로, 문자열·숫자는 값 클래스로 바꾼다.

**Interfaces:**
- Produces:

  ```ts
  // session.values.ts
  export class SessionToken { static random(): SessionToken; static parse(raw: string): SessionToken | InvalidToken }   // 16진수 32자
  export class RestartId {}  export class WindowId {}  export class CommandSeq {}  export class StopIndex {}  export class Revision {}
  export class SceneTime {}  export class Elapsed {}             // 기준 시각(초), 경과 시간(ms). 수를 감싸므로 값 파일에 둔다
  // command.model.ts
  export class Next {}  export class Prev {}  export class GoTo { at: StopIndex }  export class ResetClock {}
  export class Command { win: WindowId; seq: CommandSeq; restart: RestartId; action: Next | Prev | GoTo | ResetClock }
  // message.model.ts
  export class Ack {}  export class StateMessage { state: PresenterState }  export class CommandMessage { command: Command }
  export class PresenterState { restart: RestartId; rev: Revision; at: StopIndex; total: StopIndex; time: SceneTime; elapsed: Elapsed }
  export class StageRole { token; at }  export class PresenterRole { token }  export class NoRole {}     // 주소 해시가 가리키는 역할
  // gate.model.ts — 결과와 거절은 .model.ts 에 둔다. .decide.ts 에 클래스를 선언하면 nominal-class 위반이다
  export class Gate {}                                           // 본 (win, seq) 를 담는다
  export class Accepted { gate: Gate }  export class Duplicate {}  export class StaleRestart {}
  // gate.decide.ts
  export function decide(gate: Gate, command: Command, current: RestartId): Accepted | Duplicate | StaleRestart;
  // link.wire.ts
  export function parseMessage(data: unknown): Ack | StateMessage | CommandMessage | InvalidMessage;
  export function serializeMessage(m: Ack | StateMessage | CommandMessage): unknown;
  export function parseHash(hash: string): StageRole | PresenterRole | NoRole;       // '#s=<토큰>&at=<n>', '#presenter&s=<토큰>'
  export function stageHash(token: SessionToken, at: StopIndex): string;
  export function presenterHash(token: SessionToken): string;
  // index.ts — 배선과 시험용 셸이 쓰는 면. 원시값과 JSON 꼴만 드러낸다
  export const LINK_TIMING = { heartbeatMs: 1000, quietMs: 3000, retryMs: 1000 };
  export function readRole(hash: string): 'stage' | 'presenter';           // 셸이 어느 쪽으로 뜰지 고른다. 해시를 읽는 코드는 이 슬라이스에만 있다
  export function startStageLink(win: Window, o: { state(): { at: number; total: number; time: number; elapsedMs: number }; onCommand(c: { action: 'next' | 'prev' | 'goto' | 'resetClock'; at?: number }): void }):
  	{ token: string; initialAt: number | null; openPresenter(): 'opened' | 'blocked'; publish(): void; isOpenKey(e: KeyboardEvent): boolean; close(): void };
  // initialAt 은 주소 해시(#s=<토큰>&at=<n>)에 든 자리다. 없으면 null 이다. 셸이 이 자리를 화면에 적용한 뒤 publish() 를 처음 부른다. 그 전에는 상태를 보내지 않는다
  export function startPresenterLink(win: Window, o: { onState(s: { at: number; total: number; time: number; elapsedMs: number; connected: boolean }): void }):
  	{ send(action: 'next' | 'prev' | 'goto' | 'resetClock', at?: number): void; close(): void };
  ```

  경과 시간은 발표 화면이 재고 상태에 실어 보낸다. 발표자 보기는 받은 값을 그대로 그린다. `resetClock` 은 발표 화면의 경과 시간을 0으로 돌린다. 메시지의 꼴은 `{ restart, rev, at, total, time, elapsedMs }` 다.

  첫 메시지(발표자 보기 → `window.opener`)는 `{ "ph": "presenter-link", "v": 1, "token": "<토큰>" }` 이고 포트 하나를 함께 보낸다. 대상 출처는 `*` 다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// gate.test.ts
it('같은 (win, seq) 는 한 번만 Accepted 이고 두 번째는 Duplicate 다', …);
it('restart 가 지금과 다른 명령은 StaleRestart 다', …);
// tests/integration/gate-types.test.ts — 실제 gate.model.ts 를 import하는 가상 소스로 ts.Program 을 만든다(tests/architecture 의 nominal-class 와 같은 방식)
// 슬라이스의 .test.ts 는 typescript 를 import할 수 없고, 틀린 대입을 리포의 타입 검사에 넣을 수도 없다
it('const d: Duplicate = new StaleRestart() 가 그 줄에서 TS2322 다', …);
// link.test.ts
it('parseHash("#s=<32자>&at=3") 은 StageRole(at 3) 이다', …);
it('parseHash("#presenter&s=<32자>") 는 PresenterRole 이다', …);
it('토큰이 32자 16진수가 아니면 NoRole 이다', …);
it('serialize 한 메시지를 parse 하면 같은 클래스와 값이다', …);          // Ack, StateMessage, 명령 넷
it('t 가 없거나 cmd.kind 가 모르는 값이면 InvalidMessage 다', …);
// opener.test.ts — Review Focus 5
it('openPresenter 를 두 번 불러도 window.open 의 이름이 같다(ph-presenter-<토큰>)', …);
it('window.open 이 null 을 주면 blocked 를 돌려준다', …);
it('isOpenKey 는 code 가 KeyP 면 key 가 ㅔ 여도 참이다', …);
it('isOpenKey 는 ⌘·Ctrl·Alt 와 함께면 거짓이고, 한글 조합 중(isComposing)에도 거짓이다', …);
it('#s=<토큰>&at=2 로 열린 창에서 startStageLink 의 initialAt 이 2 이고, 첫 publish 전에는 발표자 보기가 상태를 받지 않는다', …);
it('readRole 은 #presenter&s=<토큰> 에서 presenter, 그 밖에는 stage 다', …);
// port-transport.test.ts — MessageChannel 을 실제로 쓴다
it('토큰이 다른 제안은 포트를 받지 않는다', …);
it('ack 를 주고받은 뒤 첫 상태를 받아야 connected 가 참이다', …);
it('끊긴 동안 보낸 명령은 버린다', …);
it('quietMs 동안 상태가 없으면 connected 가 거짓이 되고 retryMs 마다 다시 제안한다', …);   // 가짜 타이머
it('발표 화면이 다시 떠서 restart 가 바뀌면 발표자 보기가 앞 상태를 버린다', …);
it('늦게 연 발표자 보기가 받은 첫 상태에 그때까지의 elapsedMs 가 있다', …);
it('resetClock 뒤의 상태는 elapsedMs 가 0 에서 다시 는다', …);
it('제안이 겹치면 발표 화면이 새 포트로 바꾸고, 앞 포트로 늦게 온 명령은 처리하지 않는다', …);
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm test:unit presenter-link`
Expected: FAIL

- [ ] **Step 3: 슬라이스를 짓는다**

타이머와 `window.open`, `postMessage` 는 `.client.ts` 에만 둔다. `gate.model.ts` 의 `Gate` 는 본 `(win, seq)` 를 담는 값이고, `decide` 는 새 `Gate` 를 돌려준다. 이 슬라이스의 클래스는 모두 `.values.ts` 나 `.model.ts` 에 있고 저마다 `declare private readonly nominal: void` 같은 비공개 인스턴스 멤버를 가진다.

- [ ] **Step 4: 시험과 검사가 통과하는지 본다**

Run: `pnpm test:unit presenter-link && pnpm test:integration gate-types && pnpm check`
Expected: PASS. `engine-no-svelte`, `no-discriminant`, `no-primitive`, `nominal-class` 위반이 없다.

- [ ] **Step 5: 커밋한다**

```bash
git add -A && git commit -m "feat: 발표 화면과 발표자 보기를 잇는 약속과 포트 운반을 더한다"
```

---

### Task 9: 오프라인 발표 최소판

**Files:**
- Modify: `tests/fixtures/probe-shell/main.ts`
- Create: `tests/fixtures/probe-shell/{probe.ts,presenter.ts,probe.css}`, `tests/fixtures/content/scenes/probe-media/{scene.ts,mount.ts}`
- Create: `tests/helpers/{color.ts,png.ts}`, `docs/checks/inline-video.md`
- Test: `tests/e2e/offline.spec.ts`

참고할 원본: PR #3의 `tests/fixtures/probe-shell/*`, `tests/fixtures/content/scenes/probe-media/`, `tests/e2e/offline.spec.ts`, `tests/helpers/{color,png}.ts`.

**Interfaces:**
- Consumes: 작업 6의 `mountSceneModule`·`bakedMediaResolver`, 작업 7의 `bakeProbe`, 작업 8의 `startStageLink`·`startPresenterLink`.
- Produces: 시험용 셸의 표식. 작업 10이 같은 표식을 쓴다.

  | 표식 | 뜻 |
  |---|---|
  | `data-testid="at"` | 지금 정지 자리 번호(0–2) |
  | `data-testid="video-time"` | 영상의 `currentTime`(소수 한 자리) |
  | `data-testid="video"` | 영상 요소. 정지 자리 n에서 화면 가운데의 색이 시험 영상의 n초 색이다 |
  | `data-testid="texture"` | WebGL 캔버스. 가운데 네 칸의 색이 시험 PNG의 색과 같다 |
  | `data-testid="open-presenter"` | 팝업이 막혔을 때만 보이는 '발표자 보기 열기' 버튼 |
  | `data-testid="link"` | 발표자 보기의 연결 상태(`연결됨`, `기다리는 중`) |
  | `data-testid="note"` | `ph-data` 의 `data.note` 를 글로 그린 것 |

  셸은 정지 자리 셋을 가진다. `→`·`Space` 는 다음, `←` 는 이전이다. 정지 자리 n에서 영상은 `n × 1.0` 초로 탐색한다. 주소 해시가 `#presenter&s=…` 면 발표자 보기로 뜬다.

- [ ] **Step 1: 실패하는 시험을 쓴다**

`tests/e2e/offline.spec.ts` 는 굽는 꼴 셋(`inline`+blob, `inline`+data, `folder`)마다 같은 시험을 돈다. 꼴마다 따로 된 시험이라 하나가 실패해도 나머지가 돈다. `@observe` 꼬리표는 작업 10에서 고른 뒤에 단다. 모든 시험은 `file://` 로 열고 `context.setOffline(true)` 를 건다.

```ts
test('문서 자신과 data:·blob: 밖의 요청이 없다', …);                    // folder 는 media/<sha256>.mp4 하나만 더 있다
test('→ 를 두 번 누르면 at 이 2 이고 ← 를 누르면 1 이다', …);
test('정지 자리 2 에서 video-time 이 2.0 이고 영상 가운데의 색이 2초의 색이다', …);     // 숫자만이 아니라 그려진 프레임을 본다
test('texture 의 네 칸 색이 시험 PNG 와 같다', …);                      // 캡처를 pngjs 로 읽어 견준다
test('P 를 누르면 발표자 창이 뜨고 link 가 연결됨 이 된다', …);
test('code 가 KeyP 이고 key 가 ㅔ 인 키로도 열린다', …);                // Review Focus 5
test('P 를 두 번 눌러도 발표자 창은 하나다', …);
test('발표자 창에서 → 를 누르면 두 창의 at 이 함께 오른다', …);
test('발표 화면을 다시 불러오면 같은 at 으로 뜨고 발표자 창이 다시 이어진다', …);
test('발표자 창을 다시 불러오면 다시 이어지고 at 이 같다', …);
test('두 창을 저마다 다시 불러온 뒤에도 영상이 같은 정지 자리의 색을 그린다', …);   // blob URL 은 창마다 다시 만든다
test('팝업이 막히면 open-presenter 버튼이 보이고, 누르면 열린다', …);
test('note 에 </script><!-- 가 그대로 보인다', …);                      // Review Focus 4
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm build && pnpm test:e2e --project=chrome offline`
Expected: FAIL(셸이 표식을 그리지 않는다)

- [ ] **Step 3: 시험용 셸과 탐침 장면을 짓는다**

`probe-media` 는 `mount.ts` 로 쓴 모듈 장면이다. `<video muted playsinline>` 하나와 WebGL 캔버스 하나를 만들고, 그림을 텍스처로 올려 그린다. 주소는 `mediaUrl()` 로 얻는다. 셸은 슬라이스의 `index.ts` 만 import한다. 셸의 `boot(scenes)` 는 `readRole(location.hash)` 로 어느 쪽인지 고르고, 발표 화면이면 작업 7과 같이 `data.scene` 이 가리키는 장면을 `mountSceneModule` 로 그린다. 이 작업의 시험은 `bakeProbe({ …, scene: 'probe-media' })` 로 굽는다. 영상과 텍스처의 표식은 그 장면이 그릴 때만 나타나고, 작업 7의 `sample-card` 시험은 그대로 통과한다. `startStageLink` 가 돌려준 `initialAt` 이 있으면 그 자리를 화면과 영상에 먼저 적용하고 나서 `publish()` 를 부른다.

- [ ] **Step 4: 두 엔진에서 따로 돌리고 결과를 적는다**

Run: `pnpm test:e2e --project=chrome offline` 과 `pnpm test:e2e --project=webkit offline` 을 따로 돌린다. 앞의 것이 실패해도 뒤의 것을 돌린다.
Expected: `folder` 와 `inline` 의 한쪽 이상이 두 엔진에서 통과한다. 결과 표를 `docs/checks/inline-video.md` 에 적는다(엔진, 꼴, 통과 여부). 여기서는 고르지 않는다. 실제 Safari의 결과가 아직 없기 때문이다.

- [ ] **Step 5: 검사가 통과하는지 본다**

Run: `pnpm check && pnpm test:integration bake && pnpm test:e2e --project=chrome bake-mount`
Expected: PASS. 셸을 고친 뒤에도 작업 7의 시험이 통과한다. e2e의 관문 명령(`--grep-invert @observe`)은 작업 10에서 고른 뒤에 통과한다.

- [ ] **Step 6: 커밋한다**

```bash
git add -A && git commit -m "test: 오프라인 발표의 최소판을 두 엔진에서 확인한다"
```

---

### Task 10: 실제 Safari 확인

**Files:**
- Create: `tests/safari/{webdriver.ts,static-server.ts,screen-color.ts,offline.safari.test.ts}`, `scripts/safari/manual-bake.ts`
- Create: `docs/checks/safari-manual.md`
- Modify: `docs/checks/inline-video.md`, `vitest.config.ts`(`safari` 프로젝트에 꼬리표 `observe` 를 등록한다)

참고할 원본: PR #3의 `tests/safari/*`, `tests/unit/{static-server,webdriver-limits,screen-color}.test.ts`.

**Interfaces:**
- Consumes: 작업 7의 `bakeProbe`, 작업 9의 표식.

- [ ] **Step 1: Safari 시험을 쓴다**

`offline.safari.test.ts` 는 `bakeProbe({ …, scene: 'probe-media' })` 로 구운 파일을 `127.0.0.1` 정적 서버로 열어 작업 9의 시험 가운데 키 넘김, 영상 탐색, 텍스처 색, 발표자 창 열기와 다시 잇기를 safaridriver로 돈다. 굽는 꼴 셋을 따로 된 시험으로 돈다. `observe` 꼬리표는 Step 4에서 고른 뒤에 단다. 꼬리표는 `vitest.config.ts` 의 `safari` 프로젝트 `test.tags` 에 `{ name: 'observe' }` 로 먼저 등록한다. 등록하지 않은 꼬리표로 거르면 Vitest가 시험을 모으다가 실패한다. `safaridriver` 가 없거나 자동화가 꺼져 있으면 건너뛰지 않고 까닭을 적어 실패한다.

- [ ] **Step 2: 발표하는 Mac에서 돌린다**

Run: `pnpm build && pnpm test:safari`
Expected: `folder` 와 `inline` 의 한쪽 이상이 통과한다. 꼴마다의 결과를 `docs/checks/inline-video.md` 에 적는다. 처음 한 번은 `sudo safaridriver --enable` 이 필요하다. 쓰던 Safari는 끄고 돌린다.

- [ ] **Step 3: 손 점검표를 쓰고 채운다**

`docs/checks/safari-manual.md` 에 항목을 둔다. `pnpm safari:bake <낼 폴더>` 가 `probe-media` 장면으로 세 꼴(`inline`+blob, `inline`+data, `folder`)을 구워 그 폴더에 내고 경로 셋을 알려 준다. 네트워크를 끄고 셋을 Finder에서 더블클릭해 연다. 항목: 화면이 그려진다, `→` 로 넘어간다, 영상이 정지 자리마다 다른 장면을 보인다, 텍스처 네 칸의 색이 맞다, `P` 로 발표자 창이 뜬다, 발표자 창에서 넘기면 두 창이 함께 넘어간다, 한쪽을 다시 불러와도 이어진다. 항목마다 날짜와 Safari 판을 적는다.

- [ ] **Step 4: 영상 주소를 최종으로 고른다**

`docs/checks/inline-video.md` 의 표(Chrome, WebKit, safaridriver, 손으로 연 Safari)로 '계획에서 정한 것'의 규칙대로 고르고 적는다. 고르지 않은 쪽의 시험에 `@observe`(Playwright)와 `observe`(Vitest) 꼬리표를 달고 `bake` 의 기본값(`inlineVideo`)을 맞춘다. 고른 결과에 맞춰 설계 10.1절의 `inline` 서술(HTML에 담는 꼴과 재생할 때의 주소)을 같은 PR에서 고친다. 그 뒤 `pnpm test:e2e --project=chrome --grep-invert @observe`, 같은 명령의 `webkit`, `pnpm test:safari --tagsFilter '!observe'` 가 통과하는지 본다. 세 엔진 모두에서 통과한 `inline` 꼴이 없으면 여기서 멈추고 소유자에게 알린다. 설계 10.1절부터 다시 정해야 한다.

- [ ] **Step 5: 커밋한다**

```bash
git add -A && git commit -m "test: 구운 최소판을 실제 Safari에서 확인한다"
```

---

### Task 11: 실제 내용 리포의 워크트리에서 확인

**Files:**
- Create: `tests/real-content/real-content.test.ts`
- Modify: `vitest.config.ts`(`real-content` 프로젝트), `tests/helpers/content.ts`(필요할 때만)
- Create: `docs/checks/watch-latency.md`

비공개 내용 리포는 이 계획이 만들지 않는다. 소유자가 만든 리포의 경로를 받아 쓴다. 리포가 아직 없으면 이 작업은 '소유자의 입력을 기다림'으로 두고 작업 12의 Step 1–3(스킬과 `content:link`)만 먼저 하고 그것만 따로 커밋한다. 작업 12의 Step 4 가운데 감시 반영 시간의 합격 기준과 1단계를 마쳤다는 기록은 이 작업이 끝난 뒤에 적는다. 이 리포의 문서와 커밋에는 그 리포의 이름과 경로를 적지 않는다.

- [ ] **Step 1: 분리된 워크트리를 만든다**

내용 리포에서 `git worktree add --detach <임시 경로>` 로 워크트리를 만든다. 쓰고 있는 라이브는 넘기지 않는다. 내용 리포에 `package.json` 과 잠금 파일이 없으면 이 워크트리에서 만들지 않고 소유자에게 알린다.

- [ ] **Step 2: 같은 시험을 그 워크트리로 돈다**

`real-content` 프로젝트(`tests/real-content/**/*.test.ts`, `fileParallelism: false`, `HUB_TEST_CONTENT` 가 없으면 건너뛴다)는 실제 워크트리에서 돌려도 되는 것만 담는다. 워크트리를 그대로 빌드하기, 이 시험만의 이름(`hub-test-<무작위>`)으로 장면 폴더를 더하고 고치고 이름을 바꾸고 지우는 감시, 끝난 뒤 추적 파일의 해시가 처음과 같은지다. 시험용 장면은 `scene-kit` 과 `svelte` 만 import한다. 실제 내용에 시험용 의존성이 있다고 기대하지 않는다. `package.json` 을 고치거나 있는 장면을 건드리는 시험은 여기에 넣지 않는다.

Run: `HUB_TEST_CONTENT=<워크트리 경로> pnpm vitest run --project real-content && HUB_TEST_CONTENT=<워크트리 경로> pnpm test:e2e --project=chrome scene-watch --grep @real`
Expected: PASS

- [ ] **Step 3: 워크트리가 그대로인지 본다**

Run: `git -C <워크트리 경로> status --porcelain`
Expected: 출력이 없다.

- [ ] **Step 4: 잰 시간을 적는다**

`docs/checks/watch-latency.md` 에 `reports/watch-latency.json` 의 값(더하기, 고치기, 이름 바꾸기, 지우기. 예제 폴더와 실제 워크트리 각각)과 장면 수를 적는다. 경로와 리포 이름은 적지 않는다. 합격 기준으로 삼을 값을 소유자에게 묻고, 답을 작업 12에서 Handbook에 적는다.

- [ ] **Step 5: 워크트리를 지우고 커밋한다**

```bash
git -C <내용 리포> worktree remove <워크트리 경로>
git add tests/real-content vitest.config.ts tests/helpers/content.ts docs/checks/watch-latency.md && git commit -m "test: 실제 내용 워크트리에서 감시 빌드를 확인하고 걸린 시간을 적는다"
```

---

### Task 12: 스킬, 문서, 1단계 결과 기록

**Files:**
- Create: `skills/authoring-scenes/SKILL.md`, `skills/authoring-scenes/examples/scenes/hello/{scene.ts,Scene.svelte,preview.json}`
- Create: `src/apps/cli/content-link.ts`, `src/apps/cli/content-check.ts`
- Modify: `vite.builder.config.ts`(진입점 `content-check` 를 더해 `build/content-check.js` 로 낸다. 첫 줄의 shebang을 남기고 실행 권한을 준다)
- Modify: `package.json`(`content:link`), `AGENTS.md`
- Modify: `docs/handbook/{purpose,architecture,verification,index}.md`, `docs/superpowers/plans/2026-12-11-presentation-hub-roadmap.md`
- Test: `tests/integration/skills.test.ts`

**Interfaces:**
- Consumes: 작업 4의 `scanScenes`, 작업 5의 `buildGeneration`.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// tests/integration/skills.test.ts — Handbook 「스킬 검사」
it('skills/ 의 글이 말하는 pnpm 명령이 모두 package.json 에 있다', …);       // `pnpm <이름>` 을 모아 견준다
it('skills/*/examples/scenes/ 의 장면이 빌더를 통과한다', …);                  // 1단계의 장면 계약 검사는 빌더의 검사다. 그려 보는 검사는 2단계의 check:scenes 가 더한다
it('skills/ 에 git 명령과 기기의 절대 경로가 없다', …);
it('content:link 는 SKILL.md 가 있는 skills/<스킬>/ 마다 두 스킬 자리에 presentation-hub-<스킬> 링크를 걸고, .hub/ 에도 건다', …);
it('content:link 는 이미 있는 링크를 다시 걸고, 링크가 아닌 것이 있으면 건드리지 않고 실패한다', …);
it('content:link 를 한 시험용 내용에서 .hub/check 가 통과한다', …);       // 내용 폴더만의 패키지(d3-interpolate)와 scene-kit 을 함께 import 한 장면으로. node 를 앞에 붙이지 않고 그 폴더에서 .hub/check 를 바로 실행한다
it('build/content-check.js 가 #!/usr/bin/env node 로 시작하고 실행 권한이 있다', …);
it('바깥 복사본의 장면에만 타입 오류를 심으면 그 폴더에서 돌린 .hub/check 가 실패한다', …);
it('바깥 복사본의 장면에만 금지 API 를 심으면 .hub/check 가 forbidden-api 로 실패한다', …);
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm test:integration skills`
Expected: FAIL

- [ ] **Step 3: 첫 스킬을 쓴다**

`skills/authoring-scenes/SKILL.md` 는 장면 폴더 계약(파일 넷, id 규칙, `Scene.svelte` 와 `mount.ts`), 입력 일곱 값, 되감기 불변식, 금지한 시계·난수 API, 매체를 `mediaUrl()` 로 쓰는 법, 쓸 수 있는 import, 검사 명령(내용 폴더에서 `.hub/check`. 허브의 `pnpm` 스크립트는 짓고 있는 내용을 보지 않으므로 적지 않는다), 화면 규칙을 적는다. 덱 파일, 실험, 요청은 그 기능이 들어오는 단계에 더한다.

- [ ] **Step 4: `AGENTS.md` 와 Handbook을 맞춘다**

`AGENTS.md` 에 검사 명령 한 줄과 `skills/` 의 자리를 더한다. Handbook은 이 단계가 현재 실재로 바꾼 것만 고친다.

| 파일 | 고칠 곳 |
|---|---|
| `purpose.md` | 「지금 어디까지 왔나」의 `main` 줄과 1단계 줄, 실증할 것 표의 1단계 두 줄 |
| `architecture.md` | 「1단계가 고정하는 구조」를 현재 실재로 |
| `verification.md` | 「현재 `main`의 관문」, 「1단계 관문」의 '채택한 목표' 문장, 감시 반영 시간의 합격 기준(작업 11에서 받은 값) |
| `index.md` | catalog의 해당 줄 |
| 로드맵 | 진행 기록의 1단계 줄, 1단계 절의 세부 계획 문장 |

- [ ] **Step 5: 관문 전체를 돌린다**

Run: `pnpm check && pnpm lint && pnpm test:unit && pnpm build && pnpm test:integration && pnpm test:e2e --project=chrome --grep-invert @observe`
Expected: 모두 통과

- [ ] **Step 6: 커밋한다**

```bash
git add -A && git commit -m "docs: 첫 스킬을 더하고 1단계가 바꾼 현재 상태를 Handbook에 맞춘다"
```

---

## 1단계를 마치는 기준

- CI의 `check`, `e2e-chrome`, `e2e-webkit` 이 통과한다.
- 아키텍처 시험의 규칙 열여섯이 모두 위반 예시에서 걸리고, `src/` 와 시험용 셸의 위반이 0이다.
- 발표하는 Mac에서 `pnpm test:safari --tagsFilter '!observe'` 가 통과하고 `docs/checks/safari-manual.md` 의 모든 항목이 채워졌다.
- 실제 내용 리포의 워크트리에서 작업 11이 통과했고, 그 워크트리에 바뀐 파일이 없다.
- 소유자에게 두 확인의 결과와 근거(`docs/checks/inline-video.md`, `docs/checks/watch-latency.md`, 손 점검표)를 보였다.

둘 중 하나라도 통과하지 못하면 2단계로 가지 않고 그 부분의 설계부터 다시 정한다.
