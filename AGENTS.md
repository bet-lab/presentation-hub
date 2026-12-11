# AGENTS.md

## Handbook 탐색

- 작업을 시작하기 전에 `docs/handbook/index.md` 를 읽는다. catalog 의 `read or update when` 칸을 이번 작업과 맞춰, 해당하는 topic 만 골라 읽는다.
- catalog 의 role 은 세 가지다. `purpose` 는 목적과 영역별 정본의 자리, `architecture` 는 구조·경계·의존 방향·불변식, `verification` 은 관문의 대상·절차·합격 기준이다.
- 머지 관문은 `verification` topic(`docs/handbook/verification.md`)에서만 가져온다.
- Handbook 은 현재 실재와 채택한 목표를 나눠 적는다. 채택한 목표를 구현이 끝난 것으로 읽지 않는다. 현재 실재는 코드와 설정에서 확인한다.
- 구현이 현재 상태를 바꾸면 같은 PR 에서 해당 Handbook topic 과 `docs/handbook/index.md` 를 맞춘다.
- 결정 기록은 `docs/adr/` 에 있다. 일상 작업에서는 Handbook 만 읽고, 결정을 바꾸거나 근거를 추적할 때만 `docs/adr/index.md` 에서 필요한 기록을 찾아 읽는다.
- 번호가 붙은 결정 기록(`docs/adr/NNNN-*.md`)은 상태가 `제안` 이고 main 에 없을 때만 본문을 고친다. 그 밖에는 상태 행 한 줄만 바꾸고, 결정을 바꾸려면 새 기록을 쓴다. 용어 바꾸기·오타 고치기 같은 일괄 편집에서 번호가 붙은 결정 기록은 뺀다.
