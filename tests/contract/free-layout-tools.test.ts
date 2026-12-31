import { describe, expect, it } from 'vitest';
import { LogicalCanvas } from '../../src/slices/stage/canvas.values.ts';
import { fitScene } from '../../src/slices/stage/fit.decide.ts';
import { sceneSpace } from '../../src/slices/deck-editing/free-layout.client.ts';
import { layoutMessage, noMarks, readLayoutReceipt, type LayoutCommandJson } from '../../src/slices/deck-editing/free-layout.wire.ts';
import { readLayoutCommand, layoutReceipt, type LayoutReceiptJson } from '../../src/slices/stage/free-layout.wire.ts';

const target = { generation: '1'.repeat(16), document: '2'.repeat(32), load: 2, seq: 3, segment: 'photo', layout: { batch: 1 } };
const box = { x: -4.5, y: 12.3, width: 140, height: 42 };
const sent: LayoutCommandJson = layoutMessage(target, 7, { picks: [1, 3], rects: [box, { ...box, x: 9 }], grid: true, handles: false, area: null, guides: [{ kind: 'line', axis: 'x', at: 40.5, low: -3, high: 90 }] });
const receipt: LayoutReceiptJson = layoutReceipt(sent);

describe('자유 배치 도구와 무대', () => {
	it('같은 그림의 고른 상자들에 기하만 보내며 해제·취소도 같은 경로를 쓴다', () => {
		expect(readLayoutCommand(structuredClone(sent))).toEqual(sent);
		expect(readLayoutReceipt(receipt)).toEqual(receipt);
		for (const marks of [{ ...noMarks, picks: [0], handles: true }, { ...noMarks, area: { x: 0, y: 4, width: 0, height: 9 } }, noMarks]) {
			const clear = layoutMessage(target, 8, marks);
			expect(readLayoutCommand(clear)).toEqual(clear);
		}
	});
	it('여럿을 고르기 전에 연 편집 탭의 명령은 하나를 고른 새 명령으로 읽고, 답은 그 탭도 읽는다', () => {
		const { type, generation, document, segment, seq, load, batch, serial, grid } = sent;
		const common = { type, generation, document, segment, seq, load, batch, serial, grid };
		const plain = { ...common, handles: true, area: null, guides: [] };
		expect(readLayoutCommand({ ...common, pick: 3, rect: box })).toEqual({ ...plain, picks: [3], rects: [box] });
		expect(readLayoutCommand({ ...common, pick: 3, rect: null })).toEqual({ ...plain, picks: [3], rects: null });
		expect(readLayoutCommand({ ...common, pick: null, rect: null })).toEqual({ ...plain, picks: [], rects: null, handles: false });
		expect(receipt).toEqual({ ...target, layout: undefined, type: 'free-layout-drawn', batch: 1, serial: 7 });
		for (const bad of [{ pick: null, rect: box }, { pick: 3 }, { pick: -1, rect: null }, { pick: 3, rect: { ...box, width: 0 } }, { pick: 3, rect: box, picks: [3] }, { pick: 3, rect: null, props: {} }]) {
			expect(readLayoutCommand({ ...common, ...bad })).toBeNull();
		}
	});
	it('만든 비율이 다른 구간을 놓는 배율과 자리를 편집기와 무대가 같게 셈한다', () => {
		const stage = (h: 720 | 800): LogicalCanvas => {
			const canvas = LogicalCanvas.parse(1280, h);
			if (canvas instanceof LogicalCanvas) return canvas;
			throw new Error('캔버스 크기');
		};
		for (const deck of [720, 800] as const) for (const made of [720, 800] as const) {
			const space = sceneSpace({ w: 1280, h: deck }, { canvas: { w: 1280, h: made } });
			const { scale, offset } = fitScene(stage(made), stage(deck));
			expect(space).toEqual({ w: 1280, h: made, s: scale.value, ox: offset.x, oy: offset.y });
			expect(sceneSpace({ w: 1280, h: deck }, { canvas: { w: 1280, h: made, fit: 'redraw' } })).toEqual({ w: 1280, h: deck, s: 1, ox: 0, oy: 0 });
		}
	});
	it('늦은 판·영역을 벗어난 값·저장 속성의 주입과 기존 미리보기 답은 거른다', () => {
		for (const patch of [
			{ generation: '' }, { document: '0' }, { load: 4 }, { seq: -2 }, { serial: 0 }, { batch: 0 },
			{ segment: '' }, { picks: null }, { picks: [1] }, { picks: [1, 1] }, { picks: [0.5, 1] }, { picks: [-1, 1] }, { grid: 0 }, { handles: 1 },
			...[{ ...box, x: NaN }, { ...box, width: 0 }, { ...box, height: Infinity }, { ...box, rotation: 45 }].map((bad) => ({ rects: [box, bad] })),
			{ area: { ...box, width: -1 } }, { guides: null }, { guides: [{ kind: 'arc', axis: 'x', at: 0, low: 0, high: 1 }] }, { guides: [{ kind: 'gap', axis: 'y', at: 0, low: NaN, high: 1 }] }, { props: {} }, { type: 'preview' }
		]) expect(readLayoutCommand({ ...sent, ...patch })).toBeNull();
		for (const patch of [{ type: 'preview-drawn' }, { serial: NaN }, { batch: -1 }]) {
			expect(readLayoutReceipt({ ...receipt, ...patch })).toBeNull();
		}
	});
});
