---
name: presentation-hub-authoring-scenes
description: 발표 허브의 내용 폴더에서 장면(scenes/<장면 id>/)을 새로 만들거나 고칠 때 쓴다. 장면 폴더의 파일과 scene.ts 선언(칸 여섯 종류), 장면이 받는 입력 일곱 값, 되감기 불변식과 금지한 시계·난수 API, 씨앗 난수(seededRandom)와 이징(ease), 매체 주소(mediaUrl), 쓸 수 있는 import, 검사 명령(.hub/check), 화면 규칙을 담는다.
---

# 장면 작성

장면은 발표 화면 한 장을 그리는 코드다. 허브는 내용 폴더의 `scenes/` 를 읽어 장면을 빌드하고, 발표 화면에 올려 입력을 넘긴다. 이 글은 허브가 장면에 거는 약속이다. 장면을 쓰거나 고친 뒤에는 내용 폴더에서 `.hub/check` 를 돌려 통과시킨다.

예제는 이 스킬 폴더의 `examples/scenes/hello/` 에 있다. 처음부터 제목이 보이고, 진행도를 따라 부제가 나오는 Svelte 장면이다. 장면 화면(`/scenes/`)은 진행도 0 으로 그리므로, 처음 화면에도 보일 것을 둔다.

## 내용 폴더

장면은 내용 폴더(덱과 장면을 모은 리포)의 `scenes/` 아래에 둔다. 내용 폴더에는 아래가 있어야 한다.

- **`package.json` 과 `pnpm-lock.yaml`.** 장면이 쓰는 패키지를 여기에 적는다. 패키지는 내용 폴더에서 `pnpm add <패키지>` 로 더하고 두 파일을 함께 커밋한다. `svelte` 와 `@presentation-hub/scene-kit` 은 적지 않는다. 허브가 제 것 하나를 주며, 적으면 빌드가 거절한다. 빌드는 잠금 파일대로 설치하므로 두 파일이 어긋나면 설치가 실패한다.
- **`tsconfig.json`.** 타입 검사가 허브와 같은 `svelte`·`scene-kit` 을 보도록 `.hub/` 를 가리킨다. `include` 의 `.hub/scene-kit/assets.d.ts` 는 장면 폴더의 그림·글꼴을 import 한 값(주소 글)의 타입을 알린다. 아래 그대로 둔다.

  ```json
  {
    "compilerOptions": {
      "target": "ESNext",
      "module": "ESNext",
      "moduleResolution": "bundler",
      "strict": true,
      "noEmit": true,
      "skipLibCheck": true,
      "verbatimModuleSyntax": true,
      "allowImportingTsExtensions": true,
      "types": [],
      "paths": {
        "@presentation-hub/scene-kit": ["./.hub/scene-kit/index.ts"],
        "svelte": ["./.hub/svelte"],
        "svelte/*": ["./.hub/svelte/*"]
      }
    },
    "include": ["scenes/**/*.ts", "scenes/**/*.svelte", ".hub/scene-kit/assets.d.ts"]
  }
  ```

- **허브로 가는 링크.** `.hub/`(`scene-kit`, `svelte`, `check`)와 허브의 스킬마다 하나씩인 자리(`.agents/skills/presentation-hub-<스킬>`, `.claude/skills/presentation-hub-<스킬>`. 이 스킬은 `presentation-hub-authoring-scenes`)는 허브 쪽에서 `pnpm content:link <내용 폴더>` 로 건다. 다시 걸면 허브에서 없어진 스킬로 가던 링크는 지운다. 링크가 없거나 끊겼으면 허브를 운영하는 사람에게 다시 걸어 달라고 한다. 내용 폴더의 파일에는 허브의 경로를 적지 않는다.
- **`.gitignore` 의 세 줄.** 링크는 기기마다 다르므로 내용 리포에 넣지 않는다.

  ```text
  .hub/
  .agents/skills/presentation-hub-*
  .claude/skills/presentation-hub-*
  ```

## 장면 폴더

```text
scenes/<장면 id>/
  scene.ts        장면 선언. 꼭 있어야 한다
  Scene.svelte    Svelte 로 그리는 장면
  mount.ts        Svelte 없이 그리는 장면. Scene.svelte 와 함께 두지 않는다
  preview.json    선택. 장면 목록에서 미리 그려 볼 props
```

