import { describe, expect, it } from 'vitest';
import { InvalidMessage, StateMessage } from './message.model.ts';
import { parseMessage, serializeMessage } from './link.wire.ts';

const state = { restart: 'r1', rev: 4, at: 3, total: 9, time: 12.5, elapsedMs: 65_000 };

describe('청중 화면에 나오지 않은 자리', () => {
	it('불러오는 중인지, 못 불러왔는지와 다음에 갈 자리가 상태와 함께 오간다', () => {
		for (const unseen of [
			{ at: 4, failed: false, next: null, blank: false },
			{ at: 4, failed: true, next: 4, blank: true }
		]) {
			const message = { t: 'state', state: { ...state, unseen } };
			const read = parseMessage(message);
			if (!(read instanceof StateMessage)) throw new Error('상태를 읽지 못했다');
			expect(serializeMessage(read)).toEqual(message);
		}
	});

	it('자리가 정지 자리 번호가 아니면 상태를 버린다', () => {
		for (const wrong of [{ at: -1, next: null }, { at: 4, next: 1.5 }]) {
			const unseen = { failed: true, blank: false, ...wrong };
			expect(parseMessage({ t: 'state', state: { ...state, unseen } })).toBeInstanceOf(InvalidMessage);
		}
	});
});

it('읽지 못한 매체가 있을 때만 상태에 표시한다', () => {
	const message = { t: 'state', state: { ...state, mediaUnread: true } };
	const read = parseMessage(message);
	if (!(read instanceof StateMessage)) throw new Error('상태를 읽지 못했다');
	expect(serializeMessage(read)).toEqual(message);
	expect(parseMessage({ t: 'state', state: { ...state, mediaUnread: 'yes' } })).toBeInstanceOf(InvalidMessage);
});
