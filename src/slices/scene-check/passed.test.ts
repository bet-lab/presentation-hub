import { expect, it } from 'vitest';
import type { DeckJson, ManifestJson } from './check.wire.ts';
import { drawingInput, passKey } from './passed.server.ts';

const manifestOf = ({ bake = 'b', player = 'p', card = 'c', ink = 'i' } = {}): ManifestJson => ({
	id: 'g', player: { html: 'player.html', js: 'player.js', css: [] }, scenes: {}, themes: {},
	signatures: { bake, themes: [['default', 'd'], ['ink', ink]], drawing: { player, scenes: [['card', card], ['note', 'n']] } }
});

const deck: DeckJson = {
	v: 1, id: 'check-scenes', title: 'card', canvas: { w: 1280, h: 720 }, theme: 'ink',
	segments: [{ id: 'preview', scene: 'card', sceneVersion: 1, seed: 1, props: { title: '처음' }, beats: [{ at: 0.5 }, { at: 1 }] }]
};

it('검사의 판, 브라우저, 묶는 코드·플레이어·장면·테마의 서명과 그릴 덱 가운데 하나만 달라도 열쇠가 다르다', () => {
	const input = (manifest = manifestOf(), drawn = deck) => drawingInput(manifest, drawn) ?? '';
	const [segment] = deck.segments;
	const base = passKey('chromium/1', input());
	expect(passKey('chromium/1', input())).toBe(base);
	const others = [
		passKey('chromium/2', input()), passKey('webkit/1', input()), passKey('chromium/1', input(), '다음 판'),
		...[
			input(manifestOf({ bake: 'x' })), input(manifestOf({ player: 'x' })), input(manifestOf({ card: 'x' })), input(manifestOf({ ink: 'x' })),
			input(undefined, { ...deck, theme: 'default' }), input(undefined, { ...deck, canvas: { w: 1280, h: 800 } }),
			input(undefined, { ...deck, segments: [{ ...segment, scene: 'note' }] }),
			input(undefined, { ...deck, segments: [{ ...segment, sceneVersion: 2 }] }),
			input(undefined, { ...deck, segments: [{ ...segment, props: { title: '다음' } }] }),
			input(undefined, { ...deck, segments: [{ ...segment, beats: [{ at: 0.4 }, { at: 1 }] }] })
		].map((text) => passKey('chromium/1', text))
	];
	expect(others).not.toContain(base);
	expect(new Set(others).size).toBe(others.length);
	// 다른 장면과 다른 테마가 바뀐 것은 이 그림과 상관없다
	expect(passKey('chromium/1', input(manifestOf({ ink: 'x' }), { ...deck, theme: 'default' })))
		.toBe(passKey('chromium/1', input(undefined, { ...deck, theme: 'default' })));
});

it('서명이 없거나 그 장면·테마의 서명이 빠졌으면 열쇠를 만들지 않는다', () => {
	const { signatures, ...unsigned } = manifestOf();
	if (!signatures?.drawing) throw new Error('서명이 없다');
	const { drawing, ...others } = signatures;
	for (const manifest of [
		unsigned, { ...unsigned, signatures: others }, { ...unsigned, signatures: { ...signatures, themes: [] } },
		{ ...unsigned, signatures: { ...signatures, drawing: { ...drawing, scenes: [] } } }
	]) expect(drawingInput(manifest, deck)).toBeNull();
});
