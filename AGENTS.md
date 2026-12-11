# AGENTS.md

HTML로 발표자료를 만들고 발표하는 허브다(SvelteKit 3). 장면을 폴더 하나씩 두고, 덱이 장면을 골라 잇는다.
지금은 1단계(골격)까지 있다. 뒤 단계의 절은 그 단계가 더한다.

## 공개 리포다

비공개 발표 내용, 모은 참고 자료, 다른 곳의 발표 자료, 비공개 내용 리포의 이름을 넣지 않는다.
커밋 메시지와 문서에 작업 기록(대화 원문, 기기의 작업 경로, 생성 비용)을 적지 않는다.
시험 오류 원문을 문서에 옮길 때는 기기 경로를 지운다.

내용(덱·장면·매체·참고)은 따로 둔 내용 리포에 있고, 허브는 `PRESENTATION_CONTENT` 가 가리키는 폴더에서 읽는다.
값이 없으면 `examples/content/` 를 쓴다.

## SvelteKit 3 방식

- 설정은 `vite.config.ts` 의 `sveltekit()` 에 둔다.
- `alias` 설정은 쓰지 않는다.
- SvelteKit 2 예제를 그대로 옮기지 않는다.
- `src/lib` 는 `package.json` 의 `imports` 로 선언한 `#lib/*` 로 부른다.
- 페이지 상태는 `$app/state` 로 읽는다.
- 서버 전용 코드는 `src/lib/server/` 와 `.server.ts` 에 둔다. 원격 함수는 쓰지 않는다.
- import에는 언제나 확장자를 붙인다(`.ts`, `.js`, `.svelte`). `#lib/scene-kit/index.ts` 처럼 `#lib` 도 같다.
- 판: SvelteKit 3.5.2 이상, Svelte 5.60 이상, Vite 8.4 이상, Node 22.17 이상, TypeScript 는 6.0대. 쓰는 판은 `pnpm-lock.yaml` 로 고정한다.

## 장면 폴더 계약

장면은 폴더 하나다. 기본 장면은 `src/scenes/`, 내용 리포의 장면은 `<내용>/scenes/` 에 둔다.
Vite 플러그인(`vite/scenes/plugin.ts`)이 두 뿌리를 훑어 `virtual:scenes` 를 만든다. 개발 서버와 굽기가 같은 목록을 얻는다.

- **폴더 이름이 id 다.** 소문자·숫자·`-` 만 쓴다. `scene.ts` 의 `id` 가 폴더 이름과 다르면 장면이 실패 상태로 보인다.
- **파일 둘이 갖춰져야 목록에 나온다.** `scene.ts`(`defineScene` 의 결과를 기본 내보내기)와 `Scene.svelte`. `preview.json` 은 선택이다.
  `.` 나 `_` 로 시작하는 항목은 건너뛴다. 같은 id 가 두 곳에 있으면 시작할 때는 허브가 뜨지 않고, 실행 중에는 먼저 있던 장면을 유지한다.
- **변형은 `<원본>--<이름>` 폴더다.** `scene.ts` 의 `id` 도 그 이름이고 `variantOf` 는 원본 id 다. 둘이 어긋나면 `defineScene` 이 거절한다.
- **`scene.ts`** 는 `@presentation-hub/scene-kit` 의 `defineScene`·`text`·`media` 로 정의한다.
  매체 칸에 `pixels: true` 를 주면 장면이 그 그림의 픽셀을 읽는다는 뜻이다(예: WebGL 텍스처).
- **`Scene.svelte`** 는 `SceneComponentProps`(`progress`, `time`, `props`, `phase`, `mode`, `seed`, `canvas`, `move`, `ready`, `fail`)를 받는다.
  준비되면 `ready(move)`, 준비하지 못하면 `fail(move, 까닭)` 을 부른다.
- **매체는 초기화 때 `useMedia()` 로 해석기를 받아 `media:<sha256>` 을 주소로 바꾼다.** `fetch` 로 읽지 않는다.
  개발 서버와 구운 파일이 같은 장면 코드를 쓴다.
