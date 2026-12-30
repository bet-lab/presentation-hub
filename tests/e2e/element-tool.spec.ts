/** 편집 중인 무대의 요소 도구가 실제 엔진에서 놓인 자리를 재고, 재는 동안 화면을 움직이지 않는지 본다. 편집기 대신 시험이 명령을 보낸다. */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { ready } from '../helpers/baked-deck.ts';
import { copyExampleContent } from '../helpers/build.ts';
import { putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import type { ColumnsJson, ElementStateJson, PickedJson } from '../../src/slices/stage/element-tool.wire.ts';

type Drawn = { type: 'preview-drawn'; seq: number; segment: string; layout: { batch: number; s: number; ox: number; oy: number } };
declare global {
	interface Window {
		stageTool: {
			draw(target: Record<string, unknown>): Promise<Drawn>;
			ask(command: Record<string, unknown>): Promise<ElementStateJson | null>;
		};
	}
}

/** 모든 요소에 1초 전환을 건 장면. 도형 안의 글은 두 배로, 카드는 절반으로 그리고, 바닥의 글은 비스듬히 눕힌다 */
const SCENE = {
	'scene.ts': `import { defineScene, list, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'element-lab', version: 1, name: '요소 시험', kind: 'slide',
	props: {
		title: text({ label: '제목' }), points: list(text({ label: '목록' })), axis: text({ label: '축' }), card: text({ label: '카드' }),
		floor: text({ label: '바닥' })
	}
});
`,
	'preview.json': '{ "title": "제목", "points": ["하나", "둘"], "axis": "축", "card": "카드", "floor": "바닥" }\n',
	'Scene.svelte': `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, progress, canvas }: SceneInput = $props();
	const points = $derived(Array.isArray(props.points) ? props.points : []);
</script>

<section style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h1 id="title" data-progress-part="title" data-step={Math.round(progress * 2)}>{props.title}</h1>
	<div class="columns" id="columns">
		<ul>
			{#each points as point, i (i)}<li id="point-{i}">{point}</li>{/each}
		</ul>
		<div class="side">
			<svg viewBox="0 0 200 100" width="400" height="200" id="chart">
				<rect width="200" height="100" fill="none" stroke="currentColor" /><text id="axis" x="60.3" y="50" font-size="12">{props.axis}</text>
				<g transform="rotate(-90 20 90)"><text id="rise" x="20" y="90" font-size="10">세로축</text></g>
				<text id="parts" x="120" y="80" font-size="10"><tspan>120%</tspan><tspan dx="4">등급</tspan></text>
				<foreignObject x="120" y="8" width="70" height="20"><p id="inside">도형 속의 글</p></foreignObject>
			</svg>
			<div class="half"><p id="card">{props.card} <b>강조</b></p></div>
		</div>
	</div>
	<div class="floor"><p id="floor">{props.floor}</p></div>
</section>

<style>
	section { box-sizing: border-box; padding: 40.3px 60px; background: var(--color-slide-bg); color: var(--color-text-primary); font-family: var(--font-sans); }
	section, section :global(*), h1::after { transition: all 1s; }
	h1 { margin: 0 0 20px; font-size: 48px; font-weight: 600; }
	h1::after { content: '·'; }
	.columns { display: grid; grid-template-columns: 640px 440px; column-gap: 40px; }
	ul { margin: 0; padding: 0; list-style: none; }
	li { width: 500.5px; font-size: 20px; line-height: 1.4; }
	.half { width: 800px; transform: scale(0.5); transform-origin: 0 0; }
	.floor { width: 400px; margin: 40px 0 0 500px; transform: matrix(0.7, 0.35, -0.7, 0.35, 0, 0); transform-origin: 0 0; }
	p { margin: 0; font-size: 40px; }
	#inside { font-size: 10px; }
</style>
`
};
/**
 * 가운데로 모은 세로 묶음과 왼쪽, 오른쪽으로 모은 격자. 폭을 정한 상자와 글에 맡긴 상자를 섞어 두고, 제목 둘은 낱말마다 요소로 쪼개 그린다.
 * 묶음은 모두 가로 140 부터 1140 까지다
 */
const ALIGN_SCENE = {
	'scene.ts': `import { defineScene, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'align-lab', version: 1, name: '정렬 시험', kind: 'slide',
	props: {
		full: text({ label: '온 폭' }), fixed: text({ label: '정한 폭' }), wrapped: text({ label: '여러 줄' }), hugging: text({ label: '한 줄' }),
		least: text({ label: '가장 좁은 폭' }), middle: text({ label: '가운데 글' }), label: text({ label: '이름표' }),
		words: text({ label: '낱말로 쪼갠 제목' }), ending: text({ label: '끝에 놓인 제목' })
	}
});
`,
	'preview.json': '{ "full": "온 폭", "fixed": "정한 폭", "wrapped": "여러 줄", "hugging": "한 줄", "least": "가장 좁은 폭", "middle": "가운데 글", "label": "이름표", "words": "낱말 제목", "ending": "끝 제목" }\n',
	'Scene.svelte': `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas }: SceneInput = $props();
	const wordsOf = (text: unknown): string[] => String(text ?? '').split(' ');
</script>

<section style:width="{canvas.width}px" style:height="{canvas.height}px">
	<div class="column">
		<h2 id="words">{#each wordsOf(props.words) as word, i (i)}<span>{word}</span>{/each}</h2>
		<p id="full">{props.full}</p><p id="fixed">{props.fixed}</p><p id="wrapped">{props.wrapped}</p><p id="hugging">{props.hugging}</p><p id="least">{props.least}</p>
	</div>
	<div class="grid"><p id="middle">{props.middle}</p><p id="label">{props.label}</p></div>
	<div class="end"><h2 id="ending">{#each wordsOf(props.ending) as word, i (i)}<span>{word}</span>{/each}</h2></div>
</section>

<style>
	section { box-sizing: border-box; padding: 40px 140px; background: var(--color-slide-bg); color: var(--color-text-primary); font-family: var(--font-sans); }
	section, section :global(*) { transition: all 1s; }
	p, h2 { margin: 0; font-size: 30px; }
	span + span { margin-left: 8px; }
	.column { display: flex; flex-direction: column; align-items: center; }
	.grid, .end { display: grid; justify-items: start; margin-top: 40px; }
	.end { justify-items: end; }
	#full { width: 100%; }
	#fixed { width: 600px; }
	#wrapped { max-width: 300px; }
	#least { min-width: 500px; }
	#middle { width: 600px; text-align: center; }
</style>
`
};
const ALIGN_PROPS = { full: '온 폭의 글', fixed: '폭을 정한 글', wrapped: '폭의 끝에 닿아 여러 줄로 접히는 조금 긴 글', hugging: '한 줄로 끝난 글', least: '더 좁아지지 않는 글', middle: '가운데로 맞춘 글', label: '이름표의 글', words: '낱말마다 쪼개 그린 제목', ending: '끝에 놓인 제목' };
const CATEGORIES = ['규칙 30', '아주 길어서 막대 아래에서 여러 줄로 접히는 범주의 이름', '규칙 110', '규칙 184'];

const PROPS = { title: '덧씌운 값을 재는 장', points: ['칸 전체와 항목의 값을 함께 가진 글', '칸 전체의 값만 가진 글'], axis: '가로축', card: '절반으로 줄인 글', floor: '바닥에 눕힌 글' };

let content: Awaited<ReturnType<typeof copyExampleContent>>;
let hub: Hub;

test.use({ viewport: { width: 1000, height: 640 } });
test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await copyExampleContent();
	for (const [scene, files] of [['element-lab', SCENE], ['align-lab', ALIGN_SCENE]] as const) {
		const dir = join(content.root, 'scenes', scene);
		await mkdir(dir, { recursive: true });
		for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
	}
	const segment = (id: string, over: object = {}) => ({ id, scene: 'element-lab', sceneVersion: 1, seed: 1, props: PROPS, beats: [{ at: 1, dur: 200 }], ...over });
	await putDeck(content.root, 'elements', JSON.stringify({
		v: 1, id: 'elements', title: 'elements', canvas: { w: 1280, h: 720 }, theme: 'default',
		segments: [
			segment('kept', {
				canvas: { w: 1280, h: 800 },
				adjust: [{ at: '/points', size: 30 }, { at: '/points/0', text: PROPS.points[0], size: 40, weight: 700 }, { at: '/title', move: [12, 5], width: 700 }]
			}),
			segment('redrawn', { canvas: { w: 1280, h: 800, fit: 'redraw' } }),
			segment('aligned', { scene: 'align-lab', props: ALIGN_PROPS }),
			segment('saved', {
				scene: 'align-lab', props: ALIGN_PROPS,
				adjust: [{ at: '/wrapped', align: 'right' }, { at: '/hugging', align: 'right', width: 400 }, { at: '/fixed', align: 'right', width: 400 }]
			}),
			segment('bars', {
				scene: 'chart', sceneVersion: 4,
				props: {
					title: '막대', form: 'bar', categories: CATEGORIES, series: ['한 계열'], values: [[26.1, 6.1, 14.6, 0.4]],
					showValues: false, focus: 0, xName: '', yName: '', unit: '', yNamePlace: 'auto', legendPlace: 'top'
				}
			})
		]
	}));
	hub = await startHub({ content: content.root });
});
test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

