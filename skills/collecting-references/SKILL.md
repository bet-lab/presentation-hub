---
name: presentation-hub-collecting-references
description: 발표 허브의 관리 실험에 공개 웹사이트, 영상 효과 구간, 참고 발표 PDF를 모으거나 웹페이지 제작 허브의 참고를 가져오고 취향 캔버스를 등록할 때 쓴다. ref:site, ref:effect, ref:deck, ref:import, ref:canvas의 입력과 격리, 덱을 다시 재는 --item, 사람의 판정 보존, 저장 확인과 중단된 수집의 --resume을 다룬다.
---

# 참고 자료 모으기

## 작업 사본 준비하기

1. 같은 기기에서 실행 중인 허브와 같은 판의 빌드가 필요하다. `HUB`에 그 허브 폴더의 절대 경로를 넣는다. `hub`가 설치돼 있지 않으면 아래에서 `hub` 대신 `node "$HUB/build/hub.js"`를 쓴다.
2. 서버는 `--server`, 환경 변수 `HUB_SERVER`, 기본값 `http://127.0.0.1:3000` 순으로 고른다. 같은 기기의 `127.0.0.1` HTTP 주소만 쓴다. 서버에 연결할 수 없으면 수집을 시작할 수 없다. 주소와 실행 상태를 확인하고 같은 서버로 다시 연결한다.
3. `hub try research`로 작업할 실험을 인수한다. 출력의 ‘작업 사본’에 나온 폴더로 이동한다. `hub status`에서 변경과 충돌이 없고 저장이 끝났는지 확인한다. 라이브나 직접 만든 워크트리에서는 수집하지 않는다.
4. 원본은 작업 사본 밖에 둔다. 아래 명령은 작업 사본에서 실행한다. 다른 곳에서 실행할 때는 `--checkout "$WORK_COPY"`에 위 사본의 절대 경로를 준다. 상대 입력 파일도 그 사본에서 찾는다. 수집이 끝날 때까지 다른 편집을 멈춘다.

## 입력에 맞는 명령 하나 실행하기

### 공개 사이트

`URL`에 공개 HTTP 또는 HTTPS 주소를 넣는다.

```sh
pnpm --dir "$HUB" ref:site "$URL"
```

화면 수집에는 Chrome, 스크롤 녹화에는 FFmpeg가 필요하다. 새 브라우저 환경에서 첫 화면부터 최상위 문서 끝까지 1280×720씩 찍는다. 마지막은 남은 높이만 찍고 40화면을 넘으면 거절한다. 제목과 서체·색, 화면들, 스크롤 녹화를 확인한다. 창 안의 별도 스크롤 영역이나 늦게 뜨는 내용은 빠질 수 있다.

외부 주소는 이동과 하위 자원까지 공개 대상만 허용한다. 로그인한 창이나 쿠키를 가져오지 않는다. 사내 주소, 인증 정보, WebSocket, 스트리밍 재생목록이 필요한 자료는 쓰지 않는다. 주소와 제목, 로컬 원본의 파일 이름이 항목에 남을 수 있으므로 비밀값이 든 주소나 파일 이름을 피한다.

### 효과 한 구간

`VIDEO`에 로컬 영상 파일, 공개 영상 파일 주소(최대 512 MiB) 또는 공개 웹 페이지 주소를 넣는다. 영상 처리에는 FFmpeg와 ffprobe가 필요하다. 웹 페이지 녹화에는 Chrome도 필요하다.

```sh
pnpm --dir "$HUB" ref:effect "$VIDEO" --from 0.5 --to 1.5
```

시작과 끝은 초 단위다. 시작은 0 이상, 끝은 시작보다 크고 영상 길이 이하여야 한다. 실제 자른 위치는 프레임 간격에 맞춰진다. 웹 페이지는 스크롤 녹화 안의 시간을 쓴다. 초당 24장으로 재생하고 앞뒤에서 각 0.5초 정지하므로 직접 페이지에서 잰 시간과 다를 수 있다. 잘라 낸 구간과 재생본, 대표 그림을 확인한다.