- **논리 캔버스는 폭 1280, 높이 720 또는 800이다.**
- **import 경계.** 장면은 `@presentation-hub/scene-kit` 과 허브 `package.json` 에 선언된 패키지, 장면 뿌리 안의 파일만 부른다.
  패키지는 그 패키지 폴더 안의 파일로만 풀려야 하고, 패키지 이름 뒤의 경로에 `.`·`..` 마디를 쓰지 않는다(`pngjs/../../x` 는 거절).
  `#lib/`, `$lib/`, `$app/`, 절대 경로, 장면 뿌리 밖의 허브 파일(`src`·`vite`·`scripts`·`tests`·`node_modules` 등)과 `decks/`·`media/`·`library/` 는 부르지 못한다.
  이름을 계산하는 `import()` 와 `import.meta.glob` 은 쓰지 않는다(찾은 파일의 이름은 import 검사를 거치지 않는다).
  장면 스타일의 `url()`·`@import` 와 `new URL(…, import.meta.url)` 는 그 장면 폴더 안의 파일만 가리킨다.
  편집할 때는 lint 가 알리고, 실제로는 플러그인이 `장면 import 거절:` 오류로 막는다.
- **import 허용 목록.** 장면의 import 는 이름부터 이 목록으로 거른다(`vite/scenes/module-kind.ts`). 목록 밖은 모두 거절한다.
  - 조각(`#`)은 쓰지 않는다(`./part.js#section` 은 거절).
  - 질의는 없거나 `?raw`·`?url`·`?worker`·`?sharedworker`·`?inline` 가운데 하나를 그 꼴 그대로 쓴다.
    `?x.css`·`?worker-x`·`?import&raw`·`?worker&inline` 은 거절한다. 패키지 이름에도 같다.
    Vite 와 Svelte 가 스스로 넣는 import 둘만 그 짝일 때 따로 받는다. vite-plugin-svelte 가 `.svelte` 에 넣는 그 파일 자신의 스타일 모듈
    (`<그 파일>?svelte&type=style&lang.css`)과, Vite 굽기가 `X.css?url` 에 넣는 `X.css?transform-only` 다.
  - 장면 뿌리 안의 파일은 확장자가 이 목록에 있어야 한다. 대소문자를 가린다. 확장자가 없는 파일과 `.mdx`·`.cjs`·`.tsx`·`.scss` 등은 거절한다.
    - 코드: `.ts` `.js` `.mjs` `.svelte`
    - 스타일·데이터: `.css` `.json`
    - 그림: `.png` `.jpg` `.jpeg` `.gif` `.webp` `.avif` `.svg`
    - 영상·소리: `.mp4` `.webm` `.mov` `.mp3` `.wav` `.ogg` `.m4a`
    - 글꼴: `.woff` `.woff2` `.ttf` `.otf`
  - import 를 거치지 않고 닿는 것(개발 서버에 주소로 바로 한 요청, `new Worker(new URL(…))` 의 첫 파일)도 같은 목록으로 거절한다.
    Vite 는 `Sec-Fetch-Dest: script` 나 `?import` 가 붙은 요청이면 파일 이름과 상관없이 모듈로 읽기 때문이다.
    worker 의 첫 파일은 목록의 코드여야 한다.
  - CSS Modules 파일(`*.module.css` 등, Vite 의 CSS Modules 꼴)은 쓰지 않는다. import 도, 개발 서버에 바로 한 요청도 거절한다.
    Vite 의 CSS Modules 는 `composes … from` 의 파일을 장면 검사 없이 읽어 결과에 넣고, 그 전에 `@value` 를 펼친다.
    장면 스타일은 이미 장면 범위로 묶이는 Svelte `<style>` 이나 보통 `.css` 로 쓴다.
  - 둘째 겹으로, 장면 스타일에 CSS Modules 의 다른 파일 가져오기 꼴(`composes: x from './a.css'`, `@value x from …`, `:import(…)`,
    `@icss-import`)이 있으면 거절한다. 같은 파일 안의 `composes: y` 와 `from global` 은 거절하지 않는다.
- **원본 맵 주석은 지워진다(알려진 한계).** 개발 서버와 굽기는 장면 파일을 읽을 때 `sourceMappingURL` 주석 꼴의 줄을 빈 줄로 바꾼다.
  장면 밖의 맵과 원본 파일을 읽지 않게 하려는 것이다. 줄의 꼴만 보므로 템플릿 글자나 `<pre>` 안의 같은 꼴 줄도 빈 줄이 된다
  (Vite 도 맵을 읽을 때 그 줄을 같은 방식으로 지운다). 그런 줄을 화면에 보여야 하면 글자를 나눠 이어 붙인다.
