# 허브 서비스 운영

허브를 macOS 에서는 사용자 LaunchAgent 로, Linux 에서는 systemd 사용자 서비스로 띄우고, 테일넷 전용 HTTPS 주소(Tailscale Serve)로 연다. 서비스는 `pnpm build` 가 만든 프로덕션 빌드(`build/index.js`)를 `node` 로 실행하고 `127.0.0.1` 에만 묶는다. Vite 개발 서버는 쓰지 않는다. 운영 규칙은 Handbook의 [허브 서비스 운영](../docs/handbook/operations.md#허브-서비스-운영)이 정본이고, 정상 동작의 확인 절차와 기록은 [허브 서비스 확인](../docs/checks/hub-service.md)에 있다.

이 폴더에는 기기의 경로, 호스트 이름, 포트를 적지 않는다. 모두 설치할 때 받는다.

## 파일

| 파일 | 하는 일 |
| --- | --- |
| `macos/install.sh`, `linux/install.sh` | 설치의 들머리. 그 기기의 운영체제에 맞는 것을 부른다 |
| `macos/uninstall.sh`, `linux/uninstall.sh` | 걷기의 들머리 |
| `macos/platform.sh`, `linux/platform.sh` | launchd 와 systemd 를 다루는 법, 서비스 정의와 상태 폴더의 자리 |
| `macos/presentation-hub.plist.template` | LaunchAgent 의 틀. 설치 스크립트가 자리 표시를 채운다 |
| `macos/auto-update.mjs` | 머지된 새 판을 macOS의 허브 서비스에 저절로 올린다([macOS 의 자동 갱신](#macos-의-자동-갱신)) |
| `linux/presentation-hub.service.template` | systemd 유닛의 틀 |
| `linux/update.sh` | 설치한 허브를 원격의 새 판으로 바꾼다. 타이머가 부르고, 손으로도 돌린다 |
| `linux/try-build.mjs` | 새로 빌드한 허브를 도는 허브와 겹치지 않게 띄워 본다. `update.sh` 가 부른다 |
| `linux/presentation-hub.update.service.template`, `linux/presentation-hub.update.timer.template` | 업데이트 유닛과 타이머의 틀 |
| `shared/install.sh` | 설치의 차례. 빌드, 서비스 등록, Serve 항목 하나 더하기, 확인 |
| `shared/uninstall.sh` | 걷기의 차례. 그 서비스와 그 Serve 항목만 걷는다 |
| `shared/common.sh` | 이름과 포트의 규칙, 잠금, 설치 기록과 Serve 상태 읽기 |
| `shared/render-definition.mjs` | 받은 값을 plist 나 유닛에 맞게 옮겨 틀의 자리를 채우기 |
| `shared/storage-root.mjs` | 허브와 내용의 실제 경로 쌍으로 캐시와 데이터 위치 선택 |
| `shared/update-status.mjs` | 스스로 하는 업데이트의 마지막 결과를 서비스의 데이터 폴더에 남긴다([마지막 결과](#업데이트의-마지막-결과)) |

`macos/` 와 `linux/` 에는 운영체제마다 다른 것만 둔다. 안전 규칙은 `shared/` 에서만 고친다.

## 설치와 다시 설치

자동 굽기 검증과 썸네일에는 공식 Chrome이 필요하다. 설치 스크립트는 브라우저를 설치하지 않는다. Chrome이 없으면 체크아웃에서 의존성을 설치한 뒤 `pnpm exec playwright install chrome`으로 준비한다. 검증기가 `@playwright/test`를 불러오므로 개발 의존성도 유지한다.

```sh
ops/macos/install.sh --name <이름> --port <포트> --https-port <포트> [--checkout <경로>] [--content <경로>] \
  [--sync-remote <원격 이름> [--media-store <경로>]] [--serve-sudo]
```

Linux 에서는 `ops/linux/install.sh` 를 같은 인자로 부르고, `--auto-update` 를 더 줄 수 있다. 처음 설치하기 전에 [Linux 에서 먼저 할 일](#linux-에서-먼저-할-일)을 본다.

- **이름.** 소문자·숫자·하이픈이다. 라이브 허브는 `live` 처럼 짧게 둔다.
- **포트 고르기.** `--port` 는 서버가 듣는 `127.0.0.1` 의 포트, `--https-port` 는 테일넷 HTTPS 포트다. 1–65535 의 수를 0 없이 시작하는 꼴로 쓴다. `tailscale serve status --json` 과 `netstat -an -p tcp`(Linux 는 `ss -ltn`)로 비어 있는 값을 고른다. 설치 스크립트도 두 포트를 빌드하기 전과 바꾸기 직전에 보고, 다른 프로그램이 쓰거나 쓰는지 읽지 못하면 그것을 건드리지 않고 멈춘다([아래 2번](#설치와-다시-설치)). 같은 이름을 다른 포트로 다시 설치하지 않는다. 포트를 바꾸려면 먼저 `uninstall.sh` 로 걷는다.
- **체크아웃.** 없으면 이 스크립트가 든 체크아웃이다. 서비스의 `WorkingDirectory` 가 이 폴더를 가리키므로, 서비스가 도는 동안 그 체크아웃을 지우지 않는다. 오래 띄울 라이브 허브는 오래 남는 체크아웃(`main`)을 가리키게 한다.
- **Git 이력이 없는 아카이브.** 세대 키를 계산할 때 허브 판으로 `package.json` 의 `version` 을 쓴다. 같은 버전의 아카이브를 같은 절대 경로에 덮어쓰면 세대 키가 바뀌지 않을 수 있다. 버전을 바꾸거나 다른 위치에 풀고 그 경로를 `--checkout` 으로 지정한다.
- **내용 폴더.** 없으면 허브의 `examples/content` 다. 생략했을 때도 링크를 푼 절대 경로를 서비스 정의(plist 나 유닛)의 `PRESENTATION_CONTENT` 에 기록한다.
- **동기화.** `--sync-remote` 에 내용 저장소의 원격 이름을 준다. 커밋과 매체가 모두 그 원격으로 오간다. 매체를 원격 대신 폴더로 주고받을 때만 `--media-store` 에 미리 만들어 둔 폴더를 더 준다. 그 폴더가 이 기기에 있으면 [사본](../docs/handbook/operations.md#허브-서비스-운영)을 다른 기기에 따로 둔다. 서비스 정의에는 `HUB_SYNC_REMOTE` 와, 폴더를 주었으면 링크를 푼 절대 경로인 `HUB_MEDIA_STORE` 로 기록한다. 폴더를 쓰던 서비스에서 `--media-store` 를 빼기 전에 [매체를 원격으로 옮긴다](../docs/handbook/operations.md#매체를-폴더에서-원격으로-옮기기). 둘 다 빼고 다시 설치하면 동기화가 꺼진다. Linux 에서는 유닛의 `UnsetEnvironment` 로 받지 않은 설정을 지워, 사용자 systemd 의 환경에 같은 이름의 값이 있어도 켜지지 않는다. 예제 내용에는 쓸 수 없다. 내용 폴더는 저장소의 맨 위이고 `main` 브랜치여야 한다. 서버가 받지 않는 내용 폴더나 원격, 매체 폴더면 빌드하기 전에 까닭을 내고 멈춘다. 원격에 접속해 보지는 않는다. 폴더의 조건과 동기화의 동작은 Handbook의 [기기 설정](../docs/handbook/operations.md#기기-설정)에 있다.
- **Serve 의 권한.** `--serve-sudo` 를 주면 Serve 에 항목을 더하는 명령과, 설치가 중간에 멈춰 그것을 되돌리는 명령만 `sudo` 로 부른다. 나머지는 모두 지금 계정으로 한다. Serve 를 바꿀 권한이 이미 있으면 주지 않는다. `sudo` 로 그 명령을 부를 수 있는지는 빌드하기 전에 확인하고, 암호가 필요하면 그때 묻는다. 빌드하는 동안 `sudo` 의 확인이 만료되면 Serve 를 다시 읽기 전에 한 번 더 묻는다. Serve 를 바꾸는 명령은 암호를 묻지 않는 `sudo -n` 으로 부른다. 읽은 뒤에 암호를 기다리면 그사이 다른 사람이 더한 항목을 덮어쓸 수 있기 때문이다.
- **스스로 업데이트.** Linux 에서 `--auto-update` 를 주면 원격의 `main` 을 때마다 보고 [스스로 새 판으로 바꾼다](#스스로-새-판으로-바꾸기). 빼고 다시 설치하면 꺼진다. macOS 는 이 인자를 받지 않는다. 발표하는 기기에서 돌아, 발표 도중에 스스로 다시 뜨면 안 되기 때문이다. 대신 아무도 쓰지 않을 때를 기다려 올리는 [macOS 의 자동 갱신](#macos-의-자동-갱신)을 따로 켠다.
- `--dry-run` 은 확인만 하고, 바꿀 일을 `would:` 줄로, 훅 진단값을 제외한 서비스 정의를 그 뒤에 낸다. 두 포트를 듣는 프로그램이 있는지는 실제로 설치할 때만 본다.

스크립트가 하는 일은 차례대로 다음과 같다.

1. 체크아웃의 `.node-version` 과 서비스가 실행할 Node 의 판이 같은지 본다. 다르면 멈춘다. 서비스 정의에는 링크를 푼 Node 의 실제 경로를 적어, 패키지 관리자가 `node` 링크를 다른 판으로 옮겨도 서비스가 조용히 다른 판으로 돌지 않게 한다. Node 판을 올린 뒤에는 다시 설치한다.
2. 두 포트를 다른 프로그램이 쓰는지 본다. 하나라도 쓰면 멈춘다.
   - `--https-port` 는 Serve 에 다른 대상이 걸려 있거나, 다른 기기에서 닿는 주소에서 듣는 프로그램이 있으면 쓰는 것으로 본다. Tailscale 은 Serve 에 걸린 포트로 온 테일넷 연결을 모두 가로채므로, 이미 듣던 프로그램에 테일넷으로는 닿지 못하게 된다. 이 허브의 대상(`http://127.0.0.1:<포트>`)이 Serve 에 이미 있으면 그대로 둔다. 그 항목이 Funnel 로 인터넷에 열려 있으면 멈춘다.
   - `--port` 는 `127.0.0.1` 로 온 연결을 이 서비스가 아닌 프로그램이 받으면 쓰는 것으로 본다. 다른 계정의 프로그램도 센다. 다른 Serve 항목이 이미 `--port` 로 이어져 있어도 멈춘다. 끈 프로그램의 항목이 남아 있으면 허브가 그 주소로도 열리기 때문이다. 이미 설치한 허브를 다시 설치할 때는 그런 항목을 알리기만 하고, 인터넷에 열린 항목이면 멈춘다.
3. `pnpm install --frozen-lockfile && pnpm build`. 서비스가 실행할 Node 로 돌린다. 끝나면 Serve 와 `--port` 를 다시 본다.
4. 서비스 정의를 쓰고 띄운다. 같은 이름이 이미 떠 있으면 내렸다가 새 정의로 띄운다. 정의는 소유자만 읽는 파일(0600)이고, `plutil -lint` 나 `systemd-analyze verify` 를 통과해야 쓰던 정의를 바꾼다.
   - macOS 는 `~/Library/LaunchAgents/dev.presentation-hub.<이름>.plist` 를 `launchctl bootstrap gui/<uid>` 로 올린다. `RunAtLoad` 와 `KeepAlive` 가 켜져 있어 로그인하면 켜지고 비정상 종료 뒤 다시 켜진다. `ProcessType` 은 `Interactive` 다. 적지 않으면 macOS 가 서비스와 서비스가 띄운 Git·빌더의 CPU 와 디스크를 줄여, 다른 작업으로 바쁜 기기에서 저장이 몇 배 느려진다.
   - Linux 는 `~/.config/systemd/user/dev.presentation-hub.<이름>.service` 를 `systemctl --user enable` 로 걸고 `restart` 로 띄운다. 부팅하면 켜지고, 서비스가 끝나면 까닭과 횟수를 가리지 않고 2초 뒤 다시 켜진다(`Restart=always`, `StartLimitIntervalSec=0`). 내릴 때는 서버에만 먼저 알려 하던 저장을 마치게 하고, 서버가 끝나면 남은 자식(Git, 빌더, Chrome)을 끝낸다(`KillMode=mixed`).
5. 서비스가 `127.0.0.1:<포트>` 에서 답하면 `--https-port` 를 다시 본다. 여전히 비었고 그 포트에서 듣는 프로세스가 이 서비스이면 `tailscale serve --bg --https=<포트> http://127.0.0.1:<포트>` 로 항목 하나만 더한다. 더하기 전에 설치 기록(`service.json`)에 포트와, 그 항목을 이 설치가 만들었는지(`serveOwned`)를 적는다. 더하지 못하면 기록을 앞의 값으로 되돌리고 멈춘다. 그 항목이 이미 있으면 앞선 기록의 값을 그대로 잇는다. 다만 설치하는 사이에 한 번이라도 비어 있었으면, 뒤에 생긴 항목은 이 설치가 만든 것으로 적지 않는다. `serveOwned` 가 없는 이전 판의 기록도 없는 채로 남긴다. 기록에는 체크아웃, 내용 폴더, 동기화 설정, `node`·`pnpm`·`git`·`tailscale` 의 경로도 적는다. 업데이트가 같은 설정으로 다시 설치할 때 읽는다. 같은 이름의 설치와 걷기, 업데이트는 상태 폴더의 잠금(`.lock`)으로 한 번에 하나만 돈다. 걷기는 상태 폴더가 아직 없어도 잠근다. 잠금은 잡은 스크립트의 pid 를 가리키는 링크라, 스크립트가 강제로 끝나 남은 잠금은 다음에 도는 스크립트가 치운다. 이전 판이 남긴 잠금은 폴더다. 같은 이름의 설치나 걷기가 돌고 있지 않은지 보고 그 폴더를 지운다.
6. 테일넷 HTTPS 주소가 200 으로 답하는지 본다. 서비스나 `tailscaled` 가 막 다시 떴으면 잠깐 답하지 않을 수 있어 다섯 번까지 묻는다. 그사이 Serve 와 `--port` 의 주인이 바뀌지 않았는지 한 번 더 보고, 서비스의 pid 와 주소를 낸다.

띄운 뒤(4~6)에 멈추면 까닭을 가리지 않고 서비스를 그대로 두어도 되는지 본다. 아래 두 경우에는 서비스를 내리고 정의를 지운다. 이번 설치가 더한 Serve 항목은 걷고, 전부터 있던 항목과 남이 만든 항목은 그대로 둔다. 그 밖에는 서비스와, 더했으면 Serve 항목까지 남기고 멈춘다. 까닭을 고치고 다시 설치하거나 `uninstall.sh` 로 걷는다.

- 허브로 이어지는 Serve 항목이 Funnel 로 인터넷에 열려 있다.
- 다른 프로그램이 `--port` 를 차지했다. 그대로 두면 다시 뜨기를 되풀이하거나 다음에 로그인할 때 다시 떠서, 그 프로그램이 잠깐 꺼진 사이에 포트를 차지한다. 서비스의 pid 나 듣는 프로세스를 읽지 못한 것만으로는 내리지 않는다.

허브 코드를 갱신할 때는 체크아웃이 `main` 을 받은 뒤 같은 명령을 다시 돌린다. 빌드와 재시작 동안에는 허브를 쓸 수 없다. 한 체크아웃으로 서비스를 여럿 띄웠으면(예제 내용용과 실제 내용용처럼) 서비스마다 다시 돌린다. 설치는 체크아웃의 빌드를 새로 쓰지만 그 이름의 서비스만 다시 올리므로, 다시 돌리지 않은 서비스는 옛 빌드를 실은 채로 남는다. 서비스가 지금 도는 커밋은 `curl -fsS http://127.0.0.1:<port>/api/hub/build` 의 `revision` 이다. Linux 의 허브는 `--auto-update` 로, macOS 의 허브는 [자동 갱신](#macos-의-자동-갱신)으로 이 일을 스스로 하게 할 수 있다.

### 스스로 새 판으로 바꾸기

Linux 에서 `--auto-update` 를 주어 설치하면 타이머가 켜진 뒤 약 3분, 그 뒤로는 앞 회차가 끝나고 약 10분마다 `linux/update.sh` 가 돈다. 새 판이 없으면 아무 말 없이 끝난다. 지금 바로 받으려면 손으로 돌린다.

```sh
ops/linux/update.sh --name <이름>
```

한 회차가 하는 일은 다음과 같다.

1. 원격 `origin` 의 `main` 이 체크아웃의 커밋보다 나아갔는지 본다. 바뀐 파일이 `docs/`, `tests/`, `.github/` 와 맨 위의 `*.md` 뿐이면 다시 띄우지 않는다.
2. 체크아웃 옆의 `<체크아웃>.next` 에서 새 판을 빌드한다. 도는 허브의 폴더는 건드리지 않는다. 빌드한 허브를 빈 포트에서 예제 내용과 빈 저장 폴더로 띄워 `/decks` 가 200 으로 답하고 장면이 빌드되는지 본 뒤 끝낸다.
3. 앞 판과 새 판의 `install.sh` 가 지금 이 기기에서 될지 먼저 본다. 매체 폴더, 내용 저장소의 브랜치와 원격, linger, Serve 항목, HTTPS 주소, 서비스 정의를 쓸 디스크 가운데 하나라도 어긋나면 도는 허브를 그대로 두고 까닭을 남긴다. 까닭을 고치면 다음 회차가 바꾼다.
4. 내용 저장소의 마지막 커밋이 2분 안이거나 도는 허브의 덱 목록을 받지 못하면 다음 회차로 미룬다. 여섯 번 미뤘으면 더 기다리지 않는다. 예제 내용이면 보지 않는다.
5. 빌드하는 사이에 사람이 허브를 내리거나 체크아웃을 고치지 않았는지 다시 본 뒤, 서비스를 내리고 체크아웃을 `<체크아웃>.previous` 로, `<체크아웃>.next` 를 체크아웃의 자리로 이름을 바꾼다. 새 판의 `install.sh` 가 설치 기록의 값으로 서비스를 띄우고 HTTPS 주소까지 확인한다. 체크아웃의 경로가 그대로라 캐시와 데이터도 그대로 쓴다.
6. 새 판이 뜨지 않거나, 바꾸기 전에 읽히던 덱이 읽히지 않으면 이름과 서비스 정의를 되돌려 앞 판을 띄운다. 그사이 기기의 사정이 달라져 앞 판의 `install.sh` 도 멈추면 서비스만 띄우고, 설치를 마칠 명령을 로그에 낸다. 허브로 이어지는 자리가 인터넷에 열려 있거나 다른 프로그램이 `--port` 를 쓰면 서비스도 띄우지 않는다.

물러난 `<체크아웃>.previous` 는 다음 업데이트가 다시 쓴다. 폴더 하나에 의존성까지 약 700 MB 가 든다.

켜기 전에 알아 둘 것이 있다.

- **체크아웃은 이 허브만 쓰는 클론이어야 한다.** `main` 이 아니거나, 커밋하지 않은 파일이나 stash 가 있거나, 어느 브랜치에든 원격에 없는 커밋이 있거나, 다른 워크트리가 딸려 있거나, 다른 서비스도 그 체크아웃으로 돌면 바꾸지 않고 까닭을 남긴다. 옆 폴더(`<체크아웃>.next`, `<체크아웃>.previous`)도 업데이트만 쓴다. 다른 서비스가 거기서 돌면 바꾸지 않는다. 내용 폴더도 체크아웃 밖에 둔다. `--auto-update` 로 설치할 때 먼저 본다.
- **`main` 에 들어간 것이 곧 그 허브에 설치된다.** 뜨지 않거나 덱을 읽지 못하는 판만 저절로 되돌아간다.
- **Node 는 스스로 바꾸지 않는다.** 새 판의 `.node-version` 이 다르면 바꾸지 않고 까닭을 남긴다. 그 판을 깔고 체크아웃에서 `git pull` 한 뒤 새 경로를 `HUB_NODE` 에 주어 다시 설치한다.
- **`sudo` 와 Serve.** 업데이트는 `sudo` 를 쓰지 않고 Serve 를 바꾸지 않는다. Serve 항목이 사라졌으면 더하지 않는다.
- **훅 진단값을 받는 서비스에는 켤 수 없다.** 진단값은 기록해 두지 않으므로 스스로 다시 설치할 수 없다.
- **사람이 내려 둔 허브는 띄우지 않는다.** 폴더를 바꾸다가 강제로 끝난 회차의 뒤처리만 예외다. 그때는 누가 내렸는지 가릴 수 없어 다음 회차가 허브를 띄운다.

문제가 생겨 바꾸지 못한 회차는 0 이 아닌 값으로 끝나 systemd 에 실패로 남는다. 새 판이 없거나, 저장을 피해 미뤘거나, 사람이 내려 둔 허브면 0 으로 끝난다. 잘되고 있는지와 까닭은 이렇게 본다.

```sh
systemctl --user list-timers "dev.presentation-hub.$name.update.timer"
systemctl --user status "dev.presentation-hub.$name.update.service"
journalctl --user -u "dev.presentation-hub.$name.update" -n 50
```

- **같은 커밋을 다시 해 보기.** 빌드하지 못했거나 되돌린 커밋은 상태 폴더의 `update/failed` 에 까닭과 함께 적고, `main` 이 더 나아갈 때까지 다시 해 보지 않는다. 의존성을 설치하지 못했거나, 메모리나 디스크가 모자라 멈췄거나, 앞 판의 설치도 함께 멈췄거나, 회차가 강제로 끝난 것은 커밋의 잘못인지 알 수 없어 세 번까지 다시 해 본 뒤에 적는다. 커밋이 아니라 그 기기의 문제였으면 까닭을 고치고 `update/failed` 를 지운 뒤 `update.sh` 를 돌린다. 마지막 빌드와 설치의 기록은 `update/build.log` 와 `update/install.log` 에 있다.
- **바꾸다가 끊겼을 때.** 전원이 꺼지거나 강제로 끝나 체크아웃이 없거나 허브가 내려가 있어도, 다음 회차가 알아보고 새 판을 마저 띄우거나 앞 판으로 되돌린다. 기다리지 않으려면 `systemctl --user start "dev.presentation-hub.$name.update.service"` 를 돌린다. 앞 판을 띄우지 못했으면 손으로 할 명령을 로그에 낸다.
- **끄기.** `--auto-update` 를 빼고 다시 설치하거나 `uninstall.sh` 로 걷는다. 남은 `<체크아웃>.next` 나 `<체크아웃>.previous` 는 스크립트가 알리고, 더 쓰지 않으면 사람이 지운다.

### macOS 의 자동 갱신

macOS 에서는 아무도 허브를 쓰지 않을 때 새 판을 저절로 받게 할 수 있다. 서비스를 설치한 체크아웃에서 켜고 끈다. `gh` 로 GitHub 에 로그인해 있어야 한다.

```sh
node ops/macos/auto-update.mjs on     # 5분마다 도는 LaunchAgent 를 건다
node ops/macos/auto-update.mjs off    # 걷는다. 허브 서비스는 그대로 둔다
node ops/macos/auto-update.mjs run --now   # 화면이 열려 있어도 지금 한 번 올린다
```

- **올리는 판.** 원격 `main` 의 새 커밋 열 개 가운데 CI 의 `check` 와 `e2e-chrome` 이 성공한 가장 새것이다. 아직 돌고 있거나 실패한 커밋은 건너뛴다. `git pull` 로 체크아웃만 먼저 옮긴 판도 검사를 통과해야 올린다.
- **올리는 서비스.** 이 체크아웃을 `WorkingDirectory` 로 쓰는 서비스 모두다. 포트, 내용 폴더, 동기화, 훅 진단값은 설치된 정의에서 읽어 `install.sh` 에 그대로 다시 준다. 다른 체크아웃을 가리키는 PoC 는 건드리지 않는다. 켤 때는 서비스가 지금 체크아웃의 판으로 돈다고 보므로, `git pull` 을 했다면 설치까지 마친 뒤에 켠다.
- **올리는 차례.** 새 판은 `~/Library/Caches/presentation-hub-update/` 의 작업 폴더에서 미리 빌드하고, 그 판의 `install.sh --built --check` 로 설치 조건과 HTTPS 주소를 확인한다. 이 확인의 요청은 허브를 쓰는 것으로 세지 않는다. 그동안 도는 허브의 파일은 건드리지 않는다. 그 뒤에도 허브가 비어 있으면 체크아웃을 옮기고, 빌드를 바꿔 끼우고, 서비스마다 `install.sh --built` 로 다시 띄운다.
- **올리는 때.** 어느 서비스도 쓰지 않을 때다. 빌드하기 전과 바꿔 끼우기 직전에 서버의 `/activity.json` 을 본다. 답하는 중인 요청, 끝나지 않은 쓰기, 열린 알림 연결이 없고, 마지막 요청 뒤 10분, 발표 화면을 연 뒤 4시간이 지났으면 비었다고 본다. 요청을 남기고 답을 기다리는 발표 화면은 알림 연결을 열어 둔다. 그 밖의 발표 화면은 연 뒤로 서버에 상태를 묻지 않으므로 시간으로 가린다. 밀린 판은 기기의 시각으로 오전 4시대에 화면이 열려 있어도 올린다. 답하는 중인 요청이나 끝나지 않은 쓰기가 있으면 이때와 `--now` 에도 끊지 않고 다음 회차로 미룬다. 4시대에 기기가 잠들어 있으면 깨어난 뒤 비었을 때 올린다.
- **실패하면.** 준비하다 실패하면 허브는 지금 판으로 계속 돈다. 바꿔 끼우다 실패하거나 도중에 끊기면 체크아웃과 앞 빌드를 되돌리고 서비스마다 다시 띄운다. 그래도 답하지 않는 서비스는 5분마다 다시 띄워 본다. 실패한 판은 한 시간 뒤에 다시 해 본다. 체크아웃이 `main` 이 아니거나, 원격에 없는 커밋이나 커밋하지 않은 스테이징이 있거나, 직접 고친 파일이 새 판과 겹치거나, 새 판이 다른 Node 를 요구하면 허브를 그대로 둔다. 모두 macOS 알림으로 한 번 알린다.
- **로그와 기록.** 로그는 `~/Library/Logs/presentation-hub/auto-update.log`, 서비스마다 도는 커밋과 하던 일은 `~/Library/Application Support/presentation-hub/.auto-update/state.json` 에 있다. 바꿔 끼우는 동안에는 이 파일에 훅 진단값이 든 서비스 정의도 적히므로 출력하거나 공유하지 않는다. 켜 둔 채로 `install.sh` 를 손으로 돌려도 된다. `off` 는 도는 갱신이 끝나기를 기다린 뒤 끄고 기록을 지운다.

Node 판을 올리거나 체크아웃을 옮겼으면 서비스를 다시 설치한 뒤 `on` 도 다시 돌린다.

### 업데이트의 마지막 결과

두 업데이트 명령은 회차가 끝날 때마다 서비스의 데이터 폴더(`HUB_DATA_DIR`)에 `update.json` 을 새로 쓴다. 허브의 「허브 정보」가 이 파일을 읽어 새 판이 있는지와 왜 아직 올리지 못했는지를 보인다. 기기에 로그인하지 않고 `curl -fsS <허브 주소>/api/hub/update` 로도 읽는다.

| 칸 | 값 |
| --- | --- |
| `checkedAt` | 마지막으로 확인한 시각 |
| `target` | 받을 커밋. `current` 와 `updated` 에서는 올라가 있는 커밋이다. 원격에 닿지 못했으면 `null` |
| `result` | `current`(받을 것이 없음), `updated`(이번에 올림), `waiting`(다음 회차에 다시 봄), `failed`(그 커밋을 올리지 못했거나 사람이 고쳐야 함) |
| `reason` | 아래 낱말 가운데 하나. `current` 와 `updated` 에서는 `null` |
| `since` | 밀리기 시작한 시각. 까닭이나 받을 커밋이 바뀌어도 올릴 때까지 이어 간다 |
| `failure` | 마지막으로 올리지 못한 커밋과 까닭. 같은 커밋을 다시 시도하지 않는 회차가 이것을 보고 까닭을 적는다. 화면은 읽지 않는다 |

| `result` | `reason` | 뜻 |
| --- | --- | --- |
| `waiting` | `in-use` | 허브를 쓰는 중이다 |
| | `no-answer` | 허브가 답하지 않아 쓰는 중인지 알 수 없다(macOS) |
| | `editing` | 내용을 방금 저장했다 |
| | `checks` | 새 판의 CI 가 끝나지 않았다(macOS) |
| | `checks-failed` | 새 판의 CI 가 실패했다(macOS) |
| | `checks-unread` | 새 판의 CI 결과를 GitHub 에서 읽지 못했다(macOS) |
| | `offline` | Git 원격에 닿지 못했다 |
| | `packages` | 새 판의 의존성을 내려받지 못했다(Linux) |
| | `stopped` | 사람이 서비스를 내려 두었다 |
| | `busy` | 다른 설치나 업데이트가 도는 중이다 |
| | `retry` | 끝내지 못해 다음 회차에 다시 해 본다 |
| `failed` | `build` | 새 판을 빌드하거나 띄워 보지 못했다 |
| | `rolled-back` | 올렸다가 이전 판으로 되돌렸다 |
| | `node` | 새 판이 다른 Node 를 요구한다 |
| | `checkout` | 체크아웃이 올릴 수 있는 상태가 아니다 |
| | `install` | 기기의 설치 조건이 맞지 않는다 |
| | `unknown` | 그 밖의 까닭 |

기기의 경로와 오류 원문은 적지 않는다. 그것은 업데이트의 로그에서 본다. 타이머나 LaunchAgent 가 걸려 있을 때만 쓰고, 끄면 지운다. 남겨 두면 하루 뒤부터 확인이 멈췄다고 보인다. 타이머를 걷은 뒤 손으로 다시 설치해도 지운다. 손으로 새 판을 설치했으면 기록이 실패로 남아 있어도 「허브 정보」는 도는 커밋을 보고 「최신 버전」이라고 적는다.

### Linux 에서 먼저 할 일

systemd 를 쓰는 Linux 에서 돈다. `systemctl`, `systemd-analyze`, `loginctl`, `ss`, `curl` 이 있어야 한다.

- **로그아웃해도 남게 한다.** 서비스를 띄울 계정에서 `sudo loginctl enable-linger "$(id -un)"` 를 한 번 실행한다. 꺼져 있으면 그 계정이 모두 로그아웃할 때 허브도 꺼지고, 재부팅한 뒤에는 누가 로그인할 때까지 뜨지 않는다. 설치 스크립트는 이 설정을 스스로 바꾸지 않고, 꺼져 있으면 멈춘다.
- **그 계정으로 직접 로그인한다.** `sudo -u` 나 `su` 로 바꾼 셸은 그 계정의 systemd 에 닿지 못한다. SSH 로 들어가도 된다.
- **Serve 를 바꿀 권한을 본다.** Linux 의 Tailscale 은 root 와, 기기마다 하나인 운영자 계정에만 Serve 의 변경을 허락한다. 둘 다 아니면 `--serve-sudo` 를 준다. 여러 사람이 쓰는 기기에서 운영자를 자기 계정으로 바꾸면 쓰던 사람이 권한을 잃는다.
- **Node 를 nvm 같은 도구로 설치했으면** `HUB_NODE` 에 `.node-version` 과 같은 판의 실행 파일을, `HUB_PNPM` 에 `pnpm` 의 경로를 준다. 빌드와 서비스가 모두 그 Node 로 돈다. 서비스는 셸 설정을 읽지 않으므로 정의에 적힌 경로만 쓴다.
- **여러 사람이 계정을 가진 기기면** 그 계정들이 `127.0.0.1` 의 포트에 바로 닿는다는 것을 알고 띄운다. 예제 내용은 읽기 전용이라 바꿀 수 없다. 쓰기를 열기 전에 볼 것은 Handbook 의 [접근 경계](../docs/handbook/operations.md#허브-서비스-운영)에 있다.
- **여러 사람이 고치는 실제 내용이면** 허브만 쓰는 계정을 만들고, 원격에는 그 내용 리포에만 쓸 수 있는 배포 키로 붙는다. 내용의 장면은 코드이고 이 계정으로 실행되므로, 다른 로그인이 있는 계정으로 띄우면 그 로그인까지 읽을 수 있다. 배포판의 Git 이 2.36 보다 낮거나 `ffmpeg` 가 없으면, 새 Git 과 `pnpm`, `ffmpeg`, `ffprobe` 를 한 폴더에 놓고 그 폴더를 `PATH` 의 맨 앞에 둔 채로 설치한다. 서비스는 그때 찾은 `git` 과 `pnpm` 의 폴더와 시스템 폴더에서만 명령을 찾는다. `ffmpeg` 가 없으면 영상을 등록하지 못한다.

## 중단된 저장과 버리기

워크트리의 Git 디렉터리에 `hub-write.json` 또는 `hub-restore`가 남아 있으면 허브는 공용 훅과 워크트리 표시를 다시 설치하지 않는다. 버리기가 중단된 경우 `hub-restore/`에만 원문이 남을 수 있다. 파일과 인덱스, 기록과 잠금을 보존한다. 쓰기 권한을 잃었다면 기존 훅과 표시, 전달 설정을 확인하고 원래 권한을 복구한 뒤 다시 시작한다. [저장 복구 절차](../docs/handbook/operations.md#저장)에 따라 파일을 대조하고 끊긴 버리기는 다시 검토한다.

## Git 잠금 확인

1. 서비스에 지정한 내용 워크트리에서 `git rev-parse --path-format=absolute --git-path index.lock`과 `git rev-parse --path-format=absolute --git-path refs/heads/main.lock`으로 위치를 확인한다. 연결 워크트리에서는 두 잠금의 관리 폴더가 다르다. 위치나 진단값을 로그에 붙이지 않는다.
2. 같은 저장소의 다른 워크트리도 포함해 실행 중인 Git 작업과 편집기, 허브를 확인한다. 해당 작업을 실행한 사람에게 완료 여부를 확인한다. 다른 Git의 잠금이나 소유자를 모르는 잠금을 지우거나 옮기지 않는다. 오래된 시각, 비어 있는 파일, 열린 핸들이 없다는 사실만으로 종료를 판단하지 않는다.
3. 진행 중인 작업이 끝나면 검토 화면에서 다시 확인한다. 허브의 인덱스 잠금은 같은 파일의 두 이름과 소유 프로세스 종료를 확인할 때만 큐에서 회수한다. 중단된 작업의 잠금이 계속 남으면 쓰기를 멈추고 저장소 관리자가 만든 주체와 중단 시점을 확인한다. 자신이 실행한 작업이 비정상 종료한 증거가 있고 다른 쓰기 주체를 모두 멈춘 경우에만 그 작업의 소유자가 원문·인덱스·중단 기록을 보존하고 자기 잠금을 별도 안전한 위치로 격리한다. 확인할 수 없으면 그대로 두고 복구를 보류한다.
4. 시작 복구가 보류됐으면 원인을 해결한 뒤 서버를 다시 시작한다. `HEAD`, 작업 파일과 인덱스를 대조하고 [쓰기 중지 사유](../docs/handbook/operations.md#쓰기-중지-사유-확인)에 따라 새로 검토한다. 이전 요청을 자동으로 다시 보내지 않는다.

강제 종료 뒤 Git 관리 폴더에 `hub-pending-*`, `hub-index-*` 또는 복구 준비·정리 중이던 폴더가 남을 수 있다. 허브는 이런 폴더를 스스로 치우지 않으며, 바꾸기 전의 원문이 들어 있을 수 있다. 이름만 보고 지우지 않는다. 다른 장치의 파일 교체는 중단될 수 있으므로 작업 파일과 워크트리별 Git 디렉터리를 같은 파일 시스템에 둔다.

## 전역 훅 전달 확인

기본 Git 훅 경로를 쓰면 이 절을 건너뛴다. `[content-landing] read-only: core.hooksPath`가 서비스 로그에 나오면 기존 전역 설정을 보존한 채 읽기 전용으로 둔다. 쓰기 검토 응답의 `disabled`나 쓰기 요청의 403은 거절 이유와 조치 방법을 안내한다. 중단 기록이 남으면 `blocked`가 우선하므로 기록을 보존한다. 아래 조건을 모두 확인할 수 있는 관리자만 쓰기를 활성화한다.

1. 전역 `pre-commit`과 그 훅이 읽거나 실행하는 파일, Git 설정을 검토한다. 모든 저장소와 브랜치에서 공용 `hooks/pre-commit`으로 넘기며 그 훅이 거절하면 커밋도 실패해야 한다. 숨은 분기나 확인하지 못한 의존 파일이 있으면 실행하지 않는다. 진단은 별도 임시 Git에서 실제로 전역 훅을 실행한다. 설치 스크립트와 서버가 자동으로 진단하지 않는다.

   `core.hooksPath`는 전역 설정 한 건이어야 한다. 저장소별 재정의와 별도 `pre-commit` 등록은 허용하지 않는다. 실행 파일은 일반 파일이거나 그 파일을 직접 가리키는 링크여야 한다. 실행 파일과 의존 파일은 합쳐서 32개 이하, 각각 1 MiB 이하이고 하드 링크가 하나여야 한다. 소유자는 서비스 계정 또는 root이고 그룹과 다른 사용자에게 쓰기 권한이 없어야 한다. 부모 폴더의 소유자와 쓰기 권한도 확인하며 공유 쓰기 폴더에는 sticky bit가 필요하다. 경로는 링크를 푼 실제 부모 폴더를 사용한다.

2. 서비스를 실행하는 계정으로 허브 체크아웃에 들어간다. `id -un`과 `HOME`이 해당 계정과 홈 폴더인지 확인한다. 서비스의 설정 여부는 macOS면 같은 GUI 로그인 세션에서 `launchctl getenv XDG_CONFIG_HOME`으로, Linux면 `systemctl --user show-environment | grep '^XDG_CONFIG_HOME='`으로 본다. 설정돼 있으면 진단 셸에도 같은 값을 내보내고, 서비스에 없으면 `unset XDG_CONFIG_HOME`으로 진단 셸에서도 뺀다. 경로나 환경 전체를 로그에 복사하지 않는다.
3. 설치할 때와 같은 옵션으로 미리보기에서 서비스의 `PATH`만 읽는다. 아래 셸 변수에 실제 이름, 포트 두 개와 별도 내용 폴더를 먼저 지정한다. `--checkout`을 쓴다면 해당 폴더에서 실행하고 설치 인자에도 같은 경로를 준다. 동기화를 쓴다면 `--sync-remote`를, 폴더를 지정했다면 `--media-store`도 `args`에 넣는다.

   ```bash
   set +x
   unset HUB_WRITER_HOOK_PROOF
   args=(--name "$name" --port "$port" --https-port "$https_port" --content "$content")
   service_path=$(ops/macos/install.sh "${args[@]}" --dry-run |
     sed -n '/^<?xml/,$p' |
     plutil -extract EnvironmentVariables.PATH raw -o - -- -) || exit 1
   test -n "$service_path" || exit 1
   (export PATH="$service_path"; command -v git; git --version)
   ```

   Linux에서는 `ops/linux/install.sh`를 부르고, `sed`와 `plutil` 두 줄 대신 `sed -n 's/^Environment="PATH=\(.*\)"$/\1/p'`로 읽는다. 경로에 `%`, 역슬래시, 큰따옴표가 있으면 유닛의 표기(`%%`, `\\`, `\"`)를 원래 글자로 되돌린다.

   표시된 Git 실행 파일과 버전이 서비스에서 쓸 것과 일치하는지 확인한다. 셸 별칭이나 다른 버전 관리 도구를 거치지 않는다. 진단과 설치 사이에 계정, 두 홈 환경 변수, `PATH`나 Git이 달라지면 다시 확인한다.

4. 신뢰를 확인한 전역 훅의 실제 절대 경로를 `hook`에, 전달을 맡는 파일의 실제 절대 경로를 `helper`에 지정한다. 의존 파일이 더 있으면 인자에 빠짐없이 더한다. 훅 파일 하나만 사용하는 경우에는 그 경로 하나만 준다. 진단 출력은 기기 경로가 든 값 한 줄이다. 아래처럼 셸 추적을 끈 채 변수로만 받아 성공한 경우에만 같은 설치에 전달한다.

   ```bash
   (
     set +ax
     unset proof
     proof=$(PATH="$service_path" node scripts/verify-writer-hook.ts --trust "$hook" "$helper") || exit 1
     test -n "$proof" || exit 1
     HUB_WRITER_HOOK_PROOF="$proof" ops/macos/install.sh "${args[@]}"
   )
   ```

   Linux에서는 `ops/linux/install.sh`를 부른다.

설치와 재설치 때 값을 명시한 경우에만 소유자 전용 서비스 정의(0600)의 환경에 넣는다. 기본 예제와 허브 자체에는 넣지 않는다. 설치 스크립트는 미리보기와 설치 기록에 이 값을 남기지 않으며, 설치 중 실행하는 빌드와 시스템 명령에도 전달하지 않는다. 서버는 시작할 때 값을 한 번 읽고 자식 프로세스를 실행하기 전에 환경 변수에서 지운다. 새 값을 적용하려면 서비스를 다시 시작한다. 서비스 정의 전체, 서비스 환경, `launchctl print`와 `systemctl --user show`의 원문은 출력하거나 공유하지 않는다. 이 값을 저장소나 셸 설정에 기록하지 않는다.

전역 설정·경로·파일이 바뀌거나 검증에 실패하면 쓰기를 중단한다. [서버의 쓰기 거절 사유](../docs/handbook/operations.md#전역-훅을-쓰는-기기)를 확인하고, 필요한 경우 관리자가 다시 검토·진단한 뒤 새 값으로 재설치한다. 전달을 그만 쓰려면 변수를 빼고 재설치한다. 기존 설정과 훅을 지우지 않는다.

## 자리

| 무엇 | macOS | Linux |
| --- | --- | --- |
| 서비스 이름 | `dev.presentation-hub.<이름>` | `dev.presentation-hub.<이름>.service` |
| 서비스 정의 | `~/Library/LaunchAgents/dev.presentation-hub.<이름>.plist` | `~/.config/systemd/user/dev.presentation-hub.<이름>.service` |
| 로그(표준 출력과 오류) | `~/Library/Logs/presentation-hub/<이름>.log` | journald(`journalctl --user -u dev.presentation-hub.<이름>`) |
| 업데이트 유닛과 타이머(`--auto-update`) | 없음 | `~/.config/systemd/user/dev.presentation-hub.<이름>.update.service`, `….update.timer` |
| 상태 폴더. 설치 기록(`service.json`), 경로 쌍별 저장 폴더, 업데이트의 상태(`update/`) | `~/Library/Application Support/presentation-hub/<이름>/` | `~/.local/state/presentation-hub/<이름>/` |

저장 폴더는 두 운영체제가 같은 규칙으로 고른다. 첫 설치는 상태 폴더 자체, 다른 허브·내용 쌍은 그 아래 `roots/<해시>/` 다. 그 안의 `cache/`(`HUB_CACHE_DIR`)에 세대·썸네일·비교 그림 캐시가, `data/`(`HUB_DATA_DIR`)에 자동 굽기 결과가 있다.

같은 이름으로 다시 설치할 때 허브와 내용의 실제 경로가 모두 같으면 기존 저장 폴더를 쓴다. 다른 경로 쌍을 거쳐 돌아오거나 서비스를 걷었다가 다시 설치해도 같다. 설치와 `--dry-run` 은 링크를 따라가서 운영체제가 돌려준 폴더 이름을 쓴다. 대소문자나 한글 조합이 달라도 같은 폴더면 한 곳에 보관하고, 파일 시스템이 구분하는 두 폴더면 따로 보관한다. 빌드 중 허브나 내용 폴더가 교체되거나 링크 대상이 바뀌면 설치를 멈춘다.

저장 폴더의 `roots.sha256` 에 두 실제 경로의 해시를 남긴다(`dataDirPath` 와 같은 순서와 형식). 서비스가 지금 쓰는 두 위치는 설치된 서비스 정의의 `HUB_CACHE_DIR` 와 `HUB_DATA_DIR` 로 확인한다. 이전 설치가 다른 표기로 해시를 확정했다면 그 기록과 보관본은 그대로 남기고 현재 경로 쌍에 맞는 폴더를 쓴다.

macOS 의 이전 판에 경로 기록이 없으면 설치 당시의 plist 를 읽고 기존 굽기 보관본의 `.current` 링크와 대조한다. 기록된 폴더가 사라지거나 링크로 바뀌었을 때, 다른 경로 쌍의 보관본이 섞였을 때, 서비스를 걷은 뒤 plist 가 없을 때는 기존 자료를 그대로 두고 `roots/<해시>/` 를 쓴다. 분리할 폴더가 이미 있는데 소유 기록이 없거나 저장 경로에 링크가 있으면 설치를 멈춘다. 자료를 보존한 채 다른 이름과 포트로 설치할 수 있다.

서비스의 기본 환경은 `HOST=127.0.0.1`, `PORT`, `PRESENTATION_CONTENT`, `HUB_CACHE_DIR`, `HUB_DATA_DIR`, `BODY_SIZE_LIMIT`, `PATH` 다. `BODY_SIZE_LIMIT` 은 허브가 받는 가장 큰 요청에 맞춘 2,105,344바이트다. 정하지 않으면 512 KiB 를 넘는 요청이 허브에 닿기 전에 끊긴다. `PATH` 에는 Node 의 폴더, `pnpm` 과 `git` 의 폴더, 시스템 폴더만 넣는다. 빌더가 내용 폴더의 의존성을 `pnpm` 으로 설치하는데, launchd 와 systemd 의 기본 `PATH` 에는 `pnpm` 이 없다. 동기화를 켜면 `HUB_SYNC_REMOTE` 가, 매체 폴더를 지정하면 `HUB_MEDIA_STORE` 도 더 들어간다. Linux 에서는 `FONTCONFIG_FILE` 이 `ops/linux/fonts.conf` 를 가리킨다. 기기의 글꼴 설정에서 글자를 화소에 맞춰 다듬는 것만 끄는 파일이고, 없으면 오프라인 파일의 자동 검사가 글자 가장자리의 차이로 실패할 수 있다.

## 상태 보기와 걷기

설치 시 확인하는 HTTPS 응답과 덱의 발표 준비 상태는 별개다. 라이브 덱 목록에서 「발표 가능」을 확인하고 현재 `HUB_DATA_DIR` 아래 `bakes/<덱 id>/latest/`에서 `deck.html` 또는 `deck.zip`을 복사한다. 비교 실패도 최신 판에 남는다. 실패 기록과 이전 통과본을 읽는 법은 [자동으로 구운 파일 확인](../docs/handbook/operations.md#자동으로-구운-파일-확인)을 따른다.

macOS:

```sh
launchctl print "gui/$(id -u)/dev.presentation-hub.$name" | awk '$1 == "state" || $1 == "pid" { print $1, $3 }'
tail -f ~/Library/Logs/presentation-hub/<이름>.log
ops/macos/uninstall.sh --name <이름> [--serve-sudo] [--dry-run]
```

Linux:

```sh
systemctl --user show "dev.presentation-hub.$name" -p ActiveState -p MainPID -p NRestarts
journalctl --user -u "dev.presentation-hub.$name" -f
ops/linux/uninstall.sh --name <이름> [--serve-sudo] [--dry-run]
```

`uninstall.sh` 는 업데이트 타이머가 켜져 있으면 그것부터 끄고 지운 뒤, 서비스를 내리고 서비스 정의를 지운다. Serve 에서는 설치가 그 항목을 만들었다고 기록했고(`service.json` 의 `serveOwned`) 그 HTTPS 포트가 지금도 이 서비스의 대상으로만 이어질 때 그 항목 하나만 걷는다. 설치 전부터 있던 항목이나 다른 대상은 건드리지 않는다. 기록에 `serveOwned` 가 없으면(이전 판) 누가 만들었는지 모르므로 남기고, 손으로 걷는 명령을 알린다. 다 걷으면 설치 기록을 지우고, 로그와 상태 폴더(캐시, 자동 굽기 결과와 경로 소유 기록)는 남긴다.

## 브랜치 빌드와 PoC

시안이나 PoC 의 브랜치 빌드도 같은 스크립트로 띄운다. 다른 이름과 포트를 주고 `--checkout` 에 그 워크트리를 준다. 보이기가 끝나면 `uninstall.sh` 로 걷는다. 서비스가 그 워크트리를 가리키는 동안에는 그 워크트리를 지우지 않는다.

## 지키는 것

- 기존 Serve 설정은 지우거나 초기화하지 않는다(`tailscale serve reset` 을 쓰지 않는다). 이 허브의 항목 하나만 더하거나 걷는다.
- 기기의 설정은 바꾸지 않는다. Tailscale 운영자와 linger 는 사람이 정한다.
- Tailscale Funnel 은 쓰지 않는다. 주소는 테일넷 안에서만 열린다.
- 바꿔 끼우기(시험): `HUB_NODE`(서비스가 실행할 node), `HUB_PNPM`, `HUB_TAILSCALE`. pnpm 이 스크립트를 돌릴 때 `NODE` 에 자기 실행 파일을 넣으므로 이름에 `HUB_` 를 붙였다. `tests/integration/ops.test.ts` 와 `tests/integration/ops-linux.test.ts` 가 가짜 시스템 명령과 빈 홈 폴더에서 `--dry-run` 과 실제 설치·걷기 절차를, `tests/integration/ops-update.test.ts` 가 임시 Git 원격으로 업데이트를 확인한다.
