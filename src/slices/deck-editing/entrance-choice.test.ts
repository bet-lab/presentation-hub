/** 고른 구간 여럿의 전환을 한 번에 바꾸는 규칙을 실제 편집 연산에 이어 본다. */
import { describe, expect, it, vi } from 'vitest';
import { edit, startHistory, undo, type EditHistory } from './edit.client.ts';
import type { EditorActions, EditorView } from './editor.client.ts';
import { chosenKind, enterChosen, receivers } from './entrance-choice.client.ts';
import type { DeckJson, SegmentJson } from './format.wire.ts';
import type { SceneMetaListJson } from './ports.ts';

const meta: SceneMetaListJson['scenes'][number] = {
	id: 'text', name: '글', kind: 'slide', version: 2, fields: {}, anchors: [], beats: [], beatDur: 500, continuable: false, variantOf: null
};
const row = (id: string, more: Partial<SegmentJson> = {}): SegmentJson => ({ id, scene: 'text', sceneVersion: 2, seed: 1, props: {}, beats: [], ...more });
const map = { scene: 'map', sceneVersion: 1, part: 'pair' };
const deck: DeckJson = {
	v: 1, id: 'demo', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments: [
		row('a', { ...map, range: [0, 0.5], beats: [{ at: 0.5 }] }),
		row('b', { enter: { kind: 'push', dur: 700, ease: 'linear', params: { from: 'left' } } }),
		row('c', { ...map, range: [0.5, 1], enter: { kind: 'fade' } }),
		row('d'),
		row('newer', { sceneVersion: 3 }), row('gone', { scene: 'gone' })
	]
};

/** 확정한 것을 실제 이력에 쌓는 편집기 */
function setup(chosen: string[]) {
	const sceneMetas = { scenes: [meta, { ...meta, id: 'map', version: 1, continuable: true }] };
	let history: EditHistory = startHistory(structuredClone(deck));
	const view = (): EditorView => ({
		deck: history.deck, segment: null, chosen, target: null, previews: {}, writable: true, peek: null, readOnly: false,
		revision: 1, acts: 1, library: 0, savedTag: null, preview: null, warnings: [], generation: { id: '0', player: '', scenes: {}, themes: {}, sceneMetas }
	});
	const commit = vi.fn((op: Parameters<EditorActions['commit']>[0]) => {
		const result = edit(history, op, sceneMetas);
		if (!result.ok) throw new Error(JSON.stringify(result.errors));
		history = result.history;
		return true;
	});
	const part = () => ({ view: view(), actions: { commit } });
	const enters = () => history.deck.segments.map(({ enter }) => enter);
	const back = () => {
		const result = undo(history, sceneMetas);
		if (!result.ok) throw new Error(JSON.stringify(result.errors));
		history = result.history;
	};
	return { part, commit, enters, back, deck: () => history.deck };
}

describe('고른 구간의 전환', () => {
	it('첫 구간과 장면이 없거나 더 새 판인 구간을 빼고, 시간과 이징을 지킨 채 연산 하나로 바꾼다', () => {
		const { part, commit, enters, back, deck: now } = setup(['a', 'b', 'c', 'd', 'newer', 'gone']);
		expect(receivers(part().view, 'fade').map(({ id }) => id)).toEqual(['b', 'c', 'd']);
		expect(enterChosen(part(), 'fade')).toBe('슬라이드 2장을 「페이드」 전환으로 바꿨습니다. 이 전환을 쓸 수 없는 3장은 그대로입니다.');
		expect(commit).toHaveBeenCalledTimes(1);
		expect(enters()).toEqual([undefined, { kind: 'fade', dur: 700, ease: 'linear' }, { kind: 'fade' }, { kind: 'fade' }, undefined, undefined]);
		back();
		expect(now()).toStrictEqual(deck);
	});

	it('이어 가기는 앞의 같은 묶음 구간이 멈춘 자리에서 이어지는 것에만 준다', () => {
		const { part, enters } = setup(['b', 'c', 'd']);
		expect(receivers(part().view, 'continue').map(({ id }) => id)).toEqual(['c']);
		expect(enterChosen(part(), 'continue')).toBe('슬라이드 1장을 「이어 가기」 전환으로 바꿨습니다. 이 전환을 쓸 수 없는 2장은 그대로입니다.');
		expect(enters()[2]).toEqual({ kind: 'continue' });
		expect(receivers(setup(['d']).part().view, 'continue')).toEqual([]);
	});

	it.each<[string, Partial<SegmentJson>, Partial<SegmentJson>]>([
		['앞 구간이 멈춘 자리와 시작이 다르면', {}, { range: [0.7, 1] }],
		['앞 구간에 멈춤점이 없어 도착 화면에 머물면', { beats: [] }, {}],
		['앞 구간과 장면이 다르면', { scene: 'text', sceneVersion: 2 }, {}],
		['장면이 이어 가기를 받지 않으면', { scene: 'text', sceneVersion: 2 }, { scene: 'text', sceneVersion: 2 }]
	])('%s 이어 가기를 줄 수 없다', (_, before, after) => {
		const { part } = setup(['c']);
		const { view } = part();
		const segments = view.deck.segments.map((item) => item.id === 'a' ? { ...item, ...before } : item.id === 'c' ? { ...item, ...after } : item);
		expect(receivers({ ...view, deck: { ...view.deck, segments } }, 'continue')).toEqual([]);
		expect(receivers({ ...view, deck: { ...view.deck, segments } }, 'fade').map(({ id }) => id)).toEqual(['c']);
	});

	it('한 구간이면 목록과 시간축에 바로 보이므로 알리지 않고, 바뀌는 것이 없으면 확정하지 않는다', () => {
		const one = setup(['b']);
		expect(enterChosen(one.part(), 'cut')).toBeNull();
		expect(one.enters()[1]).toBeUndefined();
		expect(enterChosen(one.part(), 'cut')).toBeNull();
		expect(one.commit).toHaveBeenCalledTimes(1);
		const first = setup(['a']);
		expect(enterChosen(first.part(), 'fade')).toBeNull();
		expect(first.commit).not.toHaveBeenCalled();
	});

	it('모두 같은 종류로 들어올 때만 그 종류를 고른 것으로 보인다', () => {
		expect(chosenKind(setup(['a', 'c']).part().view)).toBe('fade');
		expect(chosenKind(setup(['d']).part().view)).toBe('cut');
		expect(chosenKind(setup(['b', 'c']).part().view)).toBe('');
	});
});
