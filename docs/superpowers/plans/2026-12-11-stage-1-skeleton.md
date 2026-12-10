# 1단계 골격 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** SvelteKit 3 리포의 골격을 세우고, 설계가 가장 먼저 확인하라고 한 두 가지를 실제로 돌려 본다. 하나는 장면 목록과 파일 경계이고, 다른 하나는 오프라인 발표의 최소판이다.

**Architecture:** 장면은 폴더 하나다. Vite 플러그인 하나가 기본 장면 뿌리와 내용 리포의 장면 뿌리를 훑어 `virtual:scenes` 를 만든다. 개발 서버와 굽기가 이 플러그인을 함께 쓴다. 굽기는 SvelteKit을 거치지 않는 전용 Vite 빌드다. JS 진입 하나를 청크 하나로 묶은 뒤 HTML을 직접 조립하고, JS·CSS·데이터를 그 안에 넣는다. 발표 화면과 발표자 보기는 세션 토큰과 재시작 번호로 잇는다. 이 단계에서는 `file://` 에서 쓰는 운반 방식(`window.opener` + `MessageChannel`)만 짓는다.

**Tech Stack:** SvelteKit 3.5.2, Svelte 5.60, Vite 8.4(rolldown), TypeScript 6.0, pnpm, Valibot, Vitest 5, Playwright 1.65(Chrome 채널·WebKit), ESLint 10 + typescript-eslint, safaridriver(W3C WebDriver), ffmpeg(예제 매체를 만들 때만)

**Spec:** `docs/superpowers/specs/2026-12-11-presentation-hub-design.md` 의 18절 1단계. 7단계 전체의 순서와 단계마다의 검사는 `docs/superpowers/plans/2026-12-11-presentation-hub-roadmap.md` 에 있다.

## Global Constraints

- 이 리포는 공개다. 비공개 발표 내용, 모은 참고 자료, 다른 곳의 발표 자료를 넣지 않는다. 커밋 메시지와 문서에 작업 기록(대화 원문, 기기의 작업 경로, 생성 비용)을 적지 않는다. 비공개 내용 리포의 이름도 이 리포에 적지 않는다(4절).
- 판: SvelteKit 3.5.2 이상, Svelte 5.60 이상, Vite 8.4 이상, Node 22.17 이상(`engines.node` 는 `>=22.17`), TypeScript는 6.0대(`~6.0.3`). 7.0은 SvelteKit과 typescript-eslint의 지원 범위 밖이다. 쓰는 판은 `pnpm-lock.yaml` 로 고정한다(5.5절).
- SvelteKit 3 방식: 설정은 `vite.config.ts` 의 `sveltekit()` 에 둔다. `src/lib` 는 `package.json` 의 `imports` 로 선언한 `#lib/*` 로 부른다. 페이지 상태는 `$app/state` 로 읽는다. 서버 전용 코드는 `src/lib/server/` 와 `.server.ts` 에 둔다. 원격 함수는 쓰지 않는다(5.5절).
- Node 쪽 코드(`vite/`, `scripts/`)와 그것이 부르는 모듈은 상대 경로로 import한다. `#lib/*` 는 확장자 없이 Vite만 푼다.
- 장면은 `@presentation-hub/scene-kit` 과 이 리포의 의존성만 import한다. 장면은 매체를 `fetch` 로 읽지 않고, `Math.random` 을 쓰지 않으며, 넘김 키를 처리하지 않는다. 장면 안에서 `vw`·`vh`·`rem`·`em` 을 쓰지 않는다(6.3절, 7.1절).
- 논리 캔버스는 폭 1280, 높이 720 또는 800이다(6.3절).
- 영상은 무음으로 재생한다(3절).
- 구운 HTML은 바깥 모듈이나 스타일시트를 하나도 요청하지 않는다(10.1절).
- `server.fs.allow` 는 허브 뿌리와 내용 리포의 `scenes/`·`themes/` 만 정확한 경로로 적는다. `searchForWorkspaceRoot` 는 쓰지 않는다. `server.fs.deny` 는 Vite의 기본 목록을 지킨 채 내용 폴더의 `decks/`·`media/`·`library/` 를 더한다(7.2절).
- 화면 규칙: 둥근 모서리 상자에 한쪽 강조선을 달지 않는다. 링크·버튼 글 옆에 화살표를 달지 않는다. 화면에 제작 메모(임시 매체, 예시 데이터, 시안 번호 같은 말)를 넣지 않는다.
- 커밋 메시지는 `<종류>: <한국어 요약>` 꼴이다(`feat:`, `test:`, `chore:`, `docs:`, `ci:`).

## Review Focus

시험이 따로 겨누지 않으면 놓치기 쉬운 입력 다섯이다. 줄마다 그 시험을 맡은 작업을 적었다.

1. **반쯤 쓰인 장면 폴더.** `scene.ts` 만 있는 폴더, 이름 규칙에 맞지 않는 폴더(대문자·공백·한글), `.DS_Store` 나 편집기 임시 파일이 생겨도 목록에 유령 항목이 생기지 않고 서버가 멈추지 않는다. 두 파일이 다 갖춰지면 그때 나타난다. → 작업 4(`collectScenes` 단위 시험), 작업 5(e2e)
2. **문법이 깨진 바깥 장면 파일.** 개발 서버가 살아 있고 다른 장면은 그대로 보인다. 고치면 그 장면이 돌아온다. → 작업 5
3. **내용 경로를 심볼릭 링크·상대 경로·끝 슬래시로 준 경우.** macOS의 임시 폴더는 `/var` 가 `/private/var` 를 가리킨다. 어느 꼴로 주어도 허용·차단 결과가 같다. → 작업 4(단위), 작업 5(통합)
4. **구운 파일에 넣는 데이터에 `</script>` 가 든 글.** HTML이 깨지지 않고 글이 그대로 돌아온다. → 작업 6
5. **발표자 보기를 두 번 열거나 팝업이 막힌 경우, 한글 입력 상태에서 `P` 를 누른 경우.** 창은 하나만 뜬다. 막히면 '발표자 보기 열기' 버튼이 보인다. `key` 가 `ㅔ` 여도 `code` 가 `KeyP` 면 연다. → 작업 8

## 계획에서 정한 것

설계가 만드는 사람에게 맡겼거나 1단계에서 정해야 하는 자리다. 바꿀 수 있다.

| 자리 | 정한 것 | 까닭 |
|---|---|---|
| 어댑터 | `@sveltejs/adapter-node`. `pnpm build` 는 컴파일 검사로만 쓴다 | 허브는 개발 서버로 돈다(15.1절). 빌드가 서버·브라우저 경계 위반을 잡는다 |
| Chromium 쪽 시험 | 모두 Playwright의 Chrome 채널(`channel: 'chrome'`)로 돈다 | H.264 영상이 드는 시험이 있다(5.5절). 채널을 하나로 두면 기준이 하나다 |
| WebKit 쪽 시험 | macOS 호스트 러너에서 돈다 | Linux WebKit은 H.264를 재생하지 못할 수 있다 |
| 장면 id | 폴더 이름이 id다. `scene.ts` 의 `id` 가 폴더 이름과 다르면 검사에서 걸린다 | 목록을 만들 때 장면 코드를 돌리지 않아도 된다 |
| 무시하는 폴더 | `.` 나 `_` 로 시작하는 항목은 조용히 건너뛴다 | 운영체제 파일과 쓰다 만 폴더를 목록에서 뺀다 |
| 실행 중에 겹친 id | 시작할 때는 허브가 뜨지 않는다(7.2절). 실행 중에 겹친 폴더가 생기면 오류를 알리고 먼저 있던 장면을 유지한다 | 에이전트가 폴더 하나를 잘못 놓아도 발표 중인 허브가 죽지 않는다 |
| 준비됨 알림 | 장면은 `move` 값과 `ready(move)`·`fail(move, 까닭)` 함수를 받는다 | 6.3절의 "이동 번호로 준비됨을 알린다"를 그대로 옮긴다 |
| 장면의 매체 주소 | 장면은 초기화 때 `useMedia()` 로 해석기를 받아 `media:<sha256>` 을 주소로 바꾼다 | 개발 서버(`/media/…`)와 구운 파일(data·blob·상대 주소)이 같은 장면 코드를 쓴다 |
| 매체 목록의 줄 | `{ sha256, size, type, name, at, of?, role? }` | 12절의 항목(해시, 크기, 형식, 원래 이름, 넣은 시각, `of`, `role`)에 이름을 붙였다 |
| 굽기의 HTML | HTML 진입 파일 없이 JS 진입 하나를 빌드하고, `generateBundle` 에서 HTML을 직접 조립한다. 넣는 JS의 `</script` 와 JSON의 `<` 를 가린다 | 넣지 못한 산출물을 그 자리에서 셀 수 있고, 소스 폴더에 아무것도 쓰지 않는다 |
| `inline` 의 영상 주소 | data URL과 blob URL을 둘 다 시험하고 두 엔진과 실제 Safari에서 탐색이 되는 쪽을 기본으로 정한다(작업 8) | Safari가 data URL 영상을 탐색하는지는 돌려 봐야 안다. 어느 쪽이든 매체는 한 파일 안에 있다 |
| 토큰 | `crypto.getRandomValues` 로 만든다 | `crypto.randomUUID` 는 보안 컨텍스트에서만 된다. `file://` 이 보안 컨텍스트인지는 브라우저마다 다르다 |
| 발표자 창 이름 | `ph-presenter-<토큰>` | 두 번 열어도 같은 창을 다시 쓴다 |
| 명령 재전송 | 하지 않는다. 연결이 열렸을 때만 보내고, 끊긴 동안 누른 것은 버린다 | 9.1절의 "답을 받지 못한 명령을 버린다"를 가장 단순하게 지킨다 |
| 맨 이름 import 시험 | 바깥 장면이 `valibot` 을 import한다 | 1단계에서 three.js를 들이지 않으려는 것이다. 탐침 장면은 WebGL을 직접 쓴다 |
| 시험용 내용 | `tests/fixtures/content/` 를 시험마다 리포 밖 임시 폴더로 복사해 쓴다 | 바깥 체크아웃과 같은 조건이고, 시험이 리포를 더럽히지 않는다 |
| `/scenes/` 페이지 | 이 단계에서는 목록과 미리보기만 있는 최소판이다. Tailwind·shadcn-svelte는 2단계의 허브 틀에서 들인다 | 화면을 꾸미는 일은 허브 틀과 함께 한다 |

