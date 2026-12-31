import { expect, it } from 'vitest';
import { presenterDeck } from '../../src/slices/deck-catalog/index.server.ts';
import { applyEdit, formatDeck, openDeckText, type DeckJson } from '../../src/slices/deck-editing/index.ts';
import { outputDeck } from '../../src/slices/deck-editing/output.client.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';

const scenes = { scenes: [] };
const slide = (id: string) => ({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: id }, beats: [] });
const a = { ...slide('a'), pageFrame: false as const };
const b = { ...slide('b'), skip: true as const };
const c = { ...slide('c'), source: '개별 출처', beats: [{ at: 1 }] };
const d = slide('d');
const base: DeckJson = {
	v: 1, id: 'talk', title: '강의', canvas: { w: 1280, h: 720 }, theme: 'default', pageFrame: true, segments: [a, b, c, d]
};
const footer = { text: '강의', date: '12월 31일' };
const settings = { footer, firstPage: 11 };

function frames(deck: DeckJson) {
	const plan = expandDeck(JSON.parse(formatDeck(outputDeck(deck))), scenes);
	if ('errors' in plan) throw new Error(JSON.stringify(plan.errors));
	return plan.stops.map((stop) => stop.pageFrame);
}

it('쪽 틀을 숨긴 장은 세고 제외한 장은 빼며, 한 장의 모든 멈춤점은 같은 번호와 출처를 쓴다', () => {
	const frame = { page: 12, source: c.source, footer: '강의 · 12월 31일' };
	expect(frames({ ...base, ...settings })).toEqual([null, frame, frame, { ...frame, page: 13, source: null }]);
	const summary = { ...base, ...settings, segments: [d, b, c] };
	expect(frames(summary)).toEqual([{ ...frame, page: 11, source: null }, frame, frame]);
	expect(presenterDeck({ ok: true, deck: outputDeck(summary), warnings: [] })?.stops).toMatchObject([
		{ segment: 0, page: 11 }, { segment: 1, page: 12 }, { segment: 1, page: 12 }
	]);
});

it('옛 덱에 바닥글을 적고 고치고 지워도 개별 출처와 날짜 원문을 보존한다', () => {
	const save = (deck: DeckJson, change: { footer: DeckJson['footer'] | null; firstPage?: number | null }) => {
		const result = applyEdit(deck, { kind: 'setDeck', ...change }, scenes);
		if (!result.ok) throw new Error(JSON.stringify(result.errors));
		const read = openDeckText({ id: deck.id, text: formatDeck(result.deck) }, scenes);
		if (!read.ok) throw new Error(JSON.stringify(read.errors));
		return read.deck;
	};
	const written = save(base, settings);
	expect(written).toEqual({ ...base, ...settings });
	const revised = save(written, { footer: { date: footer.date } });
	expect(frames(revised)[1]).toEqual({ page: 12, source: c.source, footer: footer.date });
	expect(save(revised, { footer: null, firstPage: null })).toEqual(base);
});

it('제외한 장을 따로 미리 볼 때에는 번호만 숨긴다', () => {
	for (const source of [null, '출처']) {
		const plan = expandDeck({ ...base, ...settings, segments: [{ ...b, ...(source && { source }) }] }, scenes);
		if ('errors' in plan) throw new Error(JSON.stringify(plan.errors));
		expect(plan.stops[0].pageFrame).toEqual({ page: null, source, footer: '강의 · 12월 31일' });
	}
});