### 참고 덱과 재측정

`PDF`에 로컬 PDF 경로를 넣는다. Keynote나 PowerPoint 자료는 먼저 PDF로 내보낸다.

```sh
pnpm --dir "$HUB" ref:deck "$PDF"
```

1~256쪽을 받는다. 원본과 추출 JSON은 각각 64 MiB까지, 압축한 쪽 그림의 합은 160 MiB까지다. 각 쪽의 너비를 1280픽셀로 맞춘다. 원본 PDF, 추출 JSON, 쪽 그림과 측정선을 겹친 그림을 기기 매체로 보관한다. 문서는 이 명령으로 들인다. 장면의 그림이나 영상 칸에는 넣지 않는다.

쪽 그림과 측정선을 대조해 여백·제목·열·차트를 확인한다. 덱의 색·글자·배치·차트 요약에서 `source`는 PDF 정보(`pdf`), 그림 분석(`image`), 사람이 지정한 값(`manual`)을 구분한다. `spread`는 수치의 최댓값과 최솟값 차이, 범주의 경우 대표값과 다른 쪽의 비율이다. 그림뿐인 쪽은 색과 여백·면적을 추정한다. 글자를 인식하지 않으며 빠진 측정값을 0으로 읽지 않는다.

기존 덱을 다시 잴 때는 `ITEM`에 처음 출력된 `deck-`으로 시작하는 항목 id만 넣는다. 이때 원본 파일 경로를 함께 주지 않는다.

```sh
pnpm --dir "$HUB" ref:deck --item "$ITEM"
```

기기에 보관한 원본을 다시 읽는다. 원본 검증이나 쪽 수 대조에 실패하면 기존 항목을 유지한다. 자동으로 추출한 글과 측정값은 달라질 수 있다. 사람이 붙인 즐겨찾기·판정·이유·메모와 쪽 메모, `source`가 `manual`인 값은 보존한다. 새 파일로 다시 수집하면 별도 항목이 생긴다.

### 웹페이지 제작 허브에서 가져오기

원본 매체가 있는 기기에서 실행한다. `REPO`에는 웹페이지 제작 허브의 체크아웃 또는 앱 폴더, `STATE`에는 그 허브의 상태 폴더를 지정한다. 두 폴더를 읽기만 한다. 저장한 판정이 있는 프로젝트라면 올바른 상태 폴더인지 먼저 확인한다. 판정 파일이 없으면 판정 없이 들이며 다음 가져오기에서 뒤늦게 채우지 않는다.

```sh
pnpm --dir "$HUB" ref:import --repo "$REPO" --state "$STATE" --set sky --item demo/ref-sun
```

- 위 예는 원본의 `sky` 묶음에서 `demo` 프로젝트의 사이트 `sun`만 고른다. `--item`에는 원본 이름이나 slug도 쓸 수 있다. 이름이 겹치면 사이트는 `demo/ref-sun`, 효과는 `demo/fx-sun`처럼 프로젝트와 판정 키를 적는다. 이 허브에서 만든 항목 id와 구분한다.
- `--item`을 빼면 묶음 전체를 읽고 구성원과 순서를 원본에 맞춘다. 한 항목만 고르면 기존 묶음의 다른 구성원은 남는다. `--set`과 `--item`을 모두 빼면 모든 사이트와 효과를 읽는다. 웹페이지 제작 허브에서 지은 페이지 구상은 제외한다.
- 목록은 지원하는 TypeScript 선언과 식만 읽는다. 해석할 수 없는 식이나 잘못된 최신 판정 파일에서 멈추면 원본의 형식과 경로를 확인한다. 원본 코드를 실행하거나 상태 폴더를 수정하지 않는다. 캡처·녹화가 외부 주소에만 있으면 공개 주소에서 내려받는다. 이용 조건이 미상인 자료는 재사용 전에 원래 제공처를 확인한다.
- `collected.how`와 묶음의 `created.how`로 출처를 확인한다. 첫 가져오기에서만 판정을 옮기며 등록되지 않은 까닭은 판정 메모에 붙인다. 같은 프로젝트와 판정 키로 다시 가져오면 이름·주소·수집 노트·매체를 갱신한다. 이곳에서 남기거나 지운 판정·메모, 즐겨찾기와 처음 읽은 색·서체는 유지한다. 항목과 그 항목을 가리키는 참조까지 삭제하거나 원본 키를 바꾸면 새 항목으로 처리한다.

