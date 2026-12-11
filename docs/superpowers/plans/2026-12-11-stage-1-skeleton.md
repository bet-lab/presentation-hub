# 1단계 골격 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** SvelteKit 3 리포의 골격을 세우고, 설계가 가장 먼저 확인하라고 한 두 가지를 실제로 돌려 본다. 하나는 장면 목록과 파일 경계이고, 다른 하나는 오프라인 발표의 최소판이다.

**Architecture:** 장면은 폴더 하나다. Vite 플러그인 하나가 기본 장면 뿌리와 내용 리포의 장면 뿌리를 훑어 `virtual:scenes` 를 만든다. 개발 서버와 굽기가 이 플러그인을 함께 쓴다. 굽기는 SvelteKit을 거치지 않는 전용 Vite 빌드다. JS 진입 하나를 청크 하나로 묶은 결과를 디스크에 쓰지 않고 받아, HTML을 직접 조립해 JS·CSS·데이터를 그 안에 넣는다. 발표 화면과 발표자 보기는 세션 토큰과 재시작 번호로 잇는다. 이 단계에서는 `file://` 에서 쓰는 운반 방식(`window.opener` + `MessageChannel`)만 짓는다.

**Tech Stack:** SvelteKit 3.5.2, Svelte 5.60, Vite 8.4(rolldown), TypeScript 6.0, pnpm(작업 공간), Valibot, Vitest 5, Playwright 1.65(Chrome 채널·WebKit), ESLint 10 + typescript-eslint, pngjs, safaridriver(W3C WebDriver), ffmpeg(시험 매체를 만들 때만)

**Spec:** `docs/superpowers/specs/2026-12-11-presentation-hub-design.md` 의 18절 1단계. 7단계 전체의 순서와 단계마다의 검사는 `docs/superpowers/plans/2026-12-11-presentation-hub-roadmap.md` 에 있다.

## Global Constraints

- 이 리포는 공개다. 비공개 발표 내용, 모은 참고 자료, 다른 곳의 발표 자료를 넣지 않는다. 커밋 메시지와 문서에 작업 기록(대화 원문, 기기의 작업 경로, 생성 비용)을 적지 않는다. 비공개 내용 리포의 이름도 이 리포에 적지 않는다. 시험 오류 원문을 문서에 옮길 때는 기기 경로와 비공개 리포의 식별자를 지운다(4절).
- 판: SvelteKit 3.5.2 이상, Svelte 5.60 이상, Vite 8.4 이상, Node 22.17 이상(`engines.node` 는 `>=22.17`), TypeScript는 6.0대(`~6.0.3`). 7.0은 SvelteKit과 typescript-eslint의 지원 범위 밖이다. 쓰는 판은 `pnpm-lock.yaml` 로 고정한다(5.5절).
- SvelteKit 3 방식: 설정은 `vite.config.ts` 의 `sveltekit()` 에 둔다. `src/lib` 는 `package.json` 의 `imports` 로 선언한 `#lib/*` 로 부른다. 페이지 상태는 `$app/state` 로 읽는다. 서버 전용 코드는 `src/lib/server/` 와 `.server.ts` 에 둔다. 원격 함수는 쓰지 않는다. 3.5.2에서 폐기 예정인 `alias` 설정은 쓰지 않는다(5.5절).
- import에는 언제나 확장자를 붙인다. Node 쪽 코드(`vite/`, `scripts/`, `tests/helpers/`)와 그것이 부르는 모듈은 `.ts` 를 붙인 상대 경로로 부른다. `#lib/*` 도 `#lib/scene-kit/index.ts`, `#lib/engine/SceneView.svelte` 처럼 부른다. TypeScript는 `imports` 가 가리키는 경로에 확장자를 채우지 않는다. 5단계에서 명령을 Node로 바로 돌릴 길도 이렇게 열어 둔다.
- 시험 명령에서 파일 거르개는 `--` 없이 넘긴다(`pnpm test:unit lint-boundaries`). Vitest는 `--` 뒤의 이름을 거르개로 받지 않는다.
- 장면은 `@presentation-hub/scene-kit` 과 이 리포의 의존성만 import한다. 장면은 매체를 `fetch` 로 읽지 않고, `Math.random` 을 쓰지 않으며, 넘김 키를 처리하지 않는다. 장면 안에서 `vw`·`vh`·`rem`·`em` 을 쓰지 않는다(6.3절, 7.1절).
- 논리 캔버스는 폭 1280, 높이 720 또는 800이다(6.3절).
- 영상은 무음으로 재생한다(3절).
- 구운 HTML은 바깥 모듈이나 스타일시트를 하나도 요청하지 않는다(10.1절).
- `server.fs.allow` 는 허브 뿌리와 내용 리포의 `scenes/`·`themes/` 만 정확한 경로로 적는다. `searchForWorkspaceRoot` 는 쓰지 않는다. `server.fs.deny` 는 Vite의 기본 목록을 지킨 채 내용 폴더의 `decks/`·`media/`·`library/` 를 더한다(7.2절).
- 화면 규칙: 둥근 모서리 상자에 한쪽 강조선을 달지 않는다. 링크·버튼 글 옆에 화살표를 달지 않는다. 화면에 제작 메모(임시 매체, 예시 데이터, 시안 번호 같은 말)를 넣지 않는다.
- 커밋 메시지는 `<종류>: <한국어 요약>` 꼴이다(`feat:`, `test:`, `chore:`, `docs:`, `ci:`).

## Review Focus

시험이 따로 겨누지 않으면 놓치기 쉬운 입력 다섯이다. 줄마다 그 시험을 맡은 작업을 적었다.

1. **반쯤 쓰인 장면 폴더.** `scene.ts` 만 있는 폴더, 이름 규칙에 맞지 않는 폴더(대문자·공백·한글), `.DS_Store` 나 편집기 임시 파일이 생겨도 목록에 유령 항목이 생기지 않고 서버가 멈추지 않는다. 두 파일이 다 갖춰지면 그때 나타난다. → 작업 4(단위), 작업 5(e2e)
2. **문법이 깨진 바깥 장면 파일.** 개발 서버가 살아 있고 다른 장면은 그대로 보인다. 고치면 그 장면이 돌아온다. → 작업 5
3. **심볼릭 링크.** 내용 경로를 링크·상대 경로·끝 슬래시로 줘도 허용·차단이 같다. 장면 폴더 안의 링크가 `decks/` 나 내용 리포 밖을 가리키면 그 파일은 읽히지 않는다. → 작업 4, 작업 5
4. **구운 파일에 넣는 글에 `</script>` 나 `<!--` 가 든 경우.** HTML이 깨지지 않고 글이 그대로 보인다. → 작업 6(정적 검사), 작업 8(브라우저)
5. **발표자 보기를 두 번 열거나 팝업이 막힌 경우, 한글 입력 상태에서 `P` 를 누른 경우.** 창은 하나만 뜬다. 막히면 '발표자 보기 열기' 버튼이 보인다. `key` 가 `ㅔ` 여도 `code` 가 `KeyP` 면 연다. → 작업 7, 작업 8

## 계획에서 정한 것

설계가 만드는 사람에게 맡겼거나 1단계에서 정해야 하는 자리다. 바꿀 수 있다.

| 자리 | 정한 것 | 까닭 |
|---|---|---|
| `@presentation-hub/scene-kit` 을 푸는 법 | `src/lib/scene-kit/` 에 `package.json`(이름 `@presentation-hub/scene-kit`, `exports` 는 `./index.ts`)을 두고 pnpm 작업 공간 패키지로 잇는다. 루트는 `workspace:*` 로 받는다 | Node, Vite, TypeScript가 별칭 없이 같은 파일로 푼다. SvelteKit의 `alias` 는 폐기 예정이다. `#lib/scene-kit/index.ts` 와 같은 실제 파일이라 모듈이 한 벌이고, Svelte 컨텍스트도 하나다 |
| 바깥 장면의 타입 검사 | 허브가 내용 리포의 장면만 담는 tsconfig를 `.svelte-kit/` 아래에 만들고 `svelte-check --tsconfig` 로 돌린다. 공개 이름과 맨 이름은 그 tsconfig의 `paths` 로 허브의 파일과 `node_modules` 를 가리킨다 | 내용 리포에는 `node_modules` 가 없다. 개발 서버·굽기·타입 검사가 같은 파일로 풀려야 한다(5.5절) |
| 어댑터 | `@sveltejs/adapter-node`. `pnpm build` 는 컴파일 검사로만 쓴다 | 허브는 개발 서버로 돈다(15.1절). 빌드가 서버·브라우저 경계 위반을 잡는다 |
| Chromium 쪽 시험 | 모두 Playwright의 Chrome 채널(`channel: 'chrome'`)로 돈다 | H.264 영상이 드는 시험이 있다(5.5절). 채널을 하나로 두면 기준이 하나다 |
| WebKit 쪽 시험 | macOS 호스트 러너에서 돈다 | Linux WebKit은 H.264를 재생하지 못할 수 있다 |
| 장면 id | 폴더 이름이 id다. `scene.ts` 의 `id` 가 폴더 이름과 다르면 검사에서 걸린다 | 목록을 만들 때 장면 코드를 돌리지 않아도 된다 |
| 무시하는 폴더 | `.` 나 `_` 로 시작하는 항목은 조용히 건너뛴다 | 운영체제 파일과 쓰다 만 폴더를 목록에서 뺀다 |
| 실행 중에 겹친 id | 시작할 때는 허브가 뜨지 않는다(7.2절). 실행 중에 겹친 폴더가 생기면 오류를 알리고 먼저 있던 장면을 유지한다 | 에이전트가 폴더 하나를 잘못 놓아도 발표 중인 허브가 죽지 않는다 |
| 장면 import 검사의 자리 | 장면 플러그인의 `resolveId` 를 `enforce: 'pre'` 로 Vite 기본 해석기보다 앞에 둔다. 이름이 아니라 풀린 파일의 실제 경로로 판정한다. 맨 이름은 허브 `package.json` 에 선언된 패키지인지도 본다 | 일반 플러그인으로 두면 기본 해석기가 상대 경로를 먼저 풀어 검사가 건너뛰어진다. 별칭(`$app` 등)은 이 훅보다 먼저 바뀌어 들어오므로 이름만으로는 막을 수 없다 |
| 링크로 돌아가는 읽기 | 개발 서버의 미들웨어 하나가 `/@fs/` 와 뿌리 기준 주소를 파일 경로로 풀어 실제 경로를 구하고, 그 경로를 Vite의 `isFileLoadingAllowed(실제 설정, 실제 경로)` 로 다시 본다. 통과하지 못하면 403이다 | Vite의 허용·차단 비교는 요청한 경로로 한다. 허용 폴더 안의 링크가 덱 파일을 가리켜도 그대로는 막히지 않는다. Vite의 판정 함수를 그대로 쓰면 기본 차단 목록과 SvelteKit이 더한 허용 경로가 미들웨어와 어긋나지 않는다 |
| 준비됨 알림 | 장면은 `move` 값과 `ready(move)`·`fail(move, 까닭)` 함수를 받는다 | 6.3절의 "이동 번호로 준비됨을 알린다"를 그대로 옮긴다 |
| 장면의 매체 주소 | 장면은 초기화 때 `useMedia()` 로 해석기를 받아 `media:<sha256>` 을 주소로 바꾼다 | 개발 서버(`/media/…`)와 구운 파일(data·blob·상대 주소)이 같은 장면 코드를 쓴다 |
| 매체 목록의 줄 | `{ sha256, size, type, name, at, of?, role? }` | 12절의 항목(해시, 크기, 형식, 원래 이름, 넣은 시각, `of`, `role`)에 이름을 붙였다 |
| 굽기의 출력 | `vite.build({ build: { write: false } })` 로 결과를 받고, 청크·자산을 검사한 뒤 HTML을 직접 조립해 쓴다 | 넣지 못한 산출물을 모든 출력 훅이 끝난 뒤에 셀 수 있고, 소스 폴더와 출력 폴더에 중간 파일이 남지 않는다 |
| 넣는 글 가리기 | JSON은 `<` 를 `\u003c` 로, JS는 `</script` 를 `<\/script` 로, `<!--` 를 `\x3C!--` 로, CSS는 `</style` 을 `<\/style` 로 바꾼다 | 세 경우 모두 언어 안에서 값이 같고, HTML 파서가 요소를 일찍 닫지 않는다. `<script>` 안의 `<!--` 는 파서를 이스케이프 상태로 보내 닫는 태그를 놓치게 할 수 있어 함께 가린다. `<style>` 은 그런 상태가 없다 |
| `inline` 의 영상 주소 | data URL과 blob URL을 둘 다 굽는다. 작업 8이 Chrome·WebKit 결과로 잠정 선택을 하고, 작업 9가 실제 Safari 결과까지 모은 표로 최종 선택을 한다. 세 엔진 모두에서 통과한 쪽만 고를 수 있고, 둘 다 통과하면 blob URL이다. 고른 쪽과 `folder` 는 모든 엔진에서 반드시 통과해야 하고, 고르지 않은 쪽은 관찰 시험으로 남긴다 | Safari가 data URL 영상을 탐색하는지는 돌려 봐야 안다. 어느 쪽이든 매체는 한 파일 안에 있다 |
| 토큰 | `crypto.getRandomValues` 로 만든다 | `crypto.randomUUID` 는 보안 컨텍스트를 요구한다. 그 API에 기대지 않아도 된다 |
| 연결 유지 | 서로 `ack` 를 주고받으면 발표 화면이 바로 상태를 보낸다. 발표자 보기는 그 첫 상태를 받아야 연결이 열린 것으로 보고 명령을 보낸다(명령에 넣을 `restart` 를 그때 안다). 그 뒤로 발표 화면은 바뀔 때마다와 1초마다 상태를 보낸다. 발표자 보기는 3초 동안 상태를 못 받으면 끊긴 것으로 보고, 연결되지 않은 동안 1초마다 다시 제안한다 | 쉬고 있는 연결과 끊긴 연결을 가를 수 있다 |
| 발표자 창 이름 | `ph-presenter-<토큰>` | 두 번 열어도 같은 창을 다시 쓴다 |
| 명령 재전송 | 하지 않는다. 연결이 열렸을 때만 보내고, 끊긴 동안 누른 것은 버린다 | 9.1절의 "답을 받지 못한 명령을 버린다"를 가장 단순하게 지킨다 |
| 맨 이름 import 시험 | 바깥 장면이 `valibot` 을 import한다 | 1단계에서 three.js를 들이지 않으려는 것이다. 탐침 장면은 WebGL을 직접 쓴다 |
| 시험용 내용 | 내용이 필요한 모든 시험은 `copyFixtureContent()` 하나로 내용 뿌리를 얻는다. 평소에는 `tests/fixtures/content/` 를 시험마다 리포 밖 임시 폴더로 복사한다. `HUB_TEST_CONTENT` 가 있으면 그 폴더를 내용 뿌리로 쓰고, 잠금을 잡은 뒤 fixture를 그 안에 넣고, 끝에 원래 있던 파일은 되돌리고 새로 넣은 것만 지운다. 이때 Playwright는 작업자 하나로 돈다 | 평소에는 리포를 더럽히지 않고, 작업 10에서는 실제 내용 리포의 체크아웃으로 같은 시험을 돈다 |
| `/scenes/` 페이지 | 이 단계에서는 목록과 미리보기만 있는 최소판이다. Tailwind·shadcn-svelte는 2단계의 허브 틀에서 들인다 | 화면을 꾸미는 일은 허브 틀과 함께 한다 |