/** 편집기처럼 플레이어를 iframe 에 띄우고 연결한다. 세대와 덱은 캡처 문서의 것을 쓴다 */
async function connect(page: Page): Promise<void> {
	await page.goto(hub.url + '/decks/elements/capture');
	await ready(page);
	await page.evaluate(async () => {
		const { generation, deck, scenes, themes, sceneMetas } = JSON.parse(document.querySelector('#ph-boot')?.textContent ?? '');
		const frame = document.createElement('iframe');
		frame.src = `/g/${generation}/player.html`;
		Object.assign(frame.style, { position: 'fixed', inset: '0', width: '100vw', height: '100vh', border: '0', zIndex: '10' });
		document.body.append(frame);
		await new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
		const post = (message: object): void => frame.contentWindow?.postMessage(message, location.origin);
		const reply = <T>(type: string, limit?: number): Promise<T | null> => new Promise((resolve) => {
			const done = (value: T | null): void => { removeEventListener('message', listen); resolve(value); };
			const listen = ({ data, source }: MessageEvent): void => { if (source === frame.contentWindow && data.type === type) done(data); };
			addEventListener('message', listen);
			if (limit !== undefined) setTimeout(() => done(null), limit);
		});
		let seq = 1;
		let serial = 0;
		let stamp = {};
		const connected = reply<{ document: string }>('preview-ready');
		post({ type: 'preview-connect', generation, seq });
		const base = { generation, document: (await connected)?.document };
		const load = 2;
		window.stageTool = {
			async draw(target) {
				const drawn = reply<Drawn>('preview-drawn');
				post({ type: 'preview', ...base, seq: ++seq, load, target, ...(seq === load ? { input: { deck, scenes, themes, sceneMetas } } : {}) });
				const answer = await drawn;
				if (!answer) throw new Error('그리지 못했다');
				stamp = { ...base, load, seq, segment: answer.segment, batch: answer.layout.batch };
				return answer;
			},
			ask(command) {
				const answer = reply<ElementStateJson>('element-state', 2000);
				post({ type: 'element-tool', ...stamp, serial: ++serial, ...command });
				return answer;
			}
		};
	});
}