- **id.** 폴더 이름이 장면 id 다. 소문자·숫자 덩어리를 `-` 로 잇는다(`title-card`, `energy-map-2`). 다른 장면을 크게 고친 변형은 원본을 덮어쓰지 않고 `<원본 id>--<변형 이름>` 폴더에 새로 만들고, `scene.ts` 의 `variantOf` 에 원본 id 를 적는다.
- **겹침.** 허브에도 기본 장면(`title`)이 있다. 같은 id 가 두 곳에 있으면 빌드가 거절한다. `Scene.svelte` 와 `mount.ts` 가 함께 있어도 거절한다.
- **`preview.json`.** `props` 와 같은 꼴의 JSON 객체다. 허브는 이 값을 바꾸지 않고 화면으로 보내므로 기기의 경로를 적지 않는다.
- **장면이 아닌 폴더.** `scene.ts` 나 그리는 파일이 없는 폴더, 이름이 규칙 밖인 폴더는 장면으로 보지 않는다. 장면끼리 함께 쓰는 코드는 이런 폴더(`scenes/_shared/`)에 둔다. `.` 으로 시작하는 폴더와 `node_modules` 아래의 파일은 장면이 import할 수 없다.

## `scene.ts`

`defineScene` 으로 선언한 것을 기본으로 내보낸다.

```ts
import { defineScene, list, media, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'title-card',
	version: 1,
	name: '제목 카드',
	kind: 'slide',
	props: {
		title: text({ label: '제목' }),
		photo: media({ label: '사진' }),
		points: list(text({ label: '요점' }))
	}
});
```

- 기본 내보내기는 `@presentation-hub/scene-kit` 에서 가져온 `defineScene(...)` 의 결과다. 같은 파일의 상수에 담아 내보내도 된다.
- `id` 는 폴더 이름과 같은 글자를 따옴표 안에 그대로 적는다. 상수나 계산한 값으로 적거나, 그 뒤에 펼침(`...`)이나 계산한 이름의 칸을 두면 빌드가 거절한다.
- `version` 은 1 이상의 정수다(`Number.MAX_SAFE_INTEGER` 이하). `props` 의 꼴을 바꾸면 올린다.
- `kind` 는 `slide` 나 `continuous` 다. 장면 목록을 거르는 데만 쓴다.
- `props` 의 칸은 아래 여섯 가운데서 고른다. 칸마다 `label`(편집 화면에 보일 이름)을 적는다. 칸은 `props` 표에 직접 적는다. 다른 객체에서 물려받은 칸과 열거되지 않게 숨긴 칸은 받지 않고, 칸 이름으로 `__proto__` 는 쓰지 못한다.

  | 칸 | 선언 | 장면이 받는 값 |
  | --- | --- | --- |
  | 글 | `text({ label })` | 문자열 |
  | 매체 | `media({ label, pixels })` | `media:<sha256>` 참조. 장면 코드가 그림의 픽셀을 직접 읽거나 WebGL 텍스처로 올리는 칸에는 `pixels: true` 를 준다 |
  | 수 | `number({ label, min, max, step })` | 유한한 수. `min`·`max`·`step` 은 필요한 것만 적는다. `min` 은 `max` 보다 클 수 없고 `step` 은 0 보다 크다 |
  | 색 | `color({ label })` | 테마의 색 이름 하나(`--color-accent` 같은 것). CSS 에서 `var()` 에 넣어 쓴다(`style:color="var({props.accent})"`) |
  | 고르기 | `select({ label, options })` | `options` 에 적은 문자열 가운데 하나. `options` 는 하나 이상이고 겹치지 않는다 |
  | 목록 | `list(<칸>)` | 배열. 항목마다 안에 적은 칸의 값이다 |

