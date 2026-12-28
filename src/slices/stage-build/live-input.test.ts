import { expect, it } from 'vitest';
import type { RenderSignatures } from './generation.values.ts';
import type { GenerationsJson } from './generation.wire.ts';
import { inputOf, renderKey, type InputPorts, type OpenedInput } from './live-input.server.ts';

const player = 'a'.repeat(64);
const theme = 'b'.repeat(64);
const scene = 'c'.repeat(64);
const changed = 'd'.repeat(64);
const bake = 'e'.repeat(64);
const deck = { theme: 'default', scenes: ['card', 'gone'] };

function generation(overrides: Partial<RenderSignatures> = {}): GenerationsJson {
	const signatures: RenderSignatures = { player, bake, themes: [['default', theme]], scenes: [['card', scene]], ...overrides };
	const meta = {
		id: 'card', name: '카드', version: 1, kind: 'slide', fields: {}, anchors: [],
		beats: null, beatDur: 1, continuable: false, variantOf: null
	};
	const manifest = {
		id: '1234567890abcdef', player: { html: '', js: '', css: [] }, signatures,
		scenes: { card: { js: '', css: [], preview: {}, meta } }, themes: { default: { css: '', fonts: [] } }
	};
	return { generation: { dir: '', manifest, themeErrors: [] }, lastBuild: { ok: true, generation: manifest.id, themeErrors: [] } };
}

it('일부 장면이 없어도 빠진 장면의 이름과 순서, 나머지 장면·테마·플레이어 서명을 구분한다', () => {
	const initial = renderKey(generation(), deck);
	expect(initial).toMatch(/^[a-f0-9]{64}$/);
	for (const scenes of [['card', 'other'], ['gone', 'card'], ['card']]) {
		expect(renderKey(generation(), { ...deck, scenes })).not.toBe(initial);
	}
	expect(renderKey(generation({ player: changed }), deck)).not.toBe(initial);
	expect(renderKey(generation({ themes: [['default', changed]] }), deck)).not.toBe(initial);
	expect(renderKey(generation({ scenes: [['card', changed]] }), deck)).not.toBe(initial);
	expect(renderKey(generation({ scenes: [['other', changed], ['card', scene]] }), deck)).toBe(initial);
	expect(renderKey(generation({ themes: [] }), deck)).not.toBe(renderKey(generation({ themes: [], player: changed }), deck));
});

it('온전한 덱의 렌더링 서명을 유지하며 구운 코드가 달라지면 입력 판만 바꾼다', async () => {
	const ports: InputPorts = {
		async openDeck() { throw new Error('이미 연 덱이다'); },
		candidates: async () => [], select: async () => ({ media: [], aliases: {} }), derived: async () => [], verified: async () => true
	};
	const read = async (current: GenerationsJson, sceneVersion = 1) => {
		const segments = [{ id: 'first', scene: 'card', sceneVersion }];
		const opened: OpenedInput = {
			opened: { ok: true, deck: { theme: 'default', segments } }, uses: [],
			presenter: { title: '카드', canvas: { w: 1280, h: 720 }, stops: [{ segment: 0, beat: 0, notes: null, beatNotes: null }] }
		};
		return inputOf(opened, current, ports);
	};
	// 변경 전에도 이 덱의 [player, theme, [scene]]으로 만든 판이다.
	const render = '1d3b1c40e96afb422cd8cf4cb0619b7c19dded68b7d77bfea2fc77a7f1daf075';
	const current = await read(generation());
	const updatedBake = await read(generation({ bake: changed }));
	expect(current).toMatchObject({ render, state: 'checking' });
	expect(updatedBake).toMatchObject({ render, state: 'checking' });
	expect(updatedBake?.input).not.toBe(current?.input);
	for (const current of [generation({ scenes: [] }), generation({ themes: [] })]) {
		const rejected = await read(current);
		expect(rejected).toMatchObject({ state: 'failed', input: expect.stringMatching(/^[a-f0-9]{64}$/) });
		expect(rejected?.render).not.toBe(render);
	}
	expect(await read(generation(), 2)).toMatchObject({ state: 'failed' });
});

it('노트만 바뀐 덱은 입력 판과 썸네일 비교값을 바꾸고, 노트 외 서명은 유지한다', async () => {
	const ports: InputPorts = {
		async openDeck() { throw new Error('이미 연 덱이다'); },
		candidates: async () => [], select: async () => ({ media: [], aliases: {} }), derived: async () => [], verified: async () => true
	};
	const read = (notes: string, content = '그림의 글', current = generation()) => {
		const segments = [{ id: 'first', scene: 'card', sceneVersion: 1, notes, beats: [{ at: 1, notes }], props: { notes: content } }];
		const opened = { ok: true as const, deck: { id: 'demo', title: '제목', theme: 'default', segments }, warnings: [] };
		const stops = [0, 1].map((beat) => ({ segment: 0, beat, notes, beatNotes: beat === 0 ? null : notes }));
		return inputOf({
			opened, tag: '"' + 'a'.repeat(64) + '"', uses: [],
			presenter: { title: '제목', canvas: { w: 1280, h: 720 }, stops }
		}, current, ports);
	};
	const first = await read('이전');
	const after = await read('고침');
	expect(first?.notes?.screen).toMatch(/^[0-9a-f]{64}$/);
	expect(first?.input).not.toBe(after?.input);
	expect(first?.notes?.comparison).not.toBe(after?.notes?.comparison);
	expect(first?.notes?.screen).toBe(after?.notes?.screen);
	expect((await read('고침', '바뀐 글'))?.notes?.screen).not.toBe(first?.notes?.screen);
	expect((await read('고침', undefined, generation({ player: changed })))?.notes?.screen).not.toBe(first?.notes?.screen);
});