- **개발 서버는 받지만 굽기는 거절하는 것.** Vite 의 인라인 한도(4 KiB)를 넘는 자산 파일(`new URL('./큰 그림.png', import.meta.url)` 등),
  `new Worker(new URL(…, import.meta.url))`, `?url` 로 부른 스타일시트(`import u from './a.css?url'`, 작아도 따로 나온다)는
  개발 서버에서는 돌지만, 굽기는 HTML 밖에 파일이 따로 나온다며 `BakeInlineError` 로 멈춘다.
- **금지.** 장면은 `fetch`·`XMLHttpRequest` 를 쓰지 않고, `Math.random` 을 쓰지 않는다(같은 입력이 같은 화면을 내야 한다).
- **넘김 키와 상대 단위.** 장면은 넘김 키를 처리하지 않고, `vw`·`vh`·`rem`·`em` 을 쓰지 않는다. 지켜야 하는 규칙이지만 아직 기계 검사는 없다(2단계 `check:scenes` 가 더한다).

## 명령

| 명령 | 하는 일 |
|---|---|
| `pnpm dev` | 개발 서버. `/scenes/` 에서 장면 목록과 미리보기를 본다 |
| `pnpm check` | `svelte-kit sync` 와 `svelte-check` |
| `pnpm lint` | ESLint(import 경계 규칙 포함) |
| `pnpm test:unit` | Vitest `unit` 프로젝트 |
| `pnpm test:integration` | Vitest `integration` 프로젝트. 허브를 띄우고 굽는다 |
| `pnpm test:e2e` | Playwright(Chrome 채널과 WebKit). 허브는 시험이 직접 띄운다 |
| `pnpm test:safari` | 실제 Safari(safaridriver)로 오프라인 최소판을 본다 |
| `pnpm build` | 컴파일 검사로만 쓴다. 허브는 개발 서버로 돈다 |

- Vitest 파일 거르개는 `--` 없이 넘긴다(`pnpm test:unit lint-boundaries`).
- Vitest 의 `safari` 프로젝트는 `test:unit`·`test:integration` 에 들지 않는다. `pnpm test:safari` 로만 돈다.
- `HUB_TEST_CONTENT=<내용 체크아웃>` 을 주면 내용이 필요한 시험이 그 폴더를 내용 뿌리로 쓴다. 이때 Playwright 는 작업자 하나로 돈다.
  쓰는 중인 내용 체크아웃을 주지 않는다. 내용 리포의 분리된(detached) 워크트리를 따로 만들어 준다.
  시험은 fixture 와 이름이 같은 파일을 도는 동안 바꿔 넣고 끝에 되돌리며, 시험이 넣은 것만 지운다.
- 허브를 띄우는 시험은 끝에 `closeAllHubs()`(`tests/helpers/hub.ts`)를 부른다.

### 병합 전에 돌릴 것

CI 는 `check`, `e2e-chrome`, `e2e-webkit` 잡이다.

```sh
pnpm check && pnpm lint && pnpm test:unit && pnpm test:integration && pnpm test:e2e --grep-invert @observe && pnpm build
```

`--grep-invert @observe` 는 CI 와 같다. `@observe` 는 `inline` 에서 고르지 않은 영상 꼴을 보기만 하는 시험이다.

CI 에는 실제 Safari 잡이 없다. GitHub 의 macOS 러너에서 Safari 가 `file://` 을 열지 않고 캡처의 색 공간도 달라서 지웠다(로드맵의 진행 기록).
그래서 **발표하는 Mac 에서 `pnpm test:safari --tagsFilter '!observe'` 를 병합 전 검사로 돌린다.** 오프라인 발표, 장면 계약, 구운 파일, 발표자 보기를 건드린 변경이 대상이다.
`--tagsFilter '!observe'` 는 위 `--grep-invert @observe` 와 같은 거르개다. 거르개 없이 돌리면 고르지 않은 영상 꼴의 결과도 함께 적는다.

- 평소 쓰는 Safari 를 종료한 채 돌린다. 시험이 자동화용 Safari 를 따로 띄우는데, 떠 있는 Safari 가 있으면 그것이 세션을 가로챈다.
- 처음 한 번 `sudo safaridriver --enable` 이 필요하다.
- Safari 는 safaridriver 로 여는 `file://` 문서를 열지 않으므로 이 시험은 `127.0.0.1` 정적 서버로 연다. `file://` 과 네트워크를 끈 확인은 `docs/checks/safari-manual.md` 의 손 점검이 맡는다.