const draw = (page: Page, target: Record<string, unknown>): Promise<Drawn> => page.evaluate((at) => window.stageTool.draw(at), target);
const ask = (page: Page, command: Record<string, unknown>): Promise<ElementStateJson | null> => page.evaluate((sent) => window.stageTool.ask(sent), command);
const look = async (page: Page, place: object | null): Promise<{ picked: PickedJson | null; columns: ColumnsJson | null }> => {
	const answer = await ask(page, { act: 'look', place });
	if (!answer || !('picked' in answer)) throw new Error('고른 답이 없다');
	return answer;
};
const pickAt = async (page: Page, x: number, y: number): Promise<PickedJson> => {
	const answer = await ask(page, { act: 'pick', x, y });
	if (!answer || !('picked' in answer) || !answer.picked) throw new Error(`(${x}, ${y})에 고를 것이 없다`);
	return answer.picked;
};
const player = (page: Page) => {
	const frame = page.frames().find((one) => one.url().endsWith('/player.html'));
	if (!frame) throw new Error('플레이어가 없다');
	return frame;
};

/** 요소의 상자를 창의 px 에서 장면의 px 로 바꾼다. 무대가 알린 배치와, 만든 모양을 줄여 놓은 자리로 셈한다 */
async function boxOf(page: Page, id: string, { layout }: Drawn, fit: { s: number; ox: number; oy: number }) {
	const [x, y, w, h] = await player(page).evaluate((name) => {
		const rect = document.querySelector(`.ph-stage:not([inert]) #${name}`)?.getBoundingClientRect();
		return rect ? [rect.x, rect.y, rect.width, rect.height] : [];
	}, id);
	if (x === undefined || y === undefined || w === undefined || h === undefined) throw new Error(`요소가 없다: ${id}`);
	const across = (value: number, start: number, inner: number): number => ((value - start) / layout.s - inner) / fit.s;
	return { x: across(x, layout.ox, fit.ox), y: across(y, layout.oy, fit.oy), w: w / layout.s / fit.s, h: h / layout.s / fit.s };
}
const near = (box: PickedJson['box'], expected: PickedJson['box']): void => {
	for (const key of ['x', 'y', 'w', 'h'] as const) expect(Math.abs(box[key] - expected[key]), `${key} ${JSON.stringify([box, expected])}`).toBeLessThanOrEqual(0.5);
};

