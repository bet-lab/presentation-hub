/** 미리 찍을 슬라이드의 그림이 화면이 청하는 것과 같은 그림인지, 이름이 세대를 넘어 이어지는지 본다. */
import { expect, it } from 'vitest';
import type { DeckJson } from './format.wire.ts';
import { pictureDeck, readPictureWant } from './picture-look.client.ts';
import { slidePictures } from './slide-pictures.client.ts';

const deck: DeckJson = {
	v: 1, id: 'demo', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'dark',
	segments: [
		{ id: 'first', scene: 'title', sceneVersion: 1, seed: 1, props: {}, beats: [{ at: 0.4 }, { at: 0.8 }] },
		{ id: 'next', scene: 'chart', sceneVersion: 1, seed: 2, props: {}, beats: [] }
	]
};
const opened = { ok: true as const, deck, warnings: [] };
const [now, next] = [{ id: '1'.repeat(16) }, { id: '2'.repeat(16) }];
const codes = (chart = 'chart-1') => (scene: string, theme: string) => `${scene === 'chart' ? chart : scene} ${theme}`;

it('슬라이드마다 마지막 단계의 그림을 청하고, 서버는 그 물음으로 바로 그 자리를 찾는다', () => {
	const pictures = slidePictures(opened, now, codes());
	expect(pictures.map(({ query: { segment, beat } }) => [segment, beat])).toEqual([['first', '2'], ['next', '0']]);
	const places = pictures.map(({ query }) => {
		const want = readPictureWant(new URLSearchParams(query));
		return want && pictureDeck({ deck, generation: now }, want, () => null);
	});
	expect(places).toMatchObject([{ stop: 2, deck: { segments: [{ id: 'first' }] } }, { stop: 0, deck: { segments: [{ id: 'next' }] } }]);
});

it('세대가 바뀌면 물음은 새로 짓고, 이름은 그 장면의 코드나 슬라이드를 고쳤을 때만 바꾼다', () => {
	const [before, after] = [slidePictures(opened, now, codes()), slidePictures(opened, next, codes())];
	expect(after.map(({ name }) => name)).toEqual(before.map(({ name }) => name));
	expect(after[0].query.look).not.toBe(before[0].query.look);
	const edited = slidePictures(opened, next, codes('chart-2'));
	expect(edited.map(({ name }, at) => name === before[at].name)).toEqual([true, false]);
	const typed = slidePictures({ ...opened, deck: { ...deck, segments: [{ ...deck.segments[0], props: { title: '고침' } }, deck.segments[1]] } }, now, codes());
	expect(typed.map(({ name }, at) => name === before[at].name)).toEqual([false, true]);
	expect(slidePictures({ ...opened, deck: { ...deck, theme: 'light' } }, now, codes())[0].name).not.toBe(before[0].name);
});

it('열지 못한 덱과 세대가 없는 허브에는 청할 그림이 없다', () => {
	expect(slidePictures({ ok: false, errors: [] }, now, codes())).toEqual([]);
	expect(slidePictures(opened, undefined, codes())).toEqual([]);
});

it('제외한 표지 뒤에는 편집기와 같은 주소로 첫 발표 장만 미리 찍는다', () => {
	const saved: DeckJson = { ...deck, pageFrame: true, segments: [{ ...deck.segments[0], skip: true }, deck.segments[1]] };
	const pictures = slidePictures({ ...opened, deck: saved }, now, codes());
	expect(pictures.map(({ query }) => query.segment)).toEqual(['next']);
	const want = readPictureWant(new URLSearchParams(pictures[0].query));
	expect(want && pictureDeck({ deck: saved, generation: now }, want, () => null)).toMatchObject({ stop: 0, deck: { segments: [{ id: 'next' }] } });
});