## 굽기

`scripts/bake/build.ts` 의 `bake()` 가 장면을 HTML 로 굽는다(1단계에는 명령줄 진입점이 없다). `inline` 은 JS·CSS·데이터를 HTML 안에 넣고, `folder` 는 `pixels: true` 가 아닌 매체(영상과 그림 모두)를 `media/` 에 둔다.
구운 HTML 은 바깥 모듈이나 스타일시트를 요청하지 않는다. 넣는 글의 `</script>`·`<!--`·`</style>` 은 가려서 넣는다.
매체 파일은 실제 경로가 내용의 매체 폴더 안이고 바이트의 sha256 이 매체 목록의 해시와 같아야 한다. 밖을 가리키는 링크나 내용이 다른 파일은 `BakeMediaError` 로 거절한다.
내놓는 것은 해시를 잰 바이트다. HTML 에 넣는 매체는 한 번 읽어 잰 바이트를 그대로 넣고, `media/` 에 복사한 파일은 복사한 뒤 다시 재어 다르면 거절하고 쓴 것을 지운다.
굽는 동안 내용 폴더의 파일(장면·덱·매체)을 고치지 않는다. 장면 검사가 읽은 뒤 Vite 가 같은 파일을 다시 읽는 자리가 남아 있다.
출력 폴더에는 굽는 동안 다른 것이 쓰지 않는다. 굽기가 실패하면 이 굽기가 만든 이름의 파일을 지우므로, 그사이 같은 이름으로 바꿔 넣은 남의 파일도 지워진다.
`inline` 에서 영상 주소 꼴은 `DEFAULT_VIDEO_AS` 가 정한다. 근거는 `docs/checks/inline-video.md`.

## 화면 규칙

- 둥근 모서리 상자에 한쪽 강조선을 달지 않는다. 구분은 배경 틴트, 사방 균일 테두리, 여백으로 한다. 쓸 거면 둥근 모서리 없는 곧은 수직선만 쓴다.
- 링크·버튼 글 옆에 화살표를 달지 않는다. 조작부의 화살표(이전·다음)나 도식의 화살표는 내용이므로 남긴다.
- 화면에 제작 메모(임시 매체, 예시 데이터, 시안 번호 같은 말)를 넣지 않는다. `alt`·`title`·`aria-label`·페이지 제목도 같다.

## 문서

- 장면 계약, 명령, 검사가 바뀌면 같은 PR 에서 이 파일을 고친다.
- 설계는 `docs/superpowers/specs/`, 단계 계획과 진행 기록은 `docs/superpowers/plans/`, 확인 기록은 `docs/checks/` 에 있다.
- 커밋 메시지는 `<종류>: <한국어 요약>` 꼴이다(`feat:`, `fix:`, `test:`, `chore:`, `docs:`, `ci:`).

## Handbook 탐색

- 작업을 시작하기 전에 `docs/handbook/index.md` 를 읽는다. catalog 의 `read or update when` 칸을 이번 작업과 맞춰, 해당하는 topic 만 골라 읽는다.
- catalog 의 role 은 세 가지다. `purpose` 는 목적과 영역별 정본의 자리, `architecture` 는 구조·경계·의존 방향·불변식, `verification` 은 관문의 대상·절차·합격 기준이다.
- 머지 관문은 `verification` topic(`docs/handbook/verification.md`)에서만 가져온다.
- Handbook 은 현재 실재와 채택한 목표를 나눠 적는다. 채택한 목표를 구현이 끝난 것으로 읽지 않는다. 현재 실재는 코드와 설정에서 확인한다.
- 구현이 현재 상태를 바꾸면 같은 PR 에서 해당 Handbook topic 과 `docs/handbook/index.md` 를 맞춘다.
- 결정 기록은 `docs/adr/` 에 있다. 일상 작업에서는 Handbook 만 읽고, 결정을 바꾸거나 근거를 추적할 때만 `docs/adr/index.md` 에서 필요한 기록을 찾아 읽는다.
- 번호가 붙은 결정 기록(`docs/adr/NNNN-*.md`)은 상태가 `제안` 이고 main 에 없을 때만 본문을 고친다. 그 밖에는 상태 행 한 줄만 바꾸고, 결정을 바꾸려면 새 기록을 쓴다. 용어 바꾸기·오타 고치기 같은 일괄 편집에서 번호가 붙은 결정 기록은 뺀다.
