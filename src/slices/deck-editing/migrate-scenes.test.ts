import { expect, it } from 'vitest';
import { applyEdit, copySegments, edit, redo, startHistory, undo } from './edit.client.ts';
import type { DeckJson, SegmentJson } from './format.wire.ts';
import { olderScenes, planMigration } from './migrate-scenes.client.ts';
import type { SceneMetaListJson } from './ports.ts';

const scenes: SceneMetaListJson = { scenes: [{
	id: 'card', name: '카드', version: 2, kind: 'slide', continuable: false, anchors: [], beats: null, beatDur: 700, variantOf: null,
	fields: { heading: { kind: 'text', label: '제목', description: null } }
}] };
const first: SegmentJson = { id: 'a', scene: 'card', sceneVersion: 1, seed: 1, props: { title: '첫째' }, beats: [] };
const deck: DeckJson = {
	v: 1, id: 'book', title: '책', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [first, { ...first, id: 'b', props: { title: '둘째' } }, { ...first, id: 'future', sceneVersion: 3 }]
};
const answer = { id: 'a', props: { heading: '새 제목' }, sceneVersion: 2 };

it('무대가 보낸 순서와 관계없이 새 판에 맞는 값만 한 번에 옮기고 되돌리고 다시 실행한다', () => {
	const targets = olderScenes(deck, scenes);
	expect(targets.map(({ segment }) => segment)).toEqual(['a', 'b']);
	const plan = planMigration(deck, scenes, targets, [{ ...answer, id: 'b' }, answer, { ...answer, id: 'future' }]);
	if (!plan) throw new Error();
	const result = edit(startHistory(deck), plan.op, scenes);
	if (!result.ok) throw new Error(JSON.stringify(result.errors));
	expect(result.history.deck.segments.map((s) => s.sceneVersion)).toEqual([2, 2, 3]);
	const back = undo(result.history, scenes);
	if (!back.ok) throw new Error();
	expect(back.history.deck).toEqual(deck);
	expect(redo(back.history, scenes)).toMatchObject({ ok: true, history: { deck: result.history.deck } });
	expect(applyEdit(result.history.deck, plan.op, scenes).ok).toBe(false);
});

it('새 판과 맞지 않는 값, 빠진 답, 다른 판, 무대의 거절은 그 슬라이드만 그대로 둔다', () => {
	for (const response of [{ props: {} }, { props: { heading: 4 } }, { props: [] }, { sceneVersion: 1 }, { id: 'c' }, { error: '거절', props: null }]) {
		const plan = planMigration(deck, scenes, olderScenes(deck, scenes), [answer, { ...answer, id: 'b', ...response }]);
		if (!plan) throw new Error();
		expect(plan.moved).toEqual(['1번 · 첫째']);
		expect(plan.failed).toEqual([expect.stringContaining('2번 · 둘째')]);
		expect(plan.op.items).toEqual([answer]);
	}
});

it('다른 덱에서 붙여 넣은 구간은 새 id로 옮긴다', () => {
	const copied = copySegments(deck, ['a']);
	if (!copied.ok) throw new Error();
	const pasted = applyEdit({ ...deck, id: 'other', segments: [] }, {
		kind: 'duplicate', index: 0, ids: ['new'], parts: [], clip: copied.clip
	}, scenes);
	if (!pasted.ok) throw new Error(JSON.stringify(pasted.errors));
	const plan = planMigration(pasted.deck, scenes, olderScenes(pasted.deck, scenes), [{ ...answer, id: 'new' }]);
	if (!plan) throw new Error();
	expect(applyEdit(pasted.deck, plan.op, scenes)).toMatchObject({
		ok: true, deck: { segments: [{ ...answer, id: 'new' }] }
	});
});

const linked = { ...deck, segments: [
	{ ...first, part: 'pair' }, { ...first, id: 'single' }, { ...first, id: 'last', part: 'pair' }
] };

it('이어진 슬라이드 중 한 장만 옮기는 연산은 거절한다', () => {
	expect(applyEdit(linked, { kind: 'migrateScenes', items: [answer] }, scenes).ok).toBe(false);
});

it('한 장의 검사나 응답이 잘못되면 그 장과 이어진 구간만 함께 남긴다', () => {
	const targets = olderScenes(linked, scenes);
	const single = { ...answer, id: 'single' };
	for (const props of [{}, { heading: 3 }, { heading: '다른 내용' }]) {
		const plan = planMigration(linked, scenes, targets, [answer, single, { ...answer, id: 'last', props }]);
		expect(plan?.op.items).toEqual([single]);
		expect(plan?.failed).toEqual([expect.stringContaining('1번'), expect.stringContaining('3번')]);
	}
});

it('옮기기가 바꾸지 않는 값이 이미 달랐던 묶음도 내용과 판이 같으면 함께 옮긴다', () => {
	const apart = { ...linked, segments: linked.segments.map((row) => row.id === 'last' ? { ...row, seed: 7 } : row) };
	const plan = planMigration(apart, scenes, olderScenes(apart, scenes), [answer, { ...answer, id: 'single' }, { ...answer, id: 'last' }]);
	if (!plan) throw new Error();
	expect(plan.failed).toEqual([]);
	const next = applyEdit(apart, plan.op, scenes);
	if (!next.ok) throw new Error(JSON.stringify(next.errors));
	expect(next.deck.segments.map(({ sceneVersion, seed }) => [sceneVersion, seed])).toEqual([[2, 1], [2, 1], [2, 7]]);
});

it('함께 옮긴 뒤 한쪽의 칸을 고치면 양쪽 모두 새 판의 값을 쓴다', () => {
	const next = applyEdit(linked, { kind: 'migrateScenes', items: [answer, { ...answer, id: 'last' }] }, scenes);
	if (!next.ok) throw new Error(JSON.stringify(next.errors));
	const props = { heading: '직접 고친 값' };
	const edited = applyEdit(next.deck, { kind: 'setProps', id: 'last', props }, scenes);
	if (!edited.ok) throw new Error(JSON.stringify(edited.errors));
	expect(edited.deck.segments).toMatchObject([{ sceneVersion: 2, props }, linked.segments[1], { sceneVersion: 2, props }]);
});
