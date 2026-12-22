# 허브 서비스 운영

허브를 macOS 사용자 LaunchAgent 로 띄우고, 테일넷 전용 HTTPS 주소(Tailscale Serve)로 연다. 서비스는 `pnpm build` 가 만든 프로덕션 빌드(`build/index.js`)를 `node` 로 실행하고 `127.0.0.1` 에만 묶는다. Vite 개발 서버는 쓰지 않는다. 운영 규칙은 Handbook의 [허브 서비스 운영](../docs/handbook/operations.md#허브-서비스-운영)이 정본이고, 정상 동작의 확인 절차와 기록은 [허브 서비스 확인](../docs/checks/hub-service.md)에 있다.

이 폴더에는 기기의 경로, 호스트 이름, 포트를 적지 않는다. 모두 설치할 때 받는다.

## 파일

| 파일 | 하는 일 |
| --- | --- |
| `macos/presentation-hub.plist.template` | LaunchAgent 의 틀. 설치 스크립트가 자리 표시를 채운다 |
| `macos/install.sh` | 빌드, 서비스 등록, Serve 항목 하나 더하기, 확인 |
| `macos/storage-root.mjs` | 허브와 내용의 실제 경로 쌍으로 캐시와 데이터 위치 선택 |
| `macos/uninstall.sh` | 그 서비스와 그 Serve 항목만 걷기 |
| `macos/common.sh` | 두 스크립트가 함께 쓰는 것(이름·경로 규칙, Serve 상태 읽기) |

## 설치와 다시 설치

자동 굽기 검증과 썸네일에는 공식 Chrome이 필요하다. 설치 스크립트는 브라우저를 설치하지 않는다. Chrome이 없으면 체크아웃에서 의존성을 설치한 뒤 `pnpm exec playwright install chrome`으로 준비한다. 검증기가 `@playwright/test`를 불러오므로 개발 의존성도 유지한다.

```sh
ops/macos/install.sh --name <이름> --port <포트> --https-port <포트> [--checkout <경로>] [--content <경로>]
```

- **이름.** 소문자·숫자·하이픈이다. 라이브 허브는 `live` 처럼 짧게 둔다.
- **포트 고르기.** `--port` 는 서버가 듣는 `127.0.0.1` 의 포트, `--https-port` 는 테일넷 HTTPS 포트다. 1–65535 의 수를 0 없이 시작하는 꼴로 쓴다. `tailscale serve status --json` 과 `lsof -nP -iTCP -sTCP:LISTEN` 으로 비어 있는 값을 고른다. 설치 스크립트도 그 HTTPS 포트를 다른 대상이 이미 쓰거나 Serve 상태를 읽지 못하면 아무것도 바꾸지 않고 멈추고, `--port` 에서 답하는 프로세스가 이 서비스가 아니면 Serve 에 잇지 않고 멈춘다. 같은 이름을 다른 포트로 다시 설치하지 않는다. 포트를 바꾸려면 먼저 `uninstall.sh` 로 걷는다.
- **체크아웃.** 없으면 이 스크립트가 든 체크아웃이다. 서비스의 `WorkingDirectory` 가 이 폴더를 가리키므로, 서비스가 도는 동안 그 체크아웃을 지우지 않는다. 오래 띄울 라이브 허브는 오래 남는 체크아웃(`main`)을 가리키게 한다.
- **Git 이력이 없는 아카이브.** 세대 키를 계산할 때 허브 판으로 `package.json` 의 `version` 을 쓴다. 같은 버전의 아카이브를 같은 절대 경로에 덮어쓰면 세대 키가 바뀌지 않을 수 있다. 버전을 바꾸거나 다른 위치에 풀고 그 경로를 `--checkout` 으로 지정한다.
- **내용 폴더.** 없으면 허브의 `examples/content` 다. 생략했을 때도 링크를 푼 절대 경로를 plist 의 `PRESENTATION_CONTENT` 에 기록한다.
- `--dry-run` 은 확인만 하고, 바꿀 일을 `would:` 줄로, 쓸 plist 를 그 뒤에 낸다.

스크립트가 하는 일은 차례대로 다음과 같다.

1. 체크아웃의 `.node-version` 과 서비스가 실행할 Node 의 판이 같은지 본다. 다르면 멈춘다. plist 에는 링크를 푼 Node 의 실제 경로를 적어, 패키지 관리자가 `node` 링크를 다른 판으로 옮겨도 서비스가 조용히 다른 판으로 돌지 않게 한다. Node 판을 올린 뒤에는 다시 설치한다.
2. Serve 에서 그 HTTPS 포트를 다른 대상이 쓰는지 본다. 쓰면 멈춘다. 이 허브의 대상(`http://127.0.0.1:<포트>`)이 이미 있으면 그대로 둔다.
3. `pnpm install --frozen-lockfile && pnpm build`.
4. `~/Library/LaunchAgents/dev.presentation-hub.<이름>.plist` 를 쓰고 `launchctl bootstrap gui/<uid>` 로 올린다. 같은 이름이 이미 올라가 있으면 내렸다가 올린다. `RunAtLoad` 와 `KeepAlive` 가 켜져 있어 로그인하면 켜지고 비정상 종료 뒤 다시 켜진다.
5. 서비스가 `127.0.0.1:<포트>` 에서 답하고 그 포트에서 듣는 프로세스가 이 서비스이면, Serve 를 다시 읽어 그 HTTPS 포트가 여전히 비었을 때 `tailscale serve --bg --https=<포트> http://127.0.0.1:<포트>` 로 항목 하나만 더한다. 더하기 전에 설치 기록(`service.json`)에 포트와, 그 항목을 이 설치가 만들었는지(`serveOwned`)를 적는다. 더하지 못하면 기록을 앞의 값으로 되돌리고 멈춘다. 그 항목이 이미 있으면 앞선 기록의 값을 그대로 잇는다. `serveOwned` 가 없는 이전 판의 기록도 없는 채로 남긴다. 같은 이름의 설치와 걷기는 상태 폴더의 잠금(`.lock`)으로 한 번에 하나만 돈다. 걷기는 상태 폴더가 아직 없어도 잠근다. 스크립트가 강제로 끝나 잠금이 남으면, 같은 이름의 설치나 걷기가 돌고 있지 않은지 보고 그 폴더를 지운다.
6. 테일넷 HTTPS 주소가 200 으로 답하는지 보고, 서비스의 pid 와 주소를 낸다.

허브 코드를 갱신할 때는 체크아웃이 `main` 을 받은 뒤 같은 명령을 다시 돌린다. 빌드와 재시작 동안에는 허브를 쓸 수 없다. 한 체크아웃으로 서비스를 여럿 띄웠으면(예제 내용용과 실제 내용용처럼) 서비스마다 다시 돌린다. 설치는 체크아웃의 빌드를 새로 쓰지만 그 이름의 서비스만 다시 올리므로, 다시 돌리지 않은 서비스는 옛 빌드를 실은 채로 남는다.

## 자리

| 무엇 | 자리 |
| --- | --- |
| 서비스 라벨 | `dev.presentation-hub.<이름>` |
| 로그(표준 출력과 오류) | `~/Library/Logs/presentation-hub/<이름>.log` |
| 상태 폴더 | `~/Library/Application Support/presentation-hub/<이름>/`. 설치 기록(`service.json`)과 경로 쌍별 저장 폴더 |
| 저장 폴더 | 첫 설치는 상태 폴더 자체, 다른 허브·내용 쌍은 그 아래 `roots/<해시>/` |
| 세대·썸네일·비교 그림 캐시 | 저장 폴더의 `cache/`(`HUB_CACHE_DIR`) |
| 자동 굽기 결과 | 저장 폴더의 `data/`(`HUB_DATA_DIR`) |

같은 이름으로 다시 설치할 때 허브와 내용의 실제 경로가 모두 같으면 기존 저장 폴더를 쓴다. 다른 경로 쌍을 거쳐 돌아오거나 서비스를 걷었다가 다시 설치해도 같다. 설치와 `--dry-run` 은 링크를 따라가서 운영체제가 돌려준 폴더 이름을 쓴다. 대소문자나 한글 조합이 달라도 같은 폴더면 한 곳에 보관하고, 파일 시스템이 구분하는 두 폴더면 따로 보관한다. 빌드 중 허브나 내용 폴더가 교체되거나 링크 대상이 바뀌면 설치를 멈춘다.

저장 폴더의 `roots.sha256` 에 두 실제 경로의 해시를 남긴다(`dataDirPath` 와 같은 순서와 형식). 서비스가 지금 쓰는 두 위치는 설치된 plist 의 `HUB_CACHE_DIR` 와 `HUB_DATA_DIR` 로 확인한다. 이전 설치가 다른 표기로 해시를 확정했다면 그 기록과 보관본은 그대로 남기고 현재 경로 쌍에 맞는 폴더를 쓴다.

이전 판에 경로 기록이 없으면 설치 당시의 plist 를 읽고 기존 굽기 보관본의 `.current` 링크와 대조한다. 기록된 폴더가 사라지거나 링크로 바뀌었을 때, 다른 경로 쌍의 보관본이 섞였을 때, 서비스를 걷은 뒤 plist 가 없을 때는 기존 자료를 그대로 두고 `roots/<해시>/` 를 쓴다. 분리할 폴더가 이미 있는데 소유 기록이 없거나 저장 경로에 링크가 있으면 설치를 멈춘다. 자료를 보존한 채 다른 이름과 포트로 설치할 수 있다.

서비스의 환경은 `HOST=127.0.0.1`, `PORT`, `PRESENTATION_CONTENT`, `HUB_CACHE_DIR`, `HUB_DATA_DIR`, `PATH` 다. `PATH` 에는 Node 의 폴더, `pnpm` 과 `git` 의 폴더, 시스템 폴더만 넣는다. 빌더가 내용 폴더의 의존성을 `pnpm` 으로 설치하는데, launchd 의 기본 `PATH` 에는 `pnpm` 이 없다.

## 상태 보기와 걷기

설치 시 확인하는 HTTPS 응답과 덱의 발표 준비 상태는 별개다. 라이브 덱 목록에서 「발표 가능」을 확인하고 현재 `HUB_DATA_DIR` 아래 `bakes/<덱 id>/latest/`에서 `deck.html` 또는 `deck.zip`을 복사한다. 비교 실패도 최신 판에 남는다. 실패 기록과 이전 통과본을 읽는 법은 [자동으로 구운 파일 확인](../docs/handbook/operations.md#자동으로-구운-파일-확인)을 따른다.

```sh
launchctl print gui/$(id -u)/dev.presentation-hub.<이름>   # state, pid
tail -f ~/Library/Logs/presentation-hub/<이름>.log
ops/macos/uninstall.sh --name <이름> [--dry-run]
```

`uninstall.sh` 는 서비스를 내리고 plist 를 지운다. Serve 에서는 설치가 그 항목을 만들었다고 기록했고(`service.json` 의 `serveOwned`) 그 HTTPS 포트가 지금도 이 서비스의 대상으로만 이어질 때 그 항목 하나만 걷는다. 설치 전부터 있던 항목이나 다른 대상은 건드리지 않는다. 기록에 `serveOwned` 가 없으면(이전 판) 누가 만들었는지 모르므로 남기고, 손으로 걷는 명령을 알린다. 다 걷으면 설치 기록을 지우고, 로그와 상태 폴더(캐시, 자동 굽기 결과와 경로 소유 기록)는 남긴다.

## 브랜치 빌드와 PoC

시안이나 PoC 의 브랜치 빌드도 같은 스크립트로 띄운다. 다른 이름과 포트를 주고 `--checkout` 에 그 워크트리를 준다. 보이기가 끝나면 `uninstall.sh` 로 걷는다. 서비스가 그 워크트리를 가리키는 동안에는 그 워크트리를 지우지 않는다.

## 지키는 것

- 기존 Serve 설정은 지우거나 초기화하지 않는다(`tailscale serve reset` 을 쓰지 않는다). 이 허브의 항목 하나만 더하거나 걷는다.
- Tailscale Funnel 은 쓰지 않는다. 주소는 테일넷 안에서만 열린다.
- 바꿔 끼우기(시험): `HUB_NODE`(서비스가 실행할 node), `HUB_PNPM`, `HUB_TAILSCALE`. pnpm 이 스크립트를 돌릴 때 `NODE` 에 자기 실행 파일을 넣으므로 이름에 `HUB_` 를 붙였다. `tests/integration/ops.test.ts` 가 가짜 시스템 명령과 빈 홈 폴더에서 `--dry-run` 과 실제 설치·걷기 절차를 확인한다.
