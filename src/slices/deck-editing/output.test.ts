import { expect, it } from 'vitest';
import { mergeDecks } from './deck-merge.client.ts';
import type { DeckJson, SegmentJson } from './format.wire.ts';
import { ALL_SKIPPED, forOutput, outputDeck, previewDeckFor } from './output.client.ts';
import { pdfOutline } from './slide-list.client.ts';
import { deckReferences } from './segment-reference.client.ts';

const segment = (id: string): SegmentJson => ({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: id }, beats: [] });
const abc: DeckJson = {
	v: 1, id: 'talk', title: '발표', theme: 'default', canvas: { w: 1280, h: 720 },
	segments: [segment('a'), { ...segment('b'), skip: true, notes: '보관할 노트', beats: [{ at: 0.5 }, { at: 1 }] }, segment('c')]
};

it('발표 번호와 주소는 원본 id와 멈춤으로 맞추고 파일 위치는 원본 번호다', () => {
	const opened = forOutput({ ok: true, deck: abc, warnings: [
		{ rule: 'missing', path: '/segments/1/scene', message: '보관할 장' },
		{ rule: 'missing', path: '/segments/2/scene', message: '마지막 장' }
	] });
	expect(opened).toMatchObject({ ok: true, sourceIndices: [0, 2], sourceStops: [0, 4], warnings: [{ path: '/segments/1/scene', message: '마지막 장' }] });
	const ref = deckReferences(opened, { scenes: [] }, { page: '/edit' });
	expect(ref?.slides[1]).toMatchObject({ line: expect.stringContaining('segments[2]'), edit: '/edit?segment=c' });
	expect(JSON.stringify(opened)).not.toContain('보관할');
	expect(abc.segments[1].notes).toBe('보관할 노트');
});

it('빠진 조각 뒤에는 다른 장을 사이에 뒀어도 이어 가지 않고 이후 조각끼리만 잇는다', () => {
	const part = { ...segment('a'), part: 'group' };
	const next = { ...part, id: 'c', enter: { kind: 'continue' } };
	const deck = { ...abc, segments: [part, { ...abc.segments[1], part: 'group' }, segment('other'), next, { ...next, id: 'd' }] };
	const { segments } = outputDeck(deck);
	expect(segments[2].part).not.toBe(part.part);
	expect(segments[2].enter).toBeUndefined();
	expect(segments[3]).toMatchObject({ part: segments[2].part, enter: next.enter });
	expect(next.enter).toEqual({ kind: 'continue' });
});

it('빠진 장의 구역·묶음·이동 주소를 내보내지 않고 한 장 미리보기만 허용한다', () => {
	const deck = {
		...abc, sections: [{ id: 'private', name: '비공개' }], runs: [{ id: 'run', name: '비공개', segments: ['b'] }],
		segments: [{ ...segment('a'), links: [{ at: '/title', text: 'a', to: { segment: 'b' } }] }, { ...abc.segments[1], section: 'private' }]
	};
	expect(outputDeck(deck)).toEqual({ ...abc, segments: [{ ...segment('a'), links: [{ at: '/title', text: 'a' }] }] });
	expect(previewDeckFor(deck, 'b').segments.map(({ id }) => id)).toEqual(['b']);
	expect(forOutput({ ok: true, deck: { ...abc, segments: [abc.segments[1]] }, warnings: [] }))
		.toMatchObject({ ok: false, errors: [{ message: ALL_SKIPPED }] });
});

it('한쪽이 제외하고 다른 쪽이 같은 장의 노트를 바꾸면 둘 다 합친다', () => {
	const before = structuredClone(abc);
	delete before.segments[1].skip;
	const changed = structuredClone(before);
	changed.segments[1].notes = '고친 노트';
	for (const merged of [mergeDecks(before, abc, changed), mergeDecks(before, changed, abc)]) {
		expect(merged?.segments[1]).toMatchObject({ skip: true, notes: '고친 노트' });
	}
});

