# ADR-0023: 실제 Safari 실행 확인을 관문에서 뺀다

| | |
| --- | --- |
| **번호** | ADR-0023 |
| **제목** | 실제 Safari 실행 확인을 관문에서 뺀다 |
| **상태** | 승인됨 |
| **결정일** | 2026-12-19 |
| **결정자** | 리포 소유자 |
| **부분 대체** | ADR-0001 「결정 — 축별 채택과 이탈」 축 4에서 검수 층에 실제 Safari를 둔 조항과, 「Trade-off」에서 실제 Safari 확인에 발표하는 기기에서 손이 든다고 한 문장. ADR-0005 「Trade-off」에서 실제 Safari의 `file://` 동작을 발표하는 기기에서 따로 확인한다는 문장과, 「결과」 첫 줄에서 오프라인 최소판을 실제 Safari에서도 확인한다는 부분. ADR-0006 「결과」 첫 줄에서 최소판을 실제 Safari에서도 연다는 부분 |
| **출처** | 2026-12-19 리포 소유자 결정. 발표에 쓰는 브라우저는 대부분 Chrome이나 Edge이므로, 실제 Safari 실행 확인은 앞으로 하지 않고 결정 기록에 남긴다 |

## 맥락

청사진([ADR-0001](0001-blueprint.md) 「결정」 축 4)은 검수 층 가운데 하나로 구운 HTML을 네트워크 없이 `file://` 로 열기와 실제 Safari를 두었다. 발표하는 기기가 macOS이니 발표 브라우저도 Safari라고 보았다. [ADR-0005](0005-two-window-presenter-protocol.md)와 [ADR-0006](0006-bake-inline-and-folder.md)도 오프라인 최소판을 Chromium, WebKit과 함께 실제 Safari에서 확인한다고 적었다. 그래서 오프라인 발표, 장면 계약, 굽기, 발표자 보기를 건드리는 변경은 머지 전에 실제 Safari 검사를 통과해야 했다.

실제 Safari는 CI에서 돌지 않는다. GitHub의 macOS 러너에서는 Safari가 `file://` 을 열지 못하고 캡처 색 공간도 다르다. 그래서 발표하는 Mac에서 두 가지를 손으로 돌렸다. 하나는 평소 쓰는 Safari를 끄고 도는 자동 시험(`pnpm test:safari`)이고, 다른 하나는 네트워크를 끄고 구운 파일을 `file://` 로 여는 손 점검(`docs/checks/safari-manual.md`)이다.

손 점검표에 기록이 있는 열 묶음(2단계 묶음 B부터 3단계 묶음 다까지) 가운데, 자동 시험을 머지 전에 돌린 묶음은 셋(D1, D2, 다)이고 손 점검까지 한 묶음은 하나(D2)다. 넷(C, E1, E2, 나2)은 구운 파일이 `main` 과 같아 돌리지 않았다. 셋(B, 가2, 라)은 소유자 결정으로 미뤘다. 소유자는 묶음 라와 다에서 왜 Safari를 보느냐고 물었다.

2026-12-19 소유자는 발표에 대부분 Chrome이나 Edge를 쓴다고 답했다. 발표 브라우저가 Safari라는 전제가 맞지 않는다. CI의 `e2e-chrome` 잡은 공식 Chrome 채널(`playwright.config.ts` 의 `channel: 'chrome'`), 곧 진짜 Google Chrome으로 관찰용(`@observe`)을 뺀 브라우저 시험을 돌린다. 그 안에는 굽기의 기본값인 두 꼴(`inline` 의 blob URL, `folder`)로 구운 파일을 네트워크를 끈 채 `file://` 로 여는 오프라인 시험(`tests/e2e/offline.spec.ts`)도 든다. Edge는 같은 Chromium 엔진이다. `e2e-webkit` 잡은 macOS 러너에서 Playwright의 WebKit으로 같은 시험을 돌린다.

[ADR-0011](0011-framework-neutral-scene-contract-and-engine-clock.md) 「결과」의 「Chromium과 Safari에서」 실증은 2단계의 한 번짜리 확인이었고, Chrome과 WebKit(Playwright)으로 마쳤다. 이 기록은 그 조항을 바꾸지 않는다.

관련 설계 결정 축: 축 4(검수 진실원).

## 결정