- 그 밖에 적을 수 있는 것은 아래다. 필요한 것만 적는다.
  - `anchors`: 모핑 전환에서 짝을 맞출 요소 이름의 배열. 이름은 비지 않고 겹치지 않는다.
  - `beats`: 새 구간에 줄 기본 멈춤점. 0 보다 크고 1 이하인 수가 커지는 차례로 놓이고 1 로 끝난다. `beatDur` 는 멈춤점 사이의 기본 이동 시간(ms)이고, 적지 않으면 800 이다. 0 보다 크고 `Number.MAX_SAFE_INTEGER` 이하인 수다.
  - `continuable`: 구간을 나눈 뒤 '이어 가기'로 다시 들어올 수 있으면 `true`.
  - `variantOf`: 변형 장면(`<원본 id>--<변형 이름>`)이면 원본 id.
  - `migrate`: 앞 판의 `props` 를 지금 꼴로 옮기는 함수 `(props, from) => props`. `version` 이 1 보다 크면 꼭 있어야 한다.
- 빌드는 `scene.ts` 를 Node 에서 불러 선언을 읽는다. 그래서 `scene.ts` 는 불러올 때 `document`·`window` 같은 DOM 을 만지지 않는다. 그리는 코드는 `Scene.svelte` 나 `mount.ts` 에 둔다. 선언의 꼴이 틀리거나 불러오다 던지면 빌드가 `scene-definition` 으로 거절하고 까닭을 적는다.

## 장면이 받는 입력

장면은 입력 일곱 값을 받는다. 화면은 이 값만으로 정한다.

| 입력 | 뜻 |
| --- | --- |
| `progress` | 장면 진행도(0~1) |
| `time` | 장면 시각(초). 진행도와 상관없이 계속 흐르는 움직임에 쓴다 |
| `props` | 장면에 넣은 내용. `scene.ts` 의 `props` 칸 이름으로 읽는다 |
| `phase` | `entering`, `active`, `leaving`, `idle` 가운데 하나 |
| `mode` | `present`, `edit`, `capture` 가운데 하나 |
| `seed` | 난수의 씨앗. 0 이상 2³²−1 이하의 정수. 허브는 이 범위의 값만 넘긴다 |
| `canvas` | 논리 캔버스 크기. 1280×720(16:9)이나 1280×800(16:10)이다. 장면은 두 크기에서 모두 그려지게 쓴다 |

- `props` 와 `canvas` 는 값이다. 받은 객체를 고치지 않는다. 내용이 바뀌면 새 객체가 온다.
- `props` 의 칸은 읽을 때 꼴을 확인하고, 없거나 꼴이 다르면 빈 값으로 그린다(`typeof props.title === 'string' ? props.title : ''`).

## Svelte 로 그리는 장면

`Scene.svelte` 는 입력 일곱 값을 props 로 받는 Svelte 5 컴포넌트다. 허브가 장면 계약으로 감싸 준다.

```svelte
<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, progress, canvas }: SceneInput = $props();

	const title = $derived(typeof props.title === 'string' ? props.title : '');
</script>

<section style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h1 style:opacity={Math.min(1, progress * 2)}>{title}</h1>
</section>
```

## Svelte 없이 그리는 장면

`mount.ts` 는 `mount(target, input)` 을 이름으로 내보낸다. `mount` 는 `target` 안에 그리고 `update` 와 `destroy` 를 돌려준다. canvas나 WebGL 장면이 이 꼴을 쓴다.

```ts
import type { Mount, SceneInput } from '@presentation-hub/scene-kit';

type Props = { title?: string };

export const mount: Mount<Props> = (target, input) => {
	const canvas = target.ownerDocument.createElement('canvas');
	target.append(canvas);

	// 화면은 받은 입력만으로 정한다. 앞 프레임에 그린 것을 이어 그리지 않는다
	const draw = (current: SceneInput<Props>): void => {
		canvas.width = current.canvas.width;
		canvas.height = current.canvas.height;
		const ctx = canvas.getContext('2d');
		if (ctx === null) return;
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		ctx.fillRect(0, 0, canvas.width * current.progress, canvas.height);
	};

	draw(input);
	return {
		update: draw,
		destroy() {
			canvas.remove();
		}
	};
};
```

- `update(input)` 는 입력이 바뀔 때마다 불린다. 받은 값으로 다시 그린다.
- `destroy()` 는 `mount` 가 `target` 에 넣은 것을 모두 걷는다.

## 되감기 불변식과 움직임

같은 `props`, `progress`, `time`, `seed` 를 받으면 장면은 앞서 어떤 진행도를 거쳐 왔든 언제나 같은 화면을 그린다. 뒤로 가기, 건너뛰기, 썸네일, PDF, 새 빌드로 다시 올리기가 모두 "이 값으로 다시 그리기" 하나에 기댄다.