## 파일 구조

```
package.json · pnpm-lock.yaml · pnpm-workspace.yaml · .node-version
vite.config.ts · vitest.config.ts · playwright.config.ts · eslint.config.js · tsconfig.json
eslint/boundaries.js                 // import 경계 규칙. 2단계의 내용 리포 검사도 같은 규칙을 쓴다
vite/
  paths.ts                           // HUB_ROOT
  content.ts                         // PRESENTATION_CONTENT → 내용 경로, 장면 뿌리
  content-tsconfig.ts                // 내용 리포 장면의 타입 검사용 tsconfig
  fs-boundary.ts                     // server.fs 의 allow·deny, 실제 경로 미들웨어
  scenes/collect.ts                  // 장면 폴더 훑기(순수 fs)
  scenes/plugin.ts                   // virtual:scenes, import 해석 규칙, 감시
scripts/
  bake/build.ts                      // bake()
  bake/assemble.ts                   // 결과 검사와 HTML 조립
  bake/media-plan.ts                 // 매체를 어떻게 넣을지 정하기
  fixtures/make-probe-media.sh       // 시험 매체를 만드는 명령
src/
  app.html · app.d.ts
  types/virtual-scenes.d.ts · types/virtual-bake.d.ts · types/test-globals.d.ts
  lib/scene-kit/{package.json,index,define,fields,media,types}.ts
  lib/engine/SceneView.svelte        // 장면 하나를 논리 캔버스로 띄우고 배율을 맞춘다
  lib/engine/baked-media.ts          // 구운 파일의 매체 해석기
  lib/engine/presenter-link/{hash,token,protocol,gate,opener,keys}.ts
  lib/server/media/manifest.ts       // 매체 목록 읽기
  scenes/title/{scene.ts,Scene.svelte,preview.json}
  routes/+layout.svelte · +page.svelte · scenes/+page.svelte
examples/content/                    // 기본 예제 내용(7.2절)
  scenes/sample-card/ · decks/demo/deck.json · media/manifest.jsonl · library/items/site-sample.json · themes/.gitkeep
tests/
  fixtures/content/                  // 바깥 내용 체크아웃 흉내
    scenes/{sample-card,media-card,probe-media}/ · decks/demo/deck.json · library/items/site-sample.json
    media/manifest.jsonl · media/objects/…
  fixtures/probe-shell/{main.ts,ProbeApp.svelte,PresenterApp.svelte,probe-data.ts}
  helpers/{hub.ts,content.ts,color.ts,png.ts,bake-probe.ts}
  unit/ · integration/ · e2e/ · safari/
docs/checks/safari-manual.md
.github/workflows/ci.yml · .github/dependabot.yml
AGENTS.md · CLAUDE.md
```

---

### Task 1: 리포 골격과 검사 명령

**Files:**
- Create(`sv create` 결과를 옮긴 뒤 고친다): `package.json`, `pnpm-workspace.yaml`, `vite.config.ts`, `tsconfig.json`, `src/app.html`, `src/app.d.ts`, `src/routes/+layout.svelte`, `src/routes/+page.svelte`, `.gitignore`
- Create: `.node-version`, `pnpm-lock.yaml`, `vitest.config.ts`, `playwright.config.ts`, `eslint.config.js`, `tests/helpers/hub.ts`, `tests/unit/package-policy.test.ts`, `tests/e2e/home.spec.ts`, `.github/workflows/ci.yml`, `.github/dependabot.yml`

**Interfaces:**
- Produces:
  - 명령: `pnpm dev`, `pnpm build`, `pnpm check`(`svelte-kit sync && svelte-check`), `pnpm lint`(`eslint .`), `pnpm test:unit`(`vitest run --project unit`), `pnpm test:integration`(`vitest run --project integration`), `pnpm test:e2e`(`playwright test`)
  - `package.json` 의 `imports`: `{ "#lib/*": "./src/lib/*" }`
  - Vitest 프로젝트 `unit`(`tests/unit/**`, node), `integration`(`tests/integration/**`, node, `testTimeout: 120_000`, `fileParallelism: false`). 빈 프로젝트는 실패로 둔다(`passWithNoTests` 를 켜지 않는다)
  - Playwright 프로젝트 `chrome`(`channel: 'chrome'`), `webkit`. `testDir: 'tests/e2e'`, `deviceScaleFactor: 1`. `webServer` 는 두지 않는다
  - `startHub(o?: { content?: string }): Promise<{ url: string; server: ViteDevServer; restarts(): number; close(): Promise<void> }>` — `tests/helpers/hub.ts`. `PRESENTATION_CONTENT` 를 정한 뒤 `vite.createServer({ configFile: <허브 뿌리>/vite.config.ts, server: { port: 0 } })` 로 띄운다. `restarts()` 는 `server.restart` 를 감싸 센 횟수다

- [ ] **Step 1: 지금의 최신 판을 확인한다**

Run: `for p in @sveltejs/kit svelte vite @sveltejs/vite-plugin-svelte svelte-check sv @playwright/test vitest eslint typescript-eslint eslint-plugin-svelte valibot pngjs; do echo "$p $(npm view $p version)"; done; npm view typescript@6 version | tail -1; node -v`
Expected: 각각 Global Constraints의 하한 이상이다. TypeScript는 6.0대의 마지막 판이다. Node는 22.17 이상이다. 하한보다 낮으면 멈추고 알린다.

- [ ] **Step 2: 리포 밖 임시 폴더에 최소 템플릿을 만들고 옮긴다**

Run: `T=$(mktemp -d) && pnpm dlx sv@latest create --template minimal --types ts --no-add-ons --no-install --package-manager pnpm "$T/app"`
`README.md`, `.vscode/`, `src/lib/index.ts`, `src/lib/assets/`, `static/robots.txt` 를 뺀 나머지를 이 리포로 옮긴다. `package.json` 의 `imports` 에서 `"#lib"` 줄을 지우고 `"#lib/*"` 만 남긴다. 옮긴 뒤 `rm -rf "${T:?}"`.

- [ ] **Step 3: 판을 올리고 시험 도구를 더한 뒤 설치한다**

템플릿의 하한은 이 계획보다 낮다. 아래 차례로 한다.
1. `package.json`: `name: "presentation-hub"`, `engines.node: ">=22.17"`, `packageManager: "pnpm@<pnpm -v 의 값>"`.
2. `pnpm add -D @sveltejs/kit@latest svelte@latest vite@latest @sveltejs/vite-plugin-svelte@latest svelte-check@latest typescript@~6.0.3 @sveltejs/adapter-node@latest`, 그리고 `pnpm remove @sveltejs/adapter-auto`.
3. `pnpm add -D vitest @playwright/test eslint @eslint/js typescript-eslint eslint-plugin-svelte globals valibot pngjs @types/pngjs`. 이 단계에서 `pnpm-lock.yaml` 이 생긴다.
4. `.node-version` 에 이 허브를 띄우는 기기의 Node 판(LTS, `22.17` 이상)을 적는다.
5. `vite.config.ts` 의 어댑터를 `adapter-node` 로 바꾼다. `vitest.config.ts`, `playwright.config.ts`, `eslint.config.js`(권장 규칙만), `tests/helpers/hub.ts` 를 둔다. `tsconfig.json` 의 `include` 를 `["src", "vite", "scripts", "tests", "*.config.ts"]` 로 넓히고, `.ts` 확장자 import를 받도록 `allowImportingTsExtensions` 가 없으면 켠다.

- [ ] **Step 4: 판 정책 시험과 첫 화면 시험을 쓴다**

```ts
// tests/unit/package-policy.test.ts
it('pins the runtime and toolchain policy', () => {
  expect(pkg.engines.node).toBe('>=22.17');
  expect(pkg.devDependencies.typescript).toMatch(/^~6\.0\./);
  expect(pkg.imports).toEqual({ '#lib/*': './src/lib/*' });
  expect(pkg.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+$/);
  const [maj, min] = readFileSync('.node-version', 'utf8').trim().replace(/^v/, '').split('.').map(Number);
  expect(maj > 22 || (maj === 22 && min >= 17)).toBe(true);
  for (const [name, floor] of [['@sveltejs/kit', '3.5.2'], ['svelte', '5.60.0'], ['vite', '8.4.0']])
    expect(semverGte(installedVersion(name), floor)).toBe(true);   // node_modules/<name>/package.json 의 version
});
```

```ts
// tests/e2e/home.spec.ts
test('home page names the hub', async ({ page }) => {
  await page.goto(hub.url);                 // beforeAll: hub = await startHub()
  await expect(page).toHaveTitle('발표 허브');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('발표 허브');
});
```

- [ ] **Step 5: 첫 화면 시험이 실패하는 것을 본다**

Run: `pnpm test:unit` 를 먼저, 그다음 따로 `pnpm exec playwright install webkit; pnpm test:e2e`
Expected: 판 정책 시험은 PASS(Step 3을 마쳤으므로). 첫 화면 시험은 템플릿 문구 때문에 FAIL. Chrome은 이 기기에 설치된 것을 쓰고, 없으면 `playwright install chrome` 으로 받는다.

- [ ] **Step 6: 첫 화면을 고친다**

`src/routes/+page.svelte` 는 제목 `발표 허브` 와 `/scenes/` 링크 하나만 둔다. `<svelte:head><title>발표 허브</title></svelte:head>`.

- [ ] **Step 7: 모든 검사를 돌린다**

Run: `pnpm check && pnpm lint && pnpm test:unit && pnpm test:e2e && pnpm build`
Expected: `svelte-check` 오류 0, ESLint 오류 0, 시험 통과, 빌드 성공. 통합 시험은 아직 없으므로 이 단계에서는 돌리지 않는다.

- [ ] **Step 8: CI와 Dependabot을 둔다**

`.github/workflows/ci.yml`: `push`(main)와 `pull_request` 에서 돈다. 액션은 실행 때의 최신 주 판으로 적는다. pnpm 판은 `packageManager` 에서, Node 판은 `.node-version` 에서 읽는다.

| 잡 | 러너 | 하는 일 |
|---|---|---|
| `check` | `ubuntu-latest` | `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm lint`, `pnpm test:unit`, `pnpm build`. 통합 시험 줄은 작업 4가 더한다 |
| `e2e-chrome` | `ubuntu-latest` | `playwright install --with-deps chrome`, `pnpm test:e2e --project=chrome` |
| `e2e-webkit` | `macos-latest` | `playwright install webkit`, `pnpm test:e2e --project=webkit` |

실패하면 Playwright 보고서와 추적 파일을 산출물로 올린다.

`.github/dependabot.yml`: npm은 매주 한 PR로 묶고(`groups`), `typescript` 의 7 이상은 무시한다. `github-actions` 도 매주 묶는다.

- [ ] **Step 9: 커밋한다**

```bash
git add -A && git commit -m "feat: SvelteKit 3 골격과 검사 명령을 세운다"
```

---

### Task 2: import 경계 규칙

**Files:**
- Create: `eslint/boundaries.js`, `tests/unit/lint-boundaries.test.ts`
- Modify: `eslint.config.js`

