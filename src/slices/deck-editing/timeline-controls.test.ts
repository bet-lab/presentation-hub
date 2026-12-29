/** 화면이 내보내는 편집과 자리를 실제 덱 검사·역연산에 연결해 확인한다. */
import { describe, expect, it } from 'vitest';
import { applyEdit, edit, startHistory, undo } from './edit.client.ts';
import type { EditorView } from './editor.client.ts';
import type { DeckJson, SegmentJson } from './format.wire.ts';
import type { SceneMetaJson } from './ports.ts';
import type { PreviewResultJson } from './preview.client.ts';
import {
	beatChange, beatRefusal, beatRows, diagnostics, droppedValues, entrances, insertBeat, milliseconds, movedBeat, rangeFrom, replaceBeat, sameLayout,
	sameSelection, seconds, splitAt, switchEntrance, timelinePosition, timingWritable, toPercent, transitionValue
} from './timeline-controls.client.ts';

const scene: SceneMetaJson = {
	id: 'board', version: 1, name: '보드', kind: 'continuous', continuable: true, variantOf: null,
	anchors: ['heading'], fields: {}, beats: [0.2, 0.4, 0.6, 1], beatDur: 900
};
const metas = { scenes: [
	scene, { ...scene, id: 'board--dark', variantOf: 'board' },
	{ ...scene, id: 'other', fields: { title: { kind: 'text', label: '제목', description: null } } }
] } satisfies { scenes: SceneMetaJson[] };
const segment: SegmentJson = {
	id: 'one', scene: 'board', sceneVersion: 1, seed: 7, props: {},
	beats: [{ at: 0.2, dur: 230, auto: 0, ease: 'ease', notes: '첫째' }, { at: 0.4 }, { at: 0.6 }, { at: 1 }]
};
const deck: DeckJson = {
	v: 1, id: 'test', title: '편집', theme: 'day', canvas: { w: 1280, h: 720 }, segments: [segment]
};
const result: PreviewResultJson = {
	type: 'preview-drawn', generation: '0123456789abcdef', document: 'a'.repeat(32), seq: 3, load: 1,
	layout: { batch: 2, width: 640, height: 360, s: 0.5, ox: 0, oy: 0, dpr: 3 },
	segment: 'one', at: 0, progress: 0, time: 0, warnings: [], transition: null
};
const view: EditorView = {
	deck, segment, chosen: ['one'], target: { segment: 'one', progress: 0.3 }, previews: {}, writable: true, peek: null, readOnly: false, revision: 1, acts: 1, library: 0, savedTag: null,
	generation: { id: result.generation, player: '', scenes: {}, themes: {}, sceneMetas: metas },
	preview: { pending: false, error: null, result }, warnings: []
};

/** 성공한 편집과 이력 이동에서 각각의 반환 타입을 지킨다. */
function success<T extends { ok: boolean }>(change: T): change is T & { ok: true } {
	return change.ok;
}

/** 성공해야 하는 입력이 거절되면 실제 오류 경로까지 남긴다. */
function accepted<T extends { ok: true } | { ok: false; errors: unknown }>(change: T) {
	if (!success(change)) throw new Error(JSON.stringify(change));
	return change;
}

/** 한 번의 무대 응답을 기존 덱에 대조한다. */
function drawn(patch: Partial<PreviewResultJson>): EditorView {
	return { ...view, preview: { pending: false, error: null, result: { ...result, ...patch } } };
}

