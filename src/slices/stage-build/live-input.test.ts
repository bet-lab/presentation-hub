import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import type { RenderSignatures } from './generation.values.ts';
import type { GenerationsJson } from './generation.wire.ts';
import { inputOf, renderKey, type InputPorts, type OpenedInput } from './live-input.server.ts';

const player = 'a'.repeat(64);
const theme = 'b'.repeat(64);
const scene = 'c'.repeat(64);
const changed = 'd'.repeat(64);
const deck = { theme: 'default', scenes: ['card', 'gone'] };

function generation(overrides: Partial<RenderSignatures> = {}): GenerationsJson {
	const signatures: RenderSignatures = { player, themes: [['default', theme]], scenes: [['card', scene]], ...overrides };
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

it('정상 덱의 기존 판은 유지하고 서명이나 장면 판이 맞지 않으면 문서의 판만 계산한다', async () => {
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
	const render = createHash('sha256').update(JSON.stringify([player, theme, [scene]])).digest('hex');
	expect(await read(generation())).toMatchObject({ render, state: 'checking' });
	for (const current of [generation({ scenes: [] }), generation({ themes: [] })]) {
		const rejected = await read(current);
		expect(rejected).toMatchObject({ state: 'failed', input: expect.stringMatching(/^[a-f0-9]{64}$/) });
		expect(rejected?.render).not.toBe(render);
	}
	expect(await read(generation(), 2)).toMatchObject({ state: 'failed' });
});
