# AGENTS.md

이 폴더가 허브 저장소 안의 `examples/content` 이면 이 파일을 따르지 않고 허브 저장소의 `AGENTS.md` 를 따른다. 아래는 이 폴더를 복사해 만든 내용 저장소의 규칙이다.

발표 허브의 내용 저장소다. 덱(`decks/`), 이 내용에서만 쓰는 장면(`scenes/`)과 테마(`themes/`), 모은 참고(`library/`)를 둔다.

- **브랜치가 `main` 인 폴더에서는 파일을 직접 고치지 않고, 상태를 바꾸는 Git 명령(`add`, `commit`, `pull`, `merge`, `checkout`, `push`)도 쓰지 않는다.** 그 폴더가 라이브이고, 떠 있는 허브가 거기에 커밋한다. 저장소를 여럿이 함께 쓸 때 원격과 주고받는 일도 허브가 한다. 직접 만든 변경이 있으면 허브가 저장을 멈춘다.
- **고치는 일은 실험에서 한다.** `hub try <이름>` 이 만든 폴더가 실험이다. 거기서는 파일을 고치고 `hub check` 로 검사한다. 저장과 커밋은 허브가 한다. 화면 주소를 사람에게 보인 뒤 `hub land` 로 라이브에 합친다.
- **작업에 맞는 스킬을 먼저 읽는다.** `.agents/skills/` 와 `.claude/skills/` 의 `presentation-hub-*` 다. 덱은 `authoring-decks`, 장면과 테마 파일은 `authoring-scenes`, 실험과 합치기는 `landing-content` 에 있다. 스킬이 보이지 않으면 허브 폴더에서 `pnpm content:link <라이브 폴더>` 를 실행한다.
- **`hub` 가 허브에 닿지 않으면** 허브가 떠 있는지 사람에게 묻는다. 포트가 3000 이 아니면 `HUB_SERVER` 로 주소를 준다. 설치와 실행은 [설치 안내](https://github.com/bet-lab/presentation-hub/blob/main/docs/guide/setup.md)를 따른다.