describe('진행도와 독립인 멈춤점', () => {
	it('초로 입력한 짧은 대기 시간과 0초를 밀리초로 정확히 보관한다', () => {
		const values = [0, 0.02, 0.285, 1.001, 1.6, 2.75];
		const stored = [0, 20, 285, 1001, 1600, 2750];
		expect(values.map(milliseconds)).toEqual(stored);
		expect(stored.map(seconds)).toEqual(values);
	});

	it('0.3에 추가한 점을 옮기고 지워도 모두 같은 진행도를 보내며, 임시 편집은 이력에 없다', () => {
		const added = insertBeat(segment, 0.3);
		if (!added) throw new Error('추가할 수 있는 자리다');
		expect(added.index).toBe(1);
		const progress = { segment: 'one', progress: 0.3 };
		const first = beatChange(segment, added.beats, progress.progress);
		expect(first.target).toEqual(progress);
		const state = accepted(edit(startHistory(deck), first.op, metas)).history;
		const item = state.deck.segments[0];
		for (const fraction of [0.31, 0.39, 0.6, 0.8]) {
			const change = beatChange(item, replaceBeat(item, added.index, movedBeat(item, added.index, fraction)), 0.3);
			expect(change.target).toEqual(progress);
			expect(applyEdit(state.deck, change.op, metas).ok).toBe(true);
		}
		expect(state.past).toHaveLength(1);
		expect(item.beats[1]).toEqual({ at: 0.3 });
		const moved = beatChange(item, replaceBeat(item, added.index, movedBeat(item, added.index, 0.8)), 0.3);
		const final = accepted(edit(state, moved.op, metas)).history;
		expect(moved.target).toEqual(progress);
		expect(final.deck.segments[0].beats[1]).toEqual({ at: 0.399 });
		expect(final.past).toHaveLength(2);
		expect(accepted(undo(final, metas)).history.deck).toStrictEqual(state.deck);
		const deleted = beatChange(item, final.deck.segments[0].beats.filter((_, i) => i !== added.index), 0.3);
		expect(deleted.target).toEqual(progress);
		expect(accepted(edit(final, deleted.op, metas)).history.deck).toStrictEqual(deck);
	});

	it('도착점·중복·범위 밖은 거절하고 끝점까지 쓴다. 기존 점을 범위로 잘라내지 않는다', () => {
		const short: SegmentJson = { ...segment, range: [0.1, 0.6], beats: [{ at: 0.2 }] };
		for (const at of [0, 0.1, 0.2, 0.601, NaN]) expect(insertBeat(short, at)).toBeNull();
		expect(insertBeat(short, 0.6)?.beats).toEqual([{ at: 0.2 }, { at: 0.6 }]);
		expect(movedBeat(short, 0, -1)).toBe(0.101);
		expect(movedBeat(short, 0, 2)).toBe(0.6);
		expect(timelinePosition(short, { segment: 'one', beat: 0 })).toBe(0.1);
		expect(timelinePosition(short, { segment: 'one', beat: 1 })).toBe(0.2);
		expect(timelinePosition(short, { segment: 'one', t: 0.7 })).toBe(0.7);
		expect(timelinePosition(short, { segment: 'one', progress: 0.32 })).toBe(0.32);
		expect(applyEdit(deck, { kind: 'setRange', id: segment.id, range: [0, 0.3] }, metas).ok).toBe(false);
	});

	it('손잡이 이동량이 눈금보다 작아도 오른쪽으로 끌 때 원본보다 왼쪽으로 밀지 않는다', () => {
		const item = { ...segment, beats: [{ at: 0.3004 }, { at: 0.4997 }] };
		expect(movedBeat(item, 0, 0.30045)).toBe(0.3004);
		expect(movedBeat(item, 1, 0.49965)).toBe(0.4997);
	});

	it('더 촘촘한 원본도 이동 방향·엄격한 순서·노트와 시간을 지킨다', () => {
		let seed = 574;
		const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
		for (let i = 0; i < 500; i++) {
			const [first, middle, last] = [random(), random(), random()].sort((a, b) => a - b);
			const scale = i % 2 ? 0.0001 : 1;
			const original = { ...segment.beats[0], at: middle * scale };
			const item = { ...segment, beats: [{ at: first * scale }, original, { at: last * scale }] };
			const requested = (random() * 3 - 1) * scale;
			const next = movedBeat(item, 1, requested);
			expect(next, 'seed ' + seed).toBeGreaterThan(first * scale);
			expect(next).toBeLessThan(last * scale);
			expect((next - original.at) * (requested - original.at)).toBeGreaterThanOrEqual(0);
			expect(replaceBeat(item, 1, next)[1]).toStrictEqual({ ...original, at: next });
		}
	});

	it('390px 화면의 가로 위치를 유지하고 39.9%와 40% 손잡이만 다른 줄로 보낸다', () => {
		const { marks, rows } = beatRows([{ at: 0.2 }, { at: 0.399 }, { at: 0.4 }, { at: 0.6 }], 318, 0, 0.6);
		expect(marks.map((mark) => mark.row)).toEqual([0, 0, 1, 0]);
		expect(marks[0].position / 100 * 318).toBeCloseTo(106);
		expect(marks[2].position / 100 * 318).toBeCloseTo(212);
		expect(rows).toBe(2);
	});
});

