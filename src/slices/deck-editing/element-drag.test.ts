// 끈 거리를 값으로 바꾸는 셈. 실제로 그만큼 움직이는지는 tests/e2e/element-tool.spec.ts가 무대에서 본다.
import { describe, expect, it } from 'vitest';
import { dragTo, flipPatch, presetOf, presetPatch, type Drag } from './element-drag.client.ts';
import type { ColumnsJson, PickedJson } from './element-tool.wire.ts';

const picked = (over: Partial<PickedJson> = {}): PickedJson => ({
	place: { at: '/title' }, list: null, own: null, all: null, name: '제목', text: '제목', top: false,
	box: { x: 100, y: 200, w: 300, h: 40 }, unit: 1, shift: { x: [1, 0], y: [0, 1] }, lines: { x: [640], y: [360] },
	letters: null, width: { now: 300, without: 300 }, aligns: true, warn: [], ...over
});
const columns = (over: Partial<ColumnsJson> = {}): ColumnsJson => ({
	place: { at: '1/2', tag: 'div' }, own: null, box: { x: 80, y: 180, w: 1120, h: 400 }, split: 640, widths: [540, 540], base: [540, 540],
	pair: true, swapped: false, ...over
});
const move = (over: Partial<PickedJson> = {}, at: [number, number] = [0, 0], near = 6, base: [number, number] = [0, 0]): Drag =>
	({ kind: 'move', from: picked(over), move: at, base, near });

describe('옮기기', () => {
	it('정수 px 로 옮기고, 지금 옮긴 자리에서 이어 간다', () => {
		expect(dragTo(move(), { x: 30.4, y: -12.6 }, false)).toMatchObject({
			patch: { move: [30, -13] }, guides: { x: null, y: null }
		});
		expect(dragTo(move({}, [5, 7]), { x: 30, y: 1 }, false).patch).toEqual({ move: [35, 8] });
	});

	it('왼쪽, 가운데, 오른쪽 가운데 가까운 것이 선에 붙고 붙은 선을 낸다. 두 방향은 따로 붙는다', () => {
		// 가운데 250 → 640 은 390, 오른쪽 400 → 640 은 240
		expect(dragTo(move(), { x: 236, y: 30 }, false)).toMatchObject({ patch: { move: [240, 30] }, guides: { x: 640, y: null } });
		expect(dragTo(move(), { x: 393, y: 143 }, false)).toMatchObject({ patch: { move: [390, 140] }, guides: { x: 640, y: 360 } });
		expect(dragTo(move(), { x: 233, y: 0 }, false).guides.x).toBeNull();
		expect(dragTo(move({}, [0, 0], 0), { x: 239, y: 0 }, false)).toMatchObject({ patch: { move: [239, 0] }, guides: { x: null } });
	});

	it('Shift 는 더 많이 끈 한 방향으로만 옮기고, 멈춘 방향으로는 붙지 않는다', () => {
		expect(dragTo(move(), { x: 40, y: 138 }, true)).toMatchObject({ patch: { move: [0, 140] }, guides: { x: null, y: 360 } });
		expect(dragTo(move({ lines: { x: [], y: [201] } }), { x: 50, y: 3 }, true)).toMatchObject({ patch: { move: [50, 0] }, guides: { y: null } });
	});

	it('옮기지 않은 자리로 돌아오면 값을 지우고, 화면 너비보다 멀리 옮기지 않는다', () => {
		expect(dragTo(move({}, [30, -12]), { x: -30, y: 12 }, false).patch).toEqual({ move: null });
		expect(dragTo(move(), { x: 5000, y: -5000 }, false).patch).toEqual({ move: [1280, -1280] });
	});

	it('칸 전체를 옮겨 둔 목록의 글은 그 자리로 돌아오면 값을 지우고, 0으로 옮기면 0을 적는다', () => {
		expect(dragTo(move({}, [130, 5], 0, [100, 0]), { x: -30, y: -5 }, false).patch).toEqual({ move: null });
		expect(dragTo(move({}, [100, 0], 0, [100, 0]), { x: -100, y: 0 }, false).patch).toEqual({ move: [0, 0] });
	});

	it('돌리거나 키운 묶음 안에서는 끈 거리를 그 묶음의 값으로 바꾼다', () => {
		// 값의 가로가 화면의 아래쪽이다
		expect(dragTo(move({ shift: { x: [0, 1], y: [-1, 0] } }), { x: 40, y: 25 }, false).patch).toEqual({ move: [25, -40] });
		expect(dragTo(move({ shift: { x: [2, 0], y: [0, 2] } }), { x: 40, y: 25 }, false).patch).toEqual({ move: [20, 13] });
	});
});

