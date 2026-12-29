/** 사용자가 견주는 값은 현재 화면이나 저장된 썸네일이 아니라 고른 뒤 실제 남는 두 후보다. */
import { expect, it } from 'vitest';
import { planConflict } from './conflict-plan.client.ts';
import { brief, mergeView, slideDifferences } from './conflict-view.client.ts';
import type { DeckJson, SegmentJson, TakeJson } from './format.wire.ts';
import type { SceneMetaJson } from './ports.ts';
import { useTakes, type TakeCode } from './takes.client.ts';

const slide = (id: string, title: string): SegmentJson => ({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [] });
const deck = (...segments: SegmentJson[]): DeckJson =>
	({ v: 1, id: 'demo', title: '발표', canvas: { w: 1280, h: 720 }, theme: 'default', segments });
const scene = (id: string, name: string): SceneMetaJson => ({
	id, name, version: 1, kind: 'slide', anchors: [], beats: null, beatDur: 500, continuable: false, variantOf: null,
	fields: id === 'section' ? { ordinal: { kind: 'text', label: '번호', description: null } } : {}
});
const scenes = [scene('title', '표지'), scene('section', '간지')];
const code: TakeCode = { commit: null, sceneOf: ({ scene }) => scene };
const first: SegmentJson = { ...slide('start', '시작'), takes: [
	{ use: true, id: 'original', name: '첫 모습' },
	{ ...slide('next', '빛과 공간'), name: '밝은 표지', scene: 'section', props: { ordinal: '01', title: '빛과 공간' } },
	{ ...slide('last', '저녁의 빛'), name: '어두운 표지' }
] };
const select = (id: string) => {
	const next = useTakes([first], first.id, id, code);
	if ('refused' in next) throw Error(next.refused);
	return next[0];
};
const view = (before: DeckJson, mine: DeckJson, after: DeckJson) =>
	mergeView(planConflict(before, mine, after, code), { before, mine, after }, scenes);

it('어느 쪽을 골라도 남는 버전은 양쪽에 두고 다른 장면의 칸 이름과 실제로 쓰게 될 글을 보여 준다', () => {
	const mine = select('next');
	const theirs = { ...select('last'), notes: '저녁 노트' };
	const result = view(deck(first), deck(mine), deck(theirs));
	expect(result.choices).toHaveLength(1);
	expect(result.choices[0]).toMatchObject({ selectionOnly: true, heading: '1번 슬라이드 · 시작' });
	expect(result.choices[0].slides[0].rows).toEqual([
		{ name: '번호', mine: '01', theirs: '없음' },
		{ name: '제목', mine: '빛과 공간', theirs: '저녁의 빛' },
		{ name: '장면', mine: '간지', theirs: '표지' },
		{ name: '발표자 노트', mine: '없음', theirs: '저녁 노트' }
	]);
	expect(result.decks.mine?.segments[0].takes?.[2]).toMatchObject({ notes: '저녁 노트' });
	expect(mine.takes?.[2]).not.toHaveProperty('notes');
});

it('고를 항목이 없는 경우에도 실제 결과 제목과 쓸 버전, 다른 버전에 남을 노트를 보인다', () => {
	const edited = { ...first, notes: '이 노트도 남는다', takes: first.takes?.map((take): TakeJson =>
		!take.use && take.id === 'next' ? { ...take, props: { ...take.props, title: '창의 방향' } } : take) };
	const result = view(deck(first), deck(select('next')), deck(edited));
	expect(result.choices).toEqual([]);
	expect(result.combined).toEqual([{
		title: '1번 슬라이드 · 창의 방향', version: '밝은 표지',
		changes: [{ name: '「첫 모습」 · 발표자 노트', value: '이 노트도 남는다' }, { name: '「밝은 표지」 · 제목', value: '창의 방향' }]
	}]);
	expect(result.kept).toEqual({ mine: '', theirs: '' });
});

it('삭제와 덱 설정은 각각 실제 고를 값을 적고, 자동으로 남는 다른 장의 변경에 다시 넣지 않는다', () => {
	const old = slide('end', '끝');
	const result = view(deck(first, old), { ...deck(old), title: '내 제목' }, {
		...deck({ ...first, notes: '설명' }, slide('end', '마침')), title: '다른 제목'
	});
	expect(result.choices).toMatchObject([
		{ heading: '덱 제목', mine: '내 제목', theirs: '다른 제목', slides: [] },
		{ heading: '1번 슬라이드 · 시작', slides: [{ mine: undefined, rows: [{ name: '발표자 노트', mine: '없음', theirs: '설명' }] }] }
	]);
	expect(result.choices[1].selectionOnly).toBeFalsy();
	expect(result.kept).toEqual({ mine: '', theirs: '「마침」 고침' });
});

it('노트, 전환, 긴 목록은 바뀐 위치만 비교하고 빈 글과 빠진 값도 구별한다', () => {
	const a = { ...slide('intro', '도입'), props: { items: ['같은 글', ''] }, beats: [{ at: 1, notes: '첫 글' }], enter: { kind: 'fade', dur: 300 } };
	const b = { ...a, props: { items: ['같은 글'] }, beats: [{ at: 1, notes: '새 글' }], enter: { kind: 'fade', dur: 450 } };
	expect(slideDifferences(a, b, scenes)).toEqual([
		{ name: '항목 2', mine: '""', theirs: '없음' },
		{ name: '멈춤점 1 · 발표자 노트', mine: '첫 글', theirs: '새 글' },
		{ name: '전환 · 시간(ms)', mine: '300', theirs: '450' }
	]);
});

it('쓰지 않는 버전에만 있는 수정도 이름과 함께 보여 준다', () => {
	const other = { ...first, takes: first.takes?.map((take): TakeJson =>
		!take.use && take.id === 'last' ? { ...take, props: { title: '저녁의 온도' } } : take) };
	expect(slideDifferences(first, other, scenes)).toEqual([{ name: '버전 「어두운 표지」 · 제목', mine: '저녁의 빛', theirs: '저녁의 온도' }]);
});

it('양쪽에서 같은 이름으로 서로 다른 버전을 추가하면 그 버전의 제목까지 보여 준다', () => {
	const added = (id: string, title: string) => ({
		...first, takes: [...first.takes ?? [], { ...slide(id, title), name: '후보' }]
	});
	const rows = slideDifferences(added('a', '아침의 빛'), added('b', '정오의 빛'), scenes);
	expect(rows[0].mine).toContain('후보 (아침의 빛)');
	expect(rows[0].theirs).toContain('후보 (정오의 빛)');
});

it('긴 글이나 여러 줄에서 접은 값을 펼치면 공백까지 원문 그대로다', () => {
	const notes = '🪟'.repeat(121) + '\n  뒷말';
	const result = view(deck(first), deck({ ...first, notes }), deck({ ...first, notes: '짧은 글' }));
	expect(result.choices[0].more).toBe(true);
	expect(brief(notes)).toBe('🪟'.repeat(120) + '…');
	expect(brief(notes, true)).toBe(notes);
	expect(brief('하나\n둘\n셋\n넷')).toBe('하나\n둘\n셋…');
});