const FITS = [['kept', { s: 0.9, ox: 64, oy: 0 }], ['redrawn', { s: 1, ox: 0, oy: 0 }]] as const;

for (const [segment, fit] of FITS) {
	test(`${segment}: 누른 요소의 상자가 실제로 놓인 자리와 같다`, async ({ page }) => {
		await connect(page);
		const drawn = await draw(page, { segment, beat: 0 });
		expect(drawn.layout.s).toBeCloseTo(1000 / 1280);
		for (const [id, name, unit] of [
			['title', '제목', 1], ['point-1', '목록 항목', 1], ['axis', '도형 안의 글', 2], ['rise', '도형 안의 글', 2], ['parts', '도형 안의 글', 2],
			['inside', '글', 2], ['card', '글', 0.5], ['floor', '글', 0.783]
		] as const) {
			const expected = await boxOf(page, id, drawn, fit);
			const picked = await pickAt(page, expected.x + 3, expected.y + expected.h / 2);
			expect(picked).toMatchObject({ name, unit });
			near(picked.box, expected);
			const hover = await ask(page, { act: 'hover', x: expected.x + 3, y: expected.y + expected.h / 2 });
			expect(hover).toMatchObject({ over: picked.box });
		}
		const chart = await boxOf(page, 'chart', drawn, fit);
		expect(await pickAt(page, chart.x + chart.w - 5, chart.y + 5)).toMatchObject({ name: '도형', unit: 1 });

		const columns = await boxOf(page, 'columns', drawn, fit);
		const result = (await look(page, null)).columns;
		near(result?.box ?? { x: 0, y: 0, w: 0, h: 0 }, columns);
		expect(result).toMatchObject({ widths: [640, 440], base: [640, 440], pair: true, swapped: false, own: null });
		expect(Math.abs((result?.split ?? 0) - (columns.x + 660))).toBeLessThanOrEqual(0.5);
	});
}

