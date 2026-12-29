import { describe, expect, it } from 'vitest';
import { isDrawable } from './drawable-code.server.ts';

describe('그려서 가릴 수 있는 장면', () => {
	it.each([
		['진행도와 시각으로 그리는 장면', `$.set_style(div, \`transform: translateX(\${$$props.progress * 100}px)\`); .box { transform: rotate(2deg); }`],
		['그림을 받아 그리는 WebGL 장면', `canvas.getContext('webgl2'); canvas.addEventListener('webglcontextlost', stop); image.addEventListener("load", draw);`],
		['창 전체에서 포인터를 듣는 장면', `window.addEventListener('pointermove', move); document.addEventListener("click", hit); addEventListener('mousedown', hit);`],
		['그림을 받으면 그리는 요소', `$.event('load', img, draw); $.event("error", img, stop);`],
		['허브가 주는 것만 가져오는 장면', `import "svelte/internal/disclose-version";\nimport * as $ from 'svelte/internal/client';\nimport { onMount } from "svelte";\nimport { cubicOut } from "svelte/easing";\nimport { font } from "@presentation-hub/scene-kit";`],
		['화면의 배율에 맞춰 선명하게 그리는 장면', 'const zoom = devicePixelRatio; const ratio = matchMedia(`(resolution: ${devicePixelRatio}dppx)`); const at = offscreen.x;'],
		['문서에서 요소를 만들고 글꼴을 받는 장면', `document.createElement('canvas'); target.ownerDocument.createElement("div"); document.body.append(probe); await document.fonts.load(font);`],
		['묶으면서 붙은 줄과 글에 든 낱말', `// \0scenes/_shared/screen.ts:module\nglobalThis.sceneStyle("\\n\\t.box { width: 40px; }");\nconst label = 'a floor, a window, a shade'; const note = "documents on the screen. A window.";`],
		['꺼진 도구의 표시를 보는 장면', `if (document.documentElement.getAttribute(TOOL) !== 'select') return; document.elementsFromPoint(x, y); watch.observe(document.documentElement, { attributes: true });`],
		['낱말만 비슷한 글', `const buttonWidth = 3; const prefetched = true; const label = 'video of a room';\nconst choices = list({ label: 'Where to start from' }); hovering = 1; const only = one;`]
	])('%s', (_, code) => { expect(isDrawable(code)).toBe(true); });
});

it.each([
	['긴 이름', `use(transition${'a'.repeat(30)});`],
	['긴 낱말', `const text = '${'a'.repeat(300_000)}';`],
	['긴 빈칸', `const text = 1;${' '.repeat(300_000)}use(text);`],
	['긴 빈 줄', `const text = 1;${'\n'.repeat(300_000)}use(text);`],
	['이어 붙인 낱말', `const text = '${'animation-'.repeat(30_000)}${'transition'.repeat(30_000)}';`],
	['되풀이하는 낱말', `const text = '${'export '.repeat(50_000)}${'from '.repeat(50_000)}${'transition '.repeat(30_000)}';`]
])('%s이 있어도 바로 가린다', (_, code) => {
	const from = performance.now();
	expect(isDrawable(code)).toBe(true);
	expect(performance.now() - from).toBeLessThan(1000);
});