it('제외 때문에 첫 장이 된 모핑만 풀고 제외한 장의 한 장 미리보기는 쪽 번호를 끈다', () => {
	const morph = { ...segment('c'), enter: { kind: 'morph' } };
	const deck = { ...abc, pageFrame: true, segments: [abc.segments[1], morph] };
	expect.soft(outputDeck(deck).segments[0].enter).toBeUndefined();
	expect(previewDeckFor(deck, 'b')).toMatchObject({ pageFrame: true, segments: [{ skip: true }] });
	expect(outputDeck({ ...deck, segments: [morph, abc.segments[1]] }).segments[0].enter).toEqual(morph.enter);
});

it('구성 순서로 원본의 번호와 멈춤점을 옮기고 지운 장과 제외한 장은 건너뛴다', () => {
	const deck = { ...abc, runs: [{ id: 'r', name: '요약', segments: ['c', 'gone', 'b', 'a'] }] };
	expect(forOutput({ ok: true, deck, warnings: [] }, 'r')).toMatchObject({
		ok: true, sourceIndices: [2, 0], sourceStops: [4, 0], deck: { segments: [segment('c'), segment('a')] }
	});
	expect(outputDeck(deck, 'gone').segments).toEqual([]);
	expect(outputDeck(deck).segments.map(row => row.id)).toEqual(['a', 'c']);
	const restored = structuredClone(deck);
	delete restored.segments[1].skip;
	expect(forOutput({ ok: true, deck: restored, warnings: [] }, 'r')).toMatchObject({ sourceStops: [4, 1, 2, 3, 0] });
});

it('앞 장이 바뀐 이어 가기는 새로 시작하고 그 뒤에 붙은 원래 짝만 이어 간다', () => {
	const deck = { ...abc, segments: ['a', 'b', 'c'].map(id => ({ ...segment(id), part: 'p', enter: { kind: 'continue' } })),
		runs: [{ id: 'r', name: '상세', segments: ['b', 'c', 'a'] }] };
	const [b, c, a] = outputDeck(deck, 'r').segments;
	expect(b.enter).toBeUndefined();
	expect(c.enter?.kind).toBe('continue');
	expect(c.part).toBe(b.part);
	expect(a.part).not.toBe(c.part);
	expect(a.enter).toBeUndefined();
});

it('제외가 없어도 출력 덱과 그림 입력에는 구성 이름과 순서가 없다', () => {
	const full = { ...abc, segments: [segment('a'), segment('b')] };
	const deck = { ...full, runs: [{ id: 'r', name: '협상 전용', segments: ['b'] }] };
	expect(outputDeck(deck)).toEqual(full);
	expect(forOutput({ ok: true, deck, warnings: [] })).toEqual({ ok: true, deck: full, warnings: [] });
});

it('제외한 장이 없어도 삭제된 대상은 발표 사본에서만 지운다', () => {
	const source = { ...segment('a'), links: [{ at: '/title', to: { segment: 'gone' } }] };
	expect(outputDeck({ ...abc, segments: [source] }).segments[0].links).toEqual([{ at: '/title' }]);
	expect(source.links[0].to.segment).toBe('gone');
});

it('원본 순서인 덱은 링크 때문에 발표 구성의 멈춤점 대응표를 만들지 않는다', () => {
	const source = { ...segment('a'), links: [{ at: '/title', to: { segment: 'b' } }] };
	const deck = { ...abc, segments: [segment('b'), source] };
	expect(outputDeck(deck)).toBe(deck);
	expect(forOutput({ ok: true, deck: { ...deck, segments: [source] }, warnings: [] })).not.toHaveProperty('sourceStops');
});

it('내보내기 요약은 그 구성에서 제외한 장만 세고 삭제한 장과 다른 구성의 장은 빼고 센다', () => {
	const original = { ok: true as const, warnings: [], deck: {
		...abc, segments: [...abc.segments, { ...segment('d'), skip: true as const }],
		runs: [{ id: 'short', name: '요약', segments: ['c', 'b', 'gone', 'a'] }]
	} };
	const outline = (run?: string) => pdfOutline(original, forOutput(original, run), { scenes: [] }, run);
	expect(outline().excluded).toBe(2);
	expect(outline('short')).toMatchObject({ excluded: 1, slides: [{ id: 'c' }, { id: 'a' }] });
});
