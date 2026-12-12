# 결정 기록 목록

이 목록은 번호가 붙은 결정 기록을 찾기 위한 파생 목록이다. 기록의 상태와 대체 관계는 각 기록의 원문이 정한다. 이 목록의 상태를 현재 적용된 상태로 읽지 않는다. 지금의 규칙과 그 이유는 [Handbook](../handbook/index.md)에서 읽는다.

`제안` 상태인 기록의 관계는 아직 효력이 없다. 번호가 붙은 기록은 `제안` 이고 main에 없을 때만 본문을 고친다. 그 밖에는 상태 행만 바꾸고, 결정을 바꾸려면 새 기록을 쓴다.

| 번호·기록 | 제목 | 한 줄 결정 | 원문 상태 | 변경 대상·범위 | 승인된 후속 관계 |
| --- | --- | --- | --- | --- | --- |
| [ADR-0001](0001-blueprint.md) | 발표 허브 청사진 결정 | 기능 단위의 기본 청사진, 진행도로 움직이는 장면 모델, 여러 층의 검수, 정본의 자리와 다섯 topic의 Handbook, 그리고 설계 문서 19절의 소유자 결정을 채택한다 | 승인됨 | — | [ADR-0007](0007-zero-import-slices-and-wiring.md) 부분 대체; [ADR-0008](0008-full-type-driven-functional-ddd.md) 부분 대체 |
| [ADR-0002](0002-deck-as-data-and-scene-code.md) | 덱은 데이터 파일이고 장면은 코드다 | 덱은 데이터 파일이고 장면은 라이브러리에 쌓이는 Svelte 코드이며, 편집기는 데이터만 고친다 | 승인됨 | — | [ADR-0011](0011-framework-neutral-scene-contract-and-engine-clock.md) 부분 대체 |
| [ADR-0003](0003-scenes-through-dev-server-hmr.md) | 장면 코드는 Vite 개발 서버의 HMR로 띄운다 | 장면은 Vite 플러그인이 만드는 목록과 개발 서버의 HMR로 띄우고, 브라우저 안에서 컴파일하지 않는다 | 슈퍼시드됨 — ADR-0009 | — | [ADR-0009](0009-production-build-and-stage-generations.md) 슈퍼시드 |
| [ADR-0004](0004-private-content-repo.md) | 내용은 따로 둔 비공개 내용 리포 하나에 둔다 | 이 리포는 공개로 두고, 덱·장면·테마·참고는 따로 둔 비공개 내용 리포 하나의 파일과 git에 둔다 | 승인됨 | — | [ADR-0009](0009-production-build-and-stage-generations.md) 부분 대체; [ADR-0013](0013-single-writer-and-save-is-commit.md) 부분 대체; [ADR-0015](0015-workspaces-and-data-homes.md) 부분 대체 |
| [ADR-0005](0005-two-window-presenter-protocol.md) | 발표 화면과 발표자 보기는 한 약속을 두 운반으로 나른다 | 발표 화면을 정본으로 두고, 세션 토큰과 재시작 번호의 약속을 허브에서는 `BroadcastChannel`, 구운 파일에서는 전용 포트로 나른다 | 승인됨 | — | — |
| [ADR-0006](0006-bake-inline-and-folder.md) | 덱은 실행 코드를 모두 품은 HTML로 굽고, 매체는 두 꼴로 넣는다 | 구운 HTML은 실행 코드를 모두 안에 담아 네트워크 요청이 없고, 매체는 `inline` 또는 `folder` 로 넣는다 | 승인됨 | — | [ADR-0009](0009-production-build-and-stage-generations.md) 부분 대체 |
| [ADR-0007](0007-zero-import-slices-and-wiring.md) | 슬라이스는 서로 import하지 않고 배선만 연결한다 | 코드를 세분화한 슬라이스로 나누고 슬라이스 사이의 import를 0으로 하며, 배선 영역만 슬라이스를 잇고, 역할 접미사 파일명과 AST 아키텍처 테스트로 강제한다 | 승인됨 | 부분 대체: ADR-0001 「결정 — 축별 채택과 이탈」의 축 1(1차 구조) | — |
| [ADR-0008](0008-full-type-driven-functional-ddd.md) | 타입 기반 함수형 DDD를 전면 적용한다 | 모든 슬라이스의 도메인 코드에 판별 필드 없는 경우별 클래스, 값 클래스, 빠짐없는 매칭, 값으로 돌려주는 실패를 예외 없이 적용한다 | 승인됨 | 부분 대체: ADR-0001 「결정 — 축별 채택과 이탈」의 축 3(함수형 관용구 범위) | — |
| [ADR-0009](0009-production-build-and-stage-generations.md) | 허브는 프로덕션 빌드로 실행하고 장면은 반영 시점에 빌드한다 | 운영하는 허브는 프로덕션 빌드를 `node` 로 실행하고, 장면은 라이브 체크아웃에 반영되는 시점에 프로덕션 조건으로 빌드한다 | 승인됨 | 슈퍼시드: ADR-0003 전체; 부분 대체: ADR-0004 「결정」의 개발 서버 파일 허용·차단 목록 조항; ADR-0006 「결정」에서 장면을 개발 서버와 같은 플러그인의 목록에서 찾는다는 조항 | — |
| [ADR-0010](0010-player-as-separate-document.md) | 플레이어는 독립 문서이고 허브 화면에는 iframe으로 넣는다 | 발표를 실행하는 런타임을 플레이어라는 독립 문서로 분리하고, 허브 화면은 입력을 덮개로 받는 iframe으로 플레이어를 넣는다 | 승인됨 | — | — |
| [ADR-0011](0011-framework-neutral-scene-contract-and-engine-clock.md) | 장면 계약은 프레임워크 중립이고 장면의 시계는 엔진이 쥔다 | 장면 계약을 프레임워크와 무관한 `mount`·`update`·`destroy` 모듈로 정하고, 장면 안의 움직임은 엔진이 제어할 수 있는 시계로만 실행한다 | 승인됨 | 부분 대체: ADR-0002 「결정」에서 장면을 Svelte 코드로 한정한 부분과 「결과」에서 장면 계약을 `Scene.svelte` 가 받는 값으로 적은 부분 | — |
| [ADR-0012](0012-content-repo-as-package.md) | 콘텐츠 리포지토리는 자기 의존성을 가진 패키지다 | 콘텐츠 리포지토리가 자기 `package.json` 과 잠금 파일을 가지고 장면이 그 패키지를 자유롭게 쓰며, 허브는 패키지가 아니라 계약을 고정한다 | 승인됨 | — | — |
| [ADR-0013](0013-single-writer-and-save-is-commit.md) | 콘텐츠 쓰기는 허브 서버 한 프로세스가 맡고 저장은 커밋이다 | 라이브 콘텐츠 체크아웃에 쓰는 프로세스는 허브 서버 하나이고, 저장 한 번이 커밋 한 번이며, 정본은 git의 `HEAD` 하나다 | 승인됨 | 부분 대체: ADR-0004 「결정」의 쓰기 잠금 조항과 「Trade-off」에서 쓰기 잠금·저장 기록·묶음째 복구·서버 커밋이 필요하다고 한 부분 | — |
| [ADR-0014](0014-skills-in-repo.md) | 허브를 쓰는 에이전트 스킬을 이 리포에 둔다 | 허브를 쓰는 에이전트 스킬을 이 리포의 `skills/` 에 두고 허브의 사용 계약으로 취급한다 | 승인됨 | — | — |
| [ADR-0015](0015-workspaces-and-data-homes.md) | 실험은 허브가 보여 주는 작업 공간에서 하고, 미디어와 파생물은 워크트리 밖에 둔다 | 정본은 git에만 두고 미디어·파생물·기기 상태는 워크트리 밖 세 자리에 두며, 실험은 허브 서버 하나가 보여 주는 작업 공간에서 하고 작업 공간마다 쓰는 주체는 하나다 | 승인됨 | 부분 대체: ADR-0004 「결정」에서 매체 목록을 `media/manifest.jsonl` 한 파일로 둔다는 조항 | — |
