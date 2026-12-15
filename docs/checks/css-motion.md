# 엔진이 CSS 움직임을 멈추고 맞추는 방식: Chrome과 WebKit

무대는 정지 자리의 기준 화면을 다 그린 뒤(구간마다 장면의 준비 약속이 끝난 뒤, `stop` 답 앞) 그 구간의 테마 뿌리 안 움직임을 `getAnimations({ subtree: true })` 로 모은다. `CSSAnimation` 은 `pause()` 한 뒤 `currentTime` 을 그 자리의 기준 시각(ms)에 맞추고, `CSSTransition` 은 `finish()` 한다. 그 밖의 움직임은 건드리지 않는다(`src/slices/stage/animations.client.ts`). 앞으로 재생하는 이동에서는 지금 구간의 애니메이션 가운데 엔진이 멈춘 것만 그 시각에서 다시 흐르게 한다(장면이 멈춰 둔 것은 그대로다). 같은 구간 안에서 자리를 옮기면 장면을 다시 올리지 않고 `update` 로 그리므로, 요소와 함께 걸려 있던 애니메이션과 전환이 남는다. 이 방식이 두 엔진에서 성립하는지를 `tests/e2e/css-motion.spec.ts` 가 본다. 성립하지 않으면 CSS 애니메이션을 `animation-play-state: paused` 와 음수 `animation-delay` 로 쓴 것만 허용하는 방식으로 바꿔야 한다(`docs/handbook/domain.md` 「움직임과 시계」).

## 무엇을 보는가

시험용 내용의 사본에 시험용 장면 `css-motion` 으로 지은 덱을 써 넣고 그 사본으로 허브를 띄운다. 덱은 구간 하나에 정지 자리가 넷(멈춤점 0.25·0.5·1, 이동 1000ms)이라 기준 시각이 0·1·2·3초다. 장면의 바늘은 4초에 한 바퀴 도는 `@keyframes` 이고, 상자는 호버하면 30초에 걸쳐 90도 도는 `transition`(`rotate` 속성)이다. 시험용 페이지의 `?at=` 이 덱 메시지의 `at` 이 되고, 문서 안에서는 이전·`Home`·`End` 키로만 옮긴다. 도착은 플레이어의 답 `stop` 이 허브 문서에 적힌 것(`embed-stop` 의 `data-at`)으로 기다린다.

- **경로와 무관한 화면.** 정지 자리 1 로 바로 연 화면과, 0 으로 연 뒤 `End`(3)·`ArrowLeft`(2)·`PageUp`(1)으로 온 화면을 같은 실행 안에서 캡처해 픽셀마다 견준다. 캡처는 `animations: 'allow'` 로 찍는다(움직임을 Playwright가 건드리지 않는다). 덮개의 초점 고리가 무대 위에 그려지지 않게 초점을 거둔 뒤 찍는다. 두 길 모두에서 바늘의 애니메이션이 멈춰 있고 시각이 1000ms인지, 걸어 온 길에서 바늘 요소가 처음 올린 그대로인지도 본다.
- **호버 전환.** 상자에 포인터를 올린 뒤 그 상자에 도는 `CSSTransition`(`rotate`)이 있고 계산 값이 아직 90도가 아님을 확인한다. 같은 구간 안의 다른 자리로 건너뛴 뒤, 같은 요소가 문서에 남아 있고, 그 전환이 `finished` 이며, 상자에 남은 움직임이 없고, 계산 값이 끝 상태(`90deg`)인지 본다.
- **멈춘 기준 화면.** `?at=0`·`1`·`2`·`3` 으로 저마다 열어, 문서의 움직임이 바늘 애니메이션 하나이고 `playState` 가 `paused`, `currentTime` 이 기준 시각 값(0·1000·2000·3000)인지 본다. 시간을 두고 두 장을 견주지 않는다.

## 결과

2026-12-15, macOS 26.7.3, Playwright 1.66.0. Chrome은 Playwright의 `chrome` 채널(설치된 Google Chrome)이고, WebKit은 Playwright의 WebKit 빌드다.

| 시험 | Chrome 159.0.8154.59 | WebKit 27.2 (Playwright) |
|---|---|---|
| `@keyframes 를 쓴 장면을 기준 시각으로 건너뛴 화면이 경로와 무관하게 같다` | 통과. 픽셀 차이 0. 두 길 모두 `paused`, 1000 | 통과. 픽셀 차이 0. 두 길 모두 `paused`, 1000 |
| `호버 transition 이 걸린 채 건너뛰면 끝 상태로 넘긴 화면이다` | 통과. 건너뛴 뒤 같은 요소, `finished`, 남은 움직임 0, `90deg` | 통과. 건너뛴 뒤 같은 요소, `finished`, 남은 움직임 0, `90deg` |
| `덱 메시지의 at 으로 건너뛴 기준 화면은 애니메이션이 멈춰 있다` | 통과. 네 자리 모두 `paused`, 0·1000·2000·3000 | 통과. 네 자리 모두 `paused`, 0·1000·2000·3000 |