## 파일 구조

```
package.json · pnpm-lock.yaml · pnpm-workspace.yaml · .node-version
vite.config.ts · vitest.config.ts · playwright.config.ts · eslint.config.js · tsconfig.json
eslint/boundaries.js                 // import 경계 규칙. 내용 리포 검사도 같은 규칙을 쓴다
vite/
  paths.ts                           // HUB_ROOT, SCENE_KIT_ENTRY
  content.ts                         // PRESENTATION_CONTENT → 내용 경로
  fs-boundary.ts                     // server.fs 의 allow·deny
  scenes/collect.ts                  // 장면 폴더 훑기(순수 fs)
  scenes/plugin.ts                   // virtual:scenes, import 해석 규칙, 감시
scripts/
  bake/build.ts                      // bake()
  bake/assemble.ts                   // HTML 조립 플러그인
  bake/media-plan.ts                 // 매체를 어떻게 넣을지 정하기
  fixtures/make-probe-media.sh       // 탐침 매체를 만드는 명령
src/
  app.html · app.d.ts
  types/virtual-scenes.d.ts
  lib/scene-kit/{index,define,fields,media,types}.ts
  lib/engine/SceneView.svelte        // 장면 하나를 논리 캔버스로 띄우고 배율을 맞춘다
  lib/engine/baked-media.ts          // 구운 파일의 매체 해석기
  lib/engine/presenter-link/{hash,token,protocol,gate,opener,keys}.ts
  lib/server/media/manifest.ts       // 매체 목록 읽기
  scenes/title/{scene.ts,Scene.svelte,preview.json}
  routes/+layout.svelte · +page.svelte · scenes/+page.svelte
examples/content/                    // 기본 예제 내용(7.2절)
  scenes/sample-card/ · decks/demo/deck.json · media/manifest.jsonl · library/items/.gitkeep · themes/.gitkeep
tests/
  fixtures/content/                  // 바깥 내용 체크아웃 흉내. 시험이 임시 폴더로 복사한다
    scenes/{sample-card,probe-media}/ · media/manifest.jsonl · media/objects/…
  fixtures/probe-shell/{main.ts,ProbeApp.svelte,PresenterApp.svelte,probe-data.ts}
  helpers/{hub.ts,content.ts,color.ts}
  unit/ · integration/ · e2e/ · safari/
docs/checks/safari-manual.md
.github/workflows/ci.yml · .github/dependabot.yml
AGENTS.md · CLAUDE.md
```

---

### Task 1: 리포 골격과 검사 명령