**Interfaces:**
- Produces: `boundaryConfigs(o: { sceneFiles: string[] }): import('eslint').Linter.Config[]` — `eslint/boundaries.js`. `sceneFiles` 는 장면 파일 glob이다. 이 리포는 `['src/scenes/**', 'examples/content/scenes/**', 'tests/fixtures/content/scenes/**']` 를 넘기고, 2단계의 `check:scenes` 는 내용 리포의 장면 경로를 넘긴다. 이 규칙은 편집할 때 일찍 알리는 층이다. 실제로 막는 것은 작업 4의 플러그인이다.

규칙은 셋이다. `@typescript-eslint/no-restricted-imports` 와 기본 규칙으로 건다.

| 대상 파일 | 막는 것 | 받는 것 |
|---|---|---|
| `src/lib/deck/**`, `src/lib/timeline/**` | `svelte`, `svelte/*`, `$app/*`, `node:*`, `*.svelte`, `#lib/{engine,editor,server,library,requests,hub,transitions}/*` | `#lib/deck/*`, `#lib/timeline/*`, `valibot`, `#lib/scene-kit/*` 의 타입 import(`allowTypeImports: true`) |
| 장면 파일 | `#lib/*`, `$lib/*`, `$app/*`, 절대 경로, 허브의 `src/` 로 가는 상대 경로. `fetch`·`XMLHttpRequest`(`no-restricted-globals`), `Math.random`(`no-restricted-properties`), 이름을 계산하는 `import()`(`no-restricted-syntax`: `ImportExpression[source.type!='Literal']`), `import.meta.glob`(`no-restricted-syntax`) | `@presentation-hub/scene-kit`, 맨 이름 패키지, 장면 뿌리 안의 상대 경로, 글자 그대로의 `import('./x.ts')` |
| 서버 밖의 `src/**`(`src/lib/server/**`, `**/*.server.ts`, `src/routes/**/+server.ts`, `src/hooks.server.ts` 제외) | `#lib/server/*` | 나머지 |

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// tests/unit/lint-boundaries.test.ts — new ESLint({ cwd: hubRoot }).lintText(code, { filePath })
const cases: [file: string, code: string, blocked: boolean][] = [
  ['src/lib/deck/ops.ts', "import { x } from '#lib/engine/stage.ts';", true],
  ['src/lib/deck/ops.ts', "import { y } from '#lib/timeline/flatten.ts';", false],
  ['src/lib/deck/ops.ts', "import type { SceneDef } from '#lib/scene-kit/types.ts';", false],
  ['src/lib/timeline/flatten.ts', "import { readFile } from 'node:fs/promises';", true],
  ['src/scenes/x/Scene.svelte', '<script lang="ts">import { s } from "#lib/engine/stage.ts";</script>', true],
  ['src/scenes/x/scene.ts', "import { defineScene } from '@presentation-hub/scene-kit';", false],
  ['src/scenes/x/scene.ts', "import * as v from 'valibot';", false],
  ['src/scenes/x/scene.ts', "import { a } from '/etc/passwd';", true],
  ['src/scenes/x/scene.ts', 'export const r = Math.random();', true],
  ['src/scenes/x/scene.ts', "export const p = fetch('/media/a');", true],
  ['src/scenes/x/scene.ts', 'export const m = (n: string) => import(`./${n}.ts`);', true],
  ['src/scenes/x/scene.ts', "export const m = () => import('./part.ts');", false],
  ['src/routes/decks/+page.svelte', '<script lang="ts">import { w } from "#lib/server/write.ts";</script>', true],
  ['src/routes/api/decks/+server.ts', "import { w } from '#lib/server/write.ts';", false],
];
it.each(cases)('%s: %s', async (file, code, blocked) => {
  const [r] = await eslint.lintText(code, { filePath: file });
  const hit = r.messages.some((m) => /no-restricted-(imports|globals|properties|syntax)/.test(m.ruleId ?? ''));
  expect(hit).toBe(blocked);
});
```

- [ ] **Step 2: 실패를 본다** — Run: `pnpm test:unit lint-boundaries` / Expected: `blocked: true` 인 줄들이 FAIL.

- [ ] **Step 3: `boundaryConfigs` 를 짓고 `eslint.config.js` 에서 펼친다**

- [ ] **Step 4: 통과를 본다** — Run: `pnpm test:unit lint-boundaries && pnpm lint` / Expected: PASS. 리포 전체의 lint 오류 0.

- [ ] **Step 5: 커밋한다**

```bash
git add eslint/ eslint.config.js tests/unit/lint-boundaries.test.ts
git commit -m "feat: deck·timeline·장면·서버의 import 경계를 ESLint로 알린다"
```

---

### Task 3: scene-kit 최소판과 공개 모듈 이름

**Files:**
- Create: `src/lib/scene-kit/package.json`, `src/lib/scene-kit/{index,define,fields,media,types}.ts`, `tests/unit/define-scene.test.ts`, `tests/unit/scene-kit-identity.test.ts`
- Modify: `pnpm-workspace.yaml`(`packages: ['src/lib/scene-kit']`), `package.json`(`"@presentation-hub/scene-kit": "workspace:*"`)

**Interfaces:**
- Produces(`@presentation-hub/scene-kit` 와 `#lib/scene-kit/index.ts` 가 같은 파일이다):

```ts
export type Canvas = { w: 1280; h: 720 | 800 };
export type Phase = 'entering' | 'active' | 'leaving' | 'idle';
export type Mode = 'present' | 'edit' | 'capture';
export type MediaRef = `media:${string}`;            // media:<sha256, 소문자 16진수 64자>
export type TextField = { kind: 'text'; label: string; multiline?: boolean };
export type MediaField = { kind: 'media'; label: string; pixels?: boolean };
export type Field = TextField | MediaField;           // 2단계에서 number·color·list·select를 더한다
export function text(o: { label: string; multiline?: boolean }): TextField;
export function media(o: { label: string; pixels?: boolean }): MediaField;
export type SceneDef = {
  id: string; version: number; name: string; kind: 'continuous' | 'slide';
  props: Record<string, Field>; anchors?: string[]; beats?: number[]; beatDur?: number;
  continuable?: boolean; variantOf?: string;
  migrate?: (props: Record<string, unknown>, from: number) => Record<string, unknown>;
};
export class SceneDefError extends Error {}
export function defineScene(def: SceneDef): SceneDef;      // Valibot으로 모양을 검사하고 그대로 돌려준다
export type SceneComponentProps = {
  progress: number; time: number; props: Record<string, unknown>; phase: Phase; mode: Mode;
  seed: number; canvas: Canvas; move: number;
  ready: (move: number) => void; fail: (move: number, reason: string) => void;
};
export const SCENE_ID: RegExp;   // /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/
export const MEDIA_REF: RegExp;  // /^media:[0-9a-f]{64}$/
export function provideMedia(resolve: (ref: MediaRef) => string): void;   // 셸이 부른다(setContext)
export function useMedia(): (ref: MediaRef) => string;                    // 장면이 초기화 때 부른다(getContext)
```

`src/lib/scene-kit/package.json`: `{ "name": "@presentation-hub/scene-kit", "private": true, "type": "module", "exports": { ".": "./index.ts" } }`.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// tests/unit/define-scene.test.ts
const base = { id: 'panning-board', version: 1, name: '패닝 보드', kind: 'continuous', props: { title: text({ label: '제목' }) } } as const;
it('accepts a valid scene', () => expect(defineScene(base)).toEqual(base));
it('accepts a variant whose variantOf matches the prefix', () =>
  expect(() => defineScene({ ...base, id: 'panning-board--wide', variantOf: 'panning-board' })).not.toThrow());
it.each([
  [{ id: 'Panning' }], [{ id: '패닝' }], [{ id: 'a--b--c' }],
  [{ id: 'panning-board--wide' }],                      // variantOf 없음
  [{ variantOf: 'other' }],                             // -- 가 없는데 variantOf 있음
  [{ version: 0 }], [{ beats: [0.5, 0.3] }], [{ beats: [0, 0.5] }], [{ beats: [0.5, 1.2] }], [{ beatDur: 0 }],
])('rejects %o', (patch) => expect(() => defineScene({ ...base, ...patch } as never)).toThrow(SceneDefError));
it('media() keeps the pixels flag', () => expect(media({ label: 't', pixels: true }).pixels).toBe(true));