describe('나누기와 묶음', () => {
	it('구간 끝의 멈춤점도 나누면 뒤는 같은 도착점에 머문다', () => {
		const short: SegmentJson = { ...segment, range: [0, 0.6], beats: segment.beats.slice(0, 3), part: 'both' };
		const divided = splitAt(short, 0.6, () => 'still');
		expect(divided).not.toBeNull();
		if (!divided) return;
		const split = accepted(applyEdit({ ...deck, segments: [short] }, divided.op, metas)).deck;
		expect(split.segments[1]).toMatchObject({ range: [0.6, 0.6], part: 'both', beats: [] });
		expect(timelinePosition(split.segments[1], divided.target)).toBe(0.6);
	});

	it('0.6은 앞에 한 번 남고 뒤의 도착점이 된다. 변형은 함께 바뀌고 떼어 낸 뒤에는 따로 바뀐다', () => {
		let serial = 0;
		const fresh = () => 'new-' + ++serial;
		expect(splitAt(segment, 0.3, fresh)).toBeNull();
		expect(splitAt(segment, 0, fresh)).toBeNull();
		const divided = splitAt(segment, 0.6, fresh);
		if (!divided) throw new Error('안쪽 멈춤점이다');
		const split = accepted(applyEdit(deck, divided.op, metas)).deck;
		const [front, back] = split.segments;
		expect(front.range).toEqual([0, 0.6]);
		expect(front.beats.at(-1)?.at).toBe(0.6);
		expect(back.range).toEqual([0.6, 1]);
		expect(back.beats).toEqual([{ at: 1 }]);
		expect(back.part).toBe(front.part);
		expect(divided.target).toEqual({ segment: back.id, beat: 0 });
		expect(timelinePosition(back, divided.target)).toBe(0.6);
		expect(splitAt(front, 0.4, fresh)?.op).not.toHaveProperty('part');
		const invalid = applyEdit(split, { kind: 'swapScene', id: front.id, scene: 'other' }, metas);
		expect(invalid.ok ? [] : invalid.errors.map((error) => error.path)).toContain('/segments/1/props/title');
		const changed = accepted(applyEdit(split, { kind: 'swapScene', id: back.id, scene: 'board--dark' }, metas)).deck;
		expect(changed.segments.map((item) => item.scene)).toEqual(['board--dark', 'board--dark']);
		const detached = accepted(applyEdit(changed, { kind: 'unlinkPart', id: back.id }, metas)).deck;
		const restored = accepted(applyEdit(detached, { kind: 'swapScene', id: back.id, scene: 'board' }, metas)).deck;
		expect(restored.segments.map((item) => item.scene)).toEqual(['board--dark', 'board']);
	});
});