**Files:**
- Create(`sv create` 결과를 옮긴 뒤 고친다): `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `vite.config.ts`, `tsconfig.json`, `src/app.html`, `src/app.d.ts`, `src/routes/+layout.svelte`, `src/routes/+page.svelte`, `.gitignore`
- Create: `.node-version`, `vitest.config.ts`, `playwright.config.ts`, `eslint.config.js`, `tests/helpers/hub.ts`, `tests/unit/package-policy.test.ts`, `tests/e2e/home.spec.ts`, `.github/workflows/ci.yml`, `.github/dependabot.yml`

**Interfaces:**
- Produces:
  - 명령: `pnpm dev`, `pnpm build`, `pnpm check`(`svelte-kit sync && svelte-check`), `pnpm lint`(`eslint .`), `pnpm test:unit`(`vitest run --project unit`), `pnpm test:integration`(`vitest run --project integration`), `pnpm test:e2e`(`playwright test`)
  - `package.json` 의 `imports`: `"#lib/*": "./src/lib/*"`
  - Vitest 프로젝트 `unit`(`tests/unit/**`, node), `integration`(`tests/integration/**`, node, `testTimeout: 120_000`, `fileParallelism: false`)
  - Playwright 프로젝트 `chrome`(`channel: 'chrome'`), `webkit`. `testDir: 'tests/e2e'`. `webServer` 는 두지 않는다
  - `startHub(o?: { content?: string }): Promise<{ url: string; close(): Promise<void> }>` — `tests/helpers/hub.ts`. `PRESENTATION_CONTENT` 를 정한 뒤 `vite.createServer({ configFile: <허브 뿌리>/vite.config.ts, server: { port: 0 } })` 로 띄운다

- [ ] **Step 1: 지금의 최신 판을 확인한다**

Run: `for p in @sveltejs/kit svelte vite sv @playwright/test vitest eslint typescript-eslint eslint-plugin-svelte valibot; do echo "$p $(npm view $p version)"; done; npm view typescript@6 version | tail -1`
Expected: 각각 Global Constraints의 하한 이상이다. TypeScript는 6.0대의 마지막 판이다. 하한보다 낮으면 멈추고 알린다.

- [ ] **Step 2: 리포 밖 임시 폴더에 최소 템플릿을 만들고 옮긴다**

Run: `pnpm dlx sv@latest create --template minimal --types ts --no-add-ons --no-install --package-manager pnpm "$TMP/app"`
`README.md`, `.vscode/`, `src/lib/index.ts`, `src/lib/assets/`, `static/robots.txt` 를 뺀 나머지를 이 리포로 옮긴다. `package.json` 의 `imports` 에서 `"#lib"` 줄을 지우고 `"#lib/*"` 만 남긴다.

- [ ] **Step 3: 시험 도구를 더한다**

개발 의존성: `vitest @playwright/test eslint @eslint/js typescript-eslint eslint-plugin-svelte globals valibot`. `vitest.config.ts`, `playwright.config.ts`, `eslint.config.js`(권장 규칙만), `tests/helpers/hub.ts` 를 둔다. `tsconfig.json` 의 `include` 를 `["src", "vite", "scripts", "tests", "*.config.ts"]` 로 넓힌다.

- [ ] **Step 4: 판 정책 시험과 첫 화면 시험을 쓴다**

```ts
// tests/unit/package-policy.test.ts
it('pins the runtime and toolchain policy', () => {
  expect(pkg.engines.node).toBe('>=22.17');
  expect(pkg.devDependencies.typescript).toMatch(/^~6\./);
  expect(pkg.imports).toEqual({ '#lib/*': './src/lib/*' });
  expect(pkg.packageManager).toMatch(/^pnpm@\d+\./);
  expect(Number(readFileSync('.node-version', 'utf8').trim().split('.')[0])).toBeGreaterThanOrEqual(22);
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

- [ ] **Step 5: 시험이 실패하는 것을 본다**

Run: `pnpm test:unit && pnpm exec playwright install webkit && pnpm test:e2e`
Expected: 판 정책 시험은 `engines`·`typescript`·`packageManager` 에서 FAIL, 첫 화면 시험은 템플릿 문구 때문에 FAIL. Chrome은 이 기기에 설치된 것을 쓰고, 없으면 `playwright install chrome` 으로 받는다.

- [ ] **Step 6: 설정과 첫 화면을 고친다**

- `package.json`: `name: "presentation-hub"`, `engines.node: ">=22.17"`, `packageManager: "pnpm@<pnpm -v 의 값>"`, `typescript: "~6.0.3"`
- `.node-version`: 이 허브를 띄우는 기기의 Node 주 판(LTS)
- 어댑터를 `@sveltejs/adapter-node` 로 바꾼다
- `src/routes/+page.svelte` 는 제목 `발표 허브` 와 `/scenes/` 링크 하나만 둔다. `<svelte:head><title>발표 허브</title></svelte:head>`.

- [ ] **Step 7: 모든 검사를 돌린다**

Run: `pnpm check && pnpm lint && pnpm test:unit && pnpm test:e2e && pnpm build`
Expected: `svelte-check` 오류 0, ESLint 오류 0, 시험 통과, 빌드 성공.

- [ ] **Step 8: CI와 Dependabot을 둔다**

`.github/workflows/ci.yml`: `push`(main)와 `pull_request` 에서 돈다. 액션은 실행 때의 최신 주 판으로 적는다. pnpm 판은 `packageManager` 에서, Node 판은 `.node-version` 에서 읽는다.

| 잡 | 러너 | 하는 일 |
|---|---|---|
| `check` | `ubuntu-latest` | `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm lint`, `pnpm test:unit`, `pnpm test:integration`, `pnpm build` |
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
- Produces: `boundaryConfigs(o: { sceneFiles: string[] }): import('eslint').Linter.Config[]` — `eslint/boundaries.js`. `sceneFiles` 는 장면 파일 glob이다. 이 리포는 `['src/scenes/**']` 를 넘기고, 2단계의 `check:scenes` 는 내용 리포의 장면 경로를 넘긴다.

규칙은 셋이다. 모두 `@typescript-eslint/no-restricted-imports` 와 기본 규칙으로 건다.

| 대상 파일 | 막는 것 | 받는 것 |
|---|---|---|
| `src/lib/deck/**`, `src/lib/timeline/**` | `svelte`, `svelte/*`, `$app/*`, `node:*`, `*.svelte`, `#lib/{engine,editor,server,library,requests,hub,transitions}/*` | `#lib/deck/*`, `#lib/timeline/*`, `valibot`, `#lib/scene-kit/*` 의 타입 import(`allowTypeImports: true`) |
| 장면 파일 | `#lib/*`, `$lib/*`, `$app/*`, 허브의 `src/` 로 가는 상대·절대 경로. `fetch`·`XMLHttpRequest`(`no-restricted-globals`), `Math.random`(`no-restricted-properties`) | `@presentation-hub/scene-kit`, 맨 이름 패키지, 장면 뿌리 안의 상대 경로 |
| 서버 밖의 `src/**`(`src/lib/server/**`, `**/*.server.ts`, `src/routes/**/+server.ts`, `src/hooks.server.ts` 제외) | `#lib/server/*` | 나머지 |

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// tests/unit/lint-boundaries.test.ts — new ESLint({ cwd: hubRoot }).lintText(code, { filePath })
const cases: [file: string, code: string, blocked: boolean][] = [
  ['src/lib/deck/ops.ts', "import { x } from '#lib/engine/stage';", true],
  ['src/lib/deck/ops.ts', "import { y } from '#lib/timeline/flatten';", false],
  ['src/lib/deck/ops.ts', "import type { SceneDef } from '#lib/scene-kit/types';", false],
  ['src/lib/timeline/flatten.ts', "import { readFile } from 'node:fs/promises';", true],
  ['src/scenes/x/Scene.svelte', '<script lang="ts">import { s } from "#lib/engine/stage";</script>', true],
  ['src/scenes/x/scene.ts', "import { defineScene } from '@presentation-hub/scene-kit';", false],
  ['src/scenes/x/scene.ts', "import * as v from 'valibot';", false],
  ['src/scenes/x/scene.ts', 'export const r = Math.random();', true],
  ['src/scenes/x/scene.ts', "export const p = fetch('/media/a');", true],
  ['src/routes/decks/+page.svelte', '<script lang="ts">import { w } from "#lib/server/write";</script>', true],
  ['src/routes/api/decks/+server.ts', "import { w } from '#lib/server/write';", false],
];
it.each(cases)('%s: %s', async (file, code, blocked) => {
  const [r] = await eslint.lintText(code, { filePath: file });
  const hit = r.messages.some((m) => /no-restricted-(imports|globals|properties)/.test(m.ruleId ?? ''));
  expect(hit).toBe(blocked);
});
```

- [ ] **Step 2: 실패하는 것을 본다**

Run: `pnpm test:unit -- lint-boundaries`
Expected: `blocked: true` 인 줄들이 FAIL.

- [ ] **Step 3: `boundaryConfigs` 를 짓고 `eslint.config.js` 에서 `boundaryConfigs({ sceneFiles: ['src/scenes/**'] })` 를 펼친다**

- [ ] **Step 4: 통과를 본다**

Run: `pnpm test:unit -- lint-boundaries && pnpm lint`
Expected: PASS. 리포 전체의 lint 오류 0.

- [ ] **Step 5: 커밋한다**

```bash
git add eslint/ eslint.config.js tests/unit/lint-boundaries.test.ts
git commit -m "feat: deck·timeline·장면·서버의 import 경계를 ESLint로 막는다"
```

---

### Task 3: scene-kit 최소판

**Files:**
- Create: `src/lib/scene-kit/{index,define,fields,media,types}.ts`, `tests/unit/define-scene.test.ts`
- Modify: `vite.config.ts`(`sveltekit({ alias: { '@presentation-hub/scene-kit': 'src/lib/scene-kit/index.ts' } })`)

**Interfaces:**
- Produces(`@presentation-hub/scene-kit` 와 `#lib/scene-kit` 둘 다 이 파일을 가리킨다):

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
export function provideMedia(resolve: (ref: MediaRef) => string): void;   // 셸이 부른다(setContext)
export function useMedia(): (ref: MediaRef) => string;                    // 장면이 초기화 때 부른다(getContext)
```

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
```

- [ ] **Step 2: 실패를 본다** — Run: `pnpm test:unit -- define-scene` / Expected: FAIL(모듈 없음)

- [ ] **Step 3: scene-kit을 짓는다.** `beats` 는 0보다 크고 1 이하이며 늘어나기만 한다.

- [ ] **Step 4: 통과를 본다** — Run: `pnpm test:unit -- define-scene && pnpm check` / Expected: PASS, 오류 0

- [ ] **Step 5: 커밋한다**

```bash
git add src/lib/scene-kit tests/unit/define-scene.test.ts vite.config.ts
git commit -m "feat: scene-kit 최소판(defineScene, 칸 선언, 매체 해석기)을 둔다"
```

---

### Task 4: 장면 목록 플러그인과 내용 경로

**Files:**
- Create: `vite/paths.ts`, `vite/content.ts`, `vite/fs-boundary.ts`, `vite/scenes/collect.ts`, `vite/scenes/plugin.ts`, `src/types/virtual-scenes.d.ts`
- Create: `src/scenes/title/{scene.ts,Scene.svelte,preview.json}`, `examples/content/scenes/sample-card/{scene.ts,Scene.svelte,preview.json}`, `examples/content/decks/demo/deck.json`, `examples/content/media/manifest.jsonl`, `examples/content/library/items/.gitkeep`, `examples/content/themes/.gitkeep`
- Create: `tests/fixtures/content/scenes/sample-card/…`(문구 `SAMPLE-CARD-MARKER` 를 그린다), `tests/helpers/content.ts`
- Test: `tests/unit/collect-scenes.test.ts`, `tests/unit/content-paths.test.ts`, `tests/unit/fs-boundary.test.ts`, `tests/integration/scene-resolve.test.ts`
- Modify: `vite.config.ts`

`examples/content/decks/demo/deck.json` 은 이 단계에서는 차단 시험의 대상일 뿐이다. 2단계가 예제 덱으로 채운다.

**Interfaces:**
- Consumes: `SCENE_ID`(작업 3)
- Produces:

```ts
// vite/paths.ts
export const HUB_ROOT: string;          // 실제 경로
export const SCENE_KIT_ENTRY: string;   // <HUB_ROOT>/src/lib/scene-kit/index.ts
// vite/content.ts
export type ContentPaths = { root: string; scenes: string; themes: string; decks: string; media: string; library: string };
export class ContentPathError extends Error {}
export function resolveContentPaths(value: string | undefined, hubRoot: string, cwd?: string): ContentPaths;
//   값이 없으면 <hubRoot>/examples/content. 상대 경로는 cwd 기준. root는 realpath. 없거나 폴더가 아니면 ContentPathError.
export function sceneRoots(hubRoot: string, c: ContentPaths): SceneRoot[];
//   [{ dir: <hubRoot>/src/scenes, origin: 'builtin' }, { dir: c.scenes, origin: 'content' }]
//   개발 서버와 굽기가 이 함수 하나로 뿌리를 얻는다. 그래서 둘의 목록이 같다.
// vite/fs-boundary.ts
export const VITE_DEFAULT_DENY: readonly string[];
//   Vite 8.4의 기본값: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**']
export function fsBoundary(hubRoot: string, c: ContentPaths): { allow: string[]; deny: string[] };
//   allow = [hubRoot, c.scenes, c.themes]
//   deny  = [...VITE_DEFAULT_DENY, `${c.decks}/**`, `${c.media}/**`, `${c.library}/**`]
// vite/scenes/collect.ts
export type SceneRoot = { dir: string; origin: 'builtin' | 'content' };
export type SceneFolder = { id: string; origin: SceneRoot['origin']; dir: string; def: string; component: string; preview: string | null };
export type SceneScan = { scenes: SceneFolder[]; skipped: { path: string; reason: 'incomplete' | 'invalid-name' }[] };
export class DuplicateSceneError extends Error { readonly id: string; readonly paths: [string, string] }
export function collectScenes(roots: SceneRoot[]): SceneScan;   // 동기. 없는 뿌리는 빈 것. id 순으로 정렬. 경로는 realpath
// vite/scenes/plugin.ts
export class SceneImportError extends Error {}
export function scenesPlugin(o: { roots: SceneRoot[]; hubRoot: string }): import('vite').Plugin;
```

```ts
// src/types/virtual-scenes.d.ts
declare module 'virtual:scenes' {
  import type { Component } from 'svelte';
  import type { SceneDef, SceneComponentProps } from '#lib/scene-kit/types';
  export type SceneEntry = {
    id: string; origin: 'builtin' | 'content';
    def: () => Promise<SceneDef>;
    component: () => Promise<Component<SceneComponentProps>>;
    preview: () => Promise<Record<string, unknown> | null>;
  };
  export const scenes: readonly SceneEntry[];
}
```

플러그인의 import 해석 규칙(7.2절):
- `@presentation-hub/scene-kit` → `SCENE_KIT_ENTRY`
- 내용 뿌리 안의 장면이 부르는 맨 이름 import → 허브 뿌리를 importer로 삼아 다시 푼다(`this.resolve(id, join(hubRoot, 'package.json'))`)
- 장면이 부르는 상대 경로 → 푼 경로의 realpath가 그 장면이 있는 장면 뿌리 밖이면 `SceneImportError`(메시지에 장면 id와 경로)
- 개발 서버에서는 두 뿌리를 감시한다. 장면 폴더나 `scene.ts`·`Scene.svelte` 가 생기거나 지워지면 `virtual:scenes` 를 무효로 하고 다시 불러오게 한다. 장면 파일의 내용이 바뀌면 보통의 HMR에 맡긴다. 실행 중에 겹친 id가 생기면 로거로 오류를 알리고 먼저 있던 장면을 유지한다

- [ ] **Step 1: 실패하는 단위 시험을 쓴다**

```ts
// tests/unit/collect-scenes.test.ts — 임시 폴더에 뿌리 둘을 만든다
it('lists complete scene folders from both roots, sorted by id');
it('skips a folder with only scene.ts as incomplete, and lists it once Scene.svelte appears');
it('ignores .DS_Store, .tmp-x and _drafts without reporting them');
it.each(['Card', 'my card', '카드', 'a--b--c'])('reports %s as invalid-name', …);
it('accepts variant folder panning-board--wide');
it('throws DuplicateSceneError naming both paths when an id is in both roots', () => {
  expect(() => collectScenes(roots)).toThrow(DuplicateSceneError);
  // err.id === 'card', err.paths 에 두 실제 경로
});
it('treats a missing root as empty');

// tests/unit/content-paths.test.ts
it('defaults to <hub>/examples/content');
it('resolves a relative path against cwd and strips a trailing slash');
it('returns the realpath when given a symlink (macOS /var → /private/var)');
it('throws ContentPathError naming the path when it does not exist');

// tests/unit/fs-boundary.test.ts
it('allows exactly the hub root, content scenes and content themes');
it('keeps every Vite default deny entry', async () => {
  const { server } = await resolveConfig({ configFile: false, logLevel: 'silent' }, 'serve');
  expect(VITE_DEFAULT_DENY).toEqual(server.fs.deny);      // Vite를 올려 기본값이 바뀌면 여기서 걸린다
  for (const d of server.fs.deny) expect(fsBoundary(hub, c).deny).toContain(d);
});
it('adds decks, media and library of the content folder');
```

```ts
// tests/integration/scene-resolve.test.ts — 리포 밖 임시 내용 폴더에 장면을 쓰고 vite.build 로 묶는다
it('resolves @presentation-hub/scene-kit and a bare import (valibot) from an external scene');
it('stops the build with SceneImportError when a relative import leaves the scene root', async () => {
  // 장면이 '../../outside.ts' 를 import → rejects.toThrow(/outside.*scene root|SceneImportError/)
});
it('stops the build when the escape goes through a symlink inside the scene root');
```

- [ ] **Step 2: 실패를 본다** — Run: `pnpm test:unit && pnpm test:integration` / Expected: 새 시험 FAIL

- [ ] **Step 3: `paths.ts` · `content.ts` · `fs-boundary.ts` · `collect.ts` · `plugin.ts` 를 짓고 `vite.config.ts` 에 잇는다**

```ts
// vite.config.ts 의 골자
const content = resolveContentPaths(process.env.PRESENTATION_CONTENT, HUB_ROOT);
const roots = sceneRoots(HUB_ROOT, content);
export default defineConfig({
  plugins: [scenesPlugin({ roots, hubRoot: HUB_ROOT }), sveltekit({ adapter: adapter(), alias: { '@presentation-hub/scene-kit': 'src/lib/scene-kit/index.ts' }, compilerOptions: { runes: … } })],
  server: { fs: fsBoundary(HUB_ROOT, content) },
});
```

`title` 과 `sample-card` 장면은 `text` 칸 하나를 그리는 최소판이다. 2단계가 `title` 을 채운다. `tests/fixtures/content` 의 `sample-card` 는 `@presentation-hub/scene-kit` 과 맨 이름 패키지 `valibot` 을 둘 다 import한다(제목을 `v.parse(v.string(), …)` 로 읽는다). 그래서 작업 5의 e2e가 개발 서버 경로에서도 두 import 규칙을 확인한다.

- [ ] **Step 4: 통과를 본다** — Run: `pnpm test:unit && pnpm test:integration && pnpm check && pnpm lint` / Expected: PASS, 오류 0

- [ ] **Step 5: 커밋한다**

```bash
git add vite src/types src/scenes examples tests vite.config.ts
git commit -m "feat: 장면 목록 플러그인과 내용 경로·파일 경계를 둔다"
```

---

### Task 5: `/scenes/` 페이지와 바깥 장면 따라가기

**Files:**
- Create: `src/lib/engine/SceneView.svelte`, `src/routes/scenes/+page.svelte`, `tests/e2e/scene-list.spec.ts`, `tests/integration/fs-boundary-server.test.ts`
- Modify: `tests/helpers/content.ts`

**Interfaces:**
- Consumes: `virtual:scenes`(작업 4), `SceneComponentProps`·`provideMedia`(작업 3), `startHub`(작업 1)
- Produces:
  - `SceneView.svelte` 의 props: `{ entry: SceneEntry; props: Record<string, unknown>; progress: number; time: number; seed: number; mode: Mode; canvas: Canvas; width: number; move?: number; onready?: (move: number) => void; onfail?: (move: number, reason: string) => void }`. 논리 캔버스를 `transform: scale(width / 1280)` 로 줄인다. `<svelte:boundary>` 로 그 장면의 오류만 가두고 `장면을 그리지 못했습니다: <id>` 를 보인다. 2단계의 무대가 이것을 쓴다.
  - `/scenes/`: 장면마다 `data-scene-id`, `data-origin` 을 단 칸에 미리보기 내용으로 진행도 0을 그린다. 매체 해석기는 `ref => '/media/' + 해시` 다.
  - `copyFixtureContent(o?: { parent?: string }): Promise<{ dir: string; cleanup(): Promise<void> }>` — `tests/fixtures/content` 를 `parent`(기본은 `os.tmpdir()`) 아래 새 폴더로 복사한다. 환경 변수 `HUB_TEST_CONTENT_PARENT` 가 있으면 그 값을 `parent` 로 쓴다(작업 10).

- [ ] **Step 1: 실패하는 e2e와 통합 시험을 쓴다**

```ts
// tests/e2e/scene-list.spec.ts — 테스트마다 copyFixtureContent() 와 startHub({ content })
test('default content lists builtin title and example sample-card', …);     // content 없이 startHub()
test('follows add, edit, rename and delete without restarting the server', async ({ page }) => {
  // 더하기: scenes/added-card/{scene.ts,Scene.svelte} 문구 '추가됨' → 10초 안에 [data-scene-id="added-card"] 와 '추가됨'
  // 고치기: 문구를 '고침' 으로 → '고침' 이 보이고, 앞서 심은 window.__loadMarker 가 그대로다(전체 새로고침 없음)
  // 이름 바꾸기: added-card → renamed-card(scene.ts 의 id도) → 앞 것은 사라지고 새 것이 보인다
  // 지우기: renamed-card 폴더 삭제 → 사라진다
});
test('lists a folder only after both scene.ts and Scene.svelte exist', …);
test('a broken Scene.svelte keeps the server up and other scenes visible, and recovers when fixed', …);
test('a duplicate id added at runtime keeps the hub up and keeps the earlier scene', …);
test('works when PRESENTATION_CONTENT is a symlink to the content folder', …);
```

```ts
// tests/integration/fs-boundary-server.test.ts
// contents: { label, given, real }[] 셋 — 기본 예제, 리포 밖 복사본, 그 복사본을 가리키는 심볼릭 링크.
// given 을 PRESENTATION_CONTENT 로 넘기고, real 은 그 realpath 다.
it.each(contents)('blocks direct reads of decks, media and library (%s)', async (c) => {
  for (const p of ['decks/demo/deck.json', 'media/manifest.jsonl', 'library/items/.gitkeep'])
    expect((await fetch(`${hub.url}/@fs${join(c.real, p)}`)).status).toBe(403);
});
it('blocks the root-relative path of the default example deck', async () => {
  expect((await fetch(`${hub.url}/examples/content/decks/demo/deck.json`)).status).toBe(403);
});
it.each(contents)('serves scene files (%s)', …);                  // scenes/sample-card/scene.ts → 200
it('does not open the parent folder of an external content checkout', …);
  // 내용 폴더와 같은 부모에 둔 sibling.txt 를 /@fs 로 읽으면 403
it('effective fs.allow has nothing outside the hub root, content scenes and content themes', …);
  // server.config.server.fs.allow 의 모든 항목이 hubRoot 아래이거나 c.scenes·c.themes
```

- [ ] **Step 2: 실패를 본다** — Run: `pnpm test:integration -- fs-boundary-server && pnpm test:e2e scene-list` / Expected: FAIL

- [ ] **Step 3: `SceneView.svelte` 와 `/scenes/` 를 짓고, 플러그인의 감시가 시험을 통과할 때까지 고친다**

- [ ] **Step 4: 통과를 본다** — Run: `pnpm test:integration && pnpm test:e2e` / Expected: Chrome·WebKit 모두 PASS

- [ ] **Step 5: 커밋한다**

```bash
git add src/lib/engine/SceneView.svelte src/routes/scenes tests
git commit -m "feat: /scenes/ 페이지가 바깥 장면 폴더의 변경을 다시 띄우지 않고 따라간다"
```

---

### Task 6: 굽기 최소판

**Files:**
- Create: `scripts/bake/build.ts`, `scripts/bake/assemble.ts`, `scripts/bake/media-plan.ts`, `src/lib/server/media/manifest.ts`, `src/lib/engine/baked-media.ts`
- Create: `tests/fixtures/probe-shell/main.ts`(이 작업에서는 데이터와 장면을 화면에 그대로 보이는 최소 셸)
- Test: `tests/unit/manifest.test.ts`, `tests/unit/media-plan.test.ts`, `tests/unit/baked-media.test.ts`, `tests/integration/bake.test.ts`

**Interfaces:**
- Consumes: `collectScenes`, `scenesPlugin`, `ContentPaths`(작업 4), `MediaRef`(작업 3)
- Produces:

```ts
// src/lib/server/media/manifest.ts
export type MediaRecord = { sha256: string; size: number; type: string; name: string; at: string; of?: string; role?: 'play' | 'poster' | 'webp' | 'avif' };
export class ManifestError extends Error { readonly line: number }
export function parseManifest(text: string): MediaRecord[];            // 빈 줄은 건너뛴다. 잘못된 줄은 줄 번호와 함께 ManifestError
export function objectPath(mediaDir: string, r: MediaRecord): string;  // <mediaDir>/objects/<sha 앞 두 자>/<sha>.<확장자>

// scripts/bake/media-plan.ts
export type BakeMode = 'inline' | 'folder';
export type MediaPlanEntry = { sha256: string; type: string; file: string; place: 'embed' | 'file' };
export class BakeMediaError extends Error { readonly missing: string[] }
export function planMedia(i: { refs: { ref: MediaRef; pixels: boolean }[]; manifest: MediaRecord[]; mediaDir: string; mode: BakeMode }): MediaPlanEntry[];
//   inline: 모두 embed. folder: pixels:true 만 embed, 나머지는 file. 목록에 없는 해시는 BakeMediaError. 같은 해시는 한 번만.

// scripts/bake/build.ts
export type BakeOptions = {
  hubRoot: string; content: ContentPaths;
  shell: string;                         // 진입 모듈의 경로. 1단계는 탐침 셸, 4단계부터 발표 앱
  sceneIds: string[];                    // 넣을 장면. collectScenes 의 결과에서만 찾는다
  data: unknown;                         // 셸에 넘기는 JSON
  mediaRefs: { ref: MediaRef; pixels: boolean }[];
  mode: BakeMode;
  videoAs: 'data-url' | 'blob-url';      // inline 일 때 영상의 주소 꼴
  outDir: string;                        // 리포 밖이어야 한다
};
export type BakeOutput = { dir: string; index: string; mediaFiles: string[]; bytes: number };
export class BakeInlineError extends Error { readonly leftovers: string[] }
export class BakeOutDirError extends Error {}
export class UnknownSceneError extends Error {}
export function bake(o: BakeOptions): Promise<BakeOutput>;

// src/lib/engine/baked-media.ts
export type BakedMediaTable = Record<string, { type: string; b64?: string; url?: string }>;
export function readBakedPayload(doc: Document): { data: unknown; media: BakedMediaTable };   // #ph-data, #ph-media
export function createBakedMediaResolver(t: BakedMediaTable, o: { videoAs: 'data-url' | 'blob-url' }): (ref: MediaRef) => string;
//   url 이 있으면 그대로. b64 면 그림은 data URL, 영상은 videoAs 에 따라 data URL 또는 Blob으로 만든 blob URL(해시마다 한 번)
```

굽기의 차례:
1. `outDir` 이 허브 뿌리나 내용 뿌리 안이면 `BakeOutDirError`.
2. `vite.build({ configFile: false, root: <리포 밖 작업 폴더>, plugins: [svelte(), scenesPlugin(…), bakeScenes(sceneIds), assembleHtml(…)], build: { rolldownOptions: { input: 'virtual:bake-main', output: { codeSplitting: false } }, cssCodeSplit: false, write: true, outDir } })`.
   - `virtual:bake-scenes`: `collectScenes(sceneRoots(hubRoot, content))` 의 결과에서 `sceneIds` 만 정적 import한다. 내보내는 꼴은 `virtual:scenes` 와 같은 `scenes: readonly SceneEntry[]` 이고, 함수들은 이미 불러온 모듈을 바로 돌려준다. 그래서 `SceneView` 가 개발 서버와 구운 파일에서 같은 꼴을 받는다. 목록에 없는 id는 `UnknownSceneError`.
   - `virtual:bake-main`: `shell` 을 import한다.
3. `assembleHtml` 이 `generateBundle` 에서 진입 청크 하나와 CSS 자산 하나 이하를 찾는다. 그 밖의 청크, `.js`·`.mjs`·`.css` 자산, 워커 산출물이 있으면 `BakeInlineError(leftovers)`. `index.html` 을 조립한다: `<meta charset>`, `<title>`, `<style>`(CSS), `<script type="application/json" id="ph-data">`, `<script type="application/json" id="ph-media">`, `<script type="module">`(JS). JSON의 `<` 는 `<` 로, JS의 `</script` 는 `<\/script` 로 가린다. 나머지 산출물은 묶음에서 지운다.
4. `folder` 면 `place: 'file'` 인 매체를 `outDir/media/<sha256>.<확장자>` 로 복사하고 표에 상대 주소를 적는다.

- [ ] **Step 1: 실패하는 단위 시험을 쓴다**

```ts
it('parseManifest reads records and reports the bad line number', …);   // 3번째 줄이 깨지면 err.line === 3
it('planMedia embeds everything in inline mode', …);
it('planMedia keeps pixels:true media embedded in folder mode and files the rest', …);
it('planMedia throws BakeMediaError listing unknown hashes', …);
it('createBakedMediaResolver returns data URLs for images and one blob URL per video hash when videoAs is blob-url', …);
```

- [ ] **Step 2: 실패하는 통합 시험을 쓴다** — `tests/fixtures/content` 를 리포 밖에 복사해 쓴다

```ts
// readJsonScript(html, id): 이 시험 파일 안의 도우미. <script type="application/json" id=…> 의 내용을 JSON.parse 한다
it('inline: writes only index.html with no external script, stylesheet or modulepreload', async () => {
  const out = await bake({ …, mode: 'inline', data: { title: '</script><script>alert(1)</script>' } });
  expect(await readdir(out.dir)).toEqual(['index.html']);
  expect(html).not.toMatch(/<script[^>]+\bsrc=/);
  expect(html).not.toMatch(/<link[^>]+rel="(stylesheet|modulepreload)"/);
  expect(html).not.toMatch(/import\((['"`])\.\.?\//);
  expect(readJsonScript(html, 'ph-data')).toEqual({ title: '</script><script>alert(1)</script>' });
});
it('folder: copies the video next to index.html and keeps the pixels:true image embedded', …);
it('bundles only the listed scenes', …);         // sample-card 를 빼면 HTML에 'SAMPLE-CARD-MARKER' 가 없다
it('finds a scene in an external content checkout', …);
it('fails with BakeInlineError when a worker would be emitted', …);   // new Worker(new URL('./w.ts', import.meta.url))
it('rejects an outDir inside the repo with BakeOutDirError', …);
it('rejects an unknown scene id with UnknownSceneError', …);
it('fails with BakeMediaError when a media file is missing on disk', …);
```

- [ ] **Step 3: 실패를 본다** — Run: `pnpm test:unit && pnpm test:integration -- bake` / Expected: FAIL

- [ ] **Step 4: 굽기를 짓는다**

- [ ] **Step 5: 통과를 본다** — Run: `pnpm test:unit && pnpm test:integration && pnpm check && pnpm lint` / Expected: PASS

- [ ] **Step 6: 커밋한다**

```bash
git add scripts/bake src/lib/server/media src/lib/engine/baked-media.ts tests
git commit -m "feat: 한 파일로 굽는 최소 빌드 경로(inline·folder)를 둔다"
```

---

### Task 7: 발표자 연결의 약속과 `file://` 운반

**Files:**
- Create: `src/lib/engine/presenter-link/{hash,token,protocol,gate,opener,keys}.ts`
- Test: `tests/unit/presenter-link/{hash,gate,protocol,opener,keys}.test.ts`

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
export function randomToken(bytes?: number): string;                     // 기본 16바이트, 16진수
// protocol.ts
export type PresenterState = { restart: string; rev: number; at: number; time: number; elapsedMs: number; total: number };
export type Command = { win: string; seq: number; restart: string } &
  ({ kind: 'next' } | { kind: 'prev' } | { kind: 'goto'; at: number } | { kind: 'resetClock' });
export type LinkMessage = { t: 'hello' } | { t: 'ack' } | { t: 'state'; state: PresenterState } | { t: 'cmd'; cmd: Command };
export type OpenerOffer = { ph: 'presenter-link'; v: 1; token: string };   // event.ports[0] 와 함께 온다
export function isOpenerOffer(data: unknown, token: string): data is OpenerOffer;
export function isLinkMessage(data: unknown): data is LinkMessage;
// gate.ts — 발표 화면이 명령을 거른다
export function createCommandGate(): { accept(cmd: Command, restart: string): boolean };
//   같은 (win, seq)는 한 번만. restart 가 지금과 다르면 받지 않는다
// opener.ts
export type Link = { send(m: LinkMessage): void; close(): void; readonly open: boolean };
export function acceptPresenter(win: Window, token: string,
  on: { link(l: Link): void; message(m: LinkMessage): void }): () => void;     // 발표 화면 쪽
export function connectToOpener(win: Window, token: string,
  on: { open(l: Link): void; message(m: LinkMessage): void; lost(): void },
  o?: { quietMs?: number }): () => void;                                         // 발표자 보기 쪽
// keys.ts
export type KeyCommand = 'next' | 'prev' | 'first' | 'last' | 'presenter';
export function commandForKey(e: { key: string; code: string }): KeyCommand | null;
```

약속(9.1절):
- 발표자 보기가 `MessageChannel` 을 만들어 `win.opener.postMessage({ ph: 'presenter-link', v: 1, token }, '*', [port2])` 로 보낸다.
- 발표 화면은 `isOpenerOffer` 가 맞을 때만 포트를 받고 `ack` 를 돌려준다. `event.source` 는 대조하지 않는다. 새 제안이 오면 앞 연결을 닫고 바꾼다. 양쪽이 `ack` 를 주고받은 뒤에만 상태와 명령이 오간다.
- 발표자 보기는 연결된 뒤 `quietMs`(기본 1500) 동안 상태를 못 받으면 연결을 버리고 새 채널로 다시 제안한다. 끊긴 동안 누른 명령은 보내지 않고 버린다.
- `commandForKey` 는 `code` 를 먼저 본다: `ArrowRight`·`ArrowDown`·`Space`·`PageDown` → next, `ArrowLeft`·`ArrowUp`·`PageUp` → prev, `Home` → first, `End` → last, `KeyP` → presenter.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
it('round-trips present and presenter hashes', …);
it('parses a missing or non-numeric at as null', …);
it('randomToken returns 32 hex chars without crypto.randomUUID', …);   // randomUUID 를 지운 채로 돈다
it('gate accepts a command once per (win, seq)', …);
it('gate rejects a command carrying an old restart', …);
it('isOpenerOffer rejects a wrong token, a wrong version and extra shapes', …);
it('handshake: presenter offer → ack → state and cmd flow', …);        // 가짜 창 둘(EventTarget + postMessage), 진짜 MessageChannel
it('ignores an offer with the wrong token', …);
it('replaces the old link when a new offer arrives', …);
it('re-offers on a new channel after quietMs without state, and drops commands pressed while lost', …);   // 가짜 시계
it.each([
  [{ key: 'ㅔ', code: 'KeyP' }, 'presenter'], [{ key: 'p', code: 'KeyP' }, 'presenter'],
  [{ key: ' ', code: 'Space' }, 'next'], [{ key: 'PageUp', code: 'PageUp' }, 'prev'], [{ key: 'x', code: 'KeyX' }, null],
])('commandForKey(%o) is %s', …);
```

- [ ] **Step 2: 실패를 본다** — Run: `pnpm test:unit -- presenter-link` / Expected: FAIL

- [ ] **Step 3: 모듈을 짓는다**

- [ ] **Step 4: 통과를 본다** — Run: `pnpm test:unit -- presenter-link && pnpm check && pnpm lint` / Expected: PASS

- [ ] **Step 5: 커밋한다**

```bash
git add src/lib/engine/presenter-link tests/unit/presenter-link
git commit -m "feat: 발표자 연결의 메시지 약속과 file:// 운반을 둔다"
```

---

### Task 8: 오프라인 발표 최소판

**Files:**
- Create: `scripts/fixtures/make-probe-media.sh`, `tests/fixtures/content/media/manifest.jsonl`, `tests/fixtures/content/media/objects/…`(영상 하나, 그림 하나)
- Create: `tests/fixtures/content/scenes/probe-media/{scene.ts,Scene.svelte}`
- Modify: `tests/fixtures/probe-shell/main.ts`; Create: `tests/fixtures/probe-shell/{ProbeApp.svelte,PresenterApp.svelte,probe-data.ts}`
- Create: `tests/helpers/color.ts`, `tests/e2e/offline.spec.ts`
- Modify: `playwright.config.ts`(오프라인 굽기를 한 번만 하는 `globalSetup`)

**Interfaces:**
- Consumes: `bake`, `createBakedMediaResolver`, `readBakedPayload`(작업 6), presenter-link 전부(작업 7), `SceneView`(작업 5)
- Produces:
  - 탐침 매체: 영상은 320×180, 24fps, 3초, H.264 main, `yuv420p`, `-g 6`, `+faststart`, 소리 없음이다. 0–1초는 `0xff0000`, 1–2초는 `0x00ff00`, 2–3초는 `0x0000ff` 다. 그림은 64×64 PNG이고 왼쪽 반은 `0xff00ff`, 오른쪽 반은 `0x00ffff` 다. 둘 다 직접 만든 것이라 출처를 목록의 `name` 에 적는다.
  - 탐침 정지 자리: `[{ time: 0.5 }, { time: 1.5 }, { time: 2.5 }]`, 진행도는 `at / 2`
  - `window.__probe.state(): { at: number; ready: boolean; link: 'none' | 'connecting' | 'open'; restart: string }`, `window.__probe.dropLink(): void`(시험용으로 연결을 끊는다)
  - `window.__presenter.state(): { link: 'connecting' | 'open'; at: number | null; restart: string | null }`
  - `classify(rgb: [number, number, number]): 'red' | 'green' | 'blue' | 'magenta' | 'cyan' | 'other'` — `tests/helpers/color.ts`. 150 이상을 켜짐, 100 이하를 꺼짐으로 본다

탐침 장면(`probe-media`):
- `props: { clip: media({ label: '영상' }), texture: media({ label: '텍스처', pixels: true }) }`
- 왼쪽 640×360에 `<video muted playsinline preload="auto">`. `time` 이 바뀌면 `loadeddata` 를 기다린 뒤 `currentTime = time` 으로 탐색하고 `seeked`, 그다음 `requestVideoFrameCallback` 을 기다린다. 이 함수가 없으면 `requestAnimationFrame` 두 번을 기다린다.
- 오른쪽 640×360은 WebGL2 캔버스. 그림을 `img.decode()` 한 뒤 텍스처로 올리고 사각형 하나를 한 번 그린다. 내려갈 때 `WEBGL_lose_context` 로 컨텍스트를 놓는다.
- 그 이동의 영상과 WebGL이 모두 끝나면 `ready(move)`, 어느 하나가 실패하면 `fail(move, 까닭)`.

탐침 셸:
- 해시가 `presenter` 면 `PresenterApp`, 아니면 `ProbeApp`. 토큰이 없으면 `randomToken()` 으로 만들고, 자리가 바뀔 때마다 `history.replaceState` 로 `presentHash` 를 쓴다.
- `ProbeApp` 은 `window` 의 `keydown` 을 `commandForKey` 로 바꾼다. `presenter` 면 `window.open(<문서 주소> + presenterHash(token), 'ph-presenter-' + token)` 을 부르고, `null` 이 오면 '발표자 보기 열기' 버튼을 보인다. 명령을 처리할 때마다 `createCommandGate` 로 거르고 상태 전체를 보낸다.
- `PresenterApp` 은 `지금 {at + 1} / {total}`, '이전'·'다음' 버튼, `data-link` 를 보인다.

- [ ] **Step 1: 탐침 매체를 만들고 목록에 적는다**

Run: `sh scripts/fixtures/make-probe-media.sh tests/fixtures/content/media`
Expected: 두 파일이 `objects/<앞 두 자>/<sha256>.<확장자>` 에 생기고, 목록 두 줄이 찍힌다. 그 줄을 `manifest.jsonl` 에 붙인다. 영상은 100KB 이하다.

- [ ] **Step 2: 실패하는 단위 시험과 e2e를 쓴다**

```ts
// tests/unit/color.test.ts
it.each([[[250, 10, 10], 'red'], [[20, 240, 30], 'green'], [[255, 0, 255], 'magenta'], [[120, 120, 120], 'other']])(…);

// tests/e2e/offline.spec.ts — globalSetup 이 리포 밖에 inline-data, inline-blob, folder 세 벌을 굽는다
for (const v of ['inline-data', 'inline-blob', 'folder'] as const) {
  test(`${v}: offline keys, video seek and texture`, async ({ page, context }) => {
    await context.setOffline(true);
    const urls: string[] = []; page.on('request', (r) => urls.push(r.url()));
    await page.goto(fileUrl(v));
    await expect.poll(() => page.evaluate(() => window.__probe.state().ready)).toBe(true);
    expect(await videoColor(page)).toBe('red');
    for (const [key, color] of [['ArrowRight', 'green'], ['ArrowRight', 'blue'], ['ArrowLeft', 'green'], ['Home', 'red'], ['End', 'blue']] as const) {
      await page.keyboard.press(key);
      await expect.poll(() => readyAndColor(page)).toBe(color);
    }
    expect(await textureColors(page)).toEqual({ left: 'magenta', right: 'cyan' });
    expect(urls.filter((u) => !allowed(v, u))).toEqual([]);
    // 받는 주소: data:, blob:, 문서 자신. folder 는 media/<sha>.mp4 도
  });
}
test('presenter opens on KeyP, links over the opener port, and survives reloads', async ({ page }) => {
  const [presenter] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
  // presenter 의 data-link 가 open, '지금 1 / 3'
  // presenter '다음' → 발표 화면 at === 1, presenter '지금 2 / 3'
  // 발표 화면 ArrowRight → presenter '지금 3 / 3'
  // 다시 'p' → 1초 안에 새 창 없음, context.pages().length === 2
  // presenter.reload() → open, '지금 3 / 3'
  // page.reload() → at === 2(해시), 5초 안에 presenter 가 다시 open, presenter '이전' → at === 1
  // __probe.dropLink() 뒤 presenter '다음' → 다시 이어진 뒤에도 at === 1
});
test('a blocked popup shows the open button, which opens and links', async ({ page }) => {
  // addInitScript: 첫 window.open 만 null 을 돌려준다
});
```

`videoColor`·`textureColors` 는 `page.screenshot()` 의 PNG에서 요소 사각형의 가운데(텍스처는 왼쪽 4분의 1과 오른쪽 4분의 1 지점)를 읽어 `classify` 한다.

- [ ] **Step 3: 실패를 본다** — Run: `pnpm test:unit -- color && pnpm test:e2e offline` / Expected: FAIL

- [ ] **Step 4: 탐침 장면과 셸을 짓는다**

- [ ] **Step 5: 두 엔진에서 통과를 본다**

Run: `pnpm test:e2e offline --project=chrome && pnpm test:e2e offline --project=webkit`
Expected: 모두 PASS. `inline-data` 와 `inline-blob` 가운데 한쪽만 통과하면 통과한 쪽을 `videoAs` 의 기본으로 정한다. 둘 다 통과하면 `blob-url` 을 기본으로 한다. 큰 영상을 수 MB짜리 문자열 주소로 미디어 요소에 넘기지 않아도 되기 때문이다. 실제 Safari 결과(작업 9)가 이 선택을 뒤집을 수 있다. 진 쪽 굽기는 시험에서 지우지 않는다.

- [ ] **Step 6: 커밋한다**

```bash
git add scripts/fixtures tests playwright.config.ts
git commit -m "test: 구운 최소판을 오프라인 file:// 로 열어 넘김·영상·텍스처·발표자 연결을 본다"
```

---

### Task 9: 실제 Safari 확인

**Files:**
- Create: `tests/safari/webdriver.ts`, `tests/safari/offline.safari.test.ts`, `docs/checks/safari-manual.md`
- Modify: `vitest.config.ts`(프로젝트 `safari`: `tests/safari/**`, `testTimeout: 300_000`), `package.json`(`"test:safari": "vitest run --project safari"`), `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: 작업 8의 굽기 세 벌과 `window.__probe`·`window.__presenter`, `classify`
- Produces: `class WebDriver { static start(port?: number): Promise<WebDriver>; navigate(url: string): Promise<void>; execute<T>(fn: string, ...args: unknown[]): Promise<T>; keys(...codes: string[]): Promise<void>; click(selector: string): Promise<void>; screenshot(): Promise<Buffer>; handles(): Promise<string[]>; switchTo(handle: string): Promise<void>; refresh(): Promise<void>; quit(): Promise<void> }` — `safaridriver --port` 을 띄우고 W3C WebDriver HTTP만 쓴다. 의존성을 더하지 않는다(PNG 읽기는 작업 8의 도구를 쓴다).

- [ ] **Step 1: 이 기기에서 Safari 자동화를 켠다**

Run: `safaridriver --enable` (거절되면 `sudo safaridriver --enable`)
Expected: 오류 없이 끝난다. 암호가 필요하면 소유자에게 받는다.

- [ ] **Step 2: 시험을 쓴다** — 작업 8의 두 e2e를 WebDriver로 옮긴다. 네트워크를 끌 수 없으므로 `performance.getEntriesByType('resource')` 에 `http:`·`https:` 항목이 없는지 본다. 키는 Actions API로 보낸다. 팝업이 막히면 '발표자 보기 열기' 버튼을 누른다. 그것도 실제 사용 경로다.

- [ ] **Step 3: 돌린다**

Run: `pnpm test:safari`
Expected: PASS. 결과를 셋 가운데 하나로 적는다.
- (가) 모두 통과.
- (나) Safari가 WebDriver로 `file://` 을 열지 않는다. 오류 문구를 적는다. 같은 시험을 `127.0.0.1` 의 정적 서버로 돌려 나머지를 확인하고, `file://` 로만 볼 수 있는 항목은 점검표로 옮긴다.
- (다) 특정 항목이 실패한다. 18절대로 그 부분의 설계부터 다시 정한다. 2단계로 넘어가지 않고 소유자에게 알린다.

- [ ] **Step 4: 점검표를 쓴다** — `docs/checks/safari-manual.md`: Wi-Fi를 끈 채 구운 파일 열기, 클리커로 1에서 끝까지 갔다가 돌아오기, 전체화면, 발표자 창 열기와 두 창 다시 불러오기. 줄마다 확인한 날짜와 Safari 판을 적는 칸을 둔다. 자동화가 (나)였다면 그 항목을 더한다.

- [ ] **Step 5: GitHub의 macOS 호스트 러너에서 돌려 본다**

`ci.yml` 에 잡 `safari`(`macos-latest`)를 더한다: `sudo safaridriver --enable`, 굽기, `pnpm test:safari`. PR에서 돌려 본다.
Expected: 통과하면 잡을 남긴다. 러너에서 안 되면 잡을 지우고, 발표하는 기기에서 `pnpm test:safari` 를 돌리는 것을 `AGENTS.md` 의 병합 전 검사에 적는다(작업 11). 어느 쪽인지 로드맵의 진행 기록에 적는다.

- [ ] **Step 6: 커밋한다**

```bash
git add tests/safari docs/checks vitest.config.ts package.json .github/workflows/ci.yml
git commit -m "test: 실제 Safari에서 구운 최소판을 safaridriver로 확인한다"
```

---

### Task 10: 비공개 내용 리포와 실제 바깥 체크아웃 확인

**Files:** 이 리포에서는 바꾸지 않는다. 결과는 작업 11이 적는다.

- [ ] **Step 1: bet-lab 조직에 비공개 내용 리포를 만든다**

이름은 이때 정해 소유자에게 알리고, 이 리포에는 적지 않는다. 뼈대는 7.2절이다.

```
decks/  scenes/  themes/  library/items/  media/manifest.jsonl
.gitignore   // media/objects/
README.md    // 이 허브의 비공개 내용 리포라는 것과 허브 리포의 주소
```

Run: `gh repo view <조직>/<이름> --json visibility -q .visibility`
Expected: `PRIVATE`

- [ ] **Step 2: 허브를 띄울 기기에 라이브 체크아웃으로 받는다** — 이 리포 밖, 허브 체크아웃과 같은 부모 폴더 아래에 둔다. 서비스가 `PRESENTATION_CONTENT` 로 받는 것은 2단계의 운영 작업이 한다.

- [ ] **Step 3: 라이브 체크아웃이 아닌 워크트리에서 확인한다**

Run: `git -C <라이브 체크아웃> worktree add --detach <같은 부모 폴더>/<임시 이름>` 다음에 `HUB_TEST_CONTENT_PARENT=<같은 부모 폴더> pnpm test:integration -- fs-boundary-server scene-resolve bake && HUB_TEST_CONTENT_PARENT=<같은 부모 폴더> pnpm test:e2e scene-list offline`
Expected: 모두 PASS. 시험이 만든 복사본은 시험 끝에 지워진다. 같은 부모 폴더에서도 부모 폴더가 열리지 않는 것을 이것으로 본다.

- [ ] **Step 4: 워크트리를 지운다** — Run: `git -C <라이브 체크아웃> worktree remove <같은 부모 폴더>/<임시 이름>` / Expected: 라이브 체크아웃은 그대로다(`git status` 깨끗함).

---

### Task 11: 에이전트 문서와 1단계 결과 기록

**Files:**
- Create: `AGENTS.md`, `CLAUDE.md`(`@AGENTS.md` 한 줄)
- Modify: `README.md`(현재 상태), `docs/superpowers/plans/2026-12-11-presentation-hub-roadmap.md`(진행 기록), 결과가 설계를 바꿨으면 `docs/superpowers/specs/2026-12-11-presentation-hub-design.md` 의 해당 절

- [ ] **Step 1: `AGENTS.md` 를 쓴다** — 1단계에 실제로 있는 것만 적는다. 뒤 단계의 절은 그 단계가 더한다(로드맵의 단계별 문서 표).
  - 이 리포가 무엇이고, 공개 리포라 넣지 않는 것
  - SvelteKit 3의 방식(`#lib`, `$app/state`, `vite.config.ts`). 옛 SvelteKit 2 예제를 옮기지 않는다
  - 장면 폴더 계약: 폴더 이름이 id, `scene.ts` + `Scene.svelte`, 변형 폴더 `<원본>--<이름>` 과 `variantOf`, import 경계, `fetch`·`Math.random`·넘김 키·`vw` 류 금지, 매체는 `useMedia()` 와 `pixels: true`, 준비됨은 `ready(move)`
  - 검사 명령과 병합 전에 돌릴 것(작업 9의 결과에 따라 `pnpm test:safari` 포함 여부)
  - 화면 규칙 세 가지(Global Constraints)
- [ ] **Step 2: `README.md` 의 현재 상태를 고친다** — 골격과 두 확인이 끝났다는 것, 검사 명령.
- [ ] **Step 3: 로드맵의 진행 기록에 1단계 결과를 적는다** — 두 확인의 결과, `videoAs` 기본값과 그 까닭, Safari 자동화가 (가)·(나)·(다) 가운데 무엇이었는지, macOS 러너에서 Safari 잡이 도는지, 설계를 바꾼 곳.
- [ ] **Step 4: 전체 검사를 돌린다**

Run: `pnpm check && pnpm lint && pnpm test:unit && pnpm test:integration && pnpm test:e2e && pnpm build && pnpm test:safari`
Expected: 모두 PASS. CI의 모든 잡이 초록이다.

- [ ] **Step 5: 커밋한다**

```bash
git add AGENTS.md CLAUDE.md README.md docs
git commit -m "docs: 에이전트 문서를 두고 1단계 결과를 적는다"
```

---

## 1단계를 마치는 기준

- CI의 `check`, `e2e-chrome`, `e2e-webkit` 이 초록이다. `safari` 잡은 남겼다면 초록이고, 지웠다면 그 까닭과 대신 도는 자리가 진행 기록에 있다.
- 장면 목록과 파일 경계: 작업 4·5의 시험이 기본 예제 폴더, 리포 밖 복사본, 심볼릭 링크, 실제 내용 리포의 워크트리(작업 10)에서 통과한다.
- 오프라인 발표의 최소판: 작업 8이 Chrome과 WebKit에서, 작업 9가 실제 Safari에서 통과한다. 자동화가 막힌 항목은 점검표로 확인했다.
- 둘 가운데 하나라도 안 되면 2단계로 넘어가지 않는다. 그 부분의 설계를 다시 정해 소유자에게 보인다(18절).