// tests/unit/scene-kit-identity.test.ts
import * as pub from '@presentation-hub/scene-kit';
import * as internal from '#lib/scene-kit/index.ts';
it('the public name resolves to the scene-kit file', () => {
  const a = realpathSync(fileURLToPath(import.meta.resolve('@presentation-hub/scene-kit')));
  expect(a).toBe(realpathSync(join(hubRoot, 'src/lib/scene-kit/index.ts')));
});
it('the public name and #lib give the same module instance', () => {
  expect(pub.defineScene).toBe(internal.defineScene);
  expect(pub.useMedia).toBe(internal.useMedia);
});
```

이 시험 파일은 `pnpm check` 도 읽으므로, 두 이름이 TypeScript에서 풀리지 않으면 타입 검사가 실패한다.

- [ ] **Step 2: 실패를 본다** — Run: `pnpm test:unit define-scene scene-kit-identity` / Expected: FAIL(모듈 없음)

- [ ] **Step 3: scene-kit을 짓고 작업 공간 패키지로 잇는다.** `beats` 는 0보다 크고 1 이하이며 늘어나기만 한다. `pnpm install` 로 링크를 만든다.

- [ ] **Step 4: 통과를 본다** — Run: `pnpm test:unit && pnpm check` / Expected: PASS, 오류 0

- [ ] **Step 5: 커밋한다**

```bash
git add src/lib/scene-kit tests/unit pnpm-workspace.yaml package.json pnpm-lock.yaml
git commit -m "feat: scene-kit 최소판을 @presentation-hub/scene-kit 으로 둔다"
```

---

### Task 4: 장면 목록 플러그인과 내용 경로

**Files:**
- Create: `vite/paths.ts`, `vite/content.ts`, `vite/content-tsconfig.ts`, `vite/fs-boundary.ts`, `vite/scenes/collect.ts`, `vite/scenes/plugin.ts`, `src/types/virtual-scenes.d.ts`
- Create: `src/scenes/title/{scene.ts,Scene.svelte,preview.json}`, `examples/content/scenes/sample-card/{scene.ts,Scene.svelte,preview.json}`, `examples/content/decks/demo/deck.json`, `examples/content/media/manifest.jsonl`, `examples/content/library/items/site-sample.json`, `examples/content/themes/.gitkeep`
- Create: `tests/fixtures/content/scenes/sample-card/…`, `tests/fixtures/content/decks/demo/deck.json`, `tests/fixtures/content/library/items/site-sample.json`, `tests/fixtures/content/media/manifest.jsonl`(빈 파일), `tests/helpers/content.ts`
- Test: `tests/unit/collect-scenes.test.ts`, `tests/unit/content-paths.test.ts`, `tests/unit/fs-boundary.test.ts`, `tests/integration/scene-resolve.test.ts`, `tests/integration/scene-types.test.ts`
- Modify: `vite.config.ts`, `playwright.config.ts`(`workers: process.env.HUB_TEST_CONTENT ? 1 : undefined`), `.github/workflows/ci.yml`(`check` 잡에 `pnpm test:integration`)

덱·참고 항목 파일은 이 단계에서 차단 시험의 대상일 뿐이다. 내용은 최소한의 JSON이고, 2단계와 3단계가 형식을 채운다.

**Interfaces:**
- Consumes: `SCENE_ID`(작업 3)
- Produces:

```ts
// vite/paths.ts
export const HUB_ROOT: string;          // 실제 경로
// vite/content.ts
export type ContentPaths = { root: string; scenes: string; themes: string; decks: string; media: string; library: string };
export class ContentPathError extends Error {}
export function resolveContentPaths(value: string | undefined, hubRoot: string, cwd?: string): ContentPaths;
//   값이 없으면 <hubRoot>/examples/content. 상대 경로는 cwd 기준. root는 realpath. 없거나 폴더가 아니면 ContentPathError.
export function sceneRoots(hubRoot: string, c: ContentPaths): SceneRoot[];
//   [{ dir: <hubRoot>/src/scenes, origin: 'builtin' }, { dir: c.scenes, origin: 'content' }]
//   개발 서버와 굽기가 이 함수 하나로 뿌리를 얻는다.
// vite/content-tsconfig.ts
export function writeContentTsconfig(hubRoot: string, c: ContentPaths): string;   // 쓴 파일의 경로
//   <hubRoot>/.svelte-kit/ph-content-tsconfig.json 을 쓴다. 허브의 tsconfig를 extends 하고,
//   include = [c.scenes 의 **/*.ts, **/*.svelte],
//   paths = { '@presentation-hub/scene-kit': [<hubRoot>/src/lib/scene-kit/index.ts], '*': [<hubRoot>/node_modules/*] }.
//   2단계의 check:scenes 가 이 파일로 svelte-check 를 돌린다.
// vite/fs-boundary.ts
export const VITE_DEFAULT_DENY: readonly string[];
//   Vite 8.4의 기본값: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**']
export function fsBoundary(hubRoot: string, c: ContentPaths): { allow: string[]; deny: string[] };
//   allow = [hubRoot, c.scenes, c.themes]
//   deny  = [...VITE_DEFAULT_DENY, `${c.decks}/**`, `${c.media}/**`, `${c.library}/**`]
export function realpathGuard(hubRoot: string): import('vite').Plugin;
//   configureServer 의 미들웨어. /@fs/<경로> 와 뿌리 기준 주소를 파일 경로로 풀고(퍼센트 풀기, 질의 떼기) realpath 를 구한다.
//   isFileLoadingAllowed(server.environments.client.config, realpath) 가 false 면 403.
//   그래서 실제 설정의 allow·deny(Vite 기본 차단 목록, 내용의 decks·media·library, SvelteKit이 더한 허용 경로)가 실제 경로에 그대로 걸린다.
//   파일이 없으면 다음 미들웨어로 넘긴다.
// vite/scenes/collect.ts
export type SceneRoot = { dir: string; origin: 'builtin' | 'content' };
export type SceneFolder = { id: string; origin: SceneRoot['origin']; dir: string; def: string; component: string; preview: string | null };
export type SceneScan = { scenes: SceneFolder[]; skipped: { path: string; reason: 'incomplete' | 'invalid-name' }[] };
export class DuplicateSceneError extends Error { readonly id: string; readonly paths: [string, string] }
export function collectScenes(roots: SceneRoot[]): SceneScan;   // 동기. 없는 뿌리는 빈 것. id 순으로 정렬. 경로는 realpath
// vite/scenes/plugin.ts
export class SceneImportError extends Error {}   // 메시지는 '장면 import 거절: <장면 id>: <import 이름> — <까닭>'
export function scenesPlugin(o: { roots: SceneRoot[]; hubRoot: string }): import('vite').Plugin;   // name 'presentation-hub:scenes', enforce: 'pre'
```

```ts
// src/types/virtual-scenes.d.ts
declare module 'virtual:scenes' {
  import type { Component } from 'svelte';
  import type { SceneDef, SceneComponentProps } from '@presentation-hub/scene-kit';
  export type SceneEntry = {
    id: string; origin: 'builtin' | 'content';
    def: () => Promise<SceneDef>;
    component: (bust?: number) => Promise<Component<SceneComponentProps>>;   // bust 는 개발 서버에서만 쓴다
    preview: () => Promise<Record<string, unknown> | null>;
  };
  export const scenes: readonly SceneEntry[];
}
```

플러그인의 import 규칙(7.2절). importer가 장면 뿌리 안의 파일일 때만 적용한다. Vite는 `resolve.alias`(SvelteKit의 `$app` 등)를 이 훅보다 먼저 바꾸므로, 이름만 보지 않고 풀린 파일의 실제 경로로 판정한다. 아래를 차례로 본다.
1. `\0` 으로 시작하는 id(플러그인의 가상 모듈)와 `/@vite/`·`/@id/` 로 시작하는 id는 그대로 넘긴다.
2. 이름으로 막는다: `#` 로 시작하는 이름(허브의 `imports`), `$lib`·`$app` 으로 시작하는 이름(별칭이 바꾸지 않은 채 들어온 경우), `/@fs/` 로 시작하는 이름.
3. 맨 이름: 패키지 이름(`@scope/name` 또는 `name`)이 허브 `package.json` 의 `dependencies`·`devDependencies` 에 있어야 하고, 패키지 이름 뒤의 경로(질의를 뗀 것)에 `.`·`..` 마디가 없어야 한다. 그러면 허브 뿌리를 importer로 삼아 다시 푼다(`this.resolve(id, join(hubRoot, 'package.json'), { skipSelf: true })`). 풀린 실제 경로는 그 패키지의 실제 폴더(허브 `node_modules/<이름>` 의 실제 경로) 안이어야 하고, `@presentation-hub/scene-kit` 은 `src/lib/scene-kit/` 안이어야 한다. 개발 서버에서만 Vite가 미리 묶은 의존성 캐시(`cacheDir` 의 `deps`) 안의 파일도 받는다. 허브 뿌리 안인지만 보면 `exports` 가 없는 패키지(`pngjs` 등)에 `..` 를 단 이름(`pngjs/../../AGENTS.md?raw`)이 허브 뿌리의 아무 파일로 풀리고, 굽기에는 `fs.deny` 가 없어 그 파일이 구운 파일에 들어간다.
4. 그 밖(상대 경로, 절대 경로, 별칭이 바꾼 경로): `this.resolve(…, { skipSelf: true })` 로 맡기고, 질의를 뗀 실제 경로가 그 장면이 있는 장면 뿌리 안이어야 한다.
5. 어기면 `SceneImportError` 를 던진다. 다른 해석 실패와 가르도록 메시지는 늘 `장면 import 거절:` 로 시작한다.
- 개발 서버에서는 두 뿌리를 감시한다. 장면 폴더나 `scene.ts`·`Scene.svelte` 가 생기거나 지워지면 `virtual:scenes` 를 무효로 하고 다시 불러오게 한다. 장면 파일의 내용이 바뀌면 보통의 HMR에 맡기고, 그와 함께 사용자 이벤트 `ph:scene-changed`(`{ id }`)를 보낸다. 불러오기에 실패한 장면을 고쳤을 때 화면이 다시 불러오는 계기다(작업 5). 실행 중에 겹친 id가 생기면 로거로 오류를 알리고 먼저 있던 장면을 유지한다

`tests/fixtures/content` 의 `sample-card` 는 `@presentation-hub/scene-kit` 과 `valibot` 을 둘 다 import한다(제목을 `v.parse(v.string(), …)` 로 읽는다). 화면에는 문구 `SAMPLE-CARD-MARKER` 와 제목, 그리고 `useMedia()` 로 만든 주소를 `data-media-src` 속성에 단다. `title` 과 예제 `sample-card` 는 `text` 칸 하나를 그리는 최소판이다.

`tests/helpers/content.ts`:

```ts
export function copyFixtureContent(): Promise<{ dir: string; cleanup(): Promise<void> }>;
//   HUB_TEST_CONTENT 가 없으면: tests/fixtures/content 를 os.tmpdir() 아래 새 폴더로 복사한다. cleanup 은 그 폴더를 지운다.
//   있으면: 그 폴더(실제 내용 리포의 워크트리)를 그대로 쓴다.
//     1. <그 폴더>/.hub-test.lock 을 mkdir 로 잡는다. 이미 있으면 기다리지 않고 실패한다(동시 실행을 잡아낸다).
//     2. fixture 의 파일마다, 같은 자리에 파일이 있으면 내용을 기억해 두고 덮어쓴다(예: media/manifest.jsonl).
//     3. cleanup 은 기억한 파일을 되돌리고, 새로 만든 파일과 폴더만 지운 뒤 잠금을 푼다.
//   시험이 끝나면 그 워크트리의 git status --porcelain 이 비어 있어야 한다(작업 10).
```

내용이 필요한 시험은 모두 이 함수로 내용 뿌리를 얻는다. `scene-resolve`, `scene-types`, `fs-boundary-server`, `bake`, `scene-list`, 작업 8의 `bakeProbe` 가 그렇다.

- [ ] **Step 1: 실패하는 단위 시험을 쓴다**

```ts
// tests/unit/collect-scenes.test.ts — 임시 폴더에 뿌리 둘을 만든다
it('lists complete scene folders from both roots, sorted by id');
it('skips a folder with only scene.ts as incomplete, and lists it once Scene.svelte appears');
it('ignores .DS_Store, .tmp-x and _drafts without reporting them');
it.each(['Card', 'my card', '카드', 'a--b--c'])('reports %s as invalid-name', …);
it('accepts variant folder panning-board--wide');
it('throws DuplicateSceneError naming both paths when an id is in both roots', () => {
  expect(() => collectScenes(roots)).toThrow(DuplicateSceneError);   // err.id === 'card', err.paths 에 두 실제 경로
});
it('treats a missing root as empty');

// tests/unit/content-paths.test.ts
it('defaults to <hub>/examples/content');
it('resolves a relative path against cwd and strips a trailing slash');
it('returns the realpath when given a symlink made by the test');
it.runIf(process.platform === 'darwin')('returns the /private realpath for a path under /var');
it('throws ContentPathError naming the path when it does not exist');

// tests/unit/fs-boundary.test.ts
it('allows exactly the hub root, content scenes and content themes');
it('realpathGuard answers 403 for a symlinked path whose realpath fails isFileLoadingAllowed', …);
  // 가짜 설정과 요청으로 미들웨어만 시험한다. 링크가 .env 파일을 가리켜도 403(기본 차단 목록이 실제 경로에 걸린다)
it('keeps every Vite default deny entry', async () => {
  const { server } = await resolveConfig({ configFile: false, logLevel: 'silent' }, 'serve');
  expect(VITE_DEFAULT_DENY).toEqual(server.fs.deny);      // Vite를 올려 기본값이 바뀌면 여기서 걸린다
});
it('adds decks, media and library of the content folder');
```

```ts
// tests/integration/scene-resolve.test.ts
// copyFixtureContent() 로 얻은 내용 폴더에 장면을 쓰고 두 길로 확인한다:
//   build: vite.build({ configFile: false, plugins: [svelte(), scenesPlugin(…)], build: { write: false,
//          rolldownOptions: { input: <scenes 의 component() 를 모두 부르는 진입 모듈> } } })
//   dev:   startHub({ content }) 뒤 server.transformRequest(<장면 Scene.svelte 의 /@fs 주소>)
// 거절은 플러그인의 오류로만 인정한다. 다른 해석 실패와 섞이지 않게 두 길에서 이렇게 읽는다:
//   build: 던진 오류의 errors[] 가운데 plugin === 'presentation-hub:scenes' 이고 message 에 '장면 import 거절:' 이 든 항목이 있다
//          (바깥 메시지는 Rolldown이 'Error:' 따위를 앞에 붙이므로 보지 않는다)
//   dev:   transformRequest 가 던진 오류의 message 에 '장면 import 거절:' 이 들어 있다
describe.each(['build', 'dev'])('%s', (path) => {
  it('resolves @presentation-hub/scene-kit and valibot from an external scene');
  it.each([
    "import '../../outside.ts'",                            // 내용 폴더에 만든 파일
    "import './link-out/x.ts'",                             // 장면 뿌리 안의 링크가 밖의 파일을 가리킨다
    "import { defineScene } from '#lib/scene-kit/index.ts'",
    "import { page } from '$app/state'",                    // dev 에서는 별칭이 바꾼 절대 경로로 들어온다
    "import { x } from 'left-pad-not-installed'",           // 허브 package.json 에 없는 이름(이름으로 먼저 거절)
  ])('rejects %s with the plugin error', …);
});
// 대조(build 길만): 앞의 셋은 플러그인을 뺀 같은 빌드에서 풀린다. 그래서 위 거절이 플러그인 덕이다.
it.each(["import '../../outside.ts'", "import './link-out/x.ts'", "import { defineScene } from '#lib/scene-kit/index.ts'"])(
  'without scenesPlugin, %s resolves', …);
```

```ts
// tests/integration/scene-types.test.ts — copyFixtureContent() 의 내용 폴더
it('type-checks an external scene that imports the public name and valibot', …);
  // svelte-check --tsconfig <writeContentTsconfig(…)> --output machine 의 오류 0
it('reports a type error in an external scene at that file', …);
  // scene.ts 에 defineScene({ id: 1 }) 을 넣으면 오류가 그 파일에 있고, "Cannot find module" 은 없다
```

- [ ] **Step 2: 실패를 본다** — Run: `pnpm test:unit` 와 `pnpm test:integration` 을 따로 / Expected: 새 시험 FAIL

- [ ] **Step 3: `paths.ts` · `content.ts` · `content-tsconfig.ts` · `fs-boundary.ts` · `collect.ts` · `plugin.ts` 를 짓고 `vite.config.ts` 에 잇는다**

```ts
// vite.config.ts 의 골자
const content = resolveContentPaths(process.env.PRESENTATION_CONTENT, HUB_ROOT);
export default defineConfig({
  plugins: [scenesPlugin({ roots: sceneRoots(HUB_ROOT, content), hubRoot: HUB_ROOT }), realpathGuard(HUB_ROOT),
    sveltekit({ adapter: adapter(), compilerOptions: { runes: … } })],
  server: { fs: fsBoundary(HUB_ROOT, content) },
});
```

- [ ] **Step 4: 통과를 본다** — Run: `pnpm test:unit && pnpm test:integration && pnpm check && pnpm lint` / Expected: PASS, 오류 0

- [ ] **Step 5: CI의 `check` 잡에 `pnpm test:integration` 을 더한다**

- [ ] **Step 6: 커밋한다**

```bash
git add vite src/types src/scenes examples tests vite.config.ts playwright.config.ts .github/workflows/ci.yml
git commit -m "feat: 장면 목록 플러그인과 내용 경로·파일 경계를 둔다"
```

---

### Task 5: `/scenes/` 페이지와 바깥 장면 따라가기

**Files:**
- Create: `src/lib/engine/SceneView.svelte`, `src/routes/scenes/+page.svelte`, `src/types/test-globals.d.ts`(`window.__loadMarker?: string`), `tests/e2e/scene-list.spec.ts`, `tests/integration/fs-boundary-server.test.ts`
- Modify: `vite/scenes/plugin.ts`(감시를 시험에 맞춰 고칠 때)