| 움직임 | 예 | 쓰는 법 |
| --- | --- | --- |
| 이야기 움직임 | 요소 등장, 카메라 이동 | `progress` 의 함수로 쓴다 |
| 계속 도는 움직임 | 떠다니는 효과, 입자 | `time` 으로 계산하거나 CSS `@keyframes` 로 쓴다 |
| 상호작용 움직임 | 호버, 누름 | CSS `transition` 으로 쓸 수 있다 |

- 요소가 생기거나 속성이 바뀐 순간부터 흐르는 움직임("생기면 300ms 동안 나타나기")은 쓰지 않는다. 등장은 `progress` 로 쓴다. Svelte 의 `transition:`·`in:`·`out:`·`animate:` 도 아직 쓰지 않는다.
- 이야기는 `progress` 로만 끌고 간다. `time` 으로 흐르는 움직임은 머무는 동안 계속 흐르므로 이야기를 맡기지 않는다.

**금지한 시계와 난수.** 장면 폴더의 파일은 아래를 쓰지 않는다. 한 번만 부르는 것, 다른 이름으로 받아 부르는 것, `window.`·`globalThis.` 를 거쳐 부르는 것도 같다. 빌드가 `forbidden-api` 로 거절한다.

- `setTimeout`, `setInterval`, `requestAnimationFrame`
- `Date.now`, `performance.now`, `Math.random`
- `svelte/motion` 모듈 전체(`tweened`, `spring` 등)

한 프레임을 기다려야 하면 `scene-kit` 의 `nextFrame()` 을 쓴다. 다음 프레임이 그려진 뒤 끝나는 약속을 돌려주며, 탭이 뒤로 가 문서가 숨어 있을 때도 끝난다.

**씨앗 난수.** 난수는 입력의 `seed` 를 `scene-kit` 의 `seededRandom(seed)` 에 넣어 만든다. 돌려받은 함수는 부를 때마다 0 이상 1 미만의 다음 수를 내고, 같은 `seed` 는 언제나 같은 수열을 낸다. 그릴 때마다 `seed` 에서 새로 만들어 처음부터 뽑는다. 앞 프레임에서 쓰던 함수를 이어 쓰면 거쳐 온 길에 따라 화면이 달라진다.

```ts
import { seededRandom } from '@presentation-hub/scene-kit';

// 점 스무 개의 자리. 같은 seed 면 늘 같은 자리다
export function dots(seed: number, width: number, height: number): { x: number; y: number }[] {
	const random = seededRandom(seed);
	return Array.from({ length: 20 }, () => ({ x: random() * width, y: random() * height }));
}
```

**이징.** 진행도를 부드럽게 굽힐 때는 `scene-kit` 의 `ease(name, t)` 를 쓴다. 이름은 `linear`, `ease`, `ease-in`, `ease-out`, `ease-in-out` 다섯이고(`EASE_NAMES`), 곡선은 CSS 의 같은 이름과 같다. `t` 는 0 과 1 사이로 잘리고, 모르는 이름은 던진다.

```ts
import { ease } from '@presentation-hub/scene-kit';

// 진행도의 앞 절반 동안 들어온다
export const enter = (progress: number): number => ease('ease-out', progress * 2);
```

## 매체

그림과 영상은 `props` 의 매체 칸에 `media:<sha256>` 꼴의 참조로 들어온다. 주소는 `scene-kit` 의 `mediaUrl(ref)` 로 얻는다.

```svelte
<script lang="ts">
	import { mediaUrl, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas }: SceneInput = $props();

	const photo = $derived(typeof props.photo === 'string' ? mediaUrl(props.photo) : '');
</script>

<img src={photo} alt="" width={canvas.width} height={canvas.height} />
```