### 취향 캔버스

`CANVAS`에 작업 사본 밖 입력 폴더를 지정한다. 아래 예는 이 사본의 원래 항목이 `site-coast`인 경우다. 실제로는 `--from`에 이곳의 사이트·덱·효과 항목 id를 쓴다. `--slug`를 생략하면 입력 폴더의 마지막 이름을 쓴다. 이미 등록한 이름은 덮어쓰지 않는다.

```sh
pnpm --dir "$HUB" ref:canvas "$CANVAS" --from site-coast --slug coast
```

입력 폴더에 그림 `images/sea.png`를 두고 두 글 파일을 UTF-8로 작성한다. `index.html`에 조각을 한 개 이상 둔다. 조각마다 소문자와 숫자 묶음을 하이픈 하나로 이은 고유 id를 붙인다. 조각을 중첩하지 않는다.

```html
<!doctype html>
<html lang="ko">
<head><meta charset="utf-8"><title>해안의 색</title></head>
<body>
<template id="heading"><h1>바다와 하늘</h1></template>
<template id="sea"><img src="images/sea.png" alt="해안의 청록색"></template>
<main></main>
<script src="canvas.js"></script>
</body>
</html>
```

`canvas.js`는 일반 스크립트 하나다. 문서에 선언한 조각을 복제해 그림을 표시한다.

```js
for (const template of document.querySelectorAll('template')) {
  document.querySelector('main').append(template.content.cloneNode(true))
}
```

그림은 HTML이나 문서 안 CSS에 폴더 안 상대 경로로 적는다. 외부 주소, 상위 경로, 심볼릭 링크, 인라인 스크립트나 모듈을 넣지 않는다. 코드가 실행 중에 만드는 그림 주소는 수집하지 못한다. 그림을 쓰지 않는 캔버스도 등록할 수 있다.

등록한 `taste-coast`의 `detail.pieces`가 `heading`, `sea` 순인지, `library/taste/coast/`에는 두 글 파일만 있는지 확인한다. 그림 주소는 `/media/<sha256>`으로 바뀌고 원본은 항목의 `media`에 남는다. 바다 조각은 `item:taste-coast/sea`로 가리킨다. 목록을 읽을 때는 코드를 실행하지 않는다. 문서를 볼 때는 전용 읽기 주소를 `sandbox="allow-scripts"`인 iframe에서 연다. 스크립트가 412를 돌려주면 문서부터 다시 연다.

## 저장과 반영 확인하기

- 정상 종료하면 각 `항목`의 id와 `HEAD`의 커밋을 확인한다. `library/items/<id>.json`의 출처와 권리 메모, 매체를 살핀다. 수집만으로 사용 권한이나 사람의 선호가 확정되지 않는다. 같은 바이트의 매체를 다시 쓸 수 있어도 다른 기기에 원본이 자동으로 옮겨지지는 않는다.
- `hub status`에서 같은 커밋과 저장 상태를 확인한다. 예상 밖의 변경이 있으면 멈춘다. `hub check`도 남아 있는 변경을 저장할 수 있다. 검사한 커밋이 맞고 라이브 반영까지 요청받았을 때만 `hub land`를 실행한다. 반영과 충돌 해결은 `presentation-hub-landing-content`를 따른다.

## 화면에서 사람이 확인할 곳 알려 주기