**Interfaces:**
- Consumes: `virtual:scenes`(작업 4), `SceneComponentProps`·`provideMedia`(작업 3), `startHub`(작업 1), `copyFixtureContent`(작업 4)
- Produces:
  - `SceneView.svelte` 의 props: `{ entry: SceneEntry; props: Record<string, unknown>; progress: number; time: number; seed: number; phase?: Phase /* 기본 'active' */; mode: Mode; canvas: Canvas; width: number; move?: number; onready?: (move: number) => void; onfail?: (move: number, reason: string) => void }`. 논리 캔버스를 `transform: scale(width / 1280)` 로 줄인다.
    - 장면 코드를 불러오지 못하면(동적 import 거절, 컴파일 오류) 그 칸에 `장면을 그리지 못했습니다: <id>` 와 까닭을 보이고 `onfail` 을 부른다. 그리는 중의 오류는 `<svelte:boundary>` 로 그 칸에 가둔다.
    - 불러오기에 실패한 칸은 `import.meta.hot.on('ph:scene-changed')` 로 그 id의 변경을 기다렸다가 `entry.component(Date.now())` 로 다시 불러온다. 숫자를 주면 생성된 코드가 주소에 `?t=<그 수>` 를 붙여 브라우저의 실패 기록을 비켜 간다. 목록 갱신으로 `entry` 가 바뀌어도 다시 불러온다.
  - `/scenes/`: 장면마다 `data-scene-id`, `data-origin` 을 단 칸에 진행도 0을 그린다. 내용은 `preview()` 의 값, 그것이 `null` 이면 `{}` 다. 장면은 빠진 칸을 빈 것으로 그린다. 매체 해석기는 `ref => '/media/' + 해시` 다.

- [ ] **Step 1: 실패하는 e2e와 통합 시험을 쓴다**

```ts
// tests/e2e/scene-list.spec.ts — 시험마다 copyFixtureContent() 와 startHub({ content })
test('default content lists builtin title and example sample-card', …);     // content 없이 startHub()
test('scene-kit is one module: the scene sees the media resolver the page provided', …);
  // [data-scene-id="sample-card"] 안의 data-media-src 가 '/media/' 로 시작한다
test('follows add, edit, rename and delete without restarting the server', async ({ page }) => {
  // 첫 렌더 뒤 window.__loadMarker 에 무작위 값을 한 번 심는다
  // 더하기: scenes/added-card/{scene.ts,Scene.svelte} 문구 '추가됨' → 10초 안에 [data-scene-id="added-card"] 와 '추가됨'
  // 고치기: 문구를 '고침' 으로 → '고침' 이 보이고 window.__loadMarker 가 그대로다(전체 새로고침 없음)
  // 이름 바꾸기: added-card → renamed-card(scene.ts 의 id도) → 앞 것은 사라지고 새 것이 보인다
  // 지우기: renamed-card 폴더 삭제 → 사라진다
  // 끝에 hub.restarts() === 0
});
test('lists a folder only after both scene.ts and Scene.svelte exist', …);
test('a broken Scene.svelte keeps the server up and other scenes visible, and recovers when fixed', …);
  // 깨뜨린 칸에 '장면을 그리지 못했습니다: sample-card', 다른 칸은 그대로. 고치면 SAMPLE-CARD-MARKER 가 돌아오고
  // window.__loadMarker 가 그대로다(전체 새로고침이 아니라 그 칸만 다시 불러왔다)
test('a duplicate id added at runtime keeps the hub up and keeps the earlier scene', …);
  // 기본 장면과 같은 id 'title' 을 내용 쪽에 만든다 → 'title' 칸은 기본 장면의 문구를 그대로 그린다
test('works when PRESENTATION_CONTENT is a symlink to the content folder', …);
```

```ts
// tests/integration/fs-boundary-server.test.ts
// contents: { label, given, real }[] 셋 — 기본 예제, copyFixtureContent() 의 폴더, 그 폴더를 가리키는 심볼릭 링크.
// given 을 PRESENTATION_CONTENT 로 넘기고, real 은 그 realpath 다. 주소의 경로 조각은 encodeURI 한다.
it.each(contents)('blocks direct reads of decks, media and library (%s)', async (c) => {
  for (const p of ['decks/demo/deck.json', 'media/manifest.jsonl', 'library/items/site-sample.json'])
    expect((await fetch(`${hub.url}/@fs${encodeURI(join(c.real, p))}`)).status).toBe(403);
});
it('blocks the root-relative path of the default example deck', async () => {
  expect((await fetch(`${hub.url}/examples/content/decks/demo/deck.json`)).status).toBe(403);
});
it.each(contents)('serves scene files (%s)', …);                  // scenes/sample-card/scene.ts → 200
it('does not open the parent folder of an external content checkout', …);
  // 내용 폴더와 같은 부모에 둔 sibling.txt 를 /@fs 로 읽으면 403
it('blocks a symlink inside scenes/ that points into decks/ or outside the content', …);
  // scenes/sample-card/leak → ../../decks, scenes/sample-card/out → 내용 밖 파일. 둘 다 403
it('refuses to start when a content scene id duplicates a builtin one', …);
  // 내용 쪽에 scenes/title/ 을 만들고 startHub 가 DuplicateSceneError 로 거절되는지(두 실제 경로가 문구에 있다)
it('configured fs.allow is exactly hub root, content scenes and content themes', …);
  // fsBoundary() 의 결과
it('effective fs.allow has nothing outside the hub root, content scenes and content themes', …);
  // hub.server.config.server.fs.allow 의 모든 항목이 hubRoot 아래이거나 c.scenes·c.themes.
  // isFileLoadingAllowed 가 allow 와 따로 통과시키는 safeModulePaths 도 본다: 바깥 장면을 /scenes/ 로 한 번 띄운 뒤
  // server.environments.client.config.safeModulePaths 의 모든 항목의 실제 경로가 hubRoot·c.scenes·c.themes 가운데 하나의 안이다
```

- [ ] **Step 2: 실패를 본다** — Run: `pnpm test:integration fs-boundary-server` 와 `pnpm test:e2e scene-list` 를 따로 / Expected: FAIL

- [ ] **Step 3: `SceneView.svelte` 와 `/scenes/` 를 짓고, 플러그인의 감시가 시험을 통과할 때까지 고친다**

- [ ] **Step 4: 통과를 본다** — Run: `pnpm test:integration && pnpm test:e2e` / Expected: Chrome·WebKit 모두 PASS

- [ ] **Step 5: 커밋한다**

```bash
git add src/lib/engine/SceneView.svelte src/routes/scenes src/types vite tests
git commit -m "feat: /scenes/ 페이지가 바깥 장면 폴더의 변경을 다시 띄우지 않고 따라간다"
```

---

### Task 6: 굽기 최소판

**Files:**
- Create: `scripts/fixtures/make-probe-media.sh`, `tests/fixtures/content/media/manifest.jsonl`(두 줄), `tests/fixtures/content/media/objects/…`(영상 하나, 그림 하나)
- Create: `tests/fixtures/content/scenes/media-card/{scene.ts,Scene.svelte}`
- Create: `scripts/bake/build.ts`, `scripts/bake/assemble.ts`, `scripts/bake/media-plan.ts`, `src/lib/server/media/manifest.ts`, `src/lib/engine/baked-media.ts`, `src/types/virtual-bake.d.ts`
- Create: `tests/fixtures/probe-shell/main.ts`(이 작업에서는 데이터와 장면을 그대로 그리는 최소 셸)
- Test: `tests/unit/manifest.test.ts`, `tests/unit/media-plan.test.ts`, `tests/unit/baked-media.test.ts`, `tests/integration/bake.test.ts`

**Interfaces:**
- Consumes: `collectScenes`, `sceneRoots`, `scenesPlugin`, `ContentPaths`(작업 4), `MediaRef`·`MEDIA_REF`(작업 3)
- Produces:

시험 매체: 영상은 320×180, 24fps, 3초, H.264 main, `yuv420p`, `-g 6`, `+faststart`, 소리 없음이다. 0–1초는 `0xff0000`, 1–2초는 `0x00ff00`, 2–3초는 `0x0000ff` 다. 그림은 64×64 PNG이고 왼쪽 반은 `0xff00ff`, 오른쪽 반은 `0x00ffff` 다. 둘 다 직접 만든 것이라 출처를 목록의 `name` 에 적는다. `media-card` 장면은 `media({ label: '그림', pixels: true })` 와 `media({ label: '영상' })` 을 `<img>`·`<video>` 로 그리기만 한다.

```ts
// src/lib/server/media/manifest.ts
export type MediaRecord = { sha256: string; size: number; type: string; name: string; at: string; of?: string; role?: 'play' | 'poster' | 'webp' | 'avif' };
export class ManifestError extends Error { readonly line: number }
export function parseManifest(text: string): MediaRecord[];            // 빈 줄은 건너뛴다. 잘못된 줄은 줄 번호와 함께 ManifestError
export function objectPath(mediaDir: string, r: MediaRecord): string;  // <mediaDir>/objects/<sha 앞 두 자>/<sha>.<확장자>

// scripts/bake/media-plan.ts
export type BakeMode = 'inline' | 'folder';
export type MediaPlanEntry = { sha256: string; type: string; file: string; place: 'embed' | 'file' };
export class BakeMediaError extends Error { readonly notInManifest: string[]; readonly missingFiles: string[] }
export function planMedia(i: { refs: { ref: MediaRef; pixels: boolean }[]; manifest: MediaRecord[]; mediaDir: string; mode: BakeMode }): MediaPlanEntry[];
//   같은 해시는 한 번만. 한 곳에서라도 pixels:true 면 그 해시는 pixels:true 다.
//   inline: 모두 embed. folder: pixels:true 만 embed, 나머지는 file.
//   목록에 없는 해시는 notInManifest 로 모아 BakeMediaError. (파일이 없는 것은 bake 가 missingFiles 로 모은다)

// scripts/bake/build.ts
export type BakeOptions = {
  hubRoot: string; content: ContentPaths;
  shell: string;                         // 진입 모듈의 경로. 1단계는 탐침 셸, 5단계부터 발표 앱
  sceneIds: string[];                    // 넣을 장면. collectScenes(sceneRoots(…)) 의 결과에서만 찾는다
  data: unknown;                         // 셸에 넘기는 JSON
  mediaRefs: { ref: MediaRef; pixels: boolean }[];
  mode: BakeMode;
  videoAs?: 'data-url' | 'blob-url';     // inline 일 때 영상의 주소 꼴. 없으면 DEFAULT_VIDEO_AS
  outDir: string;                        // 리포 밖이어야 한다
};
export const DEFAULT_VIDEO_AS: 'data-url' | 'blob-url';   // 처음 값은 'blob-url'. 작업 8이 잠정으로, 작업 9가 최종으로 실측에 따라 고친다
export type BakeOutput = { dir: string; index: string; mediaFiles: string[]; bytes: number };
export class BakeInlineError extends Error { readonly leftovers: string[] }
export class BakeOutDirError extends Error {}
export class UnknownSceneError extends Error {}
export function bake(o: BakeOptions): Promise<BakeOutput>;

// src/lib/engine/baked-media.ts
export type BakedMediaTable = Record<string, { type: string; b64?: string; url?: string }>;
export type BakedMediaPayload = { videoAs: 'data-url' | 'blob-url'; table: BakedMediaTable };   // ph-media 의 내용
export function readBakedPayload(doc: Document): { data: unknown; media: BakedMediaPayload };
export function createBakedMediaResolver(t: BakedMediaTable, o: { videoAs: 'data-url' | 'blob-url' }): (ref: MediaRef) => string;
//   url 이 있으면 그대로. b64 면 그림은 data URL, 영상은 videoAs 에 따라 data URL 또는 Blob으로 만든 blob URL(해시마다 한 번)
```

```ts
// src/types/virtual-bake.d.ts
declare module 'virtual:bake-scenes' {
  export const scenes: readonly import('virtual:scenes').SceneEntry[];   // 함수들은 이미 불러온 모듈을 바로 돌려준다
}
```

굽기의 차례. 매체를 먼저 정하고 확인한 뒤 빌드하고, HTML에 넣을 값은 마지막에 한 번만 직렬화한다.
1. `outDir` 이 허브 뿌리나 내용 뿌리 안이면 `BakeOutDirError`.
2. 매체 목록을 읽고 `planMedia` 로 넣을 자리를 정한다. 계획에 든 파일이 디스크에 없으면 모아서 `BakeMediaError(missingFiles)`. 빌드보다 먼저 한다.
3. `vite.build({ configFile: false, root: <리포 밖 작업 폴더>, logLevel: 'warn', plugins: [svelte(), scenesPlugin(…), bakeScenes(sceneIds)], build: { write: false, cssCodeSplit: false, rolldownOptions: { input: 'virtual:bake-main', output: { codeSplitting: false } } } })`.
   - `virtual:bake-scenes`: `collectScenes(sceneRoots(hubRoot, content))` 에서 `sceneIds` 만 정적 import한다. 목록에 없는 id는 `UnknownSceneError`.
   - `virtual:bake-main`: `shell` 을 import한다.