describe('그려도 같은지 알 수 없는 장면', () => {
	it.each([
		['요소를 눌러야 달라진다', `$.delegated('click', circle, () => open());`],
		['요소에서 듣는다', `canvas.addEventListener('pointerdown', hit);`],
		['긴 빈칸 앞의 요소에서 듣는다', `canvas${' '.repeat(200)}.addEventListener('click', hit); canvas.${' '.repeat(200)}addEventListener('click', hit);`],
		['찾은 요소에서 듣는다', `nodes[0].addEventListener('click', hit); find()?.addEventListener('click', hit);`],
		['패키지를 가져온다', `import { OrbitControls } from "three/addons/controls/OrbitControls.js";`],
		['여러 줄로 가져오는 패키지', `import {\n\ta,\n\tb\n} from "three";`],
		['내보내기만 하는 패키지', `export * from 'three';`],
		['부르기만 하는 패키지', `import "swiper";`],
		['패키지를 나중에 가져온다', `const { gsap } = await import('gsap');`],
		['Svelte 의 도구로 듣는다', `import { on } from "svelte/events";\non(window, 'keydown', next);`],
		['키를 듣는다', `window.addEventListener('keydown', next);`],
		['무엇을 듣는지 알 수 없다', `for (const name of names) window.addEventListener(name, hit);`],
		['Svelte 의 창 처리기', `$.event('keydown', $.window, next);`],
		['처리기를 속성으로 단다', `node.onclick = hit;`],
		['가리키면 달라지는 스타일', `.bar:hover { fill: red; }`],
		['대문자로 적은 스타일', `.bar:HOVER { fill: red; }`],
		['창의 너비를 묻는다', `const wide = matchMedia('(min-width: 2000px)').matches;`],
		['배율과 함께 창의 너비를 묻는다', `const wide = matchMedia('(resolution: 1dppx) and (min-width: 1500px)').matches;`],
		['창의 너비를 잰다', `const wide = innerWidth > 2000;`],
		['문서의 너비를 잰다', `const wide = document.documentElement.clientWidth > 1500;`],
		['문서의 뿌리를 담아 둔다', `const root = document.documentElement;\nconst wide = root.clientWidth > 1500;`],
		['본문의 너비를 잰다', `const wide = document.body.clientWidth > 1500;`],
		['문서를 담아 둔다', `const page = document;`],
		['요소에서 문서의 창으로 간다', `const wide = node.ownerDocument.defaultView.outerWidth;`],
		['요소에서 문서로 간다', `const page = node.ownerDocument;`],
		['화면의 너비를 묻는다', `const wide = window.screen.width > 1500;`],
		['화면의 너비를 바로 묻는다', `const wide = screen.width > 1500;`],
		['창을 담아 둔다', `const { matches } = window;`],
		['창을 넘긴다', `const wide = isWide(window);`],
		['창에 이름으로 묻는다', `const wide = globalThis[name];`],
		['창에 견준 크기', `.box { width: 40vw; height: calc(100dvh - 2px); }`],
		['전체 화면에서만 다른 스타일', `.box:fullscreen { color: red; }`],
		['전체 화면인지 본다', `if (document.fullscreenElement) show();`],
		['초점을 본다', `if (document.activeElement === node) show();`],
		['기기를 가린다', `const touch = navigator.maxTouchPoints > 0;`],
		['창에 따라 달라지는 스타일', `@media (min-width: 2000px) { .box { color: red; } }`],
		['주소를 읽는다', `if (location.hash === '#open') show();`],
		['채우는 칸', `$.bind_value(input, get, set);`],
		['단추가 있다', 'var root = $.from_html(`<div><button>열기</button></div>`);'],
		['단추를 만든다', `document.createElement('button')`],
		['영상이 있다', 'var root = $.from_html(`<video muted></video>`);'],
		['영상을 따라간다', `followClip(node, options);`],
		['끼운 문서가 있다', `h('iframe', { src })`],
		['제 시계로 움직이는 SVG', '$.from_svg(`<circle><animate attributeName="r"/></circle>`)'],
		['제 시계로 움직이는 스타일', `@keyframes spin { to { rotate: 1turn; } }`],
		['바뀔 때 흐르는 스타일', `.box { transition: opacity 0.3s; }`],
		['코드로 거는 흐르는 스타일', `node.style.transitionDuration = '1s';`],
		['코드로 거는 움직임', `node.animate(frames, 300);`],
		['밖의 것을 받는다', `await fetch('/data.json')`],
		['기기에 남긴 것을 읽는다', `localStorage.getItem('step')`],
		['물체에 이름을 붙인다', `drawObject(context, { name: '막대' }, draw);`],
		['요소에 이름을 붙인다', '$.from_html(`<g data-object="막대"></g>`)'],
		['코드로 이름을 붙인다', `node.dataset.object = '막대';`],
		['괄호로 이름을 붙인다', `node.dataset['anchor'] = 'title';`],
		['모핑으로 잇는 자리', '$.from_html(`<h2 data-anchor="title"></h2>`)'],
		['편집 화면에서만 다르다', `if ($$props.mode === 'edit') frame();`]
	])('%s', (_, code) => { expect(isDrawable(code)).toBe(false); });
});
