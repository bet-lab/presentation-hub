# AGENTS.md

이 문서는 허브의 코드와 문서를 고치는 에이전트가 따른다. 하려는 일이 다르면 먼저 그 자리로 간다.

- **허브를 설치하거나 띄우는 일을 돕는다.** `docs/guide/setup.md` 를 순서대로 따른다. 모자란 것은 허브 폴더에서 `node scripts/setup/check.mjs` 로 찾는다. 이 리포의 파일은 고치지 않는다.
- **발표할 덱이나 거기에 쓸 장면, 테마를 만들거나 고친다.** 이 리포가 아니라 내용 리포에서 `hub try` 로 실험을 만들어 일한다. 그 폴더의 `AGENTS.md` 와 `presentation-hub-*` 스킬을 따른다. 허브에 든 기본 장면(`src/scenes/`), 기본 테마(`src/themes/`), 예제(`examples/content/`)는 이 리포의 코드라 이 문서를 따른다.

## Handbook 탐색

- 작업을 시작하기 전에 `docs/handbook/index.md` 를 읽는다. catalog 의 `read or update when` 칸을 이번 작업과 맞춰, 해당하는 topic 만 골라 읽는다.
- catalog 의 role 은 세 가지다. `purpose` 는 목적과 영역별 정본의 자리, `architecture` 는 구조·경계·의존 방향·불변식, `verification` 은 관문의 대상·절차·합격 기준이다.
- 머지 관문은 `verification` topic(`docs/handbook/verification.md`)에서만 가져온다.
- Handbook 은 현재 실재와 채택한 목표를 나눠 적는다. 채택한 목표를 구현이 끝난 것으로 읽지 않는다. 현재 실재는 코드와 설정에서 확인한다.
- 구현이 현재 상태를 바꾸면 같은 PR 에서 해당 Handbook topic 과 `docs/handbook/index.md` 를 맞춘다.
- 결정 기록은 `docs/adr/` 에 있다. 일상 작업에서는 Handbook 만 읽고, 결정을 바꾸거나 근거를 추적할 때만 `docs/adr/index.md` 에서 필요한 기록을 찾아 읽는다.
- 번호가 붙은 결정 기록(`docs/adr/NNNN-*.md`)은 상태가 `제안` 이고 main 에 없을 때만 본문을 고친다. 그 밖에는 상태 행 한 줄만 바꾸고, 결정을 바꾸려면 새 기록을 쓴다. 용어 바꾸기·오타 고치기 같은 일괄 편집에서 번호가 붙은 결정 기록은 뺀다.

## 검사와 스킬

- 코드를 바꾸면 로컬에서는 바꾼 동작과 관련된 시험을 돌리고, 실패한 시험은 원인을 재현해 고친다. 전체 검사는 GitHub Actions에서 돌린다. 같은 코드를 로컬에서 다시 전부 검사할 필요는 없다. 머지 전에는 [검증 관문](docs/handbook/verification.md#모든-변경에-적용되는-공통-관문)을 확인한다. 실제 Safari 실행 확인(`pnpm test:safari`, 손 점검)은 관문이 아니므로 돌리지 않는다.
- 브라우저는 당분간 Chromium(Chrome, Edge)만 지원하고 검사한다([ADR-0039](docs/adr/0039-chromium-only-for-now.md)). WebKit 시험은 CI에서도 로컬에서도 기본으로 돌리지 않는다. WebKit만을 위한 코드, 시험 갈래, 기준 이미지를 새로 만들거나 고치지 않는다. WebKit을 돌려 보는 것은 소유자가 그 일을 시켰을 때뿐이다.
- 허브 UI를 고칠 때는 [허브 화면 설계 원칙](docs/handbook/architecture.md#허브-화면-설계-원칙)에서 위치·강조·복귀 기준과 공용 부품을 확인한다.
- 사람이 읽는 사용법은 `docs/guide/` 에 있다. 거기 적힌 화면 문구, 조작, 명령을 바꾸면 같은 PR 에서 해당 장을 고친다.
- 내용 리포에서 일하는 에이전트가 읽는 허브 사용법(스킬)은 `skills/<이름>/SKILL.md` 에 둔다. 장면 계약이나 명령을 바꾸면 같은 PR 에서 스킬을 고친다. 허브의 `pnpm content:link <내용 폴더>` 가 그 폴더에 스킬 링크와 검사 명령 `.hub/check` 를 건다.