4. `assemble.ts` 가 빌드 결과를 검사한다. 결과는 `RolldownOutput` 하나여야 한다(배열이면 거절). 진입 청크가 정확히 하나이고, 그 청크의 `imports`·`dynamicImports` 와 `viteMetadata.importedAssets` 가 비었고, `viteMetadata.importedCss` 와 CSS 자산이 하나 이하이며, 그 밖의 청크·자산(JS, 워커, 그림 등)이 없어야 한다. 하나라도 어기면 `BakeInlineError(leftovers)`. 이름을 계산하는 `import()` 는 이 검사로 잡히지 않을 수 있다. 이 리포의 장면에서는 lint가 막고(작업 2), 내용 리포의 장면에는 2단계의 `check:scenes` 가 같은 규칙을 건다. 작업 8의 요청 관찰이 마지막으로 잡는다.
5. 매체 표를 만든다. `embed` 는 `b64` 로, `file` 은 `outDir/media/<sha256>.<확장자>` 로 복사하고 상대 주소를 적는다.
6. `index.html` 을 조립한다: `<meta charset="utf-8">`, `<title>`, `<style>`(CSS), `<script type="application/json" id="ph-data">`(`data`), `<script type="application/json" id="ph-media">`(`BakedMediaPayload`), `<script type="module">`(JS). 넣는 글은 '계획에서 정한 것'의 가리기 규칙대로 바꾼다.
7. `outDir` 에는 `index.html` 과 `media/` 밖에 아무것도 없어야 한다. 쓴 뒤에 목록을 다시 확인한다.

- [ ] **Step 1: 시험 매체를 만들고 목록에 적는다**

Run: `sh scripts/fixtures/make-probe-media.sh tests/fixtures/content/media`
Expected: 두 파일이 `objects/<앞 두 자>/<sha256>.<확장자>` 에 생기고, 목록 두 줄이 찍힌다. 그 줄을 `manifest.jsonl` 에 적는다. 영상은 100KB 이하다.

- [ ] **Step 2: 실패하는 단위 시험을 쓴다**

```ts
it('parseManifest reads records and reports the bad line number', …);   // 3번째 줄이 깨지면 err.line === 3
it('planMedia embeds everything in inline mode', …);
it('planMedia keeps pixels:true media embedded in folder mode and files the rest', …);
it('planMedia treats a hash as pixels:true if any reference says so', …);
it('planMedia lists unknown hashes in BakeMediaError.notInManifest', …);
it('createBakedMediaResolver returns data URLs for images and one blob URL per video hash when videoAs is blob-url', …);
```

- [ ] **Step 3: 실패하는 통합 시험을 쓴다** — 내용 폴더는 `copyFixtureContent()` 로 얻는다. 최소 셸(`tests/fixtures/probe-shell/main.ts`)에는 JS 상수 `PROBE_JS_TEXT = '</script><!--<script>'` 를 글로 그리는 줄과, CSS 규칙 `.probe-css::after { content: "</style><!--" }` 를 둔다. 값이 그대로 남는지는 작업 8이 브라우저에서 본다

```ts
// readJsonScript(html, id): 이 시험 파일 안의 도우미. <script type="application/json" id=…> 의 내용을 JSON.parse 한다
// scriptBodies(html): 같은 파일의 도우미. 모든 <script …>…</script> 의 본문을 돌려준다
const tricky = '</script><!--<script>alert(1)</script>';
it('inline: writes only index.html with no external script, stylesheet or modulepreload', async () => {
  const out = await bake({ …, sceneIds: ['media-card'], mode: 'inline', data: { title: tricky } });
  expect(await readdir(out.dir)).toEqual(['index.html']);
  expect(html).not.toMatch(/<script[^>]+\bsrc=/);
  expect(html).not.toMatch(/<link[^>]+rel="(stylesheet|modulepreload)"/);
  expect(html.match(/<\/script>/g)).toHaveLength(3);          // 우리가 연 script 셋만 닫힌다
  expect(html.match(/<\/style>/g)).toHaveLength(1);           // 우리가 연 style 하나만 닫힌다
  for (const body of scriptBodies(html)) expect(body).not.toContain('<!--');   // script 안의 <!-- 만 가린다. style 안의 것은 그대로 둔다
  expect(readJsonScript(html, 'ph-data')).toEqual({ title: tricky });
  expect(readJsonScript(html, 'ph-media').videoAs).toBe(DEFAULT_VIDEO_AS);
});
it('folder: copies the video next to index.html and keeps the pixels:true image embedded', …);
it('bundles listed scenes and leaves out the rest', async () => {
  // sceneIds 에 sample-card 를 넣으면 HTML에 'SAMPLE-CARD-MARKER' 가 있다(양성 대조)
  // 빼면 없다
});
it('dev server and bake see the same scene list', …);
  // startHub 의 server.ssrLoadModule('virtual:scenes') 의 id 목록 === collectScenes(sceneRoots(…)) 의 id 목록
  // 그 목록 전부로 bake 하면 성공하고, 구운 HTML에 내용 쪽 장면 sample-card 의 'SAMPLE-CARD-MARKER' 가 있다
it('bakes a scene added and then edited while the dev server runs', …);
  // 서버를 띄운 채 scenes/added-card/ 를 만들고 문구를 '고침' 으로 고친다 → 서버의 virtual:scenes 에 added-card 가 나타난다
  // → 같은 내용 폴더로 bake({ sceneIds: ['added-card'] }) 한 HTML에 '고침' 이 있다
it('fails with BakeInlineError when a worker would be emitted', …);   // new Worker(new URL('./w.ts', import.meta.url))
it('fails with BakeInlineError when an asset file would be emitted', …);
  // 시험이 만든 8 KiB PNG를 new URL('./big.png', import.meta.url) 로 부른다. Vite의 기본 인라인 한도(4 KiB)를 넘어 파일로 나오는 경우다
it('rejects an outDir inside the repo with BakeOutDirError', …);
it('rejects an unknown scene id with UnknownSceneError', …);
it('fails with BakeMediaError.missingFiles when a listed media file is missing on disk', …);
```

- [ ] **Step 4: 실패를 본다** — Run: `pnpm test:unit` 와 `pnpm test:integration bake` 를 따로 / Expected: FAIL

- [ ] **Step 5: 굽기를 짓는다**

- [ ] **Step 6: 통과를 본다** — Run: `pnpm test:unit && pnpm test:integration && pnpm check && pnpm lint` / Expected: PASS

- [ ] **Step 7: 커밋한다**

```bash
git add scripts src/lib/server/media src/lib/engine/baked-media.ts src/types tests
git commit -m "feat: 한 파일로 굽는 최소 빌드 경로(inline·folder)를 둔다"
```

---

### Task 7: 발표자 연결의 약속과 `file://` 운반

**Files:**
- Create: `src/lib/engine/presenter-link/{hash,token,protocol,gate,opener,keys}.ts`
- Test: `tests/unit/presenter-link/{hash,token,gate,protocol,opener,keys}.test.ts`

**Interfaces:**
- Produces:

```ts
// hash.ts
export type PresentHash = { role: 'present'; token: string | null; at: number | null };
export type PresenterHash = { role: 'presenter'; token: string };
export function parseHash(hash: string): PresentHash | PresenterHash;   // '#presenter&s=x' 는 presenter. 그 밖은 present. 깨진 at 은 null
export function presentHash(token: string, at: number): string;          // '#s=<token>&at=<n>'
export function presenterHash(token: string): string;                    // '#presenter&s=<token>'
// token.ts
export function randomToken(bytes?: number): string;                     // 기본 16바이트, 16진수, crypto.getRandomValues
// protocol.ts
export type PresenterState = { restart: string; rev: number; at: number; time: number; elapsedMs: number; total: number };
export type Command = { win: string; seq: number; restart: string } &
  ({ kind: 'next' } | { kind: 'prev' } | { kind: 'goto'; at: number } | { kind: 'resetClock' });
export type LinkMessage = { t: 'ack' } | { t: 'state'; state: PresenterState } | { t: 'cmd'; cmd: Command };
export type OpenerOffer = { ph: 'presenter-link'; v: 1; token: string };   // event.ports[0] 와 함께 온다
export function isOpenerOffer(data: unknown, token: string): data is OpenerOffer;
export function isLinkMessage(data: unknown): data is LinkMessage;
export type LinkTiming = { heartbeatMs: number; quietMs: number; retryMs: number };
export const LINK_TIMING: LinkTiming;   // { heartbeatMs: 1000, quietMs: 3000, retryMs: 1000 }
// gate.ts — 발표 화면이 명령을 거른다
export function createCommandGate(): { accept(cmd: Command, restart: string): boolean };
//   같은 (win, seq)는 한 번만. restart 가 지금과 다르면 받지 않는다
// opener.ts
export type Link = { send(m: LinkMessage): void; close(): void; readonly open: boolean };
export function acceptPresenter(win: Window, token: string,
  on: { link(l: Link): void; message(m: LinkMessage): void }, t?: Partial<LinkTiming>): () => void;   // 발표 화면 쪽
export function connectToOpener(win: Window, token: string,
  on: { open(l: Link, first: PresenterState): void; message(m: LinkMessage): void; lost(): void }, t?: Partial<LinkTiming>): () => void;   // 발표자 보기 쪽
// keys.ts
export type KeyCommand = 'next' | 'prev' | 'first' | 'last' | 'presenter';
export function commandForKey(e: { key: string; code: string }): KeyCommand | null;
```

약속(9.1절):
- **수명.** 발표 화면의 `restart` 와 발표자 보기의 `win` 은 문서를 열 때마다 `randomToken()` 으로 새로 만든다. 세션 토큰은 해시에 있어 다시 불러와도 같다.
- **잇기.** 발표자 보기가 `MessageChannel` 을 만들어 `win.opener.postMessage({ ph: 'presenter-link', v: 1, token }, '*', [port2])` 로 보낸다. 발표 화면은 `isOpenerOffer` 가 맞을 때만 포트를 받는다. `event.source` 는 대조하지 않는다. 그다음 차례는 ① 발표 화면이 포트로 `ack` ② 발표자 보기가 `ack` ③ 발표 화면이 바로 `state` 다. ②를 받기 전에는 발표 화면이 상태를 보내지 않는다. 발표자 보기는 ③을 받아야 연결이 열린 것으로 보고 `open(link, 첫 상태)` 을 부른다. 그 전에는 명령을 보내지 않는다. 새 제안이 오면 발표 화면은 앞 연결을 닫고 바꾼다.
- **유지.** 연결된 동안 발표 화면은 상태가 바뀔 때마다와 `heartbeatMs` 마다 상태를 보낸다. 발표자 보기는 `quietMs` 동안 상태를 못 받으면 연결을 버리고 `lost()` 를 부른다. 연결되지 않은 동안에는 `retryMs` 마다 새 채널로 다시 제안한다.
- **명령.** 발표자 보기는 연결이 열렸을 때만 명령을 보낸다. 끊긴 동안 누른 것은 버린다.
- **키.** `commandForKey` 는 `code` 를 먼저 본다: `ArrowRight`·`ArrowDown`·`Space`·`PageDown` → next, `ArrowLeft`·`ArrowUp`·`PageUp` → prev, `Home` → first, `End` → last, `KeyP` → presenter.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
it('round-trips present and presenter hashes', …);
it('parses a missing or non-numeric at as null', …);
it('randomToken returns 32 hex chars and never calls crypto.randomUUID', …);
  // vi.spyOn(crypto, 'randomUUID') 이 불리지 않았음을 본다. 스파이는 시험 뒤 되돌린다
it('randomToken works when crypto.randomUUID does not exist', …);
  // vi.stubGlobal('crypto', { getRandomValues: <진짜 함수를 묶은 것> }) 로 randomUUID 가 없는 환경을 만든다. 끝에 vi.unstubAllGlobals()
