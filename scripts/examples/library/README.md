# 규칙을 한눈에 보여 주는 화면

`examples/content/library`의 `reading-patterns`는 「한 칸에서 시작하는 무늬」의 차트, 두 규칙을 비교하는 [웹 페이지](site.html), 생명 게임의 글라이더, 규칙 30 캔버스, 규칙 90 그림을 순서대로 읽는다.

- [발표 원본](cellular-automata.pdf)은 네 쪽이다. 서체는 저장소가 사용하는 Pretendard 1.3.9의 정적 서체를 사용한다. 4쪽 차트는 폭 65의 가운데 한 칸에서 시작해 32세대까지 규칙 30과 90을 직접 계산한다. 범위 밖 칸은 0이다.
- [웹 페이지](site.html)와 캔버스는 기존 공개 덱의 규칙 30과 90 그림을 공유한다. `scripts/examples/make-media.sh`에 그 원본 그림을 만든 방법이 있다.
- 애셋은 넷이다. 규칙 90 그림, `scripts/examples/make-media.sh`로 만든 2초 생명 게임 영상, 발표 PDF에서 잰 색 셋, 웹 페이지의 서체 이름이다. 그림과 영상은 예제 덱이, 색과 서체는 종이 색인 테마가 쓴다.
- 영상은 20×10 격자의 생명 게임을 B3/S23 규칙으로 직접 계산한다. 같은 좌표에서 글라이더의 0~8세대를 세대당 1/3초 동안 보인다. 그림은 첫 세대다.

## 다시 만들기

저장소 루트에서 잠금 파일로 설치한 Node 22.17 이상, Chrome 채널과 libx264가 있는 FFmpeg를 사용한다.

```sh
pnpm install --frozen-lockfile
node --import ./scripts/examples/library/load-types.mjs scripts/examples/make-library.ts
pnpm exec vitest run --project integration tests/integration/public-library-example.test.ts
```

생성기는 제품의 PDF 추출기와 측정기로 색, 글자 크기, 여백, 제목 위치와 차트 계열을 읽고 쪽 그림과 확인 PNG를 쓴다. 산출물을 따로 비교하려면 생성 명령 뒤에 출력할 내용 폴더와 PDF 파일 경로를 차례로 지정한다. 기본 예제의 기존 매체와 캔버스 HTML/JS는 그대로 사용한다. Chrome·FFmpeg 판에 따라 그림·영상 바이트가 달라지면 새 해시를 가리키는 항목과 그 매체·메타를 함께 검토한다.

예제 덱이나 종이 색인 테마, 기본 장면의 모습이 바뀌면 애셋 화면이 싣는 결과 그림(`static/example-results/`)도 다시 만든다. `examples/content/`를 내용 폴더로 연 허브의 주소를 넘긴다.

```sh
node scripts/examples/make-results.ts <허브 주소>
```

예제의 문서 원본은 위 PDF다. 제품의 PDF·추출 JSON 다운로드와 재측정은 기기 원본 매체를 사용한다. 통합 시험은 격리한 Git 기기 저장소에 위 PDF와 추출 JSON을 들여 두 원본을 다시 읽고 공개 예제의 계측과 대조한다.