- `mediaUrl()` 은 장면이 올라간 뒤(컴포넌트 안, `mount` 안)에만 부른다. 모듈의 맨 위에서 부르면 해석기가 아직 없어 던진다.
- 받은 주소는 `<img>`, `<video>`, 텍스처의 출처로만 쓴다. `fetch` 로 읽지 않는다. 발표는 네트워크 없이 돈다.
- 영상은 소리 없이(`muted`) 재생한다.
- 장면 폴더에 둔 작은 자산은 `import url from './icon.svg'` 처럼 import로 불러온다. 값은 그 파일의 주소(글)다. 타입 검사가 아는 것은 그림(`svg`, `png`, `jpg`, `jpeg`, `gif`, `webp`, `avif`)과 글꼴(`woff`, `woff2`, `ttf`, `otf`)이다. 영상과 소리는 import 하지 않고 `mediaUrl()` 로 받는다. `new URL(…, import.meta.url)` 은 쓰지 않는다.

## 준비 신호

장면은 받은 입력을 다 그렸을 때 끝나는 약속으로 준비를 알린다. 그림을 풀거나 텍스처를 올리는 장면은 그 일이 끝날 때 끝나는 약속을 넘긴다.

- Svelte 장면은 컴포넌트의 `<script>` 에서 `useHold()` 를 한 번 불러 등록 함수를 얻고, 그 함수에 약속을 넘긴다. 등록 함수는 장면이 올라가거나 입력을 받는 동안(그 사이에 도는 `$effect` 안)에만 부른다.

  ```svelte
  <script lang="ts">
    import { mediaUrl, useHold, type SceneInput } from '@presentation-hub/scene-kit';

    let { props }: SceneInput = $props();
    const hold = useHold();
    let image: HTMLImageElement | undefined = $state();
    const photo = $derived(typeof props.photo === 'string' ? mediaUrl(props.photo) : '');

    // 그림이 풀려 그릴 수 있을 때까지 이번 준비를 미룬다
    $effect(() => {
      if (image !== undefined && photo !== '') hold(image.decode());
    });
  </script>

  <img bind:this={image} src={photo} alt="" width="640" height="360" />
  ```

- `mount.ts` 장면은 `mount` 가 돌려주는 값의 `ready`(첫 그리기의 약속)와 `update` 가 돌려주는 약속으로 알린다. 약속을 돌려주지 않으면 돌아온 순간 준비된 것이다. 거절은 실패다.

## 쓸 수 있는 import

| import | 풀리는 곳 |
| --- | --- |
| `@presentation-hub/scene-kit` | 허브의 것. `defineScene`, 칸(`text`, `media`, `number`, `color`, `select`, `list`), `mediaUrl`, `nextFrame`, `seededRandom`, `ease`·`EASE_NAMES`, `useHold`, `CANVASES`(두 캔버스 크기), `THEME_CONTRACT`·`THEME_COLOR_NAMES`(테마 변수 이름), 타입 `SceneInput`, `Mount`, `MountedScene`, `Canvas` |
| `svelte`, `svelte/*` | 허브의 것. `svelte/motion` 은 안 된다 |
| 그 밖의 패키지 | 내용 폴더의 `package.json` 에 적은 것만. 적지 않은 패키지는 설치돼 있어도 거절한다 |
| 상대 경로 | 링크를 푼 실제 경로가 `scenes/` 안이어야 한다 |

- 장면은 `@presentation-hub/scene-kit` 이름 하나로 가져온다. `scene.ts` 의 `defineScene` 은 꼭 이 이름에서 가져와야 빌드가 선언을 읽는다. Svelte 가 없는 면 `@presentation-hub/scene-kit/core` 는 허브의 엔진이 쓰는 것이고, 내용 폴더의 `tsconfig.json` 은 이 이름을 모른다.
- 허브 안의 모듈(`$app/*`, `$lib/*`, `#…`, 허브 소스의 경로)은 import하지 않는다.
- 주소(`https://…`, `data:`)를 import하지 않는다.
- 워커(`new Worker`, `new SharedWorker`, `?worker` 쿼리)를 쓰지 않는다.
- CSS 의 `@import`, `url()`, `image-set()`, `composes … from` 에도 같은 규칙이 걸린다. 바깥 주소나 `/` 로 시작하는 주소는 쓰지 않는다.
- 동적 `import()` 로 불러오는 코드에 CSS 가 들어 있으면 빌드가 거절한다. 스타일은 장면에서 정적으로 import한다.

## 캔버스, 단위, 키