it('gate accepts a command once per (win, seq)', …);
it('gate rejects a command carrying an old restart', …);
it('isOpenerOffer rejects a wrong token, a wrong version and extra shapes', …);
// opener 시험: 가짜 창 둘(EventTarget + postMessage 가 MessageEvent 를 ports 와 함께 보낸다), 진짜 MessageChannel, 가짜 시계
it('handshake runs ack → ack → state, and nothing flows before the second ack', …);
it('the presenter side calls open only after the first state, and sends no command before it', …);
it('ignores an offer with the wrong token', …);
it('replaces the old link when a new offer arrives', …);
it('an idle link stays open for 10 s of fake time without re-offering', …);
it('declares the link lost after quietMs without state and re-offers every retryMs', …);
it('drops commands pressed while lost; they are not applied after relinking', …);
it.each([
  [{ key: 'ㅔ', code: 'KeyP' }, 'presenter'], [{ key: 'p', code: 'KeyP' }, 'presenter'],
  [{ key: ' ', code: 'Space' }, 'next'], [{ key: 'PageUp', code: 'PageUp' }, 'prev'], [{ key: 'x', code: 'KeyX' }, null],
])('commandForKey(%o) is %s', …);
```

- [ ] **Step 2: 실패를 본다** — Run: `pnpm test:unit presenter-link` / Expected: FAIL

- [ ] **Step 3: 모듈을 짓는다**

- [ ] **Step 4: 통과를 본다** — Run: `pnpm test:unit presenter-link && pnpm check && pnpm lint` / Expected: PASS

- [ ] **Step 5: 커밋한다**

```bash
git add src/lib/engine/presenter-link tests/unit/presenter-link
git commit -m "feat: 발표자 연결의 메시지 약속과 file:// 운반을 둔다"
```

---

### Task 8: 오프라인 발표 최소판

**Files:**
- Create: `tests/fixtures/content/scenes/probe-media/{scene.ts,Scene.svelte}`
- Modify: `tests/fixtures/probe-shell/main.ts`, `src/types/test-globals.d.ts`; Create: `tests/fixtures/probe-shell/{ProbeApp.svelte,PresenterApp.svelte,probe-data.ts}`, `docs/checks/inline-video.md`
- Create: `tests/helpers/{color.ts,png.ts,bake-probe.ts}`, `tests/unit/color.test.ts`, `tests/e2e/offline.spec.ts`, `tests/e2e/global-setup.ts`
- Modify: `playwright.config.ts`(`globalSetup`)

**Interfaces:**
- Consumes: `bake`, `createBakedMediaResolver`, `readBakedPayload`(작업 6), presenter-link 전부(작업 7), `SceneView`(작업 5)
- Produces:
  - `bakeProbe(o: { outParent: string; content: string }): Promise<{ variants: Record<'inline-data' | 'inline-blob' | 'folder', string /* index.html 의 경로 */>; cleanup(): Promise<void> }>` — `tests/helpers/bake-probe.ts`. `content` 는 `copyFixtureContent()` 가 준 폴더다. 데이터의 `title` 에 Review Focus 4의 글을 넣는다. 작업 9의 Vitest는 이 함수를 직접 부른다.
  - `tests/e2e/global-setup.ts`: `copyFixtureContent()` 와 `bakeProbe()` 를 부르고, 굽기가 끝나면 **바로** 내용 쪽 `cleanup` 을 불러 fixture를 되돌리고 잠금을 푼다(구운 파일은 내용 폴더 밖에 있다). `{ variants }` 를 리포 밖 JSON 파일에 써서 그 경로를 `process.env.PROBE_BAKE_MANIFEST` 에 둔다(Playwright 작업자는 이 환경을 물려받는다). 굽기 쪽 `cleanup` 을 부르는 함수를 돌려주면 Playwright가 끝에 정리로 부른다. 시험 파일은 그 JSON을 읽는다.
  - 탐침 정지 자리: `[{ time: 0.5 }, { time: 1.5 }, { time: 2.5 }]`, 진행도는 `at / 2`
  - `window.__probe`: `{ state(): { at: number; ready: boolean; link: 'none' | 'connecting' | 'open'; restart: string }; dropLink(): void; allowLink(): void; playCheck(): Promise<PlayResult>; lastPlay(): PlayResult | null }`, `type PlayResult = { advanced: boolean; frames: number }` — `src/types/test-globals.d.ts` 에 선언한다. `dropLink` 는 연결을 닫고 `allowLink` 가 불릴 때까지 새 제안을 받지 않는다
  - `window.__presenter.state(): { link: 'connecting' | 'open'; at: number | null; restart: string | null; rev: number; opens: number }` — `opens` 는 연결이 열린 횟수다
  - `classify(rgb: [number, number, number]): 'red' | 'green' | 'blue' | 'magenta' | 'cyan' | 'other'` — 150 이상을 켜짐, 100 이하를 꺼짐으로 본다
  - `sampleColor(png: Buffer, rect: { x: number; y: number; w: number; h: number }): 'red' | …` — `tests/helpers/png.ts`. 사각형 안 5×5 점의 채널별 중앙값을 `classify` 한다

탐침 장면(`probe-media`):
- `props: { clip: media({ label: '영상' }), texture: media({ label: '텍스처', pixels: true }) }`
- 왼쪽 640×360에 `<video muted playsinline preload="auto">`, 오른쪽 640×360에 WebGL2 캔버스.
- **영상 탐색(이동마다).** 지난 이동의 기다림을 취소한다. `readyState` 가 `HAVE_CURRENT_DATA` 미만이면 `loadeddata` 를 기다린다. 이미 목표 시각(한 프레임 안)에 멈춰 있고 `seeking` 이 아니면 탐색하지 않고 끝낸다. 아니면 `seeked` 수신기와 `requestVideoFrameCallback` 을 **먼저** 걸고 `currentTime = time` 을 정한다. 이 이동이 건 `seeked` 가 오고, 프레임 콜백의 `mediaTime` 이 목표에서 한 프레임(1/24초) 안이면 끝이다. 프레임 콜백이 `seeked` 뒤 250ms 안에 오지 않으면 `requestAnimationFrame` 두 번을 기다리고, 그때 `currentTime` 이 목표에서 한 프레임 안이면 끝으로 본다. 이 대체 경로는 화면에 그 프레임이 그려졌음을 보장하지 않으므로, 시험은 늘 화면 색으로도 확인한다. 3초 안에 끝나지 않으면 `fail(move, 'video seek timeout')`.
- **텍스처.** 그림을 `img.decode()` 한 뒤 텍스처로 올리고 사각형 하나를 한 번 그린다. 내려갈 때 `WEBGL_lose_context` 로 컨텍스트를 놓는다.
- 그 이동의 영상과 텍스처가 모두 끝나면 `ready(move)`.
- **재생 확인.** `playCheck()` 는 탐침 셸의 '재생 확인' 버튼이 부르는 시험용 함수다. `play()` 한 뒤 1.5초 동안 `currentTime` 이 앞으로 갔는지(`advanced`)와 프레임 콜백 수(`frames`)를 재고, 멈춘 뒤 그 자리의 기준 시각으로 되돌린다. 끝나면 결과를 `lastPlay()` 로 읽을 수 있게 둔다.

탐침 셸:
- 해시가 `presenter` 면 `PresenterApp`, 아니면 `ProbeApp`. 토큰이 없으면 `randomToken()` 으로 만든다. 자리가 바뀔 때마다 `history.replaceState` 로 `presentHash` 를 쓴다.
- 셸은 `PROBE_JS_TEXT`(작업 6)를 글로 보이고, `.probe-css` 요소를 하나 둔다.
- `ProbeApp` 은 문서를 열 때 토큰을 정하고 `acceptPresenter` 를 건다. `keydown` 을 `commandForKey` 로 바꾸고, `presenter` 면 **그 처리기 안에서 바로** `window.open(<문서 주소> + presenterHash(token), 'ph-presenter-' + token)` 을 부른다. `null` 이 오면 '발표자 보기 열기' 버튼을 보인다. 명령은 `createCommandGate` 로 거른다. 화면에 지금 정지 자리 번호(`data-at`)와 `ph-data` 의 `title` 을 글로 보인다.
- `PresenterApp` 은 `지금 {at + 1} / {total}`, '이전'·'다음' 버튼, `data-link` 를 보인다.

시험의 받는 주소: `data:`, `blob:`, 문서 자신(`pathToFileURL(index)`, 해시 포함), `folder` 에서는 `media/<sha256>.mp4` 도. 요청은 `context.on('request')` 로 모으므로 발표자 창의 요청도 들어간다. 그 밖의 요청이 하나라도 있으면 실패다.

- [ ] **Step 1: 실패하는 단위 시험과 e2e를 쓴다**

```ts
// tests/unit/color.test.ts
it.each([[[250, 10, 10], 'red'], [[20, 240, 30], 'green'], [[255, 0, 255], 'magenta'], [[120, 120, 120], 'other']])(…);