- 실제 Safari 실행 확인을 머지 관문과 단계별 관문에서 뺀다. 실제 Safari 자동 시험(`pnpm test:safari`), `file://` 손 점검, 허브 화면을 실제 Safari로 열어 보기가 여기에 든다. 오프라인 발표, 장면 계약, 굽기, 발표자 보기를 건드리는 변경에도 돌리지 않는다. 5단계(덱 굽기)에도 실제 Safari 관문을 두지 않는다.
- 발표 브라우저는 CI가 본다. `e2e-chrome` 의 진짜 Google Chrome이 그 기준이고, Edge는 같은 엔진이라 이것으로 본다. `e2e-webkit`(Playwright WebKit)은 그대로 둔다. 구운 파일을 네트워크 없이 `file://` 로 여는 검증은 이 두 잡의 오프라인 시험이 맡는다.
- `tests/safari/`, `pnpm test:safari`, `pnpm safari:bake`, `docs/checks/safari-manual.md` 는 지우지 않고 관문이 아닌 도구로 남긴다. 돌리면 결과를 그 점검표에 적을 수 있지만, 결과가 머지를 막지 않는다. 지울지는 소유자가 따로 정한다.
- 실제 Safari 검사를 기다리던 미룬 줄은 닫는다.

## Trade-off

**얻는 것.**

- 굽기, 발표자 보기, 장면 계약을 건드리는 PR이 발표하는 Mac의 Safari와 소유자의 손을 기다리지 않는다.
- 관문이 실제로 발표하는 브라우저(Chrome, Edge)에 맞는다. 그 브라우저는 CI가 모든 코드 PR에서 본다.

**치르는 것.**

- Safari로 발표할 때만 드러나는 차이는 확인하지 않은 채 남는다. 출처가 `"null"` 인 `file://` 문서에서 발표자 창을 열고 잇는 일, 영상 디코딩과 탐색한 자리의 프레임, 팝업 차단이 그렇다. Playwright의 WebKit은 엔진을 Safari와 같이 쓰지만 이 동작들은 보지 않는다.
- 기본 장면 `pan-board` 의 영상 탐색 고침(PR #37)이 실제 Safari에서 보았던 결함(탐색 앞의 프레임을 내는 것)을 고쳤는지는 확정하지 않는다. 단위 시험과 WebKit의 브라우저 시험으로 확인한 상태로 둔다.
- 도구로 남긴 시험은 돌지 않으므로, Safari나 macOS의 판이 올라 깨져도 바로 알지 못한다. 그 시험이 쓰는 도움 파일(정적 서버, WebDriver, 화면 색 읽기)의 통합 시험은 CI의 `check` 잡에서 그대로 돈다.

## 대안

| 대안 | 고르지 않은 이유 |
| --- | --- |
| 실제 Safari를 관문에 그대로 둔다 | 발표 브라우저가 대부분 Chrome이나 Edge라 관문이 실제 발표와 맞지 않는다. 묶음마다 발표하는 Mac에서 손이 든다 |
| 자동 시험만 관문에 남기고 손 점검을 뺀다 | 평소 쓰는 Safari를 꺼야 하는 손은 그대로 든다. 자동 시험은 `file://` 도 네트워크 차단도 보지 못해, 남는 것이 Safari의 차이 가운데 일부뿐이다 |
| 실제 Safari 시험 코드와 점검표를 지운다 | 되돌리기 어렵고, 관문에서 빼는 데 필요하지 않다. Safari로 발표할 일이 생기면 다시 쓸 수 있다 |

## 결과

- Handbook 「검증」에서 오프라인 파일 검증 층, 현재 `main` 관문의 합격 기준, 오프라인 발표 최소 검증판의 절차와 합격 기준, 5단계의 「실제 Safari」 줄, 증거 표를 이 기록에 맞춘다. `AGENTS.md` 와 Handbook의 목록·진행 상태도 맞춘다.
- 설계 문서 2절의 기준 7, 4절의 브라우저, 5.5절의 화면 시험 줄, 17절의 실제 Safari 줄과 CI 문단, 18절의 5단계, 19절과, 허브 화면 계획 10절의 「실제 Safari」 줄, 실행 로드맵 5단계의 작업 5를 이 기록에 맞춘다.
- `docs/checks/safari-manual.md` 의 머리말에 관문이 아니라고 적는다. 지난 묶음의 기록은 그때의 관문에 따른 것이라 그대로 둔다.
- 묶음 계획(`docs/superpowers/plans/2026-12-18-deck-work-first.md`) 「미룬 것」에서 실제 Safari 검사를 기다리던 두 줄(`pan-board` 의 탐색 고침을 실제 Safari에서 재기, 묶음 다의 손 점검)을 닫는다.
- Safari로 발표할 일이 생기면 남겨 둔 시험과 점검표로 그 발표 전에 확인할 수 있다. 그것을 다시 관문으로 둘지는 새 결정 기록으로 정한다.
