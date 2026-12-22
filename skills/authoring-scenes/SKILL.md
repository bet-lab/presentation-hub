---
name: presentation-hub-authoring-scenes
description: 발표 허브의 내용 폴더에서 장면(scenes/<장면 id>/)을 새로 만들거나 고칠 때 쓴다. 원본과 변형의 미리보기 비교, 장면 폴더의 파일과 scene.ts 선언(등장 자리와 갈래를 포함한 칸 여덟 종류), 장면이 받는 입력 일곱 값과 phase·data-progress-part, 되감기 불변식과 기준 시각에 맞춰지는 CSS 움직임, 쓰지 않는 Svelte 지시자, 금지한 시계·난수 API, 장면 CSS 의 규칙(테마 변수·글꼴·@keyframes·장면 밖 선택자와 :global·@property·단위), 준비 약속과 15초 한도, 매체를 읽지 못할 때의 준비(mediaReady)와 자리 표시, 판 옮기기(migrate), WebGL 정리, 씨앗 난수(seededRandom)와 이징(ease), 매체 주소(mediaUrl)와 그림·영상을 들이는 명령(.hub/media-add), 굽기(.hub/bake)의 매체와 CSS 검사, 쓸 수 있는 import, 내용 폴더의 테마(themes/<테마 id>/theme.css)를 쓰는 규칙과 테마 검사의 규칙 이름, 검사 명령(.hub/check), 장면을 preview.json 으로 실제 Chrome 에 그려 되감기·지나온 길·캔버스 넘침·미리보기 매체를 보는 그려 보는 검사(pnpm check:scenes)와 그 규칙 이름, 화면 규칙을 담는다.
---

# 장면 작성

장면은 발표 화면 한 장을 그리는 코드다. 허브는 내용 폴더의 `scenes/` 를 읽어 장면을 빌드하고, 발표 화면에 올려 입력을 넘긴다. 이 글은 허브가 장면에 거는 약속이다. 장면을 쓰거나 고친 뒤에는 관리 작업 사본에서 `hub check`를, 직접 연결한 워크트리에서 `.hub/check`를 실행한다.

`hub try <이름>`이 내준 작업 사본에서는 파일만 고치고 허브가 저장과 커밋을 맡는다. 허브가 `.hub/`의 장면·Svelte 타입과 스킬 링크를 준비한다. `hub status`로 저장과 빌드 오류를 확인한다. `hub save` 뒤 `hub scenes`에서 장면 id와 변형, 입력 칸과 멈춤점 수를, `hub themes`에서 테마 id와 오류를 확인한다. 장면을 쓰는 덱의 첫 자리는 `hub shot <덱 id> 0`으로 찍는다. 검사와 촬영 결과의 커밋 id를 대조한다. 충돌 중에는 반영 스킬(`presentation-hub-landing-content`)의 「실험에서 충돌 풀기」를 따른다.

관리 실험을 끝낼 때는 편집기를 닫고 반영 스킬(`presentation-hub-landing-content`)의 「관리 실험을 버리고 되살리기」를 따른다. `hub drop <이름> --preview`에서 남은 편집과 미반영 커밋을 확인한다. 공유 브랜치는 따로 확인해야 지워진다. 이 기기의 보관본은 `hub restore`로 찾아 복원한다. 30일이 지나면 자동 정리 대상이 된다.

아래 `.hub/` 명령과 직접 커밋하는 절차는 `pnpm content:link`로 연결해 직접 관리하는 워크트리에 해당한다. 관리 작업 사본에서는 Git으로 커밋하거나 링크를 교체하지 않는다.

예제는 이 스킬 폴더의 `examples/scenes/hello/` 에 있다. 처음부터 제목이 보이고, 진행도를 따라 부제가 나오는 Svelte 장면이다. 장면 화면(`/scenes/`, 작업 공간에서는 `/w/<작업 공간 이름>/scenes`)에서는 진행도 0에서 시작해 1까지 움직일 수 있다. 카드 그림과 처음 화면에도 보일 것을 둔다.

## 작성할 작업 공간

허브가 관리하는 라이브(`main`)는 직접 고치거나 커밋하지 않는다. 별도 작업 워크트리에서 장면과 패키지 파일, 매체를 준비한다. 관리 실험은 `hub check`로, 직접 관리하는 워크트리는 `.hub/check`로 확인한다. 아래의 커밋 방법은 작성자가 직접 관리하는 작업 워크트리에 적용한다. 작업 공간의 화면은 읽기 전용이다.

라이브에 외부 수정이 감지되면 「변경 검토」에서 경로와 변경 종류, 본문과 함께 바뀐 실행 권한을 확인한다. 장면 소스와 패키지 설정은 기기에서 직접 대조한다. 허브는 장면 폴더의 `scene.ts`·`Scene.svelte`·`mount.ts`·`preview.json`, `scenes/_shared/` 아래의 `.ts`·`.js`·`.svelte`·`.css`를 검토한다. 테마는 `theme.css`·`theme.json`과 글꼴(`.woff`·`.woff2`·`.ttf`·`.otf`), `fonts/` 아래의 `OFL`·`LICENSE`(확장자 없음 또는 `.txt`·`.md`)를 검토한다. 공용 코드와 글꼴·라이선스의 상대 경로는 512자 이내이며 이름에는 영문자·숫자·점·밑줄·하이픈만 쓴다. 숨김 경로와 `node_modules`, 임의의 그림이나 다른 보조 파일이 섞이면 전체 검토가 멈춘다. 모든 파일을 확인한 뒤 받아들이면 허브가 고정한 후보로 장면·덱·테마·매체와 타입을 검사하고 빌드한다. 검사가 실패하면 수정한 파일이 남는다. 버리기가 끊기거나 허브가 전체 변경을 판정하지 못하면 파일·중단 기록·복구 폴더를 그대로 두고 운영자에게 알린다.

라이브의 일반 커밋을 막는 훅은 병합이나 `cherry-pick`·`revert`까지 막지 못한다. 라이브에서 이 명령을 실행하지 않는다. 커밋이 거절돼도 스테이징한 내용은 남는다. 작업 파일과 인덱스를 함께 보존하고 운영자에게 알린다. `index.lock`이나 `main.lock`은 지우지 않는다.

라이브 쓰기가 훅 설정 때문에 거절되면 기존 훅과 설정을 그대로 두고 운영자에게 알린다. 전역 훅의 진단과 서비스 재시작은 운영자가 맡는다.

## 내용 폴더

장면은 내용 폴더(덱과 장면을 모은 리포)의 `scenes/` 아래에 둔다. 내용 폴더에는 아래가 있어야 한다.

- **`package.json` 과 `pnpm-lock.yaml`.** 장면이 쓰는 패키지를 여기에 적는다. 패키지는 내용 폴더에서 `pnpm add <패키지>` 로 더하고 두 파일을 함께 저장한다. `svelte` 와 `@presentation-hub/scene-kit` 은 적지 않는다. 허브가 제 것 하나를 주며, 적으면 빌드가 거절한다. 빌드는 잠금 파일대로 설치하므로 두 파일이 어긋나면 설치가 실패한다.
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

- **허브로 가는 링크.** `.hub/`(`scene-kit`, `svelte`, `check`, `media-add`, `pdf`, `bake`)와 허브의 스킬마다 하나씩인 자리(`.agents/skills/presentation-hub-<스킬>`, `.claude/skills/presentation-hub-<스킬>`. 이 스킬은 `presentation-hub-authoring-scenes`)는 허브 쪽에서 `pnpm content:link <내용 폴더>` 로 건다. 다시 걸면 허브에서 없어진 스킬로 가던 링크는 지운다. 링크가 없거나 끊겼으면 허브를 운영하는 사람에게 다시 걸어 달라고 한다. 내용 폴더의 파일에는 허브의 경로를 적지 않는다.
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
- **겹침.** 허브에도 기본 장면(`title`, `section`, `two-column`, `big-number`, `chart`, `full-image`, `pan-board`, `placeholder`, `free-layout`)이 있다. 같은 id 가 두 곳에 있으면 빌드가 거절되고 그 장면을 쓰는 덱도 「검사 실패」로 바뀐다. 기존 자산 폴더를 장면으로 바꿀 때도 이름을 확인한다. `Scene.svelte` 와 `mount.ts` 가 함께 있어도 거절한다.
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
- `version` 은 1 이상의 정수다(`Number.MAX_SAFE_INTEGER` 이하). `props` 의 꼴을 바꾸면 올린다. 덱의 구간은 그 구간을 만든 장면의 판을 갖고 있고, 무대는 그 판이 지금 판보다 낮으면 구간을 올릴 때 `migrate` 로 옮긴 값을 장면에 넘긴다. 덱 파일은 바뀌지 않는다. `migrate` 는 `props` 의 복사본을 받으므로 인자를 고쳐도 덱에 남지 않는다. 옮기지 못하면(`migrate` 가 던지거나 JSON 객체가 아닌 것을 돌려줄 때, 구간의 판이 지금 판보다 높을 때) 그 구간만 「장면 <id> 를 그리지 못했습니다」와 그 아래 까닭 한 줄을 적은 상자로 그리고 덱의 나머지는 그대로 돈다.
- `kind` 는 `slide` 나 `continuous` 다. 장면 목록을 거르는 데만 쓴다.
- `props` 의 칸은 아래 여덟 가운데서 고른다. 칸마다 `label`(편집 화면에 보일 이름)을 적는다. 칸은 `props` 표에 직접 적는다. 다른 객체에서 물려받은 칸과 열거되지 않게 숨긴 칸은 받지 않고, 칸 이름으로 `__proto__` 는 쓰지 못한다.

  | 칸 | 선언 | 장면이 받는 값 |
  | --- | --- | --- |
  | 글 | `text({ label })` | 문자열 |
  | 매체 | `media({ label, pixels })` | `media:<sha256>` 참조. 장면 코드가 그림의 픽셀을 직접 읽거나 WebGL 텍스처로 올리는 칸에는 `pixels: true` 를 준다 |
  | 수 | `number({ label, min, max, step })` | 유한한 수. `min`·`max`·`step` 은 필요한 것만 적는다. `min` 은 `max` 보다 클 수 없고 `step` 은 0 보다 크다 |
  | 색 | `color({ label })` | 테마의 색 이름 하나(`--color-accent` 같은 것). CSS 에서 `var()` 에 넣어 쓴다(`style:color="var({props.accent})"`) |
  | 고르기 | `select({ label, options })` | `options` 에 적은 문자열 가운데 하나. `options` 는 하나 이상이고 겹치지 않는다 |
  | 목록 | `list(item)` | 배열. 항목마다 안에 적은 칸의 값이다 |
  | 등장 자리 | `beat({ label })` | 해당 구간의 자리 진행도. 파일에는 도착 0, 첫 멈춤점 1부터의 정수를 적는다 |
  | 갈래 | `variant({ label, tag, cases })` | 판별 열쇠의 문자열과 선택한 갈래의 칸을 가진 객체. `PropsOf`에서 판별값으로 타입을 좁힐 수 있다 |

  갈래에는 `tag` 열쇠를 다시 선언하지 않는다. `cases`에 갈래를 하나 이상 두고, 실제 값에는 고른 갈래의 칸만 채운다. `list(variant(...))`를 포함해 중첩할 수 있다. 선언과 값이 틀리면 중첩된 칸 경로로 진단한다.