describe('폭', () => {
	const width = (over: Partial<PickedJson> = {}): Drag => ({ kind: 'width', from: picked(over), near: 6 });
	it('끈 거리를 요소의 단위로 나눠 폭에 더하고, 오른쪽 끝이 선에 붙는다', () => {
		expect(dragTo(width({ unit: 0.5 }), { x: 30, y: 90 }, false)).toMatchObject({ patch: { width: 360 } });
		expect(dragTo(width(), { x: 236, y: 0 }, false)).toMatchObject({ patch: { width: 540 }, guides: { x: 640, y: null } });
	});
	it('20px 보다 좁히지 않고, 처음 폭이면 값을 지운다', () => {
		expect(dragTo(width(), { x: -900, y: 0 }, false).patch).toEqual({ width: 20 });
		expect(dragTo(width({ width: { now: 340, without: 300 } }), { x: -40, y: 0 }, false).patch).toEqual({ width: null });
	});
});

describe('단', () => {
	const split = (over: Partial<ColumnsJson> = {}, near = 6): Drag => ({ kind: 'columns', from: columns(over), near });
	it('15–85% 안에서 바꾸고 자주 쓰는 비율에 붙는다', () => {
		expect(dragTo(split(), { x: 270, y: 0 }, false)).toMatchObject({ patch: { cols: [75, 25] }, split: 910 });
		expect(dragTo(split(), { x: 900, y: 0 }, false).patch).toEqual({ cols: [85, 15] });
		expect(dragTo(split(), { x: -900, y: 0 }, false).patch).toEqual({ cols: [15, 85] });
		expect(dragTo(split(), { x: 100, y: 0 }, false).patch).toEqual({ cols: [60, 40] });
		expect(dragTo(split(), { x: -178, y: 0 }, false).patch).toEqual({ cols: [33.3, 66.7] });
		expect(dragTo(split({}, 0), { x: 100, y: 0 }, false).patch).toEqual({ cols: [59.3, 40.7] });
	});
	it('장면이 정한 비율로 돌아오면 값을 지운다', () => {
		expect(dragTo(split({ widths: [648, 432] }), { x: -110, y: 0 }, false).patch).toEqual({ cols: null });
	});

	it('지금 비율의 이름을 알고, 고른 비율이 장면의 것이면 값을 지운다', () => {
		expect([presetOf(columns()), presetOf(columns({ widths: [362, 718] })), presetOf(columns({ widths: [500, 580] }))]).toEqual(['1:1', '1:2', '']);
		expect(presetPatch(columns(), '1:2')).toEqual({ cols: [1, 2] });
		expect(presetPatch(columns({ widths: [360, 720] }), '1:1')).toEqual({ cols: null });
		expect(presetPatch(columns(), '')).toBeNull();
	});
	it('좌우를 바꾸면 두 단의 폭도 뒤집고, 다시 바꾸면 처음으로 돌아온다', () => {
		expect(flipPatch(columns())).toEqual({ swap: true, cols: null });
		expect(flipPatch(columns({ widths: [360, 720] }))).toEqual({ swap: true, cols: [2, 1] });
		expect(flipPatch(columns({ widths: [270, 810] }))).toEqual({ swap: true, cols: [75, 25] });
		expect(flipPatch(columns({ widths: [440, 640], base: [640, 440], swapped: true }))).toEqual({ swap: null, cols: null });
	});
});
