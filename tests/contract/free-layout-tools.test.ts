import { describe, expect, it } from 'vitest';
import { layoutMessage, readLayoutReceipt, type LayoutCommandJson } from '../../src/slices/deck-editing/free-layout.wire.ts';
import { readLayoutCommand, layoutReceipt, type LayoutReceiptJson } from '../../src/slices/stage/free-layout.wire.ts';

const target = { generation: '1'.repeat(16), document: '2'.repeat(32), load: 2, seq: 3, segment: 'photo', layout: { batch: 1 } };
const box = { x: -4.5, y: 12.3, width: 140, height: 42 };
const sent: LayoutCommandJson = layoutMessage(target, 7, 1, box, true);
const receipt: LayoutReceiptJson = layoutReceipt(sent);

describe('자유 배치 도구와 무대', () => {
	it('같은 그림의 상자 하나에 기하만 보내며 해제·취소도 같은 경로를 쓴다', () => {
		expect(readLayoutCommand(structuredClone(sent))).toEqual(sent);
		expect(readLayoutReceipt(receipt)).toEqual(receipt);
		for (const pick of [0, null]) {
			const clear = layoutMessage(target, 8, pick, null, false);
			expect(readLayoutCommand(clear)).toEqual(clear);
		}
	});
	it('늦은 판·영역을 벗어난 값·저장 속성의 주입과 기존 미리보기 답은 거른다', () => {
		for (const patch of [
			{ generation: '' }, { document: '0' }, { load: 4 }, { seq: -2 }, { serial: 0 }, { batch: 0 },
			{ segment: '' }, { pick: null }, { pick: 0.5 }, { pick: -1 }, { grid: 0 },
			{ rect: { ...box, x: NaN } }, { rect: { ...box, width: 0 } }, { rect: { ...box, height: Infinity } },
			{ rect: { ...box, rotation: 45 } }, { props: {} }, { type: 'preview' }
		]) expect(readLayoutCommand({ ...sent, ...patch })).toBeNull();
		for (const patch of [{ type: 'preview-drawn' }, { serial: NaN }, { batch: -1 }]) {
			expect(readLayoutReceipt({ ...receipt, ...patch })).toBeNull();
		}
	});
});