- 그 밖에 적을 수 있는 것은 아래다. 필요한 것만 적는다.
  - `anchors`: 모핑 전환에서 짝을 맞출 요소 이름의 배열. 이름은 비지 않고 겹치지 않는다. 두 구간의 공통 선언 중 실제로 뜰 수 있는 그림만 [앵커](#모핑-앵커)로 쓴다.
  - `beats`: 새 구간에 줄 기본 멈춤점. 0 보다 크고 1 이하인 수가 커지는 차례로 놓이고 1 로 끝난다. `beatDur` 는 멈춤점 사이의 기본 이동 시간(ms)이고, 적지 않으면 800 이다. 0 보다 크고 `Number.MAX_SAFE_INTEGER` 이하인 수다.
  - `continuable`: 구간을 나눈 뒤 '이어 가기'로 다시 들어올 수 있으면 `true`.
  - `variantOf`: 변형 장면(`<원본 id>--<변형 이름>`)이면 원본 id.
  - `migrate`: 앞 판의 `props` 를 지금 꼴로 옮기는 함수 `(props, from) => props`. `version` 이 1 보다 크면 꼭 있어야 한다. `from` 은 그 구간을 만든 장면의 판이다. 한 번에 지금 판까지 옮겨, JSON 객체를 바로 돌려준다(약속이 아니다).
- 빌드는 `scene.ts` 를 Node 에서 불러 선언을 읽는다. 그래서 `scene.ts` 는 불러올 때 `document`·`window` 같은 DOM 을 만지지 않는다. 그리는 코드는 `Scene.svelte` 나 `mount.ts` 에 둔다. 선언의 꼴이 틀리거나 불러오다 던지면 빌드가 `scene-definition` 으로 거절하고 까닭을 적는다.

## 장면이 받는 입력

장면은 입력 일곱 값을 받는다. 화면은 이 값만으로 정한다.

| 입력 | 뜻 |
| --- | --- |
| `progress` | 장면 진행도(0~1) |
| `time` | 장면 시각(초). 진행도와 상관없이 계속 흐르는 움직임에 쓴다. 다음 키로 가는 동안과 그렇게 닿아 머무는 동안에는 화면 프레임마다 새 값이 온다 |
| `props` | 장면에 넣은 내용. `scene.ts`의 칸 이름으로 읽으며 `beat` 칸은 무대가 푼 진행도다 |
| `phase` | `entering`, `active`, `leaving`, `idle` 가운데 하나 |
| `mode` | `present`, `edit`, `capture` 가운데 하나 |
| `seed` | 난수의 씨앗. 0 이상 2³²−1 이하의 정수. 허브는 이 범위의 값만 넘긴다 |
| `canvas` | 논리 캔버스 크기. 1280×720(16:9)이나 1280×800(16:10)이다. 장면은 두 크기에서 모두 그려지게 쓴다 |

- `props` 와 `canvas` 는 값이다. 받은 객체를 고치지 않는다. 내용이 바뀌면 새 객체가 온다.
- `beat`는 판 옮기기 뒤 해당 구간의 원본 정지 자리로 푼다. 예를 들어 멈춤점 진행도 0.17·0.83인 구간의 번호 2는 `props`에서 0.83이다. `progress >= props.appear`처럼 현재 진행도만으로 가시성을 정한다. 파일의 번호와 입력 일곱 값은 보존된다.
- `preview.json`에는 도착 0과 `scene.ts`의 기본 멈춤점을 기준으로 번호를 적는다. 단독 보기와 카드 그림은 각 장면의 순서를 쓴다. 변형을 원본과 비교할 때는 양쪽 모두 원본의 미리보기와 멈춤점을 쓴다. 장면 검사는 원래 진행도를 보존하며 검사 지점 0·0.5·1을 끼운 임시 덱의 번호만 다시 매긴다.
- 장면 화면의 단독 보기에는 미리보기 객체가 필요하다. 이전 칸만 쓰는 장면이 직접 보낸 `load`에서 생략된 미리보기를 받으면 빈 값을 그릴 수 있다(`typeof props.title === 'string' ? props.title : ''`). 등장 자리나 갈래를 쓰는 장면은 무대에서 미리보기의 칸을 검사하며, 잘못된 입력은 그리기 전에 실패한다.
- `phase` 는 무대에서 이 구간이 맡은 자리다. `active` 는 머물거나 같은 구간 안에서 움직이는 중, `entering` 은 전환으로 들어오는 중, `leaving` 은 전환으로 나가는 중, `idle` 은 미리 올려 둔 채 숨은 구간이다. `leaving` 은 전환이 그려지는 동안 보이며 나간다. 무대가 구간 전체의 불투명도·위치·크기를 전환에 맞춰 바꾼다. 장면은 밀기·확대를 직접 그리지 않는다. 자르기는 겹치지 않고 바로 바뀐다. `leaving` 구간은 그 구간의 마지막 정지 자리의 진행도로 그려지고 입력을 받지 않는다. 시각은 그 지점의 기준 시각이되, 앞으로 와서 머무는 동안 시각이 그보다 뒤까지 흘렀으면 마지막으로 그린 시각에 선다(되감기지 않는다). 장면은 `leaving` 에서도 그리기를 멈추지 않는다. 무대는 지금 구간의 앞뒤 구간을 `idle` 로 숨긴 채 미리 올려 둔다. 앞 구간은 그 마지막 정지 자리의, 뒤 구간은 도착 화면의 기준 화면으로 그린다. 그래서 장면은 보이지 않는 채 올라갈 수 있다. `idle` 일 때 소리를 내거나 저절로 넘어가는 일을 시작하지 않는다. 어디까지 왔는지는 `phase` 가 아니라 `progress` 로 정한다.
- 화면에서 `progress` 만으로 정해지는 요소(차오르는 막대, 차례로 나타나는 항목)에는 `data-progress-part="<이름>"` 를 단다. 앞으로 재생해 닿은 화면은 이 요소들이 기준 화면과 같아야 하고, `time` 으로 흐르는 요소는 달라도 된다. 이 둘을 가르는 표시다. 진행도와 무관한 요소(제목)나 계속 도는 요소에는 달지 않는다.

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

- `update(input)` 는 입력이 바뀔 때마다 불린다. 받은 값으로 다시 그린다. 다음 키로 가는 동안과 그렇게 닿아 머무는 동안에는 `time` 이 흐르므로 화면 프레임마다 불린다. 그때 하는 일은 가볍게 둔다.
- `destroy()` 는 `mount` 가 `target` 에 넣은 것을 모두 걷는다.

**받은 자리 자체는 엔진의 것이다.** Svelte 장면이 올라가는 자리와 `mount` 가 받는 `target` 에는 그 자체에 그림자 뿌리(`attachShadow`)를 붙이지 않는다. 덱이 쪽 틀을 켠 구간에서는 엔진이 그 자리의 그림자 뿌리에 쪽 번호와 출처 줄을 그린다(덱 작성 스킬의 「쪽 틀」). 장면이 먼저 붙이면 그 구간에 쪽 틀이 그려지지 않고, 엔진보다 늦게 붙이면 브라우저가 거절해 장면이 던진다. 그림자 트리가 필요하면 자리 안에 제 요소를 하나 두고 그 요소에 붙인다. 같은 까닭으로 장면의 맨 위 요소에는 `slot` 속성을 달지 않는다(쪽 틀을 켠 구간에서 그 요소가 보이지 않는다).

## 모핑 앵커

DOM 장면은 `scene.ts`의 `anchors`에 적은 이름을 하나의 HTML 요소에 단다. 예를 들어 제목의 선언이 `anchors: ['heading']`이면 요소에 `data-anchor="heading"`을 붙인다. 위치와 크기가 있는 단일 요소에 붙이고 앵커를 중첩하지 않는다. 글줄, 목록 시작·역순·항목 번호, 표의 병합 셀과 언어가 보존된다. 한 조각으로 그린 인라인은 글자 상자를 쓰고, 앵커 바깥을 기준으로 삼던 절대 위치 자식은 앵커의 좌표에 맞춘다. 조상의 양축 잘림은 조상이 테두리가 없고 배율이 같을 때 둥근 모서리를 옮길 수 있다. 그 안에서 또 둥근 잘림이 겹치거나 마스크·필터를 쓰면 해당 짝은 빠질 수 있다.

원본에 초점이 있거나 인라인이 여러 조각으로 쪼개진 경우, 바깥 목록에서 번호를 받는 항목, 배경 혼합과 첫 글자·첫 줄·목록 기호를 별도로 꾸민 경우에는 원본을 배경에 둔다. 영상·인라인 SVG·입력 요소처럼 안전하게 떼기 어려운 내용도 같은 방식으로 처리하고 실제로 얻은 다른 짝은 계속 움직인다. 해독된 HTML 그림은 이미 받은 픽셀을 쓴다. `<img>`로 그린 SVG는 수집 때의 창과 기기 배율을 고려해 담고, `object-fit: cover`·`contain`은 고유 비율, `none`·`scale-down`과 비트맵은 고유 크기를 보존한다.

명령형 장면은 `mount`의 반환값에 선택적으로 `collectAnchor(name)`을 둔다. `SceneAnchor` 타입은 `@presentation-hub/scene-kit/core`에서 가져올 수 있다.

- 선언한 이름에 해당하는 현재 그림을 떼어 낼 수 있으면 `SceneAnchor`를 돌려준다. 그림이 없거나 가릴 수 없으면 `null`을 돌려준다. 같은 이름을 DOM에도 붙이면 중복으로 제외된다.
- `rect`의 `x`, `y`, `width`, `height`는 장면 왼쪽 위에서 잰 유한한 논리 px다. 폭·높이는 양수다. `draw(context)`는 이미 배율을 맞춘 투명 2D 버퍼에 앵커 왼쪽 위를 `(0, 0)`으로 삼아 해당 그림만 동기로 그린다. 호출에서 `undefined`를 반환하고 버퍼를 보관하지 않는다.
- `hide()`는 해당 그림만 원본에서 동기로 가리고, 그 호출의 가림을 되돌리는 동기 함수를 반환한다. 같은 캔버스의 다른 앵커와 배경은 계속 그려져야 한다. 이름마다 수집과 버퍼 그리기는 이동당 한 번이다. 가리기와 복구는 최초 검증과 끝점에서 중간으로 돌아올 때 다시 호출되므로, 복구 뒤 다시 가릴 수 있게 작성한다. 양 끝, 이동 취소와 종료에는 원본이 보인다.

공통 선언이 없으면 일반 교차가 곧바로 진행된다. 후보가 있는 모핑은 앞 구간의 마지막 정지 자리와 뒤 구간의 첫 정지 자리를 전환 내내 쓰고, 도착 프레임에서 뒤 구간의 기준 시각을 잇는다. 준비에 실패하거나 15초를 넘거나 남은 짝이 없으면 고정한 배경을 교차한다. 미리 받는 셋째 구간은 모핑 준비에서 빠진다. 제외 이유와 실제 전환은 플레이어 진단에서 확인할 수 있다.

## 되감기 불변식과 움직임

같은 `props`, `progress`, `time`, `seed` 를 받으면 장면은 앞서 어떤 진행도를 거쳐 왔든 언제나 같은 화면을 그린다. 뒤로 가기, 건너뛰기, 썸네일, PDF, 새 빌드로 다시 올리기가 모두 "이 값으로 다시 그리기" 하나에 기댄다.

| 움직임 | 예 | 쓰는 법 |
| --- | --- | --- |
| 이야기 움직임 | 요소 등장, 카메라 이동 | `progress` 의 함수로 쓴다 |
| 계속 도는 움직임 | 떠다니는 효과, 입자 | `time` 으로 계산하거나 CSS `@keyframes` 로 쓴다 |
| 상호작용 움직임 | 호버, 누름 | CSS `transition` 으로 쓸 수 있다 |

- 요소가 생기거나 속성이 바뀐 순간부터 흐르는 움직임("생기면 300ms 동안 나타나기")은 쓰지 않는다. 등장은 `progress` 로 쓴다.
- Svelte 의 `transition:`·`in:`·`out:`·`animate:` 는 쓰지 않는다. 이 지시자는 요소가 생긴 순간부터 흐르고, 엔진이 시각을 맞추는 CSS 애니메이션·전환이 아니라서 건너뛰거나 되돌아가도 기준 시각에 맞춰지지 않는다. 빌드가 지시자와 `svelte/transition`·`svelte/animate` import 를 `forbidden-api` 로 거절한다.
- 이야기는 `progress` 로만 끌고 간다. `time` 으로 흐르는 움직임은 머무는 동안 계속 흐르므로 이야기를 맡기지 않는다.
- 다음 키로 가는 동안과 그렇게 닿아 머무는 동안에는 장면이 화면 프레임마다 새 입력을 받는다. 입력을 받을 때마다 하는 일(`mount.ts` 의 `update`, 입력을 읽는 `$effect`)은 가볍게 둔다. 영상은 프레임마다 탐색하지 않는다(`currentTime` 을 프레임마다 넣지 않는다). 영상의 시각이 장면 시각과 크게 어긋났을 때만 탐색한다.

**기준 시각과 CSS 움직임.** 정지 자리마다 고정된 장면 시각(기준 시각)이 있다. 뒤로 가거나 건너뛰면 장면은 그 자리의 `progress` 와 기준 시각을 받고, 엔진은 장면의 CSS 애니메이션(`@keyframes`)을 멈춰 그 시각에 맞추고 실행 중인 CSS `transition` 은 끝 상태로 넘긴다. 다음 키로 앞으로 재생하면 그 시각에서 다시 흐르게 하고, 그 뒤로는 브라우저 시계로 흐르게 둔다. 머무는 동안에도 멈추지 않는다. 그래서 평범하게 쓴 `@keyframes` 와 호버 `transition` 을 그대로 쓸 수 있다.

- 장면이 스스로 멈춰 둔 애니메이션(`animation-play-state: paused`)은 엔진이 다시 흐르게 하지 않는다. 그 시각은 엔진이 기준 화면마다 기준 시각으로 맞춘다. 그래서 `animation-play-state: paused` 와 음수 `animation-delay` 로 진행도를 프레임에 대는 방식은 쓰지 않는다(엔진이 시각을 덮어쓴다). 진행도로 정해지는 모양은 `progress` 를 스타일 값으로 넣어 그린다.
- 한 번만 도는 애니메이션(`animation-fill-mode: forwards` 등)은 기준 시각이 그 끝을 지났으면 끝난 채 남고, 처음부터 다시 돌지 않는다.
- 끝난 뒤 효과를 남기지 않는 유한 애니메이션(`animation: sweep 300ms linear` 처럼 한 번 돌고 마는 것)도 그대로 쓴다. 엔진은 기준 화면에서 CSS 애니메이션의 시각을 요소가 생긴 때부터가 아니라 장면 시각에 맞춘다. 그래서 이런 애니메이션은 구간의 처음부터 있는 요소에 장면 시각의 정해진 때에 한 번 도는 장식으로 쓰고, 정지 자리에 맞춰 요소가 나타나는 등장은 위 규칙대로 `progress` 로 쓴다. 같은 구간의 앞 정지 자리로 건너뛰면 엔진이 이미 끝난 애니메이션을 그 자리의 기준 시각으로 되감는다. 장면이 따로 할 일은 없다. 스타일이 더 걸지 않거나 요소가 떼어져 취소된 애니메이션은 엔진이 되살리지 않는다.
- 앞으로 재생해 닿은 화면은 `progress` 로 정해지는 부분만 기준 화면과 같다. 계속 도는 움직임은 그동안 흐른 만큼 달라진다.


**금지한 시계와 난수.** 장면 폴더의 파일은 아래를 쓰지 않는다. 한 번만 부르는 것, 다른 이름으로 받아 부르는 것(별칭을 몇 번 거쳐도), `window.`·`globalThis.`·`self.` 를 거쳐 부르는 것, 구조 분해로 꺼내는 것(`const { now } = Date`, 매개변수의 기본값 `function f({ now } = Date)`)도 같다. 빌드가 `forbidden-api` 로 거절한다.

- `setTimeout`, `setInterval`, `requestAnimationFrame`
- `Date.now`, `performance.now`, `Math.random`
- 지금 시각을 만드는 `new Date()`·`Date()`. 인자를 준 `new Date(0)`·`new Date('2026-01-01')` 은 정해진 시각이라 된다
- `svelte/motion` 모듈 전체(`tweened`, `spring` 등), `svelte/transition`·`svelte/animate` 모듈과 그 지시자(위 「되감기 불변식과 움직임」)

검사가 볼 수 없는 꼴도 같은 규칙으로 거절한다. 글을 코드로 돌리는 `eval`·`new Function`·`Function(…)`, 계산한 이름으로 전역 객체나 `Date`·`performance`·`Math` 를 읽는 것(`globalThis[name]`, `Reflect.get(globalThis, name)`. 이름을 문자열로 바로 적은 `Reflect.get(globalThis, 'setTimeout')` 은 그 이름으로 본다), 문자열이 아닌 이름으로 부르는 `import(name)` 이다. 이름은 코드에 그대로 적고(`Math[op]` 대신 `Math.sin`), 골라 부를 함수는 `const ops = { sin: Math.sin, cos: Math.cos }` 처럼 객체에 담아 그 객체에서 꺼낸다. 동적으로 불러올 모듈은 문자열이나 템플릿 글(`` import(`./parts/${id}.ts`) ``)로 적는다.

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

**이징.** 진행도를 부드럽게 굽힐 때는 `scene-kit` 의 `ease(name, t)` 를 쓴다. 이름은 `linear`, `ease`, `ease-in`, `ease-out`, `ease-in-out` 다섯이고(`EASE_NAMES`), 곡선은 CSS 의 같은 이름과 같다. `t` 는 0 과 1 사이로 잘리고(무한대도 잘린다), `t` 가 NaN 이면 NaN 을 돌려준다. 모르는 이름은 던진다.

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
- 영상은 이 기기에 재생용 파생본(H.264)이 있으면 그 주소를 받는다. 발표·PDF·굽기의 그림은 표시가 같은 WebP·AVIF 파생본을 받을 수 있다. 주소를 `<img>`나 `<video>`의 출처로 그대로 쓰고, 주소의 형식이나 끝의 해시를 가정하지 않는다.
- WebGL 텍스처처럼 매체에서 픽셀을 읽는 칸에는 `pixels: true`를 선언한다. 같은 그림을 한 곳이라도 그렇게 쓰면 모든 사용처가 원본을 받는다. 굽기는 픽셀을 읽는 매체를 `folder` ZIP에서도 HTML에 넣으므로 `file://`에서 옆 매체를 읽는 출처 제한을 피한다.
- 장면 폴더에 둔 작은 자산은 `import url from './icon.svg'` 처럼 import로 불러온다. 값은 그 파일의 주소(글)다. 타입 검사가 아는 것은 그림(`svg`, `png`, `jpg`, `jpeg`, `gif`, `webp`, `avif`)과 글꼴(`woff`, `woff2`, `ttf`, `otf`)이다. 영상은 import 하지 않고 `mediaUrl()` 로 받는다. 소리 파일은 받는 매체가 아니다. `new URL(…, import.meta.url)` 은 쓰지 않는다.

**장면 시각과 영상.** `followClip(video, src)`는 `scene-kit/core`에서도 쓸 수 있다. `read`로 첫 프레임을, `follow(time, canFlow)`로 재생 또는 정지 시각의 탐색을 기다리고, 장면을 내릴 때 `stop()`을 부른다. 읽기·탐색의 약속은 준비에 건다. 같은 주소를 쓰는 `preload="auto"` 요소가 여럿이면 `followClip`이 첫 읽기의 순서를 관리하며, 무대는 순서를 기다리는 요소도 같은 주소의 사용자로 센다. 작은 영상은 여러 상자가 같은 Blob 주소를 쓸 수 있다. 진행도만 달라져도 새 입력에 필요한 그리기 약속은 그 입력의 준비에 다시 건다. `free-layout`은 숨긴 영상에 시각 0과 `canFlow: false`를 넘기고, 캡처에서는 보이는 영상을 탐색한 뒤 같은 정지 프레임을 캔버스에 그려 PNG와 PDF에 쓴다. 이 방식은 영상 합성의 색 변환과 인쇄의 차이를 피한다. 첫 프레임 요청이나 탐색이 실패하면 캡처가 실패하고 발표·편집은 매체 자리 표시를 쓴다.

**캡처의 첫 그림.** `free-layout`은 그림 요소를 연결한 채 `decode()`를 준비에 건다. 캡처에서는 그림 해독이 끝날 때 글과 그림이 함께 표시된다. 그림만 나중에 다시 그리면서 축소 화소가 달라지는 경우를 줄이기 위해서다. 해독에 실패하면 캡처 준비가 거절된다. 이 표시 보류의 범위는 캡처 모드다.

**매체 들이기.** 참조는 그림이나 영상 파일을 들이기 명령에 넣어 받는다. `preview.json` 의 매체 칸에 적을 참조도 이렇게 받는다.

`hub try`로 받은 파일 편집용 관리 실험에서는 같은 기기에서 `hub media add preview.png`를 실행한다. 명령이 기기에 바이트를 넣고 허브가 메타·관계 파일과 남은 편집을 함께 저장한다. 원본 참조를 `preview.json`에 적고 `hub check`로 확인한다. 중단 시 `hub status`로 커밋을 확인하고 같은 파일로 `hub media add`를 같은 순서로 다시 실행한다. 기록을 지우거나 아래 독립 명령으로 바꾸지 않는다.

직접 관리하는 내용 워크트리에서는 맨 위에서 다음 독립 명령을 쓴다. 아래 출력과 직접 커밋하는 설명은 이 경우에 적용한다.

```text
./.hub/media-add <파일>...
```

- 파일마다 `media:<sha256>`, 형식, 크기, 원래 파일 이름을 탭으로 가른 한 줄이 나오고, 그 아래에 커밋에 담을 파일이 나온다. 원본의 메타 파일(`media/meta/<앞 두 자>/<sha256>.json`)과 만든 파생본마다 메타 파일과 관계 파일(`media/derived/<원본 sha256>/…json`)이 나온다. 영상은 재생용과 포스터, 한 장짜리 비트맵은 원본 형식과 해상도에 따라 무손실 WebP·AVIF 후보를 만든다. SVG와 움직이는 그림은 원본을 쓴다. 명령은 커밋하지 않는다. 찍힌 파일을 모두 그 매체를 가리키는 `preview.json` 이나 덱과 한 커밋에 담고, 커밋 메시지에 원래 파일 이름을 적는다.
- `preview.json` 과 덱에는 넘긴 파일(원본)의 참조를 적는다. 파생본의 해시는 적지 않는다.
- 받는 형식은 그림 `png`·`jpeg`·`webp`·`avif`·`gif`·`svg` 와 영상 `mp4`·`webm`·`mov` 다. 형식은 바이트의 머리에서 읽는다. 영상을 들이려면 `ffmpeg` 가 있어야 하고, 영상 트랙이 없는 파일(소리만 든 파일)은 받지 않는다. 하나라도 받지 못하면 아무것도 들이지 않는다.
- 내용 리포의 워크트리 맨 위에서 돌린다. 라이브(`main` 을 꺼낸 폴더), 하위 폴더, 리포가 아닌 폴더에서는 아무것도 쓰지 않고 까닭을 알린다. 다른 브랜치의 워크트리에서 들인다.
- 바이트는 워크트리 안이 아니라 이 기기의 매체 폴더(내용 리포의 모든 워크트리가 함께 쓰는 자리)에 놓인다. 라이브는 다른 기기에서 `hub sync`로 매체까지 받는다. 작성자가 `hub share`로 올린 실험은 받는 기기에서 `hub sync` 뒤 `hub shared`의 이름과 커밋을 확인한다. `hub try <이름>`으로 처음 열 때 매체를 받는다. 기존 사본은 덮지 않는다. 같은 바이트는 언제나 같은 참조다.
- 덱이 가리키는 매체가 빠졌는지는 `./.hub/check` 의 매체 검사가 본다(덱 작성 스킬의 「매체」와 「검사」).

## 준비 신호

**그리기와 준비 시간 확인.** 허브에서 덱을 발표할 때만 브라우저 개발자 도구로 `window.__deckFrameTiming().rows` 를 읽을 수 있다. 장면 id 와 상태별로 `drawMs` 는 올리기·갱신의 동기 호출, `readyMs` 는 반환 뒤 준비 약속이 성공할 때까지, `loadMs` 는 청크와 스타일을 불러오는 시간이다. `intervalMs` 는 재생 틱 사이의 간격이다. 겹친 두 구간의 시간을 더하지 않는다. 측정하려고 장면 코드에서 시계를 읽거나 준비 약속을 바꾸지 않는다.

장면은 받은 입력을 다 그렸을 때 끝나는 약속으로 준비를 알린다. 그림을 풀거나 텍스처를 올리는 장면은 그 일이 끝날 때 끝나는 약속을 넘긴다.

- Svelte 장면은 컴포넌트의 `<script>` 에서 `useHold()` 를 한 번 불러 등록 함수를 얻고, 그 함수에 약속을 넘긴다. 등록 함수는 장면이 올라가거나 입력을 받는 동안(그 사이에 도는 `$effect` 안)에만 부른다.

  ```svelte
  <script lang="ts">
    import { mediaUrl, useHold, type SceneInput } from '@presentation-hub/scene-kit';

    let { props }: SceneInput = $props();
    const hold = useHold();
    // 요소가 내려가면 bind:this 가 null 을 넣는다
    let image: HTMLImageElement | null = $state(null);
    const photo = $derived(typeof props.photo === 'string' ? mediaUrl(props.photo) : '');

    // 그림이 풀려 그릴 수 있을 때까지 이번 준비를 미룬다
    $effect(() => {
      if (image !== null && photo !== '') hold(image.decode());
    });
  </script>

  <img bind:this={image} src={photo} alt="" width="640" height="360" />
  ```

- 등록 함수를 그 밖의 때(이벤트 처리기, 다른 약속의 `then`)에 부르면 그 장면의 다음 `update` 가 실패한다.
- **매체를 읽지 못할 때.** 그림의 `decode()` 나 영상의 첫 프레임을 기다리는 약속을 그대로 넘기면, 매체를 읽지 못했을 때 그 약속이 거절되어 발표 중에 그 구간이 거둬진다(아래). 매체를 읽는 약속은 `mediaReady(약속, mode)` 로 감싸 넘긴다. 읽었으면 `true` 로 끝난다. 읽지 못했으면 `mode` 가 `capture` 일 때는 거절되어(까닭은 `cause`) 캡처 창구의 `ready()` 가 실패로 끝나므로, 빈 그림이 든 화면이 캡처나 PDF 로 남지 않는다. `present`·`edit` 에서는 `false` 로 끝나므로, 장면이 매체 자리에 자리 표시를 그린 뒤 준비를 끝낸다. 자리 표시에는 글을 넣지 않는다(아래 「화면 규칙」).

  ```svelte
  <script lang="ts">
    import { tick } from 'svelte';
    import { mediaReady, mediaUrl, useHold, type SceneInput } from '@presentation-hub/scene-kit';

    let { props, mode }: SceneInput = $props();
    const hold = useHold();
    let image: HTMLImageElement | null = $state(null);
    // 읽지 못한 그림의 주소. 이 주소를 그리는 동안에는 그림 대신 자리 표시를 둔다
    let unread = $state('');
    const photo = $derived(typeof props.photo === 'string' ? mediaUrl(props.photo) : '');

    $effect(() => {
      if (image === null || photo === '') return;
      const from = photo;
      hold(
        mediaReady(image.decode(), mode).then(async (read) => {
          if (read) return;
          unread = from;
          // 자리 표시를 그린 뒤에 준비를 끝낸다
          await tick();
        })
      );
    });
  </script>

  {#if unread === photo}
    <div class="unread"></div>
  {:else}
    <img bind:this={image} src={photo} alt="" width="640" height="360" />
  {/if}
  ```

  자리 표시로 바뀌면 그림 요소가 내려가 `image` 가 `null` 이 되므로, 그 뒤의 재실행은 준비를 미루지 않는다. 허브의 기본 장면 `two-column`, `full-image`(그림), `pan-board`(영상)가 이 꼴이다.
- `mount.ts` 장면은 `mount` 가 돌려주는 값의 `ready`(첫 그리기의 약속)와 `update` 가 돌려주는 약속으로 알린다. 약속을 돌려주지 않으면 돌아온 순간 준비된 것이다.
- 무대는 다음 구간의 첫 화면을 `idle` 로 그려 숨긴다. 숨긴 구간은 입력과 초점을 받지 않고 영상 재생도 멈춘다. `idle` 에서는 `play()` 를 호출하지 않는다. 이미 시작한 재생을 무대가 멈추면 `play()` 의 약속이 `AbortError` 로 거절될 수 있다. 이 취소는 호출한 곳에서 처리한다. 그대로 `ready` 나 `update` 에 넘기면 이웃 구간의 이동까지 실패한다. 실제 읽기·탐색 오류는 `mediaReady` 로 처리한다. 나눈 장면의 뒷부분은 첫 시각이 0이 아닐 수 있으므로 받은 시각으로 영상을 탐색한다.
- 영상은 `preload="auto"` 로 두고 필요 없는 `autoplay` 와 `load()` 를 피한다. 여러 요소가 바로 재생을 시작하면 본문을 각각 받을 수 있다. `currentSrc` 가 처음 얻은 주소와 달라도 공유용 Blob을 쓰는 중일 수 있다. 주소를 다시 걸면 진행 중인 재생과 탐색이 취소될 수 있다.
- 캔버스에 복사할 영상은 `mount` 가 동기로 실행되는 동안 `root.ownerDocument.createElement('video')` 로 만들면 주소를 나중에 걸어도 무대가 준비를 공유할 수 있다. 비동기 콜백에서 만들 때는 장면 안에 붙이고 그때 `mediaUrl` 로 주소를 얻는다. WebKit은 `loadeddata` 직후에도 투명한 그림을 줄 수 있으므로 `requestVideoFrameCallback` 으로 프레임을 확인한 뒤 복사한다.
- 아직 그리지 않는 매체도 `media` 칸이나 그 칸이 든 목록에 선언한다. 무대는 그 그림의 해독과 무음 영상의 첫 프레임을 미리 기다린다. 같은 주소의 첫 프레임을 공유해도 영상마다 탐색할 시각은 다를 수 있다. 구간을 떠나면 내장 영상의 주소가 해제될 수 있으므로 다시 올릴 때 `mediaUrl` 로 주소를 새로 얻는다. 실제로 그릴 때는 해독·탐색과 그리기가 끝날 때까지 위의 방법으로 준비를 미룬다.
- 무대는 한 이동에서 장면이 넘긴 약속 가운데 도착했을 때 아직 끝나지 않은 것을 모두 기다린다. 가는 도중의 프레임에서 넘긴 약속(진행도 0.5 에서 풀기 시작한 그림)도 든다. 도착한 뒤 머무는 프레임에서 넘긴 약속은 그 이동의 준비에 들지 않는다.
- 넘긴 약속은 다음 입력이 와도 제 일이 끝날 때 끝낸다. 다음 키로 가는 동안과 그렇게 닿아 머무는 동안에는 입력이 화면 프레임마다 오므로, 뒤 `update` 가 앞 `update` 의 약속을 버리고 대신하는 장면(프레임마다 영상을 탐색해 앞 탐색을 끝내지 않는 꼴)은 도착한 프레임의 약속이 끝나지 않아 아래 15초를 넘긴다.
- 넘긴 약속이 거절되면 무대는 그 구간을 거두고 그 이동을 실패로 알린다. 앞 이동에서 같은 입력을 그리던 약속을 새 이동이 다시 그려 대신했으면, 그 앞 약속의 뒤늦은 거절은 예외다(실패로 알리지 않는다. 같은 자리로 건너뛴 이동은 그 약속이 끝날 때까지 기다린다). 다른 구간의 장면도 함께 기다리므로, 숨겨 미리 올린 앞뒤 구간의 거절도 지금 이동을 실패로 만든다(그때 지금 구간은 그린 대로 남는다). 이동을 실패로 알린 뒤에 거절된 다른 구간도 거둔다. 이동이 준비됐다고 알린 뒤나 아래 15초를 넘겨 실패로 알린 뒤에 거절되면 화면은 그대로 두고 콘솔에만 적는다.
- 무대는 장면을 그리기 전에 장면 파일(코드와 스타일)을 15초까지 불러온다. 그 안에 오지 않으면 그 구간을 그리지 않고 그 이동을 실패로 알린다.
- 무대는 장면을 그린 뒤부터 준비 약속을 15초까지 기다린다. 그 안에 끝나지 않으면 그린 화면을 둔 채 그 이동을 실패로 알린다. 끝나지 않을 수 있는 일(계속 받는 스트림, 사용자 입력)을 약속으로 넘기지 않는다.
- `/scenes/<장면 id>/thumbnail`은 장면 목록의 PNG다. 작업 공간은 앞에 `/w/<이름>`을 붙인다. 기본 테마, 1280×720, 진행도·기준 시각·씨앗 0을 쓴다. 각 카드에는 해당 장면의 `preview.json` 객체를 속성으로 넘긴다. 객체가 없으면 빈 객체다. 허브가 그림을 캐시하므로 장면 폴더에 그림을 따로 만들지 않는다.
- `/decks/<덱 id>/capture`에서 `await window.__deck.ready()`로 확인한다. 무대는 숨겨 미리 그리는 앞뒤 구간도 기다린다. `ready-failed`에는 거절한 구간의 위치와 id, 장면 id가 붙는다. `ready-timeout`에는 한도에서 끝나지 않은 구간들만 남는다. 문서의 글꼴이나 프레임 둘을 기다리다 한도를 넘기면 그 단계가 나온다.

## 쓸 수 있는 import

| import | 풀리는 곳 |
| --- | --- |
| `@presentation-hub/scene-kit` | 허브의 것. `defineScene`, 칸(`text`, `media`, `number`, `color`, `select`, `list`), `mediaUrl`, `mediaReady`, `nextFrame`, `seededRandom`, `ease`·`EASE_NAMES`, `useHold`, `CANVASES`(두 캔버스 크기), `THEME_CONTRACT`·`THEME_COLOR_NAMES`(테마 변수 이름), 타입 `SceneInput`, `Mount`, `MountedScene`, `Canvas` |
| `svelte`, `svelte/*` | 허브의 것. `svelte/motion`·`svelte/transition`·`svelte/animate` 는 안 된다 |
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
- `vw`, `vh`, `rem`, `em` 을 쓰지 않는다. 크기는 px 로 적는다. 빌드가 장면 CSS 에서 이 단위와 그 갈래(`vmin`·`vmax`·`vi`·`vb`, `svh`·`lvh`·`dvh` 같은 창 단위, `rex`·`rlh` 같은 뿌리 글자 단위)를 `relative-unit` 로 거절한다(아래 「장면 CSS」).
- WebGL 장면은 `destroy()` 에서 제가 만든 버퍼·텍스처·프로그램을 지운다. 캔버스의 WebGL 컨텍스트는 엔진이 구간을 내린 뒤 놓으므로 장면이 따로 놓지 않아도 된다. 엔진은 `target` 아래의 캔버스만 찾으므로, 캔버스는 `target` 안에 두고 shadow DOM 안에 두지 않는다. 캔버스·렌더러·컨텍스트를 모듈의 맨 위(전역)에 두고 여러 `mount` 에서 다시 쓰지 않는다. 엔진은 구간을 내릴 때 그 구간의 캔버스 컨텍스트를 놓으므로, 다음 `mount` 에서 다시 쓴 캔버스는 이미 잃은 컨텍스트를 갖는다. 같은 장면이 앞뒤 구간에 함께 올라가 한 캔버스를 나눠 쓸 수도 없다. `mount` 마다 캔버스와 컨텍스트를 새로 만든다.
- 슬라이드를 넘기는 키를 처리하지 않는다. 넘김은 허브가 맡는다.

## 테마

참고 묶음에서 시작할 때는 테마 흡수 스킬(`presentation-hub-absorbing-themes`)로 원래 항목과 조각을 찾고 후보마다 받을 관계, 바꿀 값과 버릴 것을 기록한다. 아래 계약에 맞춰 후보를 만든 뒤 「빠진 테마 값 채우기」로 토큰을 만들고 같은 견본의 두 캔버스에서 비교한다.

테마는 덱이 고르는 색·글자·간격·배치·차트 값의 묶음이다. 장면은 이 값을 테마 변수(`var(--color-accent)` 같은 것)로 부른다. 변수 이름은 `scene-kit` 의 `THEME_CONTRACT` 이고 120개다. 허브의 기본 테마(`default`)가 이 이름을 모두 정의한 본보기다. 새 테마는 기본 테마를 베껴 시작하는 것이 가장 쉽다. 허브를 운영하는 사람에게 허브의 `src/themes/default/theme.css` 를 받는다. 베낀 그대로는 검사에 걸리므로 셋을 먼저 바꾼다. 뿌리 선택자의 `data-theme="default"` 를 제 테마 id 로, `@font-face` 가족 이름의 `default__` 접두사(`default__pretendard`)를 `<제 테마 id>__` 로 바꾸고(부르는 곳도 함께), `src` 가 부르는 글꼴 파일을 제 테마 폴더에 둔다(쓰지 않을 글꼴이면 `@font-face` 를 지우고 글꼴 변수를 고친다). 그다음 값을 바꾼다.

```text
themes/<테마 id>/
  theme.css       테마. 꼭 있어야 한다
  tokens.ts       CSS에서 만든 계약 값
  theme.json      이름·상태·출처와 재해석, 선택한 판정
  fonts/…         theme.css 가 부르는 글꼴 파일과 그 라이선스
```

- **id.** 폴더 이름이 테마 id 다. 소문자·숫자 덩어리를 `-` 로 잇고, 변형은 `--` 한 번으로 붙인다(`brand`, `brand--dark`). `default` 는 허브의 테마 id 다. 내용 폴더에 `themes/default/` 를 두면 그 테마만 빠지는 것이 아니라 빌드 전체가 `duplicate-theme-id` 로 거절되므로, 베낀 폴더는 먼저 제 id 로 바꾼다.
- **테마 뿌리.** 규칙은 모두 `.ph-theme[data-theme="<테마 id>"]` 에서 시작한다. 변수(`--*`)는 이 선택자 그 자체의 규칙에만 둔다. 다른 규칙은 이 뿌리 아래의 요소를 고른다(`.ph-theme[data-theme="brand"] h1`). 뿌리 선택자에는 아무것도 덧붙이지 않는다(`.ph-theme[data-theme="brand"]:hover`, `….x`, `…::before` 는 걸린다). `:root`, `body`, 다른 테마 id, 뿌리의 형제는 고르지 않는다.
- **꼭 있어야 하는 것.** 뿌리에 `THEME_CONTRACT` 의 이름을 모두 조건 없이(`@media`·`@supports` 밖에서) 정의한다. 뿌리에 `font-family`, `font-size`, `color` 를 조건 없이 적고, 그 값은 `inherit` 같은 키워드나 `currentColor` 가 아니다. 값이 `var()` 면 그 변수를 끝까지 풀어도 키워드·`currentColor`·빈 값이 나오지 않아야 하고, 조건부로 다시 적은 값도 같다. 뿌리 규칙에 `all` 을 두지 않는다(세 속성까지 밖의 값으로 되돌린다). 기본 테마처럼 `var(--font-sans)`, `var(--font-size-base)`, `var(--color-text-primary)` 로 적으면 된다.
- **이름.** `@font-face` 의 가족 이름과 `@keyframes` 의 이름은 `<테마 id>__` 로 시작한다(`brand__sans`, `brand__fade`). 다른 테마의 이름과 겹치지 않게 하려는 것이다.
- **글꼴.** 글꼴 가족(`font-family`, `font`, `--font-sans`·`--font-heading`·`--font-mono` 의 값)에는 이 테마의 `@font-face` 가족과 일반 가족(`sans-serif`, `serif`, `ui-monospace`, `monospace` 등)만 쓴다. 기기에 깔린 글꼴 이름과 `font` 의 시스템 글꼴 키워드(`caption`, `menu` 등)는 쓰지 않는다. 발표하는 기기마다 다르게 그려진다. 웹에 싣고 하위 집합으로 줄이는 것을 라이선스가 허락하는 글꼴만 쓰고, 라이선스 파일을 글꼴 옆에 둔다. 서술자(가족·굵기·기울기·폭·`unicode-range`)가 같은 `@font-face` 를 두 번 적지 않는다. 굵기·폭·`oblique` 각도는 같은 단위로 쓴 범위의 양 끝이 같으면 단일 값으로 본다. `400`, `normal`, `400 400`은 같은 굵기이고 `400 450`은 다르다. 다른 서술자와 문자 범위까지 모두 같으면 빌드가 거절한다. 같은 글꼴의 대체 파일은 한 규칙의 `src` 목록에 넣는다. 글자를 나눈 파일은 규칙마다 `unicode-range`를 구분한다.
- **글꼴 경로.** `@font-face` 의 `src` 에는 `url(fonts/brand-regular.woff2)` 처럼 테마 폴더 안의 상대 경로만 적는다. 경로는 영문자·숫자·`.`·`_`·`-` 로 된 이름을 `/` 로 잇고, 맨 앞의 `./` 는 된다. `..`, 주소, `local()`, `?`·`#` 는 안 된다. 한글이나 빈칸이 든 파일 이름은 바꿔 둔다.
- **쓸 수 없는 것.** `@font-face`·`@keyframes`·`@media`·`@supports` 밖의 at 규칙(`@import` 등), 맨 위가 아닌 자리(스타일 규칙 안, `@media`·`@supports` 안)의 `@font-face`·`@keyframes`, `@font-face` 의 `src` 밖의 `url()`(배경 그림 등)과 파일을 가리키는 문자열(`image-set("bg.png" 1x)`), `image-set()`·`-webkit-image-set()`·`image()` 의 직접 인자인 `var()`(그 안의 다른 함수에 둔 `image-set(linear-gradient(var(--tint), #fff) 1x)` 는 된다), 뿌리에서 정의하지 않은 변수를 부르는 `var()`(허브의 변수 포함), 변수끼리 돌아서 부르기, `--scene-*` 선언(장면의 것이다), 변수 값의 `inherit`·`initial`·`unset` 같은 키워드, `:has()`·`:root`·`:host`·`:scope`, `:is()`·`:where()`·`:not()`·`:nth-child(… of …)` 안의 결합자, 허용 목록 밖의 함수형 의사 클래스와 함수형 의사 요소(`:matches()`, `:host-context()`, 의사 요소 `::slotted()` 등). 허용 목록은 `:is()`·`:where()`·`:not()`·`:nth-child()`·`:nth-last-child()`, 선택자를 받지 않는 `:nth-of-type()`·`:nth-last-of-type()`·`:nth-col()`·`:nth-last-col()`·`:lang()`·`:dir()`·`:state()`·`:heading()`·`:active-view-transition-type()`, 의사 요소 `::part()`·`::highlight()`·`::picker()` 다.

허브는 테마를 빌드할 때마다 검사한다. 걸린 테마는 그 빌드에 실리지 않고, 그 테마를 고른 덱은 `default` 로 그려진다. `.hub/check` 는 걸린 테마를 실패로 세고 `[규칙] 테마 <id>: 글` 을 한 줄씩 낸다. 글에 적힌 자리와 까닭대로 고친다. 글꼴 파일이 있는지는 CSS 에 문제가 없는 테마만 확인하므로, CSS 를 고친 뒤 `theme-font-file` 이 새로 나올 수 있다.

| 규칙 | 고칠 곳 |
| --- | --- |
| `theme-syntax` | CSS 문법. `:nth-child()` 의 인자는 `2n+1` 이나 `2n+1 of <선택자>` 꼴로 적는다 |
| `theme-selector` | 선택자를 테마 뿌리에서 시작하고, 뿌리 선택자에는 아무것도 덧붙이지 않으며, 뿌리 뒤는 자손(빈칸)이나 자식(`>`)으로 잇는다. 함수형 의사 클래스의 인자에는 결합자를 두지 않는다 |
| `theme-at-rule` | 받지 않는 at 규칙을 지운다. `@font-face`·`@keyframes` 는 맨 위에 두고, 스타일 규칙이나 `@media`·`@supports` 안에 두지 않는다. 조건 블록 안에는 선택자 규칙만 둔다 |
| `theme-var-place` | 변수 선언을 뿌리 선택자 그 자체의 규칙으로 옮긴다 |
| `theme-var` | `var()` 가 부르는 이름을 뿌리에서 정의하고, 돌아서 부르는 고리를 끊는다 |
| `theme-keyword` | 변수 값과 `var()` 의 대체값에서 `inherit` 같은 키워드를 실제 값으로 바꾼다 |
| `theme-scene-var` | `--scene-*` 선언을 지운다 |
| `theme-resource-name` | `@font-face`·`@keyframes` 의 이름 앞에 `<테마 id>__` 를 붙이고, 부르는 곳도 고친다 |
| `theme-font-face-duplicate` | 표시된 두 줄의 `@font-face`에서 가족·굵기·기울기·폭·문자 범위가 모두 같다. `src`나 `font-display`만 바꿔도 중복이다. 같은 규칙을 하나로 합친다 |
| `theme-font-family` | 글꼴 가족을 이 테마의 `@font-face` 가족이나 일반 가족으로 바꾼다. `font` 에 시스템 글꼴 키워드를 쓰지 않는다 |
| `theme-animation-name` | 이 테마의 `@keyframes` 이름을 부른다 |
| `theme-root-type` | 뿌리에 `font-family`·`font-size`·`color` 를 조건 없이, 실제 값이나 `var()` 로 적는다. `var()` 가 끝내 키워드·`currentColor`·빈 값으로 풀리지 않게 하고, 뿌리 규칙의 `all` 을 지운다 |
| `theme-contract` | 빠진 이름을 뿌리에 정의한다. 글은 빠진 이름의 앞 10개만 적고 나머지는 「외 N개」로 줄이므로, 전체 목록은 `@presentation-hub/scene-kit` 의 `THEME_CONTRACT`(`.hub/scene-kit/theme-contract.ts`)와 견준다 |
| `theme-url` | `url()` 은 `@font-face` 의 `src` 에서만, 테마 폴더 안의 상대 경로로 쓴다. `image-set()`·`-webkit-image-set()`·`image()` 의 직접 인자로는 파일 문자열도 `var()` 도 두지 않는다 |
| `theme-font-file` | 글에 적힌 경로에 글꼴 파일을 둔다. 폴더, `.` 으로 시작하는 폴더, `node_modules` 안의 파일은 안 된다 |

예전 꼴처럼 `:root` 에 변수를 둔 테마는 `theme-selector`·`theme-var-place` 등에 걸려 빌드에 실리지 않는다. 뿌리 선택자로 옮긴다.

### 빠진 테마 값 채우기

`hub try`가 열어 준 파일 편집용 작업 사본의 뿌리에서 실행한다. 충돌이 있으면 먼저 반영 스킬(`presentation-hub-landing-content`)을 따라 해결한다. 아래 `brand`와 `<허브 폴더>`를 실제 값으로 바꾼다. 기본 서버와 다르면 각 명령 끝에 `--server <주소>`를 붙인다.

```sh
pnpm -C "<허브 폴더>" themes:fill brand --check
pnpm -C "<허브 폴더>" themes:fill brand
pnpm -C "<허브 폴더>" themes:fill brand --check
```

`--check`는 파일을 그대로 두고 빠진 이름이나 다시 만들어야 할 `tokens.ts`가 있으면 종료 코드 1을 낸다. 보고한 내용이 이 둘인지 확인하고 보충한다. 보충은 기존 값을 두고 빠진 계약 이름만 `theme.css`에 기본값으로 더하며 `tokens.ts`를 다시 만든다. 빠진 본문·제목 글꼴은 `sans-serif`로 채운다. 내용 테마의 토큰 파일에는 문자열 상수 표만 둔다. 한 파일만 쓸 때도 두 파일을 다시 읽어 다른 편집이 있었는지 확인한다. 충돌이 나면 바뀐 파일을 확인한 뒤 다시 검사한다. 중단 뒤 `.theme-fill`이 남으면 파일을 덮어쓰기 전에 현재 CSS와 토큰, 복구본과 `hub status`를 대조한다. 기본 테마 `default`에는 쓸 수 없다. 보충 뒤 글꼴 이름과 파일, 실제 장면의 배치를 보고 `hub check`로 확인한다. `theme.json`은 따로 작성한다. 기존 테마에서 이 파일을 생략하면 채택 상태로 읽힌다. 새 후보의 예와 출처를 적는 법은 반영 스킬의 「테마의 출처와 상태」에 있다.

## 장면 CSS

장면의 스타일(Svelte 파일의 `<style>` 과 장면 폴더의 `.css` 파일)은 어느 테마로 그려도 같은 꼴이 나오게 테마 값을 부른다. 세대 빌드와 덱 굽기가 같은 테마 계약으로 아래를 보고, 걸린 장면은 그 장면 이름과 `파일:줄` 을 가리키는 거절이 된다. `@media`·`@supports`·`@layer`·`@container`·`@scope`·`@starting-style` 안의 규칙과 `@keyframes` 의 선언도 본다.

- **변수.** `var()` 는 `THEME_CONTRACT` 의 이름이거나 그 장면이 스스로 선언한 `--scene-*` 만 부른다. 선언은 같은 장면의 어느 파일에 있어도 되고, `style:--scene-pan="{pan}px"` 처럼 Svelte 의 `style:` 지시자로 해도 된다. 허브의 변수(`--hub-*` 등), 다른 이름의 사용자 정의 속성(`--foo`), 선언하지 않은 `--scene-*` 는 걸린다(`scene-css-var`). 장면만의 값은 `--scene-*` 로 이름을 바꿔 선언하거나 값을 바로 적는다.
- **글꼴.** `font-family` 와 `font` 의 가족은 테마의 글꼴 변수(`var(--font-sans)`·`var(--font-heading)`·`var(--font-mono)`)와 일반 가족(`sans-serif`, `serif`, `monospace`, `system-ui` 등)만 쓴다. 기기에 깔린 글꼴 이름(`'Helvetica Neue'`, `Arial`), 글꼴이 아닌 테마 변수(`var(--color-accent)`), `font` 의 시스템 글꼴 키워드(`caption`, `menu` 등)는 걸린다(`scene-css-font`). 값이 `var(--scene-*)` 를 거치면 그 장면이 선언한 값(과 `var()` 의 대체값)까지 풀어서 본다. `style:` 지시자로만 선언해 값을 알 수 없는 `--scene-*` 나 가족을 찾지 못한 `font` 값도 걸리므로, 가족은 값에 바로 적거나 CSS 에서 선언한 `--scene-*` 로 적는다.
- **움직임 이름.** `animation-name` 과 `animation` 은 같은 파일의 `@keyframes` 이름을 값에 바로 적는다. 다른 파일의 `@keyframes` 를 부르거나 이름을 `var()` 로 넘기면 걸린다(`scene-css-keyframes`). Svelte 는 컴포넌트의 `@keyframes` 이름을 그 컴포넌트의 것으로 바꾸면서 그 파일에 바로 적힌 이름만 함께 바꾸므로, 다른 파일이나 변수에 둔 이름은 바뀐 `@keyframes` 를 찾지 못한다. 움직임은 그것을 쓰는 파일에 `@keyframes` 로 선언한다. 길이와 곡선은 `animation: rise var(--transition-fast) both` 처럼 테마 변수로 불러도 된다.
- **장면 밖 선택자.** `:global` 은 장면의 요소 아래에서만 쓴다(`.board :global(strong)`, `.board > :global(p) + :global(p)`, `.board :global { h1 { … } }`). 빌드는 Svelte 가 실제로 내는 선택자를 본다. 범위가 붙지 않은 요소가 선택자의 맨 앞에 있거나(`:global(body)`, `:global(.ph-theme) .x`, `:root`, `:host`, `::view-transition-*`) 장면 맨 위 요소의 형제(`+`·`~`)로 닿으면(`.board + :global(div)`, `.board :global { + p { … } }`) 걸린다. 장면 밖 조상을 조건으로 거는 것(`:global(.dark) .board`, `:is(:global(body) .board)`)도 받지 않는다. 테마가 주는 값은 계약 이름의 변수로 받는다. `@keyframes -global-…` 와 `:global { … }` 블록 안에 둔 `@keyframes` 도 문서 전체의 이름이 되므로 걸린다. `@keyframes` 는 블록 밖에 둔다. 장면 폴더의 `.css` 파일에는 범위가 붙지 않으므로, 그 선택자의 첫 복합 선택자에 장면의 클래스가 바로 있어야 한다(`.board h1`). `body`·`h1`·`*`·`:root` 처럼 클래스 없이 시작하거나 `:is(.board) p` 처럼 클래스를 의사 클래스 안에만 두면 걸린다. 마크업 안(요소·블록·`<svelte:head>` 안)의 스타일 요소에는 Svelte 가 범위를 붙이지 않으므로 걸린다. 태그 이름의 대소문자(`<sTyle>`)와 상관없고, `<svelte:element this="style">` 과 `<style>` 을 담은 `{@html "…"}` 도 같다. 스타일은 파일 맨 위의 `<style>` 하나에 둔다. `<svelte:options css="injected" />` 나 `customElement` 로 스타일을 스크립트에 실으면 범위 검사 없이 문서에 붙으므로 걸린다. 그 옵션을 지운다. `@page`·`@counter-style` 처럼 문서 전체에 닿는 at 규칙도 걸린다(모두 `scene-css-global`). `@import`·`@charset`·`@namespace`·`@layer` 의 차례 선언은 쓸 수 있다.
- **층의 차례.** `@layer base, top;`처럼 순서를 정하거나 이름이 있는 블록과 이름 없는 블록을 쓸 수 있다. 빌드는 `@import`를 푼 뒤 장면의 층 선언과 블록을 `@layer ph-scene-<장면 id>` 안에 모은다. 다른 장면에서 같은 이름을 반대 순서로 써도 된다. 안쪽 층과 점으로 이은 이름의 차례는 유지한다. 독립된 공용 CSS와 실행 중 만든 스타일은 이 범위 밖이다. 범위 없는 클래스 이름도 따로 구분한다.
- **`@property`.** 등록은 문서 전체에 걸리므로 장면은 제 값만 `--scene-*` 이름으로 등록한다. 등록한 이름은 그 장면이 선언한 것으로 세고, `initial-value` 의 단위도 본다. 계약 이름(`--color-accent`)이나 다른 이름을 등록하면 걸린다(`scene-css-var`).
- **`@font-face`.** 장면은 글꼴을 싣지 않는다. 글꼴은 테마가 싣고 장면은 테마의 글꼴 변수를 쓴다(`scene-font-face`).
- **단위.** `vw`·`vh`·`rem`·`em` 과 그 갈래를 쓰지 않는다(`relative-unit`, 위 「캔버스, 단위, 키」). px 나 무대 기준의 % 로 적는다.

```svelte
<div class="card" style:--scene-lift="{progress * 24}px"><strong>제목</strong></div>

<style>
	.card {
		--scene-gap: var(--spacing-4);
		--scene-face: var(--font-heading);
		padding: var(--scene-gap);
		color: var(--color-text-primary);
		font: 700 32px/1.2 var(--scene-face), sans-serif;
		transform: translateY(var(--scene-lift));
		animation: rise var(--transition-fast) both;
	}

	.card :global(strong) {
		font-family: var(--font-mono);
	}

	@keyframes rise {
		from { opacity: 0; }
		to { opacity: 1; }
	}
</style>
```

## 검사

관리 작업 사본에서 `hub check`는 남은 변경을 먼저 저장하고 그 커밋을 검사한다. 직접 연결한 워크트리에서는 내용 폴더에서 아래 명령을 실행한다.

```text
./.hub/check
```

허브의 빌더로 이 폴더의 장면과 테마를 모두 빌드해 금지한 API, import 규칙, 장면 CSS 규칙(위 「장면 CSS」), 컴파일, 테마 규칙(위 「테마」)을 보고, 장면을 실제 Chrome 에 그려 보고(아래 「그려 보는 검사」), 이 폴더의 덱과 참고가 가리키는 매체, 참고 목록과 테마의 출처·재해석을 확인하고(`매체 검사:` 줄. 덱 작성 스킬의 「검사」), 이 폴더의 `tsconfig.json` 으로 `svelte-check` 를 돌린다. 넷(빌드, 그려 보기, 매체, 타입) 모두 통과해야 `.hub/check: 통과` 를 내고 0 으로 끝난다. `scenes/` 에 `.ts`·`.svelte` 파일이 아직 없으면 타입 검사는 `검사할 장면 파일이 없다` 를 내고 통과로 센다. 처음 돌리거나 `package.json`·잠금 파일이 바뀌었으면 의존성을 잠금 파일대로 설치하느라 더 걸린다. 허브 쪽의 검사 명령은 이 폴더의 장면을 보지 않으므로 이 검사를 대신하지 못한다.

직접 만든 실험에서 장면을 라이브에 넣을 때는 반영 스킬(`presentation-hub-landing-content`)의 `hub land`를 따른다. 장면 코드와 함께 바꾼 패키지·잠금 파일도 실험 커밋에 들어 있어야 한다. 서버는 라이브와 합친 커밋을 별도 폴더에서 설치하고 검사한다.

배포할 덱에 이 장면이 있으면 `.hub/check` 뒤에 덱 작성 스킬의 「오프라인 발표 파일 굽기」를 따라 굽는다. 명령은 선택한 테마의 CSS·토큰·글꼴을 묶고, 테마 CSS나 장면 CSS가 규칙에 걸리면 실패한다. 글꼴에 남길 문자는 이름에 관계없이 장면 칸의 문자열 값과 덱의 다른 데이터, 묶은 코드·CSS의 고정 글, 숫자·단위 표기에서 모은다. 코드에서 조합한 문자는 구운 파일에서도 직접 본다.

라이브에서 이 장면을 쓰는 덱은 저장 뒤 자동으로 굽는다. 다른 장면 폴더에서 가져온 모듈이나 CSS, 그 시트가 불러온 파일을 고쳐도 사용 덱을 다시 확인한다. 빌드가 실패하면 미리보기에는 직전 세대가 남아도 해당 덱은 「검사 실패」로 표시된다. 다른 절대 경로로 연결한 테마 파일의 상위 폴더까지 사라지면 허브가 모든 테마를 다시 확인하므로 다른 덱도 일시적으로 「검사 실패」가 될 수 있다. 중첩된 `@import`와 그림·글꼴의 경로, 링크 대상과 상위 폴더가 남아 있는지 확인하고 오류를 고친 뒤 덱 목록에서 새 판정을 확인한다.

같은 브라우저에서 허브 캡처와 구운 HTML·ZIP을 정지 자리마다 비교한다. 다시 그린 뒤에는 RGBA가 한 픽셀도 달라서는 안 된다. 「다른 자리」는 다시 그리기나 허브 대조에서 차이가 난 곳이고 「확인하지 못한 자리」는 준비나 촬영 등에 실패한 곳이다. 「검사 실패」의 자리 번호에서 1을 빼고 `/decks/<덱 id>/capture`와 구운 파일의 `#capture`에서 각각 `await window.__deck.seek(i)`, `await window.__deck.ready()`로 확인한다. 글꼴·매체 준비가 끝나는지, 파일 주소나 앞서 그린 순서에 따라 화면이 달라지는지 살핀다.

빌드가 거절하면 거절마다 `[규칙] 장면: 글` 한 줄이 나온다.

| 규칙 | 고칠 곳 |
| --- | --- |
| `forbidden-api` | 금지한 시계·난수 API, 지금 시각의 `new Date()`, Svelte 의 움직임 모듈·지시자, `eval`·`Function`·계산한 이름, 문자열이 아닌 `import()`, `import.meta.url`, 워커를 뺀다(위 「되감기 불변식과 움직임」). 시각은 `time`·`progress` 로, 난수는 `seed` 로, 등장은 `progress` 로, 계속 도는 움직임은 CSS `@keyframes` 로 쓴다 |
| `scene-css-var` | 글에 적힌 `var()` 를 `THEME_CONTRACT` 의 이름으로 바꾸거나, 그 장면에서 `--scene-*` 로 선언해 부른다. `@property` 는 `--scene-*` 이름만 등록한다 |
| `scene-css-font` | 글꼴 가족을 테마의 글꼴 변수나 일반 가족으로 바꾼다. `--scene-*` 를 거친다면 그 값을 CSS 에서 선언한다 |
| `scene-css-keyframes` | 같은 파일에 `@keyframes` 를 선언하고 그 이름을 값에 바로 적는다 |
| `scene-css-global` | 선택자를 장면의 요소(클래스)에서 시작하고 `:global` 을 그 아래(자손·자식)로 옮긴다. `@keyframes` 이름의 `-global-` 을 빼고 `:global { … }` 블록 안의 `@keyframes` 는 블록 밖으로 옮긴다. 마크업 안의 스타일 요소는 맨 위 `<style>` 로 옮기고, `<svelte:options>` 의 `css`·`customElement` 와 문서 전체에 닿는 at 규칙은 지운다 |
| `scene-font-face` | 장면의 `@font-face` 를 지우고 테마의 글꼴 변수를 쓴다 |
| `relative-unit` | `vw`·`vh`·`rem`·`em` 과 그 갈래를 px 나 % 로 바꾼다 |
| `import-outside-scene-root` | `scenes/` 밖의 파일, `package.json` 에 적지 않은 패키지, 주소를 import 한 줄을 지운다. 쓸 파일은 장면 폴더 안으로 옮기고, 패키지는 `pnpm add` 로 적는다 |
| `hub-internal-import` | 허브 안의 모듈 대신 `@presentation-hub/scene-kit` 을 쓴다 |
| `scene-id-mismatch` | `scene.ts` 의 `id` 를 폴더 이름과 같은 글자로 적는다 |
| `scene-definition` | 글에 적힌 까닭대로 `scene.ts` 의 선언을 고친다(칸의 꼴, `beats`, `version` 과 `migrate` 등). 불러오다 던진 것이면 `scene.ts` 의 맨 위에서 도는 코드(DOM 을 만지는 코드, 끝나지 않는 코드)를 뺀다 |
| `content-declares-hub-package` | `package.json` 에서 `svelte`, `@presentation-hub/scene-kit` 을 지운다 |
| `catalog-invalid` | 겹친 id, `Scene.svelte` 와 `mount.ts` 를 함께 둔 폴더를 고친다 |
| `async-css` | 동적으로 불러오는 코드의 스타일을 장면에서 정적으로 import한다 |
| `install-failed` | `package.json` 과 잠금 파일을 맞춘다 |
| `compile-failed` | 글에 적힌 파일과 줄의 문법·import 를 고친다. 장면 CSS 를 읽지 못한 것도 이 규칙으로 나온다 |

### 장면 화면에서 원본과 변형 견주기

허브가 이 내용 폴더를 가리키고 있으면, 허브의 장면 화면(`/scenes/`)에서 `preview.json` 의 값으로 장면을 그려 볼 수 있다. 이 폴더가 허브가 가리키는 내용 리포의 다른 워크트리이면, 그 작업 공간의 장면 화면 `/w/<작업 공간 이름>/scenes` 에서 그려 본다. 작업 공간 이름은 이 워크트리 폴더의 이름이다. 장면 파일을 저장하면 그 화면이 다시 빌드한 장면으로 따라오고, 라이브의 장면 화면은 그대로다. 장면 화면은 장면을 허브의 기본 테마(`default`)로 그린다. 이 폴더의 테마로 그린 모습은 그 테마를 고른 덱에서 본다. 들이기 명령으로 넣은 매체(위 「매체」)는 이 기기의 매체 폴더에 있어 라이브 화면과 작업 공간 화면에서 모두 그려진다. 다만 워크트리의 `media/objects/` 에 손으로 둔 파일은 `./.hub/check` 만 읽고 작업 공간 화면은 읽지 않으므로, 매체는 들이기 명령으로 넣는다.

- **같은 내용으로 비교하기.** `hello`를 고친 `hello--wide`의 `variantOf`가 `hello`라면, 변형 카드를 고르거나 장면 화면 주소에 `?scene=hello--wide`를 붙인다. 왼쪽은 원본, 오른쪽은 변형이다. 허브가 원본의 `preview.json`을 양쪽 칸 선언과 대조한다. 원본이 없거나 입력이 맞지 않으면 화면에 나온 이유를 확인한다. 「변형만 열기」로 변형 자체의 미리보기를 확인하고 「비교로 돌아가기」로 다시 견준다. 「원본만 열기」는 원본을 선택한다.
- **움직임과 조작 확인하기.** 진행도 막대에서 방향키로 1%씩 옮기거나 Home과 End로 양 끝을 오간다. 눈금 사이도 끌 수 있다. 두 무대의 논리 크기는 1280×720, 기준 시각과 씨앗은 0으로 고정된다. 한쪽의 「직접 조작」을 누르면 그쪽만 입력을 받는다. Esc로 끝내면 초점이 단추로 돌아온다. 실제 구간의 시작·끝과 멈춤점, 테마, 영상 재생은 덱에서도 확인한다.
- **저장한 변경이 안 보이면.** 「목록에서 제외한 항목」에 경로와 이유가 있는지 본다. 빌드가 실패하면 직전에 성공한 화면이 남는다. 장면을 특정할 수 있으면 해당 카드나 새 장면 이름에서, 공통 오류면 화면 알림에서 원인을 찾는다. 무대 하나가 그리다 실패하면 그쪽에서 「다시 그리기」를 누른다.
- **열리는 이름.** 허브는 폴더 이름이 소문자·숫자 덩어리를 `-` 하나로 이은 꼴이고 64자까지인 워크트리만 연다(`week-07`, `draft-intro`). 꼴이 다르면 열리지 않는다. 라이브를 뺀 워크트리 가운데 폴더가 있는 것끼리 폴더 이름이 겹치면 그것들도 모두 열리지 않는다. 워크트리를 만들 때 폴더 이름을 이 꼴로, 겹치지 않게 짓는다.
- **옮겨 다니기.** 허브 화면의 머리줄 오른쪽 끝에 지금 있는 곳의 이름(「라이브」 또는 작업 공간 이름)이 적힌 단추가 있다. 누르면 라이브와 워크트리의 목록이 열리고, 고르면 그리로 간다. 열 수 없는 워크트리는 흐리게 나오고 이름 아래에 까닭이 적힌다.
- **따라오지 않는 화면.** 허브가 파일 변화를 따라가는 작업 공간의 수에는 한도가 있어, 다른 작업 공간을 여럿 열면 오래 열지 않은 작업 공간의 화면은 장면을 저장해도 따라오지 않게 된다. 그때 장면 화면의 오른쪽 아래에 「파일을 고쳐도 이 화면이 따라오지 않습니다. 다시 읽으면 다시 따라옵니다.」가 뜬다. 알림의 「다시 읽기」를 누르거나 화면을 다시 불러오면 다시 따라온다.

## 그려 보는 검사

`./.hub/check` 는 빌드가 통과하면 이 폴더의 장면을 `preview.json` 의 값으로 실제 Chrome 에 그려 본다. 위 「검사」의 결과 가운데 `그려 보는 검사:` 줄이 이 검사의 것이고, 넷이 모두 통과해야 `.hub/check: 통과` 다. 빌드가 실패하면 그려 보지 않는다.

장면마다 기본 테마부터 그린 뒤 빌드에 실린 내용 테마를 id 차례로 그린다. 테마마다 캔버스 둘(1280×720, 1280×800)에서 진행도 0, 0.5, 1을 그린다. 테마와 캔버스 한 쌍마다 다음 두 화면을 열어 찍는다.

- 걷는 화면: 0 → 0.5 → 1 로 걸어갔다가 0.5 → 0 으로 되돌아온다. 걸어서 처음 닿은 세 화면이 기준이다.
- 건너뛰는 화면: 새로 열어 0.5 를 거치지 않고 1 로 바로 건너뛰고, 0 으로 돌아왔다가, 1 을 다시 밟고, 끝에서 처음으로 0.5 로 돌아온다.

같은 테마와 캔버스에서 같은 진행도의 화면은 화소 하나까지 같아야 한다. 되돌아온 화면은 걸어서 처음 닿은 화면과, 다시 밟은 1 은 그 화면이 처음 밟은 1 과, 끝에서 처음 돌아온 0.5 는 걷는 화면이 1 에서 되돌아온 0.5 와 견준다.

```text
그려 보는 검사: 통과(그려 본 장면 2개: quote-card, steps. 미리보기(preview.json)가 없어 그려 보지 않은 장면 1개: draft-map)
```

- `preview.json` 이 없는 장면은 그려 보지 않고 통과 줄에 이름만 적는다. 그려 보게 하려면 `preview.json` 을 둔다(위 「장면 폴더」).
- 이 폴더의 장면만 그린다. 허브가 가진 장면은 허브 쪽의 검사가 그린다.
- `preview.json`을 읽고 미리보기 매체를 찾는 일은 장면마다 한 번 한다. 통과 줄은 테마 수와 관계없이 장면 수를 센다. 허브의 장면 화면(`/scenes/`, `/w/<작업 공간 이름>/scenes`)은 기본 테마로 그린다. 다른 테마의 모습은 그 테마를 고른 덱에서 본다.
- 말줄임(`text-overflow: ellipsis`)으로 한 줄에 잘라 낸 글도 상자를 넘친 글이라 `canvas-overflow` 로 걸린다. 상자를 키우거나 글을 줄여 다 보이게 한다.
- `loading="lazy"` 인 그림은 기다리지 않으므로, 정지 자리마다 그 자리에 닿았을 때 받기를 마친 그림만 깨졌는지 본다. 받기 전에 찍히면 빈 자리로 찍혀도 걸리지 않는다. 그 그림을 보게 하려면 그림이 받기를 마치거나 받지 못할 때(`load`·`error`) 끝나는 약속을 준비로 넘긴다(위 「준비 신호」).

찾은 것이 있으면 찾은 것마다 한 줄이 먼저 나오고, 그 뒤에 `그려 보는 검사: 실패(찾은 것 N건)` 가 나온다. 줄의 꼴은 `[규칙] 장면(캔버스): 글 화면: <PNG 경로>` 다. 캔버스와 상관없는 것(미리보기의 문제: `preview-media-missing`, `preview.json` 이 선언과 맞지 않는 `render-failed`)에는 `(캔버스)` 가 없고, 화면을 남기지 않는 것(`render-failed`, `preview-media-missing`)에는 `화면:` 이 없다. 내용 테마에서 생긴 문제는 글 앞의 `테마 <id>: `로 구별한다. PNG 이름도 `<테마 id>-<장면>-<캔버스>-<규칙>-<진행도%>.png`다. 기본 테마와 공통 문제는 아래 꼴을 쓴다.

```text
[render-failed] backdrop(1280x720): 받지 못한 파일(404): /media/ffff…ffff
[preview-media-missing] cover: 미리보기가 가리키는 매체가 매체 폴더에 없다: media:0000…0000
[path-mismatch] steps(1280x720): 진행도 0.5: 이 진행도를 본 적 없이 더 뒤의 진행도에서 처음 돌아온 화면이, 이 진행도를 본 뒤 더 뒤에서 되감아 온 화면과 다르다(다른 화소 9600개). 화면은 지나온 길이 아니라 지금 진행도로만 정해진다 화면: …/reports/check-scenes/steps-1280x720-path-mismatch-50.png
[rewind-mismatch] meter(1280x720): 진행도 0: 다른 진행도를 거친 뒤 다시 그린 화면이 처음 닿았을 때와 다르다(다른 화소 38400개). 장면은 같은 진행도에서 늘 같은 화면을 그린다 화면: …/reports/check-scenes/meter-1280x720-rewind-mismatch-0.png
[canvas-overflow] title(1280x800): 진행도 0: div.title 의 글이 상자를 넘친다(글 1152×72, 상자 1152×48) 화면: …/reports/check-scenes/title-1280x800-canvas-overflow-0.png
그려 보는 검사: 실패(찾은 것 5건)
```

| 규칙 | 뜻 | 고칠 곳 |
| --- | --- | --- |
| `rewind-mismatch` | 다른 진행도를 거친 뒤 같은 진행도로 돌아오거나 다시 밟아 그린 화면이 처음과 다르다 | 지나온 값을 붙들어 두는 상태(가장 컸던 진행도, 한 번 켜지면 꺼지지 않는 표시, 닿을 때마다 쌓이는 목록)를 빼고, 화면을 지금 받은 `progress`·`time`·`seed` 로만 정한다(위 「되감기 불변식과 움직임」) |
| `path-mismatch` | 같은 진행도에 다른 길로 닿은 화면이 다르다: 사이를 건너뛰어 바로 간 화면이 걸어서 닿은 화면과 다르거나, 그 진행도를 본 적 없이 뒤에서 처음 돌아온 화면이 그 진행도를 본 뒤 돌아온 화면과 다르다 | 앞 진행도를 거쳐야만 만들어지는 값(처음 그릴 때 정한 값, 처음 닿은 진행도, 앞 단계에서 잰 크기)에 기대지 않는다. 어느 진행도에서 처음 그려도 같은 화면이 나오게 한다 |
| `canvas-overflow` | 요소가 캔버스 밖으로 나가거나, 글이 제 상자를 넘친다. 글은 `요소 가 캔버스(1280×720) 밖으로 나간다(왼쪽 …, 위 …, 오른쪽 …, 아래 …)` 나 `요소 의 글이 상자를 넘친다(글 W×H, 상자 W×H)` 로 요소와 잰 값을 적는다 | 그 진행도에서 요소의 자리·크기를 캔버스 안으로 줄인다. 글은 상자를 키우거나 글자 크기·줄 수를 줄인다. 두 캔버스의 높이(720, 800)에서 모두 들어가야 한다. 일부러 캔버스 밖에서 들어오는 요소는 `overflow: hidden` 인 상자 안에 둔다 |
| `preview-media-missing` | `preview.json` 의 매체 칸이 가리키는 매체의 바이트가 이 기기에 없거나(받지 않는 형식의 바이트도 없는 매체다), 그 파일을 읽지 못했거나(`… 를 읽지 못했다: <까닭>`), 값이 `media:<sha256 64자>` 꼴이 아니다 | 원본 파일을 들이기 명령으로 넣고, `preview.json` 의 그 칸을 명령이 찍은 참조로 고친다(위 「매체」). 읽지 못했으면 글의 까닭을 고친다 |
| `render-failed` | 장면을 그리지 못했다. 장면이 던진 오류, 정지 자리마다 확인하는 `/g/`·`/media/` 요청의 실패나 중단, 받았지만 그리지 못하는 그림, 오류가 난 영상, 끝나지 않는 준비 신호, `scene.ts` 의 선언과 맞지 않는 `preview.json`(선언한 칸이 빠졌다, 선언에 없는 열쇠가 있다, 값이 그 칸의 꼴이나 범위와 다르다, 파일의 값이 객체가 아니다) | 글에 적힌 까닭을 고친다. 준비 신호는 위 「준비 신호」를 본다. `preview.json` 은 덱이 그 장면에 주는 `props` 와 같은 꼴로, `scene.ts` 가 선언한 칸을 모두 그 꼴대로 적는다 |

넘침은 무대가 장면에 내준 상자(캔버스 크기)를 기준으로 잰다. 장면의 맨 위 요소가 여럿이어도, 캔버스보다 작아도, SVG 여도 된다. 그 아래의 모든 요소가 캔버스 안에 있어야 한다. 다만 아래 셋은 다르게 잰다.

- `overflow` 가 `visible` 이 아닌 조상 안의 요소는 일부러 잘라 보이는 것으로 보고 자리를 재지 않는다.
- 보이지 않는 요소(`visibility` 가 `hidden`·`collapse`)는 자리도 글도 재지 않는다. 글 너비를 재려고 숨겨 둔 요소가 그렇다. 숨긴 조상 안에서 `visibility: visible` 로 되돌린 자손은 잰다.
- 글 속 인라인 조각(`<span>`·`<strong>` 처럼 `position` 으로 옮기지 않은 인라인 태그. 그림·영상 같은 대체 요소는 아니다)은 가로는 상자 그대로 재고, 세로는 글자 상자의 가운데 띠만 캔버스에 들면 된다. 글자 상자는 글꼴이 정해 줄보다 위아래로 조금 크다(64px 글자에 약 76px). 그 띠는 줄 높이와 글자 크기 가운데 큰 것만큼이고, 줄 높이가 `normal` 이면 글자 상자 전부다. 띠는 글자 상자보다 커지지 않는다(줄 높이가 글자 상자보다 크면 글자 상자 전부다). `zoom` 으로 키우거나 줄인 글은 그 배율을 곱한 크기로 본다. 그래서 캔버스 위 끝에 붙인 제목 속의 조각은 걸리지 않고, 줄보다 훨씬 큰 글자의 조각이나 캔버스 밖에 놓인 조각은 걸린다. 조각 없이 블록에 바로 쓴 글의 세로 자리는 그 블록의 상자가 본다. `position` 으로 옮긴 인라인과 `inline-block`·`inline-flex` 는 상자 그대로 두 축을 잰다.

글은 글을 담은 블록(글이 인라인 태그 안에만 있으면 그 태그를 담은 블록)의 상자로 본다. 가로로 1px 넘게 넘치면 넘침이다. 세로는 그 블록이 세로로 잘라 내는지(`overflow-y` 가 `visible` 이 아닌지)에 따라 다르다. SVG 안의 글은 보지 않는다.

- 잘라 내지 않는 블록: 상자가 글의 줄을 모두 담고(줄 수 × 줄 높이) 글자만 글자 크기의 절반 안에서 조금 넘칠 때만 둔다. 줄 높이를 글자보다 좁게 잡은 제목이 그렇다. 줄이 늘어 상자를 넘치면 넘침이다.
- 잘라 내는 블록: 여유가 없다. 글이 실제로 놓인 자리를 잰다. 글 조각마다 위와 같은 띠(줄 높이와 글자 크기 가운데 큰 것만큼. `normal` 이면 글자 상자 전부)가 그 블록의 잘라 내는 위아래 가장자리(안여백 상자) 안에 들어야 한다(가장자리에서 1px 까지는 둔다). 글자 하나도 다 담지 못하는 상자, 위 안여백이나 앞에 놓인 다른 요소가 줄을 밀어 낸 상자, 글자가 줄 높이보다 커 위아래가 잘리는 상자, `zoom` 으로 키운 글이 들지 않는 상자는 넘침이다. 글은 다 보이고 장식만 가장자리를 넘는 카드, 큰 수 옆에 작은 단위를 둔 한 줄, 줄 높이를 글자보다 크게 잡아 줄의 빈 자리만 잘리는 상자(줄 160px 를 150px 상자에 둔 48px 글)는 걸리지 않는다.
- 돌리거나 늘인 잘라 내는 블록(`rotate`·`scale` 이 걸린 블록과 그 안의 블록, 세로쓰기): 화면의 자리로는 잴 수 없어 상자 안의 치수로 본다. 줄 높이를 정했으면 줄 수 × (줄 높이와 글자 크기 가운데 큰 것)이 위 안여백 아래에 드는지와 내용이 상자를 넘치는지를 본다. `normal` 이면 상자 안의 내용 높이가 아래 가장자리 안에 드는지를 본다. 평면에서 돌리거나 늘인 가로쓰기 블록은 여기에 더해, 글 조각마다 글자 크기만큼의 띠가 잘라 내는 위아래 가장자리 안에 드는지도 본다. 그래서 글자가 줄 높이보다 큰 글(글자 64px·줄 48px)을 위 안여백 없이 블록의 위에 붙이거나, 큰 수나 아래로 옮긴 조각이 가장자리를 넘으면 돌린 블록에서도 넘침이다. 옮기기만 하는 변형(`translate`)은 곧게 선 블록으로 본다.

이 검사는 글자가 칠해진 화소를 재지 않아, 화소와 어긋나는 경우가 있다. 글자가 줄 높이보다 큰 글(글자 64px·줄 60px)을 잘라 내는 가장자리에 붙이면 그 글자의 획이 가장자리 안에 있어도 넘침이다. 상자에 한 줄이 들 높이를 남긴 채 위 안여백을 주거나 줄 높이를 글자 크기 이상으로 잡는다(높이 100px 의 상자라면 위 안여백 2px 나 줄 높이 64px). 거꾸로 놓치는 경우도 있다. 줄 높이를 글자 크기 이하로 잡은 글은 글자 크기만큼의 띠만 보므로 그 밖으로 나가는 획(높이가 글자 크기와 같은 상자에 든 `g`·`j` 의 꼬리)이 잘려도 걸리지 않는다. 블록에 바로 쓴 글이 좁은 줄 높이 때문에 캔버스 위아래로 조금 나가는 것도 보지 않는다. 돌리거나 늘인 블록은 줄 수를 변형하기 전 자리의 글 조각 가운데로 어림하므로 크기가 크게 다른 글이 섞인 줄을 둘로 셀 수 있고, 띠를 글자 크기로만 보므로 줄 높이를 글자보다 넓게 잡은 글이 가장자리에서 조금 잘리는 것을 놓칠 수 있다. 입체로 돌리거나(`rotateX` 따위) 원근(`perspective`)을 건 블록과 세로쓰기 블록은 그 띠를 보지 않고 줄 수도 어긋날 수 있어, 위로 잘린 글과 글이 아닌 자손이 글자 크기의 절반까지 민 글을 놓칠 수 있다. 경로를 따라 놓은 블록(`offset-path`)이 경로를 따라 도는 것은 재지 않아, 그런 블록의 잘라 내는 카드는 글이 다 보여도 걸리거나 잘려도 지나갈 수 있다. 캔버스 가장자리에 붙인 글과 잘라 내는 카드의 글은 통과했더라도 미리보기에서 두 캔버스 모두 글자의 위아래가 온전히 보이는지 본다.

그림(`<img>`)은 `src`, `srcset`, `<picture>` 의 `<source>` 어느 것으로 출처를 주어도 받아지기를 기다리고, 받았는데 그리지 못하면(그림이 아닌 바이트 등) `render-failed` 다. `loading="lazy"` 인 그림은 기다리지 않는다. 다만 그 자리의 준비가 끝나 그림을 검사할 때까지 받기를 마쳤으면 같은 기준으로 깨졌는지 본다.

- 실패한 화면은 허브의 `reports/check-scenes/` 에 PNG 로 남는다. 이름은 `<장면>-<캔버스>-<규칙>-<진행도 %>.png` 이고, 같은 이름이 또 나오면 뒤에 `-2`, `-3` 이 붙는다. 화면이 어긋난 것(`rewind-mismatch`·`path-mismatch`)은 견준 화면을 `…-reference.png` 로 함께 남긴다. 둘을 나란히 열어 달라진 곳을 본다.
- 이 폴더는 그려 보기까지 간 실행에서만 비우고 다시 쓴다. 빌드가 거절했거나 Chrome 을 띄우지 못한 실행에서는 앞 실행의 PNG 가 그대로 남는다. 출력의 경로가 가리키는 파일만 이번 실행의 것이다.
- `그려 보는 검사: 실패. 검사를 돌리지 못했다: …` 는 장면의 문제가 아니라 허브 쪽 준비의 문제다. 허브에 Chrome 과 개발 의존성이 깔려 있는지 본다.

그려 보는 갈래만 다시 돌리려면 허브에서 내용 폴더를 가리켜 돌린다. 빌드, 그려 보기, 매체 검사만 하고 타입 검사는 하지 않는다. 통과하면 0, 찾은 것이 있으면 1 로 끝난다.

```text
pnpm check:scenes --content <내용 폴더>
```

## 화면 규칙

- 모서리가 둥근 상자에 한쪽 강조선(왼쪽 선 등)을 달지 않는다. 구분은 배경색, 사방의 같은 테두리, 여백으로 한다. 선을 꼭 쓰려면 모서리가 각진 상자의 곧은 선만 쓴다.
- 링크와 버튼의 글 옆에 "갈 수 있다"를 알리는 화살표(`→`, `↗`, `›`, 화살표 아이콘)를 달지 않는다. 흐름도의 화살표나 본문의 `A → B` 처럼 내용인 화살표는 된다.
- 화면에 제작 메모를 넣지 않는다. 장면은 실제 발표에 나가는 화면이다. "placeholder", "sample data", "stock", "illustrative", "임시", "예시 데이터", 시안 번호, "TBD" 같은 글을 보이는 글, `alt`, `aria-label`, `title`, 캔버스에 그린 글자 어디에도 넣지 않는다. `preview.json` 의 값도 실제 발표에 실릴 글로 쓴다.
