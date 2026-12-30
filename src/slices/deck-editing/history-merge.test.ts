import { expect, it, vi } from 'vitest';
import { mergeDecks, rebaseHistory } from './deck-merge.client.ts';
import { validateDeck } from './deck.wire.ts';
import { edit, redo, startHistory, undo, type EditHistory, type EditJson, type InverseJson } from './edit.client.ts';
import { formatDeck, type DeckJson } from './format.wire.ts';
import type { SceneMetaListJson } from './ports.ts';

const scenes: SceneMetaListJson = { scenes: [{
	id: 'board', name: '보드', version: 2, kind: 'continuous', continuable: true,
	fields: { title: { kind: 'text', label: '제목', description: null } }, anchors: [], beats: [1], beatDur: 700, variantOf: null
}] };

function deck(size: number): DeckJson {
	return {
		v: 1, id: 'demo', title: '발표', canvas: { w: 1280, h: 720 }, theme: 'default',
		segments: Array.from({ length: size }, (_, i) => ({
			id: 's' + i, scene: 'board', sceneVersion: 2, seed: i, props: { title: String(i) }, beats: [{ at: 1 }]
		}))
	};
}

function done(result: ReturnType<typeof edit>) {
	if (!result.ok) throw new Error(JSON.stringify(result.errors));
	return result.history;
}

function join(base: DeckJson, theirs: DeckJson) {
	return (mine: DeckJson) => {
		const merged = mergeDecks(base, mine, theirs);
		const checked = merged && validateDeck(merged, { id: base.id, scenes });
		return checked?.ok ? checked.deck : null;
	};
}

it('200칸을 쌓아도 합칠 때는 바로 되돌릴 칸만 합치고 덱을 글로 쓴다', () => {
	const base = deck(60);
	let history = startHistory(base);
	for (let i = 0; i < 200; i++) history = done(edit(history, { kind: 'setNotes', id: 's' + i % 59, notes: String(i) }, scenes));
	const theirs = structuredClone(base);
	theirs.segments[59].notes = '바깥';
	const merge = vi.fn(join(base, theirs));
	const current = merge(history.deck);
	if (!current) throw new Error('합칠 수 없습니다.');
	merge.mockClear();
	const write = vi.spyOn(JSON, 'stringify');
	try {
		const after = rebaseHistory(history, current, merge);
		const writes = write.mock.calls.filter(([value]) => value && typeof value === 'object' && 'segments' in value).length;
		expect(merge).toHaveBeenCalledTimes(1);
		expect(writes).toBeLessThanOrEqual(4);
		expect(done(undo(after, scenes)).deck.segments[59].notes).toBe('바깥');
		expect(merge).toHaveBeenCalledTimes(2);
	} finally {
		write.mockRestore();
	}
});

// 이전 방식대로 모든 칸을 미리 합쳐 역연산의 덱과 대조할 원문을 만든다.
function eager(history: EditHistory, current: DeckJson, merge: ReturnType<typeof join>): EditHistory {
	function all(steps: readonly InverseJson[]) {
		const kept: InverseJson[] = [];
		let expected = formatDeck(current);
		for (let i = steps.length - 1; i >= 0; i--) {
			const next = merge(JSON.parse(JSON.stringify(steps[i].deck)));
			if (!next) break;
			const text = formatDeck(next);
			if (text === expected) continue;
			kept.unshift({ kind: 'restore', deck: next, expected });
			expected = text;
		}
		return kept;
	}
	return { deck: current, past: all(history.past), future: all(history.future) };
}

it('계산을 미룬 칸에 두 번 합쳐도 그사이에 한 편집과 되돌리기 순서를 지킨다', () => {
	const base = deck(4);
	let state = startHistory(base);
	for (const title of ['가', '나', '다']) state = done(edit(state, { kind: 'setDeck', title }, scenes));
	const first = structuredClone(base);
	first.segments[0].notes = '처음';
	const second = structuredClone(first);
	second.segments[1].notes = '다음';
	state = rebaseHistory(state, { ...first, title: '다' }, join(base, first));
	state = done(edit(state, { kind: 'setDeck', title: '라' }, scenes));
	state = done(undo(state, scenes));
	state = rebaseHistory(state, { ...second, title: '다' }, join(first, second));
	for (const title of ['나', '가', '발표']) {
		state = done(undo(state, scenes));
		expect(state.deck).toEqual({ ...second, title });
	}
	for (const title of ['가', '나', '다', '라']) {
		state = done(redo(state, scenes));
		expect(state.deck).toEqual({ ...second, title });
	}
});

it.each([1, 37, 314, 928, 2501, 7198, 52232, 67142])('씨앗 %i에서 합친 뒤 끝까지 되돌리고 다시 실행한 각 판이 같다', (initial) => {
	let seed = initial;
	const pick = (count: number) => {
		seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
		return Math.floor(seed / 2 ** 32 * count);
	};
	const base = deck(6 + pick(6));
	for (const row of base.segments) row.props.title = '처음' + pick(100);
	let history = startHistory(base);
	for (let i = 0; i < 50; i++) {
		const { segments } = history.deck;
		const { id } = segments[1 + pick(segments.length - 1)];
		const add: EditJson = { kind: 'insert', scene: 'board', id: 'new' + i, seed: i, props: { title: '추가' }, index: 1 + pick(segments.length) };
		const ops: EditJson[] = [
			add, segments.length > 3 ? { kind: 'remove', ids: [id] } : add,
			{ kind: 'move', ids: [id], index: 1 + pick(segments.length - 1) },
			{ kind: 'setProps', id, props: { title: '수정' + i } },
			{ kind: 'keepTake', id, kept: 'old' + i, made: '2026-01-01', commit: null },
			{ kind: 'setDeck', title: '덱' + i }
		];
		history = done(edit(history, ops[pick(ops.length)], scenes));
	}
	for (let i = 0; i < 15; i++) history = done(undo(history, scenes));
	// 저장 전에는 따로 고친 장을 합친다. 저장 뒤에는 앞서 고친 장에 겹치면 거기서 멈춘다.
	const start = initial % 2 ? base : history.deck;
	const theirs = structuredClone(start);
	const outside = theirs.segments[initial % 2 ? 0 : pick(theirs.segments.length)];
	outside.notes = '바깥' + seed;
	if (initial % 3 === 1) theirs.pageFrame = true;
	if (initial % 3 === 2) theirs.segments.unshift({ ...outside, id: 'outside' });
	const merge = join(start, theirs);
	const current = merge(history.deck);
	if (!current) throw new Error('합칠 수 없습니다.');
	let actual = rebaseHistory(history, current, merge);
	let expected = eager(history, current, merge);
	for (const direction of ['past', 'future'] as const) {
		const step = direction === 'past' ? undo : redo;
		while (expected[direction].length) {
			actual = done(step(actual, scenes));
			expected = done(step(expected, scenes));
			expect(formatDeck(actual.deck)).toBe(formatDeck(expected.deck));
			expect(actual.deck.segments.find(({ id }) => id === outside.id)?.notes).toBe(outside.notes);
		}
		expect(step(actual, scenes).ok).toBe(false);
	}
});
