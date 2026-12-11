# presentation-hub

HTML로 발표자료를 만들고 발표하는 허브다.

한 덱 안에 두 가지 장면을 자유롭게 섞는다.

- 랜딩페이지처럼 한 화면이 이어지며 시선이 옮겨 가는 장면
- 전환을 거쳐 넘어가는 낱장 슬라이드

참고할 사이트·IR 덱·발표 자료를 모으고, 거기서 애셋과 스타일을 뽑아 쓰는 자리도 함께 둔다.

## 현재 상태

- 1단계(골격)의 코드가 끝났다. 장면 폴더를 훑어 목록을 만들고, 오프라인 발표의 최소판(구운 HTML을 `file://` 로 열어 키로 넘기고 발표자 보기를 잇는 것)을 Chrome·WebKit·실제 Safari에서 확인했다. 실제 Safari의 `file://` 손 점검은 남아 있다.
- 설계와 단계 계획은 `docs/superpowers/`, 확인 기록은 `docs/checks/`, 에이전트용 규칙은 `AGENTS.md`에 있다.
- 검사: `pnpm check`, `pnpm lint`, `pnpm test:unit`, `pnpm test:integration`, `pnpm test:e2e`, `pnpm build`. 발표하는 Mac에서는 `pnpm test:safari`도 돌린다.

## 정한 것

- 직접 발표가 기본이다. 전체화면으로 띄우고 클리커로 넘긴다.
- HTML 한 파일과 PDF는 내보내기 기능으로 둔다. 구운 HTML 파일을 들고 가서 발표할 수도 있다.
- 이 리포는 공개다. 비공개 발표 내용, 모은 참고 자료, 다른 곳의 발표 자료는 넣지 않는다.
  그것을 어디에 둘지는 설계에서 정한다.
