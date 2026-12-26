import { describe, expect, it } from 'vitest';
import { InvalidMessage, StateMessage } from './message.model.ts';
import { parseMessage, serializeMessage } from './link.wire.ts';
import { ClockWaiting } from './session.values.ts';

const state = { restart: 'r1', rev: 4, at: 0, total: 9, time: 12.5, elapsedMs: 0 };

describe('아직 재지 않은 발표 시계', () => {
	it('재지 않는다는 표시가 상태와 함께 오가고, 표시가 없으면 잰 시간이다', () => {
		const waiting = { t: 'state', state: { ...state, clockWaiting: true } };
		const read = parseMessage(waiting);
		if (!(read instanceof StateMessage)) throw new Error('상태를 읽지 못했다');
		expect(read.state.elapsed).toBeInstanceOf(ClockWaiting);
		expect(serializeMessage(read)).toEqual(waiting);
		const running = parseMessage({ t: 'state', state });
		if (!(running instanceof StateMessage)) throw new Error('상태를 읽지 못했다');
		expect(running.state.elapsed).toMatchObject({ value: 0 });
	});

	it('표시의 값이 true 가 아니면 상태를 버린다', () => {
		expect(parseMessage({ t: 'state', state: { ...state, clockWaiting: 'yes' } })).toBeInstanceOf(InvalidMessage);
	});
});