// tests/e2e/offline.spec.ts — globalSetup 이 bakeProbe 로 리포 밖에 세 벌을 굽는다
for (const v of ['inline-data', 'inline-blob', 'folder'] as const) {
  test(`${v}: offline keys, video seek, playback and texture`, async ({ page, context }) => {
    await context.setOffline(true);
    const urls: string[] = []; context.on('request', (r) => urls.push(r.url()));
    await page.goto(pathToFileURL(variants[v]).href);
    await expect.poll(() => page.evaluate(() => window.__probe.state().ready)).toBe(true);
    await expect(page.getByText(tricky, { exact: true })).toBeVisible();   // Review Focus 4: JSON에 넣은 글이 그대로 보인다
    await expect(page.getByText('</script><!--<script>', { exact: true })).toBeVisible();   // JS에 넣은 글(PROBE_JS_TEXT)
    expect(await page.locator('.probe-css').evaluate((e) => getComputedStyle(e, '::after').content)).toBe('"</style><!--"');
    expect(await videoColor(page)).toBe('red');
    for (const [key, at, color] of [['ArrowRight', 1, 'green'], ['ArrowRight', 2, 'blue'], ['ArrowLeft', 1, 'green'], ['Home', 0, 'red'], ['End', 2, 'blue']] as const) {
      await page.keyboard.press(key);
      await expect.poll(() => page.evaluate(() => window.__probe.state())).toMatchObject({ at, ready: true });
      expect(await videoColor(page)).toBe(color);
    }
    expect(await textureColors(page)).toEqual({ left: 'magenta', right: 'cyan' });
    await page.getByRole('button', { name: '재생 확인' }).click();   // 탐침 셸의 버튼이 playCheck 를 부른다
    await expect.poll(() => page.evaluate(() => window.__probe.lastPlay())).not.toBeNull();
    const play = await page.evaluate(() => window.__probe.lastPlay());
    expect(play!.advanced).toBe(true);
    expect(play!.frames).toBeGreaterThanOrEqual(2);
    expect(urls.filter((u) => !allowed(v, u))).toEqual([]);
  });
}
for (const v of ['<고른 inline>', 'folder']) {
  test(`${v}: presenter opens on KeyP, links over the opener port, and survives reloads`, async ({ page, context }) => {
    await context.setOffline(true);
    const urls: string[] = []; context.on('request', (r) => urls.push(r.url()));
    await page.goto(pathToFileURL(variants[v]).href);
    const [presenter] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
    // presenter 의 data-link 가 open, '지금 1 / 3'
    // presenter '다음' → 발표 화면 at === 1, presenter '지금 2 / 3'
    // 발표 화면 ArrowRight → presenter '지금 3 / 3'
    // 새 창 수를 context.on('page') 로 센 채 다시 'p' → 1초 동안 0, presenter.isClosed() === false
    // presenter.reload() → open, '지금 3 / 3'
    // page.reload() → at === 2(해시), presenter 가 다시 open 되고 restart 가 바뀐 상태를 받는다, presenter '이전' → at === 1
    // __probe.dropLink() → presenter 의 data-link 가 connecting 이 될 때까지 기다림(quietMs 뒤)
    //   → presenter '다음' 클릭 → data-link 가 아직 connecting 이다(끊긴 동안 누른 것이다)
    //   → __probe.allowLink() → opens 가 하나 늘 때까지 기다림(다시 이어짐) → 그 뒤에도 발표 화면 at === 1
    // 끝에 urls.filter((u) => !allowed(v, u)) 가 빈 배열(발표자 창의 요청까지)
  });
}
test('a blocked popup shows the open button, which opens and links', async ({ page, context }) => {
  // 시작: 오프라인, pathToFileURL(<고른 inline>) 를 해시 없이 연다(발표 모드)
  // addInitScript: 첫 window.open 만 null 을 돌려준다 → 'p' → '발표자 보기 열기' 버튼이 보인다
  // 버튼 클릭 → popup 이벤트 → 그 창의 data-link 가 open
});
```

`videoColor`·`textureColors` 는 `page.screenshot()` 의 PNG에서 요소 사각형(텍스처는 왼쪽 4분의 1과 오른쪽 4분의 1)을 `sampleColor` 한다. `'<고른 inline>'` 은 `DEFAULT_VIDEO_AS` 에 맞는 변형 이름(`inline-data` 또는 `inline-blob`)으로 읽는다.

- [ ] **Step 2: 실패를 본다** — Run: `pnpm test:unit color` 와 `pnpm test:e2e offline` 을 따로 / Expected: FAIL

- [ ] **Step 3: 탐침 장면과 셸을 짓는다**

- [ ] **Step 4: 두 엔진에서 돌려 `videoAs` 를 잠정으로 고른다**

Run: `pnpm test:e2e offline --project=chrome; pnpm test:e2e offline --project=webkit`
Expected: `folder` 는 두 엔진에서 PASS. 결과를 `docs/checks/inline-video.md` 의 표(엔진 × `inline-data`·`inline-blob` × 통과·실패)에 적는다. 두 엔진에서 모두 통과한 쪽을 잠정으로 고르고, 둘 다 통과하면 `blob-url` 이다. 큰 영상을 수 MB짜리 문자열 주소로 미디어 요소에 넘기지 않아도 되기 때문이다. 둘 다 실패하면 멈추고 알린다(18절). 고른 값을 `DEFAULT_VIDEO_AS` 에 둔다. 고르지 않은 쪽의 시험에는 `@observe` 꼬리표를 붙이고, CI는 `--grep-invert @observe` 로 돈다. 최종 선택은 작업 9가 실제 Safari 결과를 같은 표에 더해 한다.

- [ ] **Step 5: 통과를 본다** — Run: `pnpm test:e2e --grep-invert @observe` / Expected: Chrome·WebKit 모두 PASS

- [ ] **Step 6: 커밋한다**

```bash
git add tests src/types playwright.config.ts .github/workflows/ci.yml scripts/bake
git commit -m "test: 구운 최소판을 오프라인 file:// 로 열어 넘김·영상·텍스처·발표자 연결을 본다"
```

---

### Task 9: 실제 Safari 확인

**Files:**
- Create: `tests/safari/webdriver.ts`, `tests/safari/offline.safari.test.ts`, `docs/checks/safari-manual.md`
- Modify: `vitest.config.ts`(프로젝트 `safari`: `tests/safari/**`, `testTimeout: 300_000`), `package.json`(`"test:safari": "vitest run --project safari"`), `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: `bakeProbe`(작업 8), `window.__probe`·`window.__presenter`, `sampleColor`
- Produces: `class WebDriver { static start(port?: number): Promise<WebDriver>; navigate(url: string): Promise<void>; execute<T>(fn: string, ...args: unknown[]): Promise<T>; keys(...codes: string[]): Promise<void>; click(selector: string): Promise<void>; screenshot(): Promise<Buffer>; handles(): Promise<string[]>; switchTo(handle: string): Promise<void>; refresh(): Promise<void>; capabilities(): Record<string, unknown>; quit(): Promise<void> }` — `safaridriver --port` 을 띄우고 W3C WebDriver HTTP만 쓴다.

시험은 세 판정을 따로 낸다. 앞이 실패하면 뒤는 '건너뜀'으로 적는다.
1. **세션.** 드라이버 세션이 열리는가. `capabilities()` 의 Safari 판을 기록한다.
2. **`file://` 열기.** 구운 파일을 `file://` 로 열 수 있는가.
3. **제품.** 작업 8의 두 e2e와 같은 확인(키, 영상 탐색과 재생 확인, 텍스처, 발표자 열기·잇기·두 창 다시 불러오기). 키는 Actions API로 보낸다. 팝업이 막히면 '발표자 보기 열기' 버튼을 누른다. 그것도 실제 사용 경로다. 네트워크는 끌 수 없으므로 여기서는 바깥 요청이 없다고 판정하지 않는다. 그것은 Step 5의 손 점검이 맡는다.

- [ ] **Step 1: 이 기기에서 Safari 자동화를 켠다**

Run: `safaridriver --enable` (거절되면 `sudo safaridriver --enable`)
Expected: 오류 없이 끝난다. 암호가 필요하면 소유자에게 받는다.

- [ ] **Step 2: 시험을 쓴다** — 위 세 판정. `beforeAll` 에서 `copyFixtureContent()` 와 `bakeProbe()` 를 부르고 `afterAll` 에서 둘을 정리한다. `folder` 는 필수다. `inline-data` 와 `inline-blob` 은 둘 다 돌려 결과를 낸다. 어느 쪽이 필수인지는 Step 4에서 정한다.

- [ ] **Step 3: 돌린다**

Run: `pnpm test:safari`
Expected: 세 판정이 모두 통과. 결과를 넷 가운데 하나로 적는다.
- (가) 모두 통과.
- (나) 2가 실패한다. Safari가 WebDriver로 `file://` 을 열지 않는다. 기기 경로를 지운 오류 문구를 적는다. 3을 `127.0.0.1` 의 정적 서버로 돌려 나머지를 확인하고, `file://` 로만 볼 수 있는 항목은 Step 5의 손 점검이 맡는다. `test:safari` 는 이 경우 정적 서버 판으로 돈다.
- (다) 3의 어느 항목이 `folder` 에서, 또는 두 `inline` 꼴 모두에서 실패한다. 18절대로 그 부분의 설계부터 다시 정한다. 2단계로 넘어가지 않고 소유자에게 알린다.
- (라) 1이 실패한다. 이 기기에서도 세션이 열리지 않는다. Safari 설정의 원격 자동화 허용과 `safaridriver --enable` 을 다시 확인한 뒤에도 열리지 않으면 멈추고 소유자에게 알린다. 자동화 없이 손 점검만으로 넘어갈지는 소유자가 정한다.

- [ ] **Step 4: 세 엔진의 결과로 `videoAs` 를 최종으로 고른다**

`docs/checks/inline-video.md` 의 표에 실제 Safari의 `inline-data`·`inline-blob` 결과를 더한다. Chrome·WebKit·실제 Safari 셋에서 모두 통과한 쪽만 고를 수 있고, 둘 다 되면 `blob-url` 이다. 잠정 선택과 다르면 `DEFAULT_VIDEO_AS` 와 `@observe` 꼬리표를 바꾸고 작업 8의 Step 5를 다시 돌린다. 셋에서 모두 통과한 쪽이 없으면 멈추고 소유자에게 알린다(18절). Step 3이 (나)였다면 실제 Safari 칸은 정적 서버 결과라 `file://` 를 대신하지 못하고, (라)였다면 칸이 비어 있다. 두 경우 모두 Step 5에서 `inline-data` 와 `inline-blob` 을 둘 다 `file://` 로 손 점검하고, 그 결과로 Safari 칸을 채운 뒤 고른다.

- [ ] **Step 5: 발표하는 기기에서 손으로 점검하고 기록한다**

`docs/checks/safari-manual.md` 를 쓰고 그대로 한다. 바깥 네트워크를 끈 채(Wi-Fi 끄기) 최종으로 고른 `inline` 과 `folder` 를 각각 Safari로 연다. Step 3이 (나)나 (라)였다면 두 `inline` 꼴을 모두 연다. 키로 1에서 끝까지 갔다가 돌아오기, 영상 색이 정지 자리마다 맞음, 재생 확인, 텍스처 색, 클리커, 전체화면, `P` 로 발표자 창 열기, 두 창을 각각 다시 불러온 뒤 다시 이어지는지 본다. 발표 화면과 발표자 창 모두 Web Inspector의 네트워크 탭에서 `file:`·`data:`·`blob:` 밖의 요청이 없는지도 본다. 줄마다 결과, 날짜, macOS 판, Safari 판을 적는다.

- [ ] **Step 6: GitHub의 macOS 호스트 러너에서 돌려 본다**

`ci.yml` 에 잡 `safari`(`macos-latest`)를 더한다: `sudo safaridriver --enable`, `pnpm test:safari`. 러너 이미지 판(`ImageOS`·`ImageVersion`)과 Safari 판을 로그에 찍는다. PR에서 돌려 본다.
Expected: 세 판정이 통과하면 잡을 남긴다. 세션이나 `file://` 열기에서 막히면 잡을 지우고, 발표하는 기기에서 `pnpm test:safari` 를 돌리는 것을 `AGENTS.md` 의 병합 전 검사에 적는다(작업 11). 어느 판정에서 막혔는지와 러너·Safari 판을 로드맵의 진행 기록에 적는다.

- [ ] **Step 7: 선택이 data URL이 아니면 설계 문구를 맞춘다** — 설계 10.1절의 "`inline`(기본): 매체까지 모두 한 파일에 넣는다(data URL)" 를 실제로 고른 꼴에 맞게 고친다.

- [ ] **Step 8: 커밋한다**

```bash
git add tests/safari docs scripts/bake tests/e2e vitest.config.ts package.json .github/workflows/ci.yml
git commit -m "test: 실제 Safari에서 구운 최소판을 safaridriver와 손 점검으로 확인한다"
```

---

### Task 10: 비공개 내용 리포와 실제 바깥 체크아웃 확인

**Files:** 이 리포에서는 바꾸지 않는다. 결과는 작업 11이 적는다.

- [ ] **Step 1: bet-lab 조직에 비공개 내용 리포를 만든다**

이름은 이때 정해 소유자에게 알리고, 이 리포에는 적지 않는다. 뼈대는 7.2절이다. 빈 폴더는 `.gitkeep` 으로 남긴다.

```
decks/.gitkeep  scenes/.gitkeep  themes/.gitkeep  library/items/.gitkeep  media/manifest.jsonl
.gitignore   // media/objects/
README.md    // 이 허브의 비공개 내용 리포라는 것과 허브 리포의 주소
```

Run: `gh repo view <조직>/<이름> --json visibility -q .visibility`
Expected: `PRIVATE`

- [ ] **Step 2: 허브를 띄울 기기에 라이브 체크아웃으로 받는다** — 이 리포 밖, 허브 체크아웃과 같은 부모 폴더 아래에 둔다. 서비스가 `PRESENTATION_CONTENT` 로 받는 것은 2단계의 운영 작업이 한다.

- [ ] **Step 3: 라이브 체크아웃이 아닌 워크트리를 내용 뿌리로 써서 같은 시험을 돈다**

Run: `git -C <라이브 체크아웃> worktree add --detach <같은 부모 폴더>/<임시 이름>`, 그다음 `export HUB_TEST_CONTENT=<같은 부모 폴더>/<임시 이름>` 뒤에 `pnpm test:integration fs-boundary-server scene-resolve scene-types bake` 와 `pnpm test:e2e scene-list offline --grep-invert @observe`
Expected: 모두 PASS. 시험은 `copyFixtureContent()` 로 그 워크트리에 잠금을 잡고 fixture를 넣어 쓰며, 끝에 덮어쓴 파일은 되돌리고 새로 넣은 것만 지운다. Playwright는 `HUB_TEST_CONTENT` 가 있으면 작업자 하나로 돈다. 그래서 개발 서버와 굽기가 실제 내용 리포 체크아웃의 장면을 찾고, 더하기·고치기·이름 바꾸기·지우기를 따라가며, 두 체크아웃이 같은 부모 폴더 아래 있어도 부모 폴더가 열리지 않는 것을 본다. 시험 뒤 `git -C <워크트리> status --porcelain` 이 비어 있다.

- [ ] **Step 4: 워크트리를 지운다** — Run: `git -C <라이브 체크아웃> worktree remove <같은 부모 폴더>/<임시 이름>` / Expected: 라이브 체크아웃의 `git status` 가 깨끗하다.

---

### Task 11: 에이전트 문서와 1단계 결과 기록

**Files:**
- Create: `AGENTS.md`, `CLAUDE.md`(`@AGENTS.md` 한 줄)
- Modify: `README.md`(현재 상태), `docs/superpowers/plans/2026-12-11-presentation-hub-roadmap.md`(진행 기록), 결과가 설계를 바꿨으면 `docs/superpowers/specs/2026-12-11-presentation-hub-design.md` 의 해당 절

- [ ] **Step 1: `AGENTS.md` 를 쓴다** — 1단계에 실제로 있는 것만 적는다. 뒤 단계의 절은 그 단계가 더한다(로드맵의 단계마다 '문서' 줄).
  - 이 리포가 무엇이고, 공개 리포라 넣지 않는 것
  - SvelteKit 3의 방식(`#lib`, `$app/state`, `vite.config.ts`). 옛 SvelteKit 2 예제를 옮기지 않는다. `alias` 설정을 쓰지 않는다
  - 장면 폴더 계약: 폴더 이름이 id, `scene.ts` + `Scene.svelte`, 변형 폴더 `<원본>--<이름>` 과 `variantOf`, import 경계, `fetch`·`Math.random`·넘김 키·`vw` 류 금지, 매체는 `useMedia()` 와 `pixels: true`, 준비됨은 `ready(move)`
  - 검사 명령과 병합 전에 돌릴 것(작업 9의 결과에 따라 `pnpm test:safari` 를 발표하는 기기에서 돌리는지)
  - 화면 규칙 세 가지(Global Constraints)
- [ ] **Step 2: `README.md` 의 현재 상태를 고친다** — 골격과 두 확인이 끝났다는 것, 검사 명령.
- [ ] **Step 3: 로드맵의 진행 기록에 1단계 결과를 적는다** — 두 확인의 결과, `videoAs` 기본값과 그 까닭(`docs/checks/inline-video.md` 의 표), Safari 자동화의 세 판정 결과와 (가)–(라), 손 점검 결과, macOS 러너에서 Safari 잡이 도는지와 러너·Safari 판, 설계를 바꾼 곳. 오류 원문은 기기 경로와 비공개 리포 식별자를 지우고 옮긴다.
- [ ] **Step 4: 전체 검사를 돌린다**

Run: `pnpm check && pnpm lint && pnpm test:unit && pnpm test:integration && pnpm test:e2e --grep-invert @observe && pnpm build && pnpm test:safari`
Expected: 모두 PASS. CI의 모든 잡이 초록이다. 작업 9가 (나)였다면 `test:safari` 는 정적 서버 판으로 통과하고, `file://` 항목은 손 점검 기록이 대신한다. 작업 9가 (라)였고 소유자가 손 점검으로 넘어가기로 했다면 `test:safari` 를 빼고 돌리며, 손 점검 기록과 그 결정을 진행 기록에 적는다.

- [ ] **Step 5: 커밋한다**

```bash
git add AGENTS.md CLAUDE.md README.md docs
git commit -m "docs: 에이전트 문서를 두고 1단계 결과를 적는다"
```

---

## 1단계를 마치는 기준

- CI의 `check`, `e2e-chrome`, `e2e-webkit` 이 초록이다. `safari` 잡은 남겼다면 초록이고, 지웠다면 그 까닭과 대신 도는 자리가 진행 기록에 있다.
- 장면 목록과 파일 경계: 작업 4·5의 시험이 기본 예제 폴더, 리포 밖 복사본, 심볼릭 링크, 실제 내용 리포의 워크트리(작업 10)에서 통과한다. 개발 서버와 굽기가 같은 장면 목록을 얻는다(작업 6).
- 오프라인 발표의 최소판: 작업 8이 Chrome과 WebKit에서, 작업 9가 실제 Safari에서 통과한다. 자동화가 막힌 항목과 네트워크를 끈 확인은 손 점검으로 기록했다.
- 둘 가운데 하나라도 안 되면 2단계로 넘어가지 않는다. 그 부분의 설계를 다시 정해 소유자에게 보인다(18절).
