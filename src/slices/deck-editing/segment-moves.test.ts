import { describe, expect, it, vi } from 'vitest';
import type { EditorActions } from './editor.client.ts';
import type { SegmentJson } from './format.wire.ts';
import type { PreviewTargetJson } from './preview.wire.ts';
import { placeAfter, rowAfter, stageAway, stepSegment } from './segment-moves.client.ts';

const segment = (id: string, ats: number[] = [], rest: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'text', sceneVersion: 1, seed: 1, props: {}, beats: ats.map((at) => ({ at })), ...rest });

describe('목록에서 줄 옮기기', () => {
	const even = Array.from({ length: 10 }, () => 100);

	it.each([
		['ArrowDown', 0, 1], ['ArrowDown', 9, 9], ['ArrowUp', 5, 4], ['ArrowUp', 0, 0], ['Home', 7, 0], ['End', 2, 9],
		// 350px에는 석 줄이 들어가므로 두 줄 떨어진 곳으로 간다
		['PageDown', 0, 2], ['PageDown', 8, 9], ['PageDown', 9, 9], ['PageUp', 9, 7], ['PageUp', 1, 0],
		['ArrowLeft', 3, null], ['a', 3, null]
	])('%s를 %i번 줄에서 누르면 %s번 줄이다', (key, from, wanted) => {
		expect(rowAfter(key, from, even, 350)).toBe(wanted);
	});

	it('높이가 다른 줄은 상자에 함께 들어가는 데까지 가고, 상자보다 긴 줄이 있어도 한 줄은 간다', () => {
		const mixed = [100, 250, 50, 50, 100, 400, 80];
		expect([0, 1, 4, 5].map((from) => rowAfter('PageDown', from, mixed, 350))).toEqual([1, 3, 5, 6]);
		expect([6, 5, 4].map((from) => rowAfter('PageUp', from, mixed, 350))).toEqual([5, 4, 2]);
	});
});

describe('한 구간에서 단계 옮기기', () => {
	const walk = (row: SegmentJson, start: PreviewTargetJson, step: 1 | -1, entering: boolean) => {
		const places: unknown[] = [];
		for (let at = placeAfter(row, start, step, entering); at && places.length < 9; at = placeAfter(row, at, step, entering)) {
			places.push('t' in at ? '전환' : 'beat' in at ? at.beat : at.progress);
		}
		return places;
	};

	it('들어오는 전환, 도착, 멈춤점의 차례로 한 자리씩 가고 끝에서 멈춘다', () => {
		const row = segment('a', [0.3, 0.9]);
		expect(walk(row, { segment: 'a', beat: 0 }, 1, true)).toEqual([1, 2]);
		expect(walk(row, { segment: 'a', beat: 2 }, -1, true)).toEqual([1, 0, '전환']);
		expect(walk(row, { segment: 'a', beat: 2 }, -1, false)).toEqual([1, 0]);
		expect(walk(row, { segment: 'a', t: 0.5 }, 1, true)).toEqual([0, 1, 2]);
	});

	it('다른 구간을 보고 있었으면 이 구간의 도착으로 간다', () => {
		for (const step of [1, -1] as const) expect(placeAfter(segment('a', [0.5]), { segment: 'b', beat: 1 }, step, true)).toEqual({ segment: 'a', beat: 0 });
		expect(placeAfter(segment('a'), null, 1, false)).toEqual({ segment: 'a', beat: 0 });
	});

	it('멈춤점 사이를 훑고 있었으면 가까운 앞뒤 자리로 간다', () => {
		const row = segment('a', [0.5, 0.8], { range: [0.2, 1] });
		const at = (progress: number, step: 1 | -1) => placeAfter(row, { segment: 'a', progress }, step, false);
		expect([at(0.6, 1), at(0.6, -1), at(0.3, -1), at(0.9, 1), at(0.9, -1)])
			.toEqual([{ segment: 'a', beat: 2 }, { segment: 'a', beat: 1 }, { segment: 'a', beat: 0 }, null, { segment: 'a', beat: 2 }]);
	});
});

it('앞뒤 구간의 도착으로 가고, 끝이거나 빈 덱이면 하지 않는다', () => {
	const segments = ['a', 'b', 'c'].map((id) => segment(id));
	const step = (now: string | null, by: 1 | -1) => {
		const choose = vi.fn<EditorActions['choose']>();
		const view = { deck: { segments }, segment: segments.find(({ id }) => id === now) ?? null };
		return [stepSegment({ view, actions: { choose } }, by), ...choose.mock.calls];
	};
	expect(step('a', 1)).toEqual([true, [['b'], { segment: 'b', beat: 0 }]]);
	expect(step('c', -1)).toEqual([true, [['b'], { segment: 'b', beat: 0 }]]);
	for (const [now, by] of [['a', -1], ['c', 1], [null, 1]] as const) expect(step(now, by)).toEqual([false]);
});

it('무대가 목록과 다른 높이에 있고 화면에 다 보이지 않을 때만 무대로 화면을 옮긴다', () => {
	const span = (top: number, bottom: number) => ({ top, bottom });
	// 휴대폰에서 아래로 내려가 목록을 보고 있다
	expect(stageAway(span(-900, -320), span(40, 757), 844)).toBe(true);
	// 쌓였지만 무대가 이미 다 보인다
	expect(stageAway(span(111, 500), span(520, 1200), 844)).toBe(false);
	// 무대가 화면 아래로 걸쳐 있다
	expect(stageAway(span(520, 1100), span(40, 500), 844)).toBe(true);
	// 넓은 화면에서는 나란히 있다
	expect(stageAway(span(87, 1300), span(87, 900), 900)).toBe(false);
});