test('끈 거리를 옮긴 자리의 값으로 바꿔 걸면 줄이거나 돌리거나 눕힌 글도 그만큼 움직인다', async ({ page }) => {
	await connect(page);
	for (const [segment, fit] of FITS) {
		const drawn = await draw(page, { segment, beat: 0 });
		const html = () => player(page).evaluate(() => document.querySelector('.ph-stage:not([inert])')?.outerHTML);
		const plain = await html();
		for (const id of ['title', 'point-1', 'axis', 'rise', 'parts', 'inside', 'card', 'floor']) {
			const at = await boxOf(page, id, drawn, fit);
			const { shift, place } = await pickAt(page, at.x + 3, at.y + at.h / 2);
			if (!shift) throw new Error(`옮길 수 없다: ${id}`);
			const { x: [a, b], y: [c, d] } = shift;
			// 걸어 볼 때는 덱의 값을 모두 바꿔 걸므로, 옮기지 않은 자리도 같은 길로 잰다
			const boxAt = async (move: readonly number[]): Promise<PickedJson['box']> => {
				const answer = await ask(page, { act: 'try', adjust: [{ ...place, move }] });
				if (!answer || !('box' in answer) || !answer.box) throw new Error(`옮긴 상자가 없다: ${id}`);
				return answer.box;
			};
			const from = await boxAt([0, 0]);
			near(await boxAt([(40 * d - 25 * c) / (a * d - b * c), (25 * a - 40 * b) / (a * d - b * c)]), { ...from, x: from.x + 40, y: from.y + 25 });
			await ask(page, { act: 'try', adjust: null });
		}
		expect(await html()).toBe(plain);
	}
});

/** 글의 줄마다 왼쪽 끝과 오른쪽 끝. 장면의 px 다 */
const linesOf = (page: Page, id: string, { layout }: Drawn): Promise<number[][]> => player(page).evaluate(([name, s, ox]) => {
	const range = document.createRange();
	range.selectNodeContents(document.querySelector(`.ph-stage:not([inert]) #${name}`)!);
	return [...range.getClientRects()].map(({ left, right }) => [(left - ox) / s, (right - ox) / s]);
}, [id, layout.s, layout.ox] as const);
const SAME = { s: 1, ox: 0, oy: 0 };

test('정렬은 장면이 폭을 정한 상자를 옮기지 않고 그 안의 줄을 맞춘다. 폭을 글에 맡긴 상자는 함께 옮긴다', async ({ page }) => {
	await connect(page);
	const drawn = await draw(page, { segment: 'aligned', beat: 0 });
	expect(await linesOf(page, 'wrapped', drawn)).toHaveLength(2);
	/** 모든 줄이 이 자리의 그쪽에 붙었다 */
	const flush = async (id: string, side: 'left' | 'center' | 'right', [from, to]: readonly [number, number]): Promise<void> => {
		for (const [left = 0, right = 0] of await linesOf(page, id, drawn)) {
			const off = { left: left - from, center: (left + right - from - to) / 2, right: right - to }[side];
			expect(Math.abs(off), `${id} ${side} ${left} ${right}`).toBeLessThanOrEqual(0.5);
		}
	};
	for (const [id, now, area] of [
		['full', 'left', [140, 1140]], ['fixed', 'left', [340, 940]], ['wrapped', 'left', [140, 1140]], ['hugging', 'center', [140, 1140]],
		['least', 'left', [140, 1140]], ['middle', 'center', [140, 740]], ['label', 'left', [140, 1140]]
	] as const) {
		expect((await look(page, { at: `/${id}` })).picked, id).toMatchObject({ aligns: true, letters: { now: { align: now } } });
		for (const side of ['left', 'center', 'right'] as const) {
			await ask(page, { act: 'try', adjust: [{ at: `/${id}`, align: side }] });
			await flush(id, side, area);
			expect((await look(page, { at: `/${id}` })).picked?.letters?.now.align, `${id} ${side}`).toBe(side);
		}
	}

	// 폭을 함께 주어도 옮길 상자는 장면이 놓은 대로 가린다. 덱에 적힌 값도 같은 자리다
	const wide = [{ at: '/hugging', align: 'right', width: 400 }, { at: '/fixed', align: 'right', width: 400 }];
	await ask(page, { act: 'try', adjust: wide });
	for (const segment of ['aligned', 'saved']) {
		if (segment === 'saved') await draw(page, { segment, beat: 0 });
		near(await boxOf(page, 'hugging', drawn, SAME), { ...await boxOf(page, 'hugging', drawn, SAME), x: 740, w: 400 });
		near(await boxOf(page, 'fixed', drawn, SAME), { ...await boxOf(page, 'fixed', drawn, SAME), x: 440, w: 400 });
		await flush('hugging', 'right', [740, 1140]);
		await flush('fixed', 'right', [440, 840]);
	}
	await flush('wrapped', 'right', [140, 1140]);
});