- 인수한 작업 사본의 `/w/<이름>/library?item=<항목 id>`에서 수집 결과를 읽는다. 예를 들어 `taste-coast`의 바다 조각은 `?item=taste-coast&piece=sea`로 열고 `item:taste-coast/sea`를 복사한다. 묶음은 `?set=<묶음 id>`로 순서를 확인하고 `set:<묶음 id>`로 가리킨다.
- 인수 중에는 화면에서 저장할 수 없다. 사람이 판정하려면 허브가 소유한 실험이나 반영한 뒤의 라이브(`/library`)에서 연다. 같은 파일에 다른 사람의 변경이 보이면 초안과 최신 값을 대조하고 사람이 고르게 한다. 화면을 열기 위해 임의로 반영하지 않는다.

### 모은 참고에서 테마 찾아보기

묶음으로 새 후보를 만들 때는 `set:<id>`와 선택한 조각의 `item:<id>/<조각>`을 기록하고 테마 흡수 스킬(`presentation-hub-absorbing-themes`)을 따른다. 이미 잰 덱은 저장된 측정값부터 읽는다.

묶음 설명 아래의 **이 묶음이 쓰인 곳** 또는 항목 상세의 **이 항목이 쓰인 곳**에서 테마 이름을 누르면 같은 작업 공간의 테마 격자가 열린다. 예제 묶음의 막대 차트는 `/themes?set=reading-patterns&theme=paper-register&other=night-field&view=pair&stop=3`에서 견준다. 실험에서는 앞에 `/w/<이름>`을 붙인다. 자리 번호는 주소에서 0부터 센다.

그림 아래의 출처를 열어 받은 조각과 원본의 이용 조건을 확인한다. **크게 보기**에서 재해석 근거와 적용한 값을 대조한다. 어느 테마의 어느 자리인지 전할 때는 `theme:<id>`와 화면 주소를 함께 보낸다. 판정과 채택·은퇴는 사람이 결정한다. 파일 편집자가 인수한 사본에서는 화면 저장이 잠겨 있다.

## 실패하거나 응답이 끊겼을 때

먼저 같은 사본에서 `hub status`를 확인한다. 파일 일부가 보이는 것만으로 성공을 판단하지 않는다. 승인 뒤 중단되면 이 실험의 자동 저장·인계·반영·정리를 막는다.

- ‘중단된 수집’이 보이면 출력된 명령을 그대로 쓴다. 아래에서 해당하는 한 줄처럼 입력 경로와 선택 조건을 모두 빼고 `--resume`을 쓴다. 원본을 다시 수집하지 않고 승인된 기록을 이어 간다.
- 재개가 성공하면 `HEAD`를 확인한다. 이미 끝난 수집에는 이어 갈 기록이 없다. 응답이 끊겼다면 먼저 현재 커밋과 항목을 확인해 중복 수집을 피한다.
- 취소와 복원을 알리면 기존 파일과 변경을 확인한 뒤 원인을 바로잡고 새로 시도한다. 준비 중 실패한 경우에도 기기 매체는 남을 수 있다.
- ‘수집 기록을 확인할 수 없습니다’가 보이거나 사용자 변경과 충돌하면 새 수집을 멈춘다. 작업 파일과 Git 관리 폴더의 기록을 그대로 보존하고 소유자와 변경을 대조한다. 파일을 덮거나 기록을 지우지 않는다.

```sh
pnpm --dir "$HUB" ref:deck --resume
pnpm --dir "$HUB" ref:import --resume
pnpm --dir "$HUB" ref:canvas --resume
```

## Extract an asset from a saved reference

In the same workspace, open `/assets` under the workspace prefix and choose `참고에서 뽑기`. Choose a capture crop in original pixels, a recording interval in seconds, a PDF page numbered from one, or a measured color or font. Review the source and usage terms. The hub records the source ID and inherits its rights. If the source changed or the chosen ID exists, check both before retrying. After a lost response, look up that ID first.

For an image or video, `덱에 쓰기` opens the selected deck with the asset ID. Use the compatible media field to confirm insertion. A matching media hash can appear in multiple decks. Check direct media use separately from the theme's references.
