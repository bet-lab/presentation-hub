/** 미리 찍을지를 가리는 이름. 그 장면의 그림이 달라질 때만 바뀌어, 새 세대에서 다시 열 장면을 고친 것으로 줄인다. */
import { expect, it } from 'vitest';
import { drawingNames, settledDrawingNames } from './drawing-names.server.ts';
import type { GenerationsJson } from './generation.wire.ts';

type Given = { id?: string; codes?: Record<string, string> | null; theme?: string; preview?: object; signature?: string };
const metaOf = (id: string) =>
	({ id, version: 1, name: id, kind: 'slide', fields: {}, anchors: [], beats: null, beatDur: 600, continuable: false, variantOf: null });
/** 장면 둘과 커밋에 묶은 장면 하나가 든 세대. codes 가 null 이면 이름을 잇지 못한 세대다 */
function built({ id = '1'.repeat(16), codes = {}, theme = 'theme-1', preview = { stop: 1 }, signature = id }: Given = {}): GenerationsJson {
	const scenes = ['title', 'chart', `chart@${'0a'.repeat(20)}`];
	return {
		generation: {
			dir: '/cache/g', themeErrors: [],
			manifest: {
				id, player: { html: '', js: '', css: [] }, themes: {},
				scenes: Object.fromEntries(scenes.map((name) => [name, { js: '', css: [], preview: name === 'title' ? preview : null, meta: metaOf(name) }])),
				signatures: { player: signature, bake: signature, themes: [['default', theme], ['dark', 'dark-1']], scenes: scenes.map((name) => [name, signature]) }
			},
			...(codes && { codes: { player: 'player-1', scenes: scenes.map((name): [string, string] => [name, codes[name] ?? `${name}-1`]) } })
		},
		lastBuild: { ok: true, generation: id, themeErrors: [] }
	};
}
const names = (given?: Given) => Object.fromEntries(drawingNames(built(given)).scenes.map(({ id, name }) => [id, name]));

it('현재 파일과 일치하고 서명이 있을 때만 요청을 대조할 그림을 준다', () => {
	const current = built();
	expect(settledDrawingNames({ ...current, settled: true })?.of('title', 'default')).toBe(drawingNames(current).of('title', 'default'));
	expect(settledDrawingNames({ ...current, settled: false })).toBeNull();
	expect(settledDrawingNames({ ...current, generation: null, settled: true })).toBeNull();
	if (!current.generation) throw new Error('시험 세대 누락');
	const { manifest } = current.generation;
	const unsigned = { ...current.generation, manifest: { ...manifest, signatures: undefined } };
	expect(settledDrawingNames({ ...current, generation: unsigned, settled: true })).toBeNull();
});

it('목록에 보이는 장면마다 이름을 짓고, 커밋에 묶은 장면은 넣지 않는다', () => {
	expect(Object.keys(names()).toSorted()).toEqual(['chart', 'title']);
	expect(drawingNames({ generation: null, lastBuild: null }).scenes).toEqual([]);
});

it('세대가 바뀌어도 코드가 같은 장면은 같은 이름이고, 코드나 미리보기를 고친 장면만 바뀐다', () => {
	const now = names();
	expect(names({ id: '2'.repeat(16) })).toEqual(now);
	const edited = names({ id: '2'.repeat(16), codes: { chart: 'chart-2' } });
	expect([edited.title === now.title, edited.chart === now.chart]).toEqual([true, false]);
	const shown = names({ preview: { stop: 2 } });
	expect([shown.title === now.title, shown.chart === now.chart]).toEqual([false, true]);
	const themed = names({ theme: 'theme-2' });
	expect([themed.title === now.title, themed.chart === now.chart]).toEqual([false, false]);
});

it('덱의 장면은 그 덱의 테마가 바뀔 때만 이름이 바뀐다', () => {
	const [now, next] = [drawingNames(built()), drawingNames(built({ theme: 'theme-2' }))];
	expect(next.of('chart', 'dark')).toBe(now.of('chart', 'dark'));
	expect(next.of('chart', 'default')).not.toBe(now.of('chart', 'default'));
	expect(now.of('chart', 'dark')).not.toBe(now.of('title', 'dark'));
});

it('코드의 이름을 잇지 못한 세대는 묶음의 서명을 쓴다', () => {
	expect(names({ codes: null, signature: 'a' })).toEqual(names({ codes: null, signature: 'a', id: '2'.repeat(16) }));
	expect(names({ codes: null, signature: 'b' }).chart).not.toBe(names({ codes: null, signature: 'a' }).chart);
});