test('낱말마다 요소로 쪼개 그린 글도 온 글이 놓인 쪽이 지금 정렬이고, 세 쪽 모두로 옮긴다', async ({ page }) => {
	await connect(page);
	const drawn = await draw(page, { segment: 'aligned', beat: 0 });
	for (const [id, now] of [['words', 'center'], ['ending', 'right']] as const) {
		const place = { at: `/${id}` };
		expect((await look(page, place)).picked, id).toMatchObject({ aligns: true, letters: { now: { align: now }, scene: { align: now } } });
		for (const side of ['left', 'center', 'right'] as const) {
			await ask(page, { act: 'try', adjust: [{ ...place, align: side }] });
			const ends = (await linesOf(page, id, drawn)).flat();
			const [left, right] = [Math.min(...ends), Math.max(...ends)];
			const off = { left: left - 140, center: (left + right) / 2 - 640, right: right - 1140 }[side];
			expect(Math.abs(off), `${id} ${side} ${left} ${right}`).toBeLessThanOrEqual(0.5);
			expect((await look(page, place)).picked?.letters?.now.align, `${id} ${side}`).toBe(side);
		}
		await ask(page, { act: 'try', adjust: null });
	}
});

test('차트의 범주 이름은 정렬을 주어도 막대 아래에 남는다. 접힌 이름은 줄만 맞춘다', async ({ page }) => {
	await connect(page);
	const drawn = await draw(page, { segment: 'bars', beat: 0 });
	await player(page).evaluate(() => {
		document.querySelectorAll('.ph-stage:not([inert]) .category').forEach((label, i) => { label.id = `category-${i}`; });
	});
	for (const [item, aligns] of [[0, false], [1, true], [3, false]] as const) {
		const place = { at: `/categories/${item}`, text: CATEGORIES[item] };
		const id = `category-${item}`;
		const plain = await boxOf(page, id, drawn, SAME);
		expect((await look(page, place)).picked, id).toMatchObject({ aligns, letters: { now: { align: 'center' } } });
		for (const align of ['left', 'center', 'right']) {
			await ask(page, { act: 'try', adjust: [{ ...place, align }] });
			near(await boxOf(page, id, drawn, SAME), plain);
		}
		await ask(page, { act: 'try', adjust: null });
	}
});

