# 설치하기

내 컴퓨터에 발표 허브를 설치하고, 덱을 담을 폴더를 마련해 첫 덱을 만드는 데까지 갑니다. 연구실 사람들과 덱을 함께 쓰려면 3번에서 [연구실 저장소에 합류](#연구실-저장소에-합류하기)합니다.

누가 띄워 둔 허브의 주소를 받았다면 설치하지 않아도 됩니다. 브라우저로 주소를 열고 [작업 방식](workflow.md)으로 갑니다. 내 덱을 따로 만들거나 내 컴퓨터의 에이전트에게 덱을 맡기려면 설치합니다.

## 에이전트에게 맡기기

Claude Code나 Codex 같은 에이전트를 쓰면 아래 글을 그대로 붙여 넣습니다. 직접 설치하려면 [필요한 프로그램](#1-필요한-프로그램)부터 읽습니다. Windows에서는 [Ubuntu를 먼저 설치](#windows)하고, 그 안에서 에이전트를 실행합니다.

```text
https://github.com/bet-lab/presentation-hub 의 docs/guide/setup.md 를 읽고
이 컴퓨터에 발표 허브를 순서대로 설치해 줘.
관리자 암호가 필요한 명령은 내가 직접 실행할 테니 그때 알려 줘.
Git에 적을 이름과 이메일은 나에게 물어봐.
끝나면 node scripts/setup/check.mjs 의 결과와 허브 주소를 보여 줘.
```

연구실 저장소에 합류할 때는 운영하는 사람에게 받은 주소를 넣어 한 줄을 더합니다.

```text
덱 폴더는 연구실 저장소 <저장소 주소> 에 합류하는 방법으로 만들어 줘.
```

## 1. 필요한 프로그램

운영체제에 맞는 것 하나만 따라 합니다. 끝나면 터미널을 닫고 새로 엽니다. 그래야 방금 설치한 `pnpm`을 찾습니다.

### Linux

Ubuntu와 Debian의 명령입니다. 다른 배포판이면 같은 프로그램과 Google Chrome을 그 배포판의 방법으로 설치합니다.

```sh
sudo apt update
sudo apt install -y git curl ffmpeg libatomic1
curl -fsSL https://get.pnpm.io/install.sh | sh -
```

Ubuntu 22.04에 들어 있는 Git 2.34로는 덱을 저장할 수 없습니다. `git --version`이 2.36보다 낮으면 새 판을 설치합니다.

```sh
sudo add-apt-repository -y ppa:git-core/ppa
sudo apt install -y git
```

### macOS

[Homebrew](https://brew.sh/ko/)를 먼저 설치한 뒤 실행합니다.

```sh
brew install git ffmpeg
curl -fsSL https://get.pnpm.io/install.sh | sh -
```

### Windows

허브는 Windows에서 바로 실행되지 않습니다. Windows가 제공하는 WSL로 Ubuntu를 설치하고, 그 안에서 허브를 실행합니다.

1. PowerShell을 관리자 권한으로 열고 `wsl --install -d Ubuntu-24.04`를 실행합니다.
2. 컴퓨터를 다시 시작합니다.
3. 시작 메뉴에서 Ubuntu를 열고, 안내에 따라 사용자 이름과 암호를 정합니다.
4. 그 창에서 [Linux](#linux)의 명령을 실행합니다. 이 문서의 나머지 명령도 모두 Ubuntu 창에서 실행합니다.

허브와 덱은 Ubuntu의 홈 폴더(`~`)에 둡니다. Windows의 드라이브(`/mnt/c`)에 두면 저장할 수 없습니다. 허브 화면은 평소 쓰는 Windows의 브라우저로 엽니다.

## 2. 허브 설치하기

1. Git에 이름과 이메일을 적습니다. 뒤에서 [예제로 시작할 때](#예제로-시작하기) 첫 기록을 만드는 데 씁니다. 이미 적었으면 건너뜁니다.

   ```sh
   git config --global user.name "홍길동"
   git config --global user.email "gildong@example.com"
   ```

2. 허브를 내려받아 빌드합니다.

   ```sh
   git clone https://github.com/bet-lab/presentation-hub.git ~/presentation-hub
   cd ~/presentation-hub
   pnpm runtime set node "$(cat .node-version)" -g
   pnpm install
   pnpm exec playwright install chrome
   pnpm build
   ```

   세 번째 줄은 허브가 쓰는 판의 Node를 설치합니다. Chrome을 설치하는 줄은 관리자 암호를 물을 수 있습니다. 이미 Chrome이 있으면 그 줄은 건너뜁니다. 빌드하는 동안 `deprecated`라고 적힌 경고가 여러 줄 나오지만 그대로 두어도 됩니다.

3. 빠진 것이 없는지 봅니다.

   ```sh
   node scripts/setup/check.mjs
   ```

   이 명령은 확인만 하고 아무것도 바꾸지 않습니다. ‘필요’로 나온 줄은 이어지는 설명이나 명령대로 해결합니다. 아직 허브를 띄우지 않았으므로 ‘떠 있는 허브가 없습니다’는 그대로 두어도 됩니다.

## 3. 덱 폴더 만들기

덱은 허브와 다른 폴더에 둡니다. 허브 폴더는 새 판을 받을 때마다 바뀌고, 누구나 볼 수 있는 공개 저장소이기 때문입니다. 둘 중 하나를 고릅니다.

- 혼자 쓰거나 먼저 연습하려면 [예제로 시작하기](#예제로-시작하기)를 따릅니다. 덱은 내 컴퓨터에만 있습니다.
- 연구실 사람들과 덱, 슬라이드, 테마를 함께 쓰려면 [연구실 저장소에 합류하기](#연구실-저장소에-합류하기)를 따릅니다. 서로의 덱을 열어 보고 복제해 쓸 수 있습니다.

두 폴더는 이름이 다르므로 한 컴퓨터에 함께 둘 수 있습니다. 연습부터 하고 나중에 합류해도 됩니다.

### 예제로 시작하기

예제 덱 두 개와 예제 테마를 복사합니다. `~/my-decks`가 이미 있으면 `mkdir`에서 멈추고 있던 파일은 바뀌지 않습니다.

```sh
cd ~/presentation-hub
mkdir ~/my-decks &&
git archive HEAD:examples/content | tar -x -C ~/my-decks &&
git -C ~/my-decks init -b main &&
git -C ~/my-decks add . &&
git -C ~/my-decks commit -q -m "Start from the examples" &&
pnpm content:link ~/my-decks
```

마지막 줄은 이 폴더에서 일하는 에이전트가 덱 만드는 법을 찾아 읽도록 허브의 스킬을 잇습니다.

이 폴더의 파일은 직접 고치지 않습니다. 허브가 파일을 고치고 그때마다 Git에 기록합니다. 덱에 넣은 그림과 영상도 이 폴더의 `.git` 안에 있으니, 백업할 때는 폴더를 통째로 복사합니다.

### 연구실 저장소에 합류하기

1. 저장소를 운영하는 사람에게 내 GitHub 아이디를 알려 줍니다. GitHub의 초대 메일이 오면 수락하고, 저장소 주소를 받습니다.
2. GitHub에 로그인하는 프로그램 `gh`를 설치합니다. Linux와 Windows의 Ubuntu에서는 `sudo apt install -y gh`, macOS에서는 `brew install gh`를 실행합니다.
3. GitHub에 로그인합니다.

   ```sh
   gh auth login --hostname github.com --web
   gh auth setup-git
   ```

   첫 명령이 물으면 `HTTPS`와 `Yes`를 고릅니다. 터미널에 나온 여덟 자리 코드를 브라우저에 적고 허락합니다. 브라우저가 열리지 않으면 함께 나온 주소를 직접 엽니다. 둘째 명령은 허브가 덱을 주고받을 때 이 로그인을 쓰게 합니다.

4. 저장소를 받고 스킬을 잇습니다. `<저장소 주소>`에는 `https://github.com/`으로 시작하는 주소를 적습니다.

   ```sh
   git clone <저장소 주소> ~/lab-decks
   cd ~/presentation-hub
   pnpm content:link ~/lab-decks
   ```

`~/lab-decks`의 파일은 직접 고치지 않고, 그 폴더에서 `git pull`, `git commit`, `git push`도 하지 않습니다. 기록하고 주고받는 일은 모두 허브가 합니다.

## 4. 허브 띄우기

```sh
cd ~/presentation-hub
PRESENTATION_CONTENT=~/my-decks HOST=127.0.0.1 PORT=3000 pnpm start
```

연구실 저장소에 합류했으면 둘째 줄 대신 이 줄을 실행합니다. `HUB_SYNC_REMOTE=origin`이 있어야 다른 사람과 덱을 주고받습니다.

```sh
PRESENTATION_CONTENT=~/lab-decks HUB_SYNC_REMOTE=origin HOST=127.0.0.1 PORT=3000 pnpm start
```

브라우저에서 `http://127.0.0.1:3000`을 엽니다. Windows에서도 같은 주소를 Windows의 브라우저로 엽니다. 예제로 시작했으면 덱 목록에 예제 덱 두 개가 나옵니다.

연구실 저장소면 연구실의 덱이 나옵니다. 처음에는 그림이나 영상을 쓴 덱에 ‘검사 실패’와 ‘그리지 못했습니다’가 나오는데, 아직 그 파일을 받지 않아서입니다. 화면 위쪽의 ‘동기화 대기’를 누르고 ‘지금 동기화’를 눌러 받습니다. ‘동기화 중’이 ‘동기화됨’으로 바뀌면 모두 받은 것입니다. 처음 한 번은 1분 넘게 걸릴 수 있습니다. 받기 전에는 실험을 라이브에 합칠 수 없습니다. 누르지 않아도 5분 뒤에는 저절로 받기 시작합니다.

허브는 이 터미널이 열려 있는 동안만 떠 있습니다. 끌 때는 `Ctrl+C`를 누르고, 다시 쓸 때는 같은 명령을 실행합니다. 이 주소는 내 컴퓨터에서만 열립니다. 늘 켜 두고 다른 기기에서도 열려면 [서비스로 띄웁니다](#늘-켜-두고-다른-기기에서-열기).

## 5. `hub` 명령 잇기

에이전트는 `hub` 명령으로 덱을 만들고 검사합니다. 새 터미널을 열어 한 번만 실행합니다.

```sh
ln -sf ~/presentation-hub/build/hub.js "$(pnpm bin -g)/hub"
```

허브가 떠 있는 채로 다시 점검합니다.

```sh
cd ~/presentation-hub
node scripts/setup/check.mjs
```

‘떠 있는 허브에 저장할 수 있습니다’와 ‘필요한 것을 모두 갖췄습니다’가 나오면 설치가 끝났습니다.

## 6. 첫 덱 만들기

에이전트를 덱 폴더(`~/my-decks`나 `~/lab-decks`)에서 열고 부탁합니다.

```text
hello 라는 덱을 새로 만들어 줘.
제목 한 장, 글과 그림이 나란한 한 장, 차트 한 장이면 돼.
라이브에 합치기 전에 확인할 화면 주소를 알려 줘.
```

에이전트는 라이브를 건드리지 않는 사본인 실험을 만들어 그 안에서 작업합니다. 알려 준 주소를 열어 보고 마음에 들면 라이브에 합쳐 달라고 합니다. 연구실 저장소에서는 합친 덱이 모두에게 가므로, 연습으로 만든 덱은 합치지 않고 둡니다.

직접 고치려면 덱 목록에서 덱의 ‘편집’을 눌러 편집기를 엽니다. 무엇을 직접 고치고 무엇을 에이전트에게 맡길지, [저장소를 함께 쓸 때](workflow.md#저장소를-함께-쓸-때) 무엇을 지킬지는 [작업 방식](workflow.md)에 있습니다.

## 새 판 받기

띄워 둔 허브를 `Ctrl+C`로 끈 뒤 실행하고, 다시 띄웁니다. 내 덱은 바뀌지 않습니다. 연구실 저장소에 합류했으면 `~/my-decks`를 `~/lab-decks`로 바꿔 적습니다.

```sh
cd ~/presentation-hub
git pull
pnpm install
pnpm build
pnpm content:link ~/my-decks
node scripts/setup/check.mjs
```

## 늘 켜 두고 다른 기기에서 열기

터미널을 닫아도 허브가 떠 있게 하고, 휴대폰이나 다른 컴퓨터에서 여는 방법입니다. 내 컴퓨터에서만 쓰면 건너뜁니다. Windows의 Ubuntu에서는 컴퓨터를 켤 때 Ubuntu가 함께 켜지지 않아 이 방법을 쓰지 않습니다.

1. 허브를 띄울 컴퓨터와 열어 볼 기기에 [Tailscale](https://tailscale.com/download)을 설치하고 같은 네트워크에 로그인합니다. Tailscale 관리 화면의 ‘DNS’에서 ‘HTTPS Certificates’를 켭니다.
2. Linux면 로그아웃해도 서비스가 남게 합니다.

   ```sh
   sudo loginctl enable-linger "$(id -un)"
   ```

3. 터미널에 띄워 둔 허브를 `Ctrl+C`로 끄고 설치합니다. macOS면 `linux`를 `macos`로 바꾸고 `--serve-sudo`를 뺍니다.

   ```sh
   cd ~/presentation-hub
   ops/linux/install.sh --name decks --port 3000 --https-port 8443 --content ~/my-decks --serve-sudo
   ```

   연구실 저장소면 `--content ~/lab-decks --sync-remote origin`을 줍니다. 몇 분 걸리고, 끝나면 ‘주소:’ 줄에 다른 기기에서 열 주소가 나옵니다. 이미 쓰는 포트라고 멈추면 다른 번호를 줍니다.

이 주소는 같은 Tailscale 네트워크에 있는 기기에서만 열립니다. 허브에는 로그인이 없으므로, 주소를 여는 사람은 누구나 덱을 고치고 지울 수 있습니다. 누가 고쳤는지는 그 기기에서 Tailscale에 로그인한 사람의 이름으로 이력에 남습니다. 이메일은 남기지 않습니다.

새 판을 받을 때는 `git pull` 뒤에 같은 설치 명령을 다시 실행합니다. macOS에서는 `node ops/macos/auto-update.mjs on`을 한 번 실행하면, 허브를 쓰지 않을 때 새 판이 저절로 설치됩니다. 계속 쓰느라 밀린 판은 오전 4시대에 화면이 열려 있어도 설치됩니다. 이 기능을 쓰려면 `gh`로 GitHub에 로그인해 있어야 하고, 끄려면 같은 명령에 `on` 대신 `off`를 씁니다. Linux에서는 설치 명령에 `--auto-update`를 붙이면 새 판이 나올 때마다 허브가 스스로 바뀝니다. 더는 쓰지 않으려면 `ops/linux/uninstall.sh --name decks --serve-sudo`를 실행합니다. 덱은 지워지지 않습니다. 옵션과 로그의 자리는 [서비스 설치 안내](../../ops/README.md)에 있습니다.

## 막혔을 때

먼저 허브 폴더에서 `node scripts/setup/check.mjs`를 실행합니다. ‘필요’로 나온 줄부터 해결합니다.

| 보이는 것 | 할 일 |
| --- | --- |
| `pnpm: command not found` | 터미널을 새로 엽니다. 그래도 같으면 [필요한 프로그램](#1-필요한-프로그램)의 pnpm 설치 줄을 다시 실행합니다 |
| ‘고치는 사람의 이름을 알 수 없어 저장하지 않았습니다’ | 사람 계정이 아니라 태그로 Tailscale에 등록한 기기입니다. 자기 계정으로 로그인한 기기에서 엽니다. 허브가 있는 기기라면 `http://127.0.0.1:<포트>`로 엽니다 |
| `libatomic.so.1`을 찾을 수 없다는 오류 | `sudo apt install -y libatomic1`을 실행합니다 |
| `Author identity unknown` | [허브 설치하기](#2-허브-설치하기)의 1번대로 Git에 이름과 이메일을 적고, [예제로 시작하기](#예제로-시작하기)의 마지막 두 줄을 다시 실행합니다 |
| `git clone`에서 `Repository not found` | 초대를 수락했는지, `gh auth status`에 나온 아이디가 초대받은 아이디인지 확인합니다 |
| `EADDRINUSE` | 3000번 포트를 다른 프로그램이나 먼저 띄운 허브가 쓰고 있습니다. `PORT=3100`처럼 다른 번호로 띄우고, `hub`를 쓰는 터미널에서 `export HUB_SERVER=http://127.0.0.1:3100`을 실행합니다 |
| 허브 화면에 ‘읽기 전용’이 나오고 저장되지 않음 | 점검 명령이 알려 주는 까닭을 봅니다. 예제를 보고 있으면 [허브 띄우기](#4-허브-띄우기)의 명령으로 다시 띄웁니다 |
| 덱 목록에 ‘저장을 재개하려면 관리자 확인이 필요합니다’가 나옴 | 아래 사유를 허브 관리자에게 전달합니다. 관리자가 설정을 확인하고 서버를 다시 시작하면 ‘상태 다시 확인’을 누릅니다. 훅 사유는 [전역 훅을 쓰는 기기](../handbook/operations.md#전역-훅을-쓰는-기기)를 봅니다 |
| 허브 화면에 ‘허브 밖에서 파일이 바뀌어’로 시작하는 알림이 나오고 저장되지 않음 | 덱 폴더의 파일을 허브 밖에서 고쳤다는 뜻입니다. ‘변경 검토’를 눌러 바뀐 파일을 확인하고 ‘받아들이기’나 ‘버리기’를 고릅니다 |
| 저장, 새 덱, 삭제를 멈췄다는 알림에 ‘변경 검토’ 단추가 없음 | 함께 나온 까닭을 읽습니다. 덱 폴더에 직접 만든 파일이 있으면 다른 곳으로 옮기고 ‘상태 다시 확인’을 누릅니다 |
| 연구실 저장소인데 화면 위쪽에 동기화 상태가 없음 | `HUB_SYNC_REMOTE=origin` 없이 띄운 것입니다. 허브를 끄고 [허브 띄우기](#4-허브-띄우기)의 연구실 저장소용 명령으로 다시 띄웁니다 |
| ‘동기화 멈춤’이나 ‘올리지 못함’ | 눌러서 까닭을 읽습니다. 고친 내용은 내 컴퓨터에 저장되어 있습니다. Git 원격에서 가져오거나 올리지 못했다고 나오면 인터넷 연결과 `gh auth status`를 확인하고 ‘지금 동기화’를 누릅니다. 허브를 띄운 터미널의 `failed: sync`가 든 줄에 까닭이 있습니다. `REMOTE_LOGIN`은 로그인이나 쓰기 권한, `REMOTE_MISSING`은 저장소 주소나 보는 권한, `REMOTE_UNREACHABLE`은 인터넷 연결입니다. 그림이나 영상이 아직 올라오지 않았다고 나오면 기다립니다. 그 파일을 넣은 사람의 허브가 동기화하면 저절로 이어서 받습니다. 충돌했다고 나오면 [저장소를 함께 쓸 때](workflow.md#저장소를-함께-쓸-때)를 봅니다 |

해결되지 않으면 점검 명령의 출력 전체와 오류 글을 에이전트에게 보여 주거나, 허브를 운영하는 사람에게 보냅니다.

## 연구실 저장소를 운영하는 사람에게

1. 초대하기 전에 내 허브를 `HUB_SYNC_REMOTE=origin`으로 띄워 ‘동기화됨’을 확인합니다. 그래야 덱에 쓴 그림과 영상까지 GitHub에 올라가 새로 온 사람이 받을 수 있습니다. `HUB_MEDIA_STORE` 폴더를 쓰던 허브면 [그림·영상을 폴더에서 원격으로 옮기기](../handbook/operations.md#매체를-폴더에서-원격으로-옮기기)를 먼저 합니다.
2. GitHub 저장소의 ‘Settings’에 있는 ‘Collaborators’ 화면에서 새로 올 사람을 초대합니다. 권한을 고르는 칸이 있으면 쓰기(Write)를 고릅니다. 저장소에 쓸 수 있는 사람이 만든 컴포넌트는 모두의 컴퓨터에서 실행되므로 신뢰하는 사람만 초대합니다.
3. 저장소 주소와 이 문서의 주소를 보냅니다.
4. `main`에 바로 올리는 것을 막는 브랜치 규칙은 두지 않습니다. 허브가 `main`에 직접 올립니다.
5. 내 허브를 새 판으로 바꾸면 모두에게 새 판을 받으라고 알립니다. 새 판에서 저장한 덱을 옛 판이 열지 못할 수 있습니다.

## 이 문서를 따라 설치하는 에이전트에게

- 명령을 위에서부터 하나씩 실행하고, 실패하면 다음으로 넘어가지 않습니다. 오류 글을 사람에게 그대로 보여 줍니다.
- 암호를 대화창으로 받지 않습니다. `sudo`가 암호를 물으면 그 명령을 사람에게 건네 직접 실행하게 합니다.
- 이미 있는 것을 덮어쓰지 않습니다. `~/presentation-hub`, `~/my-decks`, `~/lab-decks`가 있으면 먼저 안을 보고, 이어 쓸지 다른 이름으로 만들지 묻습니다. Git에 이름과 이메일이 이미 있으면 그대로 둡니다.
- 연구실 저장소의 주소를 받았으면 [연구실 저장소에 합류하기](#연구실-저장소에-합류하기)를, 받지 못했으면 [예제로 시작하기](#예제로-시작하기)를 따릅니다. `gh auth login`은 사람이 브라우저에서 허락해야 끝나므로 사람에게 건네 직접 실행하게 합니다.
- 허브를 띄우는 명령은 끝나지 않고 계속 돕니다. 에이전트가 띄우면 에이전트를 닫을 때 함께 꺼질 수 있으므로, 사람이 새 터미널을 열어 실행하게 명령을 건넵니다.
- 연구실 저장소에 합류했으면 `hub` 명령을 이은 뒤 `~/lab-decks`에서 `hub sync`를 실행합니다. ‘라이브 동기화 완료’가 나와야 그림과 영상까지 받은 것입니다.
- 허브 폴더의 파일을 고쳐서 문제를 풀지 않습니다. 허브의 결함으로 보이면 오류와 점검 결과를 사람에게 알립니다.
- 덱 폴더로 허브를 띄운 채 `node scripts/setup/check.mjs`를 실행해 ‘떠 있는 허브에 저장할 수 있습니다’가 나오고 `hub --help`가 실행되면 끝난 것입니다. 허브가 꺼져 있어도 종료 코드는 0이므로 종료 코드만 보지 않습니다. 허브 주소와 다시 띄우는 명령을 사람에게 알려 줍니다.