- 장면은 논리 캔버스(`canvas.width`×`canvas.height`)의 px 로 그린다. 캔버스는 1280×720 과 1280×800 둘이다. 크기를 글자로 박지 않고 입력의 `canvas` 에서 읽어, 높이가 달라져도 자리가 맞게 쓴다. 실제 화면에 맞추는 배율은 무대가 정한다.
- `vw`, `vh`, `rem`, `em` 을 쓰지 않는다. 크기는 px 로 적는다.
- 슬라이드를 넘기는 키를 처리하지 않는다. 넘김은 허브가 맡는다.

## 검사

내용 폴더에서 돌린다.

```text
./.hub/check
```

허브의 빌더로 이 폴더의 장면을 모두 빌드해 금지한 API, import 규칙, 컴파일을 보고, 이 폴더의 `tsconfig.json` 으로 `svelte-check` 를 돌린다. 둘 다 통과해야 `.hub/check: 통과` 를 내고 0 으로 끝난다. `scenes/` 에 `.ts`·`.svelte` 파일이 아직 없으면 타입 검사는 `검사할 장면 파일이 없다` 를 내고 통과로 센다. 처음 돌리거나 `package.json`·잠금 파일이 바뀌었으면 의존성을 잠금 파일대로 설치하느라 더 걸린다. 허브 쪽의 검사 명령은 이 폴더의 장면을 보지 않으므로 이 검사를 대신하지 못한다.

빌드가 거절하면 거절마다 `[규칙] 장면: 글` 한 줄이 나온다.

| 규칙 | 고칠 곳 |
| --- | --- |
| `forbidden-api` | 금지한 시계·난수 API, `import.meta.url`, 워커를 뺀다 |
| `import-outside-scene-root` | `scenes/` 밖의 파일, `package.json` 에 적지 않은 패키지, 주소를 import 한 줄을 지운다. 쓸 파일은 장면 폴더 안으로 옮기고, 패키지는 `pnpm add` 로 적는다 |
| `hub-internal-import` | 허브 안의 모듈 대신 `@presentation-hub/scene-kit` 을 쓴다 |
| `scene-id-mismatch` | `scene.ts` 의 `id` 를 폴더 이름과 같은 글자로 적는다 |
| `scene-definition` | 글에 적힌 까닭대로 `scene.ts` 의 선언을 고친다(칸의 꼴, `beats`, `version` 과 `migrate` 등). 불러오다 던진 것이면 `scene.ts` 의 맨 위에서 도는 코드(DOM 을 만지는 코드, 끝나지 않는 코드)를 뺀다 |
| `content-declares-hub-package` | `package.json` 에서 `svelte`, `@presentation-hub/scene-kit` 을 지운다 |
| `catalog-invalid` | 겹친 id, `Scene.svelte` 와 `mount.ts` 를 함께 둔 폴더를 고친다 |
| `async-css` | 동적으로 불러오는 코드의 스타일을 장면에서 정적으로 import한다 |
| `install-failed` | `package.json` 과 잠금 파일을 맞춘다 |
| `compile-failed` | 글에 적힌 파일과 줄의 문법·import 를 고친다 |

허브가 이 내용 폴더를 가리키고 있으면, 허브의 장면 화면(`/scenes/`)에서 `preview.json` 의 값으로 장면을 그려 볼 수 있다.

## 화면 규칙

- 모서리가 둥근 상자에 한쪽 강조선(왼쪽 선 등)을 달지 않는다. 구분은 배경색, 사방의 같은 테두리, 여백으로 한다. 선을 꼭 쓰려면 모서리가 각진 상자의 곧은 선만 쓴다.
- 링크와 버튼의 글 옆에 "갈 수 있다"를 알리는 화살표(`→`, `↗`, `›`, 화살표 아이콘)를 달지 않는다. 흐름도의 화살표나 본문의 `A → B` 처럼 내용인 화살표는 된다.
- 화면에 제작 메모를 넣지 않는다. 장면은 실제 발표에 나가는 화면이다. "placeholder", "sample data", "stock", "illustrative", "임시", "예시 데이터", 시안 번호, "TBD" 같은 글을 보이는 글, `alt`, `aria-label`, `title`, 캔버스에 그린 글자 어디에도 넣지 않는다. `preview.json` 의 값도 실제 발표에 실릴 글로 쓴다.