test('값을 빼고 재거나 바꿔 거는 동안 전환이 시작되지 않고, 재는 값은 중간값이 아니다', async ({ page }) => {
	await connect(page);
	await draw(page, { segment: 'kept', beat: 0 });
	const frame = player(page);
	await frame.evaluate(() => {
		const runs: string[] = [];
		for (const type of ['transitionrun', 'transitionstart', 'transitioncancel', 'animationstart']) {
			document.addEventListener(type, (event) => runs.push(`${type} ${(event.target as Element).id}`), true);
		}
		Object.assign(window, { runs });
	});
	const settle = (): Promise<string[]> => frame.evaluate(async () => {
		for (let i = 0; i < 4; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
		return Reflect.get(window, 'runs') as string[];
	});
	const sizeOf = (id: string): Promise<string> => frame.evaluate((name) => getComputedStyle(document.querySelector(`.ph-stage:not([inert]) #${name}`)!).fontSize, id);

	const { picked: item } = await look(page, { at: '/points/0', text: PROPS.points[0] });
	expect(item).toMatchObject({ own: 1, all: 0, list: { at: '/points', shown: 1 } });
	expect(item?.letters).toMatchObject({ now: { size: 40, weight: 700 }, without: { size: 30, weight: 400 }, scene: { size: 20, weight: 400 } });
	const { picked: title } = await look(page, { at: '/title' });
	expect(title).toMatchObject({ own: 2, width: { now: 700, without: 1160 } });
	expect(await sizeOf('point-0')).toBe('40px');

	// 바꿔 건 값은 바로 그 값이고, 덱의 값으로도 바로 돌아온다
	expect(await ask(page, { act: 'try', adjust: [{ at: '/title', size: 90, width: 400 }] })).toMatchObject({ box: { w: 400 } });
	expect([await sizeOf('title'), await sizeOf('point-0')]).toEqual(['90px', '20px']);
	await ask(page, { act: 'try', adjust: null });
	expect([await sizeOf('title'), await sizeOf('point-0')]).toEqual(['48px', '40px']);
	expect(await settle()).toEqual([]);

	// 끄지 않고 값을 바꾸면 이 장면에서는 전환이 시작된다
	await frame.evaluate(() => { document.querySelector<HTMLElement>('.ph-stage:not([inert]) #title')!.style.fontSize = '10px'; });
	expect(await settle()).toContain('transitionrun title');
});

test('값이 없는 구간에도 걸어 보고, 새 그림과 창 크기가 바뀐 뒤에는 덱의 값이다', async ({ page }) => {
	await connect(page);
	await draw(page, { segment: 'redrawn', beat: 0 });
	const frame = player(page);
	const plain = await frame.evaluate(() => [document.querySelector('.ph-stage:not([inert])')?.outerHTML, document.adoptedStyleSheets.length]);
	const now = () => frame.evaluate(() => [document.querySelector('.ph-stage:not([inert])')?.outerHTML, document.adoptedStyleSheets.length]);

	const { columns } = await look(page, null);
	await ask(page, { act: 'try', adjust: [{ ...columns?.place, cols: [1, 3], swap: true }] });
	const swapped = (await look(page, null)).columns;
	expect(swapped).toMatchObject({ own: 0, widths: [280, 840], base: [640, 440], swapped: true });

	// 제목을 아주 크게 하면 아래의 글이 화면 밖으로 밀린다
	await ask(page, { act: 'try', adjust: [{ at: '/title', size: 300 }] });
	const warned = (await look(page, { at: '/title' })).picked?.warn;
	expect(warned).toContain('pushes');

	await ask(page, { act: 'try', adjust: null });
	expect(await now()).toEqual(plain);

	await ask(page, { act: 'try', adjust: [{ at: '/title', size: 90 }] });
	await draw(page, { segment: 'redrawn', beat: 1 });
	expect((await look(page, { at: '/title' })).picked?.letters?.now.size).toBe(48);
	await ask(page, { act: 'try', adjust: [{ at: '/title', size: 90 }] });
	await page.setViewportSize({ width: 900, height: 640 });
	await expect.poll(async () => (await now())[1]).toBe(plain[1]);
	expect(await ask(page, { act: 'hover', x: 100, y: 100 })).toBeNull();
});
