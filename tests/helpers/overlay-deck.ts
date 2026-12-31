/** 덧씌운 값(type, canvas, adjust)을 모두 쓴 덱과, 진행도에 따라 제목이 바뀌는 장면을 내용 사본에 넣는다. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HUB } from './build.ts';
import { putDeck } from './decks.ts';

const SCENE = {
	'scene.ts': `import { defineScene, list, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'title-steps', version: 1, name: '바뀌는 제목', kind: 'slide',
	props: { titles: list(text({ label: '제목' })) }
});
`,
	'preview.json': '{ "titles": ["하나", "둘"] }\n',
	'Scene.svelte': `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, progress, canvas }: SceneInput = $props();
	const titles = $derived(Array.isArray(props.titles) ? props.titles : []);
	const at = $derived(Math.round(progress * (titles.length - 1)));
</script>

<section data-progress-part="titles" style:width="{canvas.width}px" style:height="{canvas.height}px">
	{#key at}<h2>{titles[at]}</h2>{/key}
</section>

<style>
	section {
		box-sizing: border-box;
		padding: 96px 120px;
		background: var(--color-slide-bg);
		color: var(--color-text-primary);
		font-family: var(--font-sans);
	}
</style>
`
};

/** 구간마다의 정지 자리. steps 만 셋이다 */
export const STOP = { cover: 0, columns: 1, steps: 2, number: 5, boxes: 6, picture: 7, board: 8 } as const;
export const STEPS = ['규칙을 하나 고른다', '이웃을 본다', '무늬가 나타난다'];
export const COVER = '덧씌운 값으로 고친 표지';
export const FONTLESS = '테마에 없는 글꼴';

const preview = async (scene: string): Promise<Record<string, unknown>> =>
	JSON.parse(await readFile(join(HUB, 'src/scenes', scene, 'preview.json'), 'utf8'));

export async function putOverlayDecks(root: string): Promise<void> {
	const dir = join(root, 'scenes/title-steps');
	await mkdir(dir, { recursive: true });
	for (const [name, text] of Object.entries(SCENE)) await writeFile(join(dir, name), text);

	const [columns, number, picture, board] = await Promise.all(['two-column', 'big-number', 'full-image', 'pan-board'].map(preview));
	const segment = (id: string, scene: string, props: unknown, over: object = {}) => ({ id, scene, sceneVersion: scene === 'free-layout' ? 3 : 1, seed: 1, props, beats: [], ...over });
	const narrow = { canvas: { w: 1280, h: 720 } };
	const put = (id: string, canvas: { w: number; h: number }, over: object, segments: unknown[]) =>
		putDeck(root, id, JSON.stringify({ v: 1, id, title: id, canvas, ...over, segments }));

	// 16:10 덱. 단이 둘인 구간은 16:9 로 만들었다
	await put('overlay', { w: 1280, h: 800 }, {
		theme: 'night-field', pageFrame: true, type: { scale: 1.1, title: { font: 'body', weight: 400 }, body: { font: 'heading' } }
	}, [
		segment('cover', 'title', { title: COVER }, { adjust: [{ at: '/title', text: COVER, size: 72, move: [40, -30] }] }),
		segment('columns', 'two-column', columns, {
			...narrow,
			adjust: [
				// 이 글꼴이 싣는 굵기다. 없는 굵기는 브라우저가 획을 부풀려 그려 발표 화면과 PDF 의 획 두께가 다르다
				{ at: '/points/1', text: '왼쪽에는 줄무늬가 생기고 오른쪽에는 무질서가 남는다', size: 30, weight: 300 },
				{ at: '/image', width: 300 },
				{ at: '1/2', tag: 'div', of: 1, cols: [2, 1] }
			]
		}),
		segment('steps', 'title-steps', { titles: STEPS }, {
			beats: [{ at: 0.5, dur: 200 }, { at: 1, dur: 200 }], adjust: [{ at: '/titles', size: 64, align: 'right' }]
		}),
		segment('number', 'big-number', number, { adjust: [{ at: '/value', size: 220 }] }),
		segment('boxes', 'free-layout', {
			boxes: [
				{ kind: 'text', x: 80, y: 60, width: 600, height: 90, rotation: 0, group: 0, appear: 0, text: '옮긴 상자', font: '--font-heading', color: '--color-text-primary' },
				{ kind: 'shape', x: 80, y: 200, width: 300, height: 200, rotation: 0, group: 0, appear: 0, shape: 'rect', fill: '--color-accent', stroke: '--color-accent' }
			]
		}, { adjust: [{ at: '/boxes/0/text', text: '옮긴 상자', size: 48 }, { at: '/boxes/1', move: [200, 40], width: 500 }] }),
		segment('picture', 'full-image', picture, { sceneVersion: 3, adjust: [{ at: '/image', width: 900 }] }),
		segment('board', 'pan-board', board, { range: [1, 1], adjust: [{ at: '/clip', move: [30, 0] }] })
	]);

	// 16:9 덱. 뒤의 두 구간은 16:10 으로 만들었고, 넘기는 도중을 볼 수 있게 전환이 길다
	const wide = { canvas: { w: 1280, h: 800 } };
	const morph = { enter: { kind: 'morph', dur: 60_000 } };
	const heading = (id: string, over: object = {}) => segment(id, 'title', { title: id }, over);
	await put('overlay-fits', { w: 1280, h: 720 }, { theme: 'default' }, [
		heading('첫 장'), heading('같은 비율', morph), heading('다른 비율', { ...wide, ...morph }), heading('같은 상자', { ...wide, ...morph })
	]);

	await put('overlay-missing', { w: 1280, h: 720 }, { theme: 'default', type: { title: { font: 'gothic' } } }, [
		segment('one', 'title', { title: FONTLESS }, { adjust: [{ at: '/title', size: 60, font: 'serif' }, { at: '3', tag: 'img', width: 200 }] })
	]);
}
