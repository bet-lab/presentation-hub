# presentation-hub

HTML로 발표자료를 만들고, 브라우저에서 고치고, 그대로 발표하는 허브입니다.

![덱 목록 화면. 예제 덱 두 개가 첫 화면 그림과 함께 카드로 놓여 있고, 둘 다 발표 가능으로 표시되어 있다.](docs/guide/images/decks.png)

한 덱에 두 가지 구간을 섞어 씁니다.

- 이어지는 장면: 랜딩 페이지처럼 한 화면이 계속 이어지며 시선이 옮겨 갑니다.
- 낱장: 전환을 거쳐 한 장씩 넘어갑니다.

글, 순서, 발표자 노트는 브라우저의 편집기에서 바로 고칩니다. 새로운 움직임이나 장면은 코드로 짓고, 주로 에이전트에게 맡깁니다. 완성한 덱은 전체화면으로 띄워 발표자 보기와 함께 발표하고, PDF나 서버 없이 열리는 HTML로도 내보냅니다.

## 실행해 보기

Git, [.node-version](.node-version)에 적힌 판의 Node, pnpm, Google Chrome이 필요합니다. 영상을 넣으려면 `ffmpeg`도 설치합니다.

```sh
git clone https://github.com/bet-lab/presentation-hub.git
cd presentation-hub
pnpm install
pnpm build
HOST=127.0.0.1 PORT=3000 pnpm start
```

브라우저에서 `http://127.0.0.1:3000`을 열면 예제 덱 두 개가 나옵니다. 예제는 읽기 전용이라 발표해 볼 수는 있지만 고칠 수는 없습니다.

내 덱을 만들려면 내용을 담을 Git 저장소를 이 저장소 밖에 따로 둡니다. 예제를 복사해 `main` 브랜치에 첫 커밋을 만들고, 그 경로를 `PRESENTATION_CONTENT`에 줍니다. 앞에서 띄운 허브는 `Ctrl+C`로 끄고 실행합니다.

```sh
mkdir ~/my-decks
git archive HEAD:examples/content | tar -x -C ~/my-decks
echo 'node_modules/' > ~/my-decks/.gitignore
git -C ~/my-decks init -b main
git -C ~/my-decks add .
git -C ~/my-decks commit -m "Start from the examples"
PRESENTATION_CONTENT=~/my-decks HOST=127.0.0.1 PORT=3000 pnpm start
```

브라우저에서 고친 내용은 이 내용 저장소에 커밋으로 남습니다. 허브를 늘 켜 두는 방법은 [서비스 운영 안내](ops/README.md)에 있습니다.

## 문서

| 하려는 일 | 읽을 문서 |
| --- | --- |
| 덱을 고치고 발표하기 | [사용 매뉴얼](docs/guide/index.md) |
| 허브를 서비스로 설치하고 갱신하기 | [서비스 운영 안내](ops/README.md) |
| 에이전트에게 덱, 장면, 테마 작업 맡기기 | [skills/](skills/). 내용 저장소에서 일하는 에이전트가 읽습니다 |
| 허브의 코드 고치기 | [AGENTS.md](AGENTS.md)와 [Handbook](docs/handbook/index.md) |

## 이 저장소에 넣지 않는 것

이 저장소는 공개입니다. 비공개 발표 내용, 발표 전 연구 그림과 수치, 모은 참고 자료, 다른 곳의 발표 자료는 별도의 비공개 저장소에 둡니다. 여기에는 허브의 코드와 공개할 수 있는 예제만 있습니다.
