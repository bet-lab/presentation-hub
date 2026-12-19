---
handbook_format: markdown
catalog_schema: 1
---

# 발표 허브 Handbook

발표 허브는 HTML로 발표자료를 제작·편집하고 직접 발표하는 도구다. 이 Handbook은 허브의 목적과 정본 체계, 아키텍처와 불변식, 도메인 모델, 검증 관문, 변경 흐름과 운영 절차를 정리한다. 현재 구현되어 실재하는 내용과, 승인되었으나 아직 구현되지 않은 채택한 목표를 구분해 적는다.

> **한눈에**
>
> 현재 `main` 브랜치에는 1단계의 PR 셋, 2단계의 구현 묶음 일곱과 문서가 있다. 1단계의 첫 PR은 리포 골격과 CI, 아키텍처 테스트, `scene-kit` 최소판이고, 둘째 PR은 장면 목록, 세대 빌더와 감시 빌드, 플레이어 최소판과 장면 화면(`/scenes/`), 발표자 연결의 약속이다. 셋째 PR은 굽기 최소판, 오프라인 발표 최소 검증판(Chrome·WebKit·실제 Safari), 실제 콘텐츠 워크트리의 감시 반영 확인, 첫 스킬과 내용 폴더 잇기(`pnpm content:link`, `.hub/check`)다. 2단계의 첫 묶음(운영)은 허브를 사용자 LaunchAgent와 테일넷 HTTPS로 띄우는 `ops/macos/`, CI의 시간 상한과 러너 판 고정, 기준 이미지 워크플로다. 둘째 묶음으로 `scene-kit`의 `core` 면과 세대 목록의 장면 메타, 덱을 읽고 검사하는 `deck-catalog`, 덱을 정지 자리와 기준 시각으로 펴는 `timeline`, 덱 작성 스킬이 들어왔다. 셋째 묶음으로 허브 화면의 기반 `hub-ui`와 디자인 규칙 린트, 기본 테마와 세대 빌드의 테마 정적 검사, 플레이어 문서의 테마 뿌리와 덱 메시지, 덮개를 얹은 플레이어를 허브 스택으로 띄우는 시험용 페이지(`/test-pages/embed`)가 들어왔고, 계약 테스트는 다섯(장면 메타, 이징, 덱 모음, 기본 테마의 토큰, 플레이어 메시지)이 되었다. 넷째 묶음으로 재생 상태 전이 슬라이스 `playback`과, 그 재생을 돌려 정지 자리 사이를 앞으로 재생하고 구간을 셋까지 띄우는 무대(준비됨, CSS 움직임 맞추기, 장면 판 옮기기, WebGL 컨텍스트 놓기)가 들어와 계약 테스트가 일곱(무대 포트, 재생을 더해)이 되었다. 다섯째 묶음으로 기본 장면 넷과 예제 덱, 매체를 내주는 `media`의 최소판, 전환의 모양(자르기, 페이드, 교차, 이어 가기), 발표 주소(`/decks/<덱 id>/present`)와 플레이어 문서의 세 모드, 캡처 창구, 장면 정적 검사의 넓힘(금지 API, 장면 CSS), 장면을 그려 보는 `scene-check`와 `pnpm check:scenes`가 들어와 계약 테스트가 아홉(부트 값, 무대 연결을 더해)이 되었다. 여섯째 묶음으로 허브 틀 `hub-shell`(사이드바, 머리줄, 명령 팔레트, 단축키 표, 테마 오류)과 주소의 보기 상태, 덱 목록 화면(`/decks/`, 카드 격자와 표, 카드마다 첫 정지 자리를 그리는 플레이어), 틀 안으로 옮긴 장면 화면이 들어왔고, `/`는 `/decks`로 옮긴다. 허브 화면의 기준 이미지 여덟, axe 접근성 검사, 키보드만으로 걷기가 브라우저 테스트에 더해졌다. 일곱째 묶음으로 작업 공간 보기(`workspaces`)가 들어와, 내용 리포의 다른 git 워크트리를 목록으로 보이고 `/w/<이름>/` 주소에서 읽기 전용으로 열며, 감시하는 작업 공간의 수를 한도로 묶는다. 모핑·밀기·확대의 모양은 아직 없다. 2단계는 이 일곱 묶음과 단계를 닫는 확인으로 마쳤다. 2단계 뒤에는 실제 덱을 짓는 데 필요한 묶음을 먼저 짓고, 그 첫 묶음으로 기기의 매체 폴더, 그림·영상을 들이는 명령(`.hub/media-add`, `pnpm media:add`), 빠진 매체 검사가 들어왔다. 이어서 페이지 프레임(덱의 `pageFrame`·`source`, 엔진이 장면 위에 그리는 쪽 번호와 출처 줄)과 그것을 켠 예제 덱 `pages`가 들어왔다. 그 뒤에 영상을 들일 때 `ffmpeg`로 만드는 파생본(재생용, 포스터)과 그 관계 파일, 발표 화면이 쓸 파생본 고르기, 빠진 파생본 검사가 들어왔고, 기본 장면 넷(`section`, `big-number`, `chart`, `full-image`)이 더해져 기본 장면이 여덟이 되었다. 매체를 읽지 못한 기본 장면은 캡처에서는 준비를 실패로 끝내고 발표에서는 자리 표시를 그린다. 그 뒤에 덱의 정지 자리마다 한 쪽인 PDF를 만드는 명령(`.hub/pdf`, `pnpm pdf`)과 그것을 찍는 `capture`가 들어와 계약 테스트가 열하나(그려 보는 검사의 포트, PDF를 찍는 포트를 더해)가 되었다. 이어서 발표자 보기(`/decks/<덱 id>/presenter`, 슬라이스 `presenter-view`, 플레이어 문서의 넷째 모드 `presenter`)와, 허브의 두 창을 세션 토큰을 이름에 넣은 `BroadcastChannel`로 잇는 운반이 들어왔다. 발표 문서와 발표자 보기 문서의 탭 제목에 덱의 제목이 실린다. 실제 Safari 실행 확인은 관문이 아니다. 발표 브라우저(대부분 Chrome·Edge)는 CI의 Chrome 잡이 보고, 실제 Safari 시험과 손 점검표는 도구로 남는다. 그 밖의 3단계부터의 구조와 검증 절차는 채택한 목표에 해당한다. 현재 실재 범위는 [목적과 진실 소스](purpose.md#지금-어디까지-왔나)에서 확인한다.

## Catalog

<!-- handbook-catalog:start -->
| role | file | responsibility | read or update when |
| --- | --- | --- | --- |
| purpose | [목적과 진실 소스](purpose.md) | 제품 목적과 범위·비범위, 공개 리포지토리 제약, 영역별 정본, 현재 진행 상태, 단계별 로드맵 | 작업을 시작할 때, 특정 영역의 정본을 확인할 때, 단계가 완료되거나 정본 위치가 바뀔 때 |
| architecture | [구조와 불변식](architecture.md) | 슬라이스 1차 구조와 배선, 슬라이스 밖의 세 기반(`platform`, `scene-kit`, `hub-ui`), 공개 면 둘, 파일 역할 접미사와 타입 모델링 규칙, 플레이어와 허브 화면의 분리, 플레이어의 메시지와 답, 무대가 재생을 돌리는 법(구간 셋, 전환의 모양, 준비됨, CSS 움직임 맞추기, 장면 판 옮기기, WebGL 컨텍스트 놓기)과 그 한계, 플레이어 문서의 네 모드와 발표 주소, 발표자 보기 문서와 주소, 두 창 운반(`BroadcastChannel`, 포트), 캡처 창구, 매체 내주기, 매체 들이기와 영상의 파생본(만들기, 고르기), PDF 명령과 찍기(`capture`, 캡처 서버), 허브 틀(`hub-shell`)과 보기 상태, 덱 목록 화면과 카드의 그림(카드 문서, 자리 주기, 초점 지킴이), 틀 안의 장면 화면, 작업 공간 보기(목록, 여는 문, 감시 한도, 세대 풀, 매체의 한계), 장면 정적 검사와 그려 보는 검사(`scene-check`, `pnpm check:scenes`), 폴더 기반 장면 플러그인과 코드·CSS의 import 규칙, 세대 빌드와 굽기에서 패키지와 인라인 자산의 출처 검사, SVG 안의 주소 처리, 의존 방향, 콘텐츠 리포지토리 경계와 데이터의 자리, 불변식, 1단계가 고정하는 구조 | 슬라이스·배선·import·외부 의존성·저장 경로를 변경할 때, 플레이어 메시지나 무대·재생·전환의 동작, 부트 값, 발표 주소, 발표자 보기나 두 창 운반, 캡처 창구, 장면 검사를 바꿀 때, 매체를 들이는 법이나 파생본의 인코딩·고르기를 바꿀 때, 허브 틀이나 허브 화면(덱 목록, 장면, 작업 공간)의 동작을 바꿀 때, 불변식을 수정·추가할 때, 1단계 구조가 머지될 때 |
|  | [도메인 모델](domain.md) | 주요 용어, 덱 파일, 파일 형식과 도메인 타입, 예제 덱과 기본 장면, 장면 계약과 움직임 규칙, 장면 CSS 규칙, 기준 시각, 재생 규칙, 전환, 구간 나누기와 `part`, 편집 연산, 두 창 통신 프로토콜(메시지 여섯, 여러 발표자 보기, 떠남과 끊김), 테마, 레퍼런스 라이브러리, 미디어, 요청, 핵심 값 | 덱 파일 형식·장면 계약·재생·전환·두 창 통신·테마·레퍼런스·미디어·요청을 이해하거나 수정할 때 |
| verification | [검증](verification.md) | 검증의 다섯 계층, 공통 머지 관문, 현재 `main` 관문, 단계별 관문의 측정 대상·적용 조건·실행 절차·합격 기준, 아키텍처 테스트의 보장 범위와 판별 필드 검사의 예외, 기준 이미지(발표 화면, 발표자 보기, 허브 화면)와 같은 화면 견주기, PDF의 쪽 그림 견주기와 허용 오차, 발표자 보기의 두 창 시험, 허브 화면과 발표자 보기의 접근성 검사와 키보드만으로 걷기, 장면 계약 검사의 한계, 증거 보관 위치 | 변경을 머지하기 전, 관문이나 합격 기준을 변경할 때, 단계 완료로 목표 관문이 실재 관문이 될 때 |
|  | [변경 흐름과 운영](operations.md) | 변경 처리 순서, 결정 변경 시 동시 수정 대상, 의존성 버전 관리, 공개 리포지토리 위생, 콘텐츠 쓰기 주체와 경로, `hub` 명령과 작업 사본, 작업 공간과 실험, 따라잡기, 끊긴 쓰기의 확인, 원격 동기화와 실패한 자리의 상태, 허브 서비스 운영과 자기 허브 | 단계나 PR을 시작·마무리할 때, 커밋과 문서 작성 기준을 확인할 때, 결정을 변경할 때, 콘텐츠 쓰기·실험·동기화나 서비스 설치·복구를 다룰 때 |
<!-- handbook-catalog:end -->

처음 읽을 때는 표에 적힌 순서대로 읽는 편이 좋다. 목적과 정본 체계를 먼저 이해해야 아키텍처의 이유를 파악할 수 있고, 아키텍처를 알아야 도메인 규칙이 어느 경계에서 강제되는지 보인다. 작업 중 특정 주제만 확인할 때는 `read or update when` 열을 보고 필요한 topic만 골라 읽는다.

결정 당시의 배경과 검토한 대안은 [결정 기록](../adr/index.md)에 남겨 두었다. 일상 작업에서는 결정 기록을 따로 열지 않아도 이 Handbook만으로 현재 규칙과 근거를 이해할 수 있다.

## 파일 지도

아래 경로 중 현재 `main`에 존재하는 것은 `src/slices/`(슬라이스 열넷: `scene-catalog`, `stage-build`, `stage`, `presenter-link`, `bake`, `deck-catalog`, `timeline`, `playback`, `media`, `scene-check`, `hub-shell`, `workspaces`, `capture`, `presenter-view`), `src/platform/`, `src/scene-kit/`, `src/hub-ui/`, `src/scenes/`(기본 장면 여덟: `title`, `section`, `two-column`, `big-number`, `chart`, `full-image`, `placeholder`, `pan-board`), `src/themes/default/`(기본 테마), `src/apps/`(허브 서버, 플레이어, 빌더, CLI)와 `src/routes/`의 배선(허브 화면의 라우트 묶음 `src/routes/(hub)/`와 그 안에서 허브 틀을 띄우는 두 묶음, 라이브의 덱 목록·장면 화면 `src/routes/(hub)/(live)/`와 작업 공간의 화면 `src/routes/(hub)/w/[name]/`, 작업 공간의 화면이 아닌 주소 `src/routes/w/[name]/`, 덱 목록 `src/routes/decks.json/`, 시험용 페이지 `src/routes/test-pages/`, 발표 주소, 카드 문서, 발표자 보기 주소 `src/routes/decks/`, 매체 `src/routes/media/` 포함), SvelteKit이 자리를 정한 배선 `src/hooks.server.ts`, `lint/`, `components.json`, `eslint.config.js`, `stylelint.config.js`, `skills/`, `examples/content/`, `tests/`(아키텍처, 계약, 통합, 브라우저, 실제 Safari, 실제 콘텐츠 시험과 시험용 셸·콘텐츠·테마·도움 파일), `scripts/examples/`, `scripts/fixtures/`, `scripts/safari/`, `scripts/themes/`, `ops/`, `.github/workflows/`와 `.github/scripts/`, `docs/`(`docs/checks/` 포함), `AGENTS.md`, `README.md`다. 표의 나머지 경로가 맡을 것(편집기·레퍼런스 화면 등)은 뒤 단계에 생기는 채택한 목표 구조다. 슬라이스 안의 파일 구성은 [구조와 불변식](architecture.md#역할-접미사)의 역할 접미사를 따른다.

<!-- handbook-filemap:start -->
| 경로 패턴 | 책임 | 수정 trigger | 갱신 주체 |
| --- | --- | --- | --- |
| `src/slices/<슬라이스>/**` | 기능 슬라이스. 다른 슬라이스를 import하지 않으며, 모든 파일이 역할 접미사를 가진다 | 해당 기능의 규칙, 파일 형식, 화면이 바뀔 때 | 해당 단계의 코드 PR |
| `src/platform/**` | 비즈니스 규칙을 모르는 기반(git 쓰기, HTTP, 알림, 설정, 캡처 문서를 내주는 캡처 서버) | 기반 기능이 바뀔 때. 비즈니스 판단을 넣지 않는다 | 해당 단계의 코드 PR |
| `src/scene-kit/**` | 장면 작성자에게 공개하는 패키지(`@presentation-hub/scene-kit`과 Svelte 없는 면 `/core`). 장면 계약, 필드 선언, 이징, 씨앗 난수, 장면 메타, Svelte 어댑터, 테마 계약의 이름 목록(`THEME_CONTRACT`), 장면 폴더 자산의 타입 선언(`assets.d.ts`) | 장면 계약이 바뀔 때. 같은 PR에서 `skills/`의 장면 작성 스킬과 도메인 topic도 함께 수정한다 | 해당 단계의 코드 PR |
| `src/hub-ui/**`, `components.json` | 허브 화면의 공용 부품과 허브 토큰(`ui/`는 shadcn-svelte CLI가 만든 부품, `hooks/`는 CLI가 부품과 함께 만든 훅, `parts/`는 이 리포가 쓴 부품과 실패 알림, `styles/`는 토큰과 허브 CSS, 글자 크기 사다리와 밀도의 이름), CLI의 설정. 도메인을 모르고 슬라이스를 import하지 않는다 | 허브 화면의 부품이나 토큰이 바뀔 때. CLI가 만든 부품은 손으로 고치지 않고 CLI로 다시 만든다 | 해당 단계의 코드 PR |
| `src/apps/**`, `src/routes/**`, `src/hooks.server.ts` | 배선. 허브 서버 조립, 플레이어 진입점, CLI 진입점, SvelteKit 라우트, SvelteKit이 찾는 자리에서 허브 서버의 hooks를 내보내는 `src/hooks.server.ts`. 도메인 로직을 두지 않는다 | 슬라이스를 잇는 방식이나 라우트 경로가 바뀔 때 | 해당 단계의 코드 PR |
| `src/scenes/*/`, `src/themes/default/` | 공개 가능한 기본 장면, 중립 기본 테마(`theme.css`, OFL 글꼴과 그 라이선스, `pnpm themes:tokens`가 만드는 `tokens.ts`) | 기본 장면을 추가하거나 `THEME_CONTRACT` 변수명이나 기본 테마의 값이 바뀔 때. `theme.css`를 고치면 같은 PR에서 `tokens.ts`를 다시 만든다 | 해당 단계의 코드 PR |
| `lint/**`, `eslint.config.js`, `stylelint.config.js` | 린트 설정과 이 리포의 디자인 규칙 린트(ESLint·stylelint 규칙, 거는 자리 `lint/design-scope.ts`) | 허브 화면의 디자인 규칙이나 린트 대상이 바뀔 때. 같은 PR에서 검증 topic도 함께 수정한다 | 코드 PR |
| `tests/architecture/**`, `tests/contract/**` | 구조와 모델링 규칙을 강제하는 AST 테스트와 위반 픽스처, 만드는 쪽과 읽는 쪽이 따로 적은 형식과 표의 계약 테스트(장면 메타, 이징, 덱 모음, 기본 테마의 토큰, 플레이어 메시지, 무대 포트, 재생, 부트 값, 무대 연결, 그려 보는 검사의 포트, PDF를 찍는 포트)와 그 시험의 장면·덱 | 구조 규칙이나 슬라이스 사이의 형식이 바뀔 때. 같은 PR에서 구조 topic과 검증 topic도 함께 수정한다 | 코드 PR |
| `tests/integration/**`, `tests/e2e/**`, `tests/safari/**`, `tests/real-content/**`, `tests/fixtures/**`, `tests/helpers/**` | 통합 테스트, 브라우저 테스트(Playwright), 실제 Safari 테스트(관문이 아닌 도구), 실제 콘텐츠 워크트리 테스트, 굽기에 넘기는 시험용 셸과 시험용 콘텐츠, 테스트 도움 파일 | 검사할 동작이나 관문이 바뀔 때. 관문이 바뀌면 같은 PR에서 검증 topic도 함께 수정한다 | 코드 PR |
| `skills/**` | 허브를 쓰는 에이전트 스킬(덱 작성, 장면 작성, 테마 흡수, 콘텐츠 반영과 요청 응답). 허브의 사용 계약이다 | 장면 계약, 명령, 파일 형식이 바뀔 때. 같은 PR에서 수정한다 | 해당 변경의 PR |
| `examples/content/**` | 공개 가능한 예제 콘텐츠(예제 덱, 장면, 미디어, 레퍼런스)와 그 `package.json`·잠금 파일. CI와 테스트의 기본 콘텐츠 폴더 | 예제 덱이나 테스트 데이터가 바뀔 때 | 해당 단계의 코드 PR |
| `ops/**` | 허브 서비스 정의와 설치 스크립트 | 서비스 설치·갱신·복구 절차가 바뀔 때 | 2단계부터의 코드 PR |
| `scripts/examples/**` | 예제 콘텐츠의 매체(영상, 그림)를 다시 만드는 스크립트(`make-media.sh`) | 예제 매체를 만드는 법이 바뀔 때. 만든 매체와 같은 PR에서 수정한다 | 해당 변경의 PR |
| `scripts/fixtures/**` | 시험 자료를 다시 만드는 스크립트(시험용 매체를 `ffmpeg`로 만드는 `make-probe-media.sh`) | 시험 자료를 만드는 법이 바뀔 때. 만든 자료와 같은 PR에서 수정한다 | 해당 변경의 PR |
| `scripts/themes/**` | 기본 테마의 `theme.css`에서 `tokens.ts`를 만드는 스크립트(`pnpm themes:tokens`)와 그 순수 함수 | 만드는 꼴이 바뀔 때. 계약 테스트와 같은 PR에서 수정한다 | 해당 변경의 PR |
| `scripts/safari/**` | 실제 Safari의 수동 점검에 쓸 파일을 굽는 스크립트(`pnpm safari:bake`). 그 점검과 함께 관문이 아닌 도구다 | 수동 점검의 절차나 굽는 꼴이 바뀔 때 | 해당 변경의 PR |
| `.github/workflows/**`, `.github/scripts/**` | CI 워크플로(`ci.yml`)와 기준 이미지 워크플로(`snapshots.yml`), 워크플로가 부르는 스크립트 | 관문이나 러너 판이 바뀔 때. 같은 PR에서 검증 topic도 함께 수정한다 | 코드 PR |
| `docs/checks/**` | 수동 체크리스트와 확인 근거 기록 | 수동 점검 절차가 바뀔 때 | 코드 PR |
| `docs/superpowers/specs/*.md` | 승인된 설계 문서 | 설계를 변경할 때 | 설계 PR(소유자 승인) |
| `docs/superpowers/plans/*.md` | 실행 로드맵(짓는 차례 포함), 허브 화면 계획, 단계별·묶음별 세부 계획과 진행 기록 | 단계나 묶음에 들어가기 전, 끝날 때, 짓는 차례를 바꿀 때 | 계획 PR(소유자 승인) |
| `docs/handbook/**` | 이 Handbook | 구현이 현재 상태를 바꾸거나 결정이 바뀔 때 | 해당 변경의 PR |
| `docs/adr/**` | 결정 기록(ADR). 번호가 붙은 기록은 승인 후 본문을 수정하지 않는다 | 결정을 새로 내리거나 변경할 때 | 결정 PR |
| `AGENTS.md` | 이 리포지토리에서 작업하는 에이전트의 진입 안내 | Handbook 진입 방법이나 이 리포지토리의 작업 규칙이 바뀔 때 | 해당 변경의 PR |
| `README.md` | 리포지토리 소개 | 리포지토리 상태가 크게 바뀔 때 | 해당 변경의 PR |
<!-- handbook-filemap:end -->