describe('무대 답과 입력의 수명', () => {
	it('선택·권한·문서·배치 교체는 늦은 입력을 버린다. 임시 그림의 새 순번과 대기는 허용한다', () => {
		expect(sameSelection(view, { ...view, revision: 2 })).toBe(false);
		expect(sameSelection(view, { ...view, segment: { ...segment, id: 'two' } })).toBe(false);
		expect(sameSelection(view, { ...view, generation: { ...view.generation, id: 'next' } })).toBe(false);
		expect(sameSelection(view, { ...view, writable: false })).toBe(false);
		expect(sameLayout(view, drawn({ document: 'b'.repeat(32) }))).toBe(false);
		expect(sameLayout(view, drawn({ layout: { ...result.layout, batch: 3 } }))).toBe(false);
		expect(sameLayout(view, drawn({ seq: 4 }))).toBe(true);
		expect(sameLayout(view, { ...view, preview: { pending: true, error: null, result: null } })).toBe(true);
	});

	it('읽기 전용·없는 장면·더 새 판에서 시간축을 덮어쓰지 않는다', () => {
		expect(timingWritable(view)).toBe(true);
		expect(timingWritable({ ...view, writable: false })).toBe(false);
		expect(timingWritable({ ...view, segment: { ...segment, scene: 'gone' } })).toBe(false);
		expect(timingWritable({ ...view, segment: { ...segment, sceneVersion: 3 } })).toBe(false);
	});

	it('장면을 바꾸며 뗀 값은 묶음에 함께 적은 것을 한 번만 센다', () => {
		const adjust = [{ at: '1/2', tag: 'p', size: 20 }, { at: '1/3', tag: 'p', size: 20 }];
		const pair = { ...deck, segments: [{ ...segment, part: 'pair', adjust }, { ...segment, id: 'two', part: 'pair', adjust }] };
		const swapped = applyEdit(pair, { kind: 'swapScene', id: 'one', scene: 'board--dark' }, metas);
		if (!success(swapped)) throw new Error('장면을 바꾸지 못했다');
		expect(droppedValues(pair, swapped.deck)).toBe(2);
		expect(droppedValues(deck, deck)).toBe(0);
	});

	it('이어 가기 짝 깨짐과 부분 모핑 제외를 구분하고 enter와 다른 구간은 건드리지 않는다', () => {
		const enter = { kind: 'continue', dur: 800 };
		const broken = drawn({
			transition: { type: 'transition', seq: 3, move: 2, segment: 'one', requested: 'continue', actual: 'crossfade',
				matched: [], excluded: [], reason: '씨앗 불일치' },
			warnings: [{ segment: 'one', message: '씨앗 불일치' }, { segment: 'two', message: '다른 구간' }]
		});
		const item = { ...segment, enter };
		expect(diagnostics({ ...broken, segment: item })).toEqual(['이어 가기 짝이 맞지 않아 교차로 표시합니다. 씨앗 불일치']);
		expect(item.enter).toEqual({ kind: 'continue', dur: 800 });
		const partial = drawn({
			transition: { type: 'transition', seq: 3, move: 2, segment: 'one', requested: 'morph', actual: 'morph',
				matched: ['heading'], excluded: [{ name: 'hero', reason: '빈 사각형' }], reason: null },
			warnings: [{ segment: 'one', message: 'hero · 빈 사각형' }]
		});
		expect(diagnostics(partial)).toEqual(['모핑에서 뺀 요소 hero · 빈 사각형']);
		expect(diagnostics({ ...partial, segment: { ...segment, id: 'two' } })).toEqual([]);
		expect(diagnostics(view)).toEqual([]);
	});

	it('지원하지 않는 전환의 시간만 바꾸면 추가 값이 그대로 남고 바로 바꾸기로 교체할 때만 사라진다', () => {
		const original = { kind: 'wipe', dur: 800, ease: 'ease', extra: [1], params: { x: 3 } };
		expect(transitionValue(original, 'wipe', 0)).toEqual({ kind: 'wipe', dur: 0, extra: [1], params: { x: 3 } });
		expect(transitionValue(original, 'cut')).toBeNull();
		expect(transitionValue(original, 'continue', 100, 'linear')).toEqual({ kind: 'continue', dur: 100, ease: 'linear' });
		expect(original.dur).toBe(800);
	});

	it('종류만 바꾸면 시간과 이징을 지키고, 이 자리에서 떠난 종류로 돌아오면 그 종류의 매개변수도 되살린다', () => {
		const push = { kind: 'push', dur: 700, ease: 'linear', params: { from: 'left' } };
		const fade = switchEntrance(push, 'fade', []);
		expect(fade).toEqual({ kind: 'fade', dur: 700, ease: 'linear' });
		expect(switchEntrance(fade ?? undefined, 'cut', [push])).toBeNull();
		expect(switchEntrance(undefined, 'zoom', [push, { ...push, dur: 300 }])).toEqual({ kind: 'zoom', dur: 300, ease: 'linear' });
		expect(switchEntrance({ kind: 'fade', dur: 900 }, 'push', [push])).toEqual({ kind: 'push', dur: 900, params: { from: 'left' } });
		expect(switchEntrance(undefined, 'fade', [])).toEqual({ kind: 'fade' });
	});

	it('구간의 범위를 %로 받아도 파일의 진행도는 손실 없이 그대로다', () => {
		expect([0, 0.07, 0.125, 0.285, 1 / 3, 1, 1e-7].map(toPercent)).toEqual([0, 7, 12.5, 28.5, 33.33333333333333, 100, 0.00001]);
		for (let i = 0; i <= 1000; i++) expect(rangeFrom([i / 10, 100], [0, 1])[0]).toBe(i / 1000);
		// 손대지 않은 칸은 십진 글자로 옮기며 잃을 자리까지 원래 값을 쓴다
		for (const at of [1 / 3, 0.1 + 0.2, 2 / 3, 0.12345678901234568]) expect(rangeFrom([toPercent(at), 90], [at, 1])).toEqual([at, 0.9]);
	});

	it('멈춤점을 넣을 수 없는 이유를 실제 이유대로 알린다', () => {
		const at = (target: EditorView['target'], change: Partial<EditorView> = {}) => beatRefusal({ ...view, target, ...change });
		expect(at({ segment: 'one', progress: 0.3 })).toBeNull();
		expect(at({ segment: 'one', beat: 0 })).toBe('진행도를 옮기면 넣을 수 있습니다.');
		expect(at({ segment: 'one', beat: 1 })).toBe('이 진행도에 이미 있습니다.');
		expect(at({ segment: 'one', progress: 0.4 })).toBe('이 진행도에 이미 있습니다.');
		expect(at({ segment: 'one', t: 0.5 })).toBe('전환을 보는 동안에는 넣을 수 없습니다.');
		expect(at({ segment: 'one', beat: 0 }, { segment: { ...segment, range: [0.4, 0.4], beats: [] } })).toBe('범위의 시작과 끝이 같습니다.');
		expect(at({ segment: 'one', progress: 0.3 }, { segment: { ...segment, scene: 'gone' } })).toBe('그릴 수 없는 슬라이드입니다.');
	});

	it('바로 바뀌는 전환을 같은 이름으로 부른다', () => {
		expect(entrances.get('cut')).toBe('바로 바꾸기');
	});
});