세 시험을 엔진마다 다섯 번씩 거듭 돌려 모두 통과했다(30/30). 같은 파일에는 앞으로 재생의 시험 둘(건너뛴 자리에서 다음 키를 보내면 애니메이션이 기준 시각에서 다시 흐르는지, 끝을 지난 한 번짜리 애니메이션 `css-once` 가 끝난 채 남는지)도 있고 관문의 e2e 로 돈다. 위 표는 관문의 세 시험만 적은 기록이다. 두 엔진 모두 `instanceof CSSAnimation`·`instanceof CSSTransition` 으로 두 종류를 갈랐고, 넣은 `currentTime` 이 읽을 때 그대로였다.

## 돌리며 본 것

- **움직임을 맞추지 않으면.** 무대가 움직임을 맞추지 않게 바꾼 빌드에서는 세 시험이 두 엔진 모두 실패했다. 바로 연 자리 1 의 바늘이 `running` 이고 시각이 Chrome 0, WebKit 16이었다. 건너뛴 뒤의 상자 전환은 `running` 이고 계산 값이 Chrome `0deg`, WebKit `0.06deg` 였다. 자리 0 으로 연 바늘은 `running` 이고 시각이 Chrome 약 16.7, WebKit 27이었다. 이 빌드에서 캡처 비교는 그 앞의 단언에서 멈춰 돌지 않았다.
- **덮개 아래의 호버.** 덮개는 무대 위의 포인터를 허브 문서에 남기므로 Playwright의 포인터로는 무대 요소에 호버가 걸리지 않는다. 그래서 호버 시험은 그 시험 동안만 덮개에 `pointer-events: none` 을 걸고 포인터를 상자에 올린다. 키는 초점을 받은 덮개가 그대로 받는다. 한계: 이 시험은 덮개를 거친 실제 사용 중에 무대 요소가 호버를 받는 경우를 만들지 않는다(그런 경우는 「무대 안에서 조작」으로 덮개를 걷었을 때다).
- **계산 값.** 회전을 `transform` 대신 `rotate` 속성으로 썼다. `transform` 의 계산 값은 행렬 글이라 엔진마다 소수 자리가 다를 수 있고, `rotate` 는 두 엔진 모두 `90deg` 로 적는다.

## Svelte 전환 지시자(관찰)

`svelte-transition` 장면(진행도가 0.5 이상이면 글이 생기고, 그 글에 `transition:fade`, 길이 30초)을 그 시험의 사본에만 넣어 띄운다. 관문에서 빠지는 관찰 시험이고 따로 돈다(`pnpm test:e2e --project=chrome --project=webkit --grep @observe css-motion`). 자리 0 에서 `End` 로 끝 자리(진행도 1)로 가 글이 생긴 때와, `Home` 으로 0 에 돌아와 글이 사라지는 때의 `document.getAnimations()` 를 적는다.

| 때 | Chrome 159.0.8154.59 | WebKit 27.2 (Playwright) |
|---|---|---|
| 처음(글 없음) | 움직임 없음 | 움직임 없음 |
| 글이 생긴 뒤의 `stop` | `Animation` 하나(대상은 그 글), `running` | `Animation` 하나(대상은 그 글), `running` |
| 0 으로 돌아온 뒤의 `stop` | 나가는 `Animation` 하나가 `running`. 두 번 돌려 한 번은 들어온 `Animation` 이 `finished` 로 함께 남았다. 글 요소가 남아 있다 | 나가는 `Animation` 이 `running`, 들어온 것이 `finished` 로 함께 남았다(두 번 모두). 글 요소가 남아 있다 |

지시자의 전환은 두 엔진 모두 `getAnimations()` 에 잡히지만, 종류가 `CSSAnimation`·`CSSTransition` 이 아닌 `Animation`(Svelte가 `element.animate()` 로 만든 것)이다. 지금의 움직임 제어는 그것을 건드리지 않으므로 기준 화면에서도 흐른다. 0 으로 돌아온 기준 화면에는 나가는 전환이 끝날 때까지 글 요소가 남아, 0 으로 바로 연 화면(글이 없다)과 다르다. 그래서 이 지시자는 지금 무대가 기준 화면을 경로와 무관하게 만들 수 없다.
