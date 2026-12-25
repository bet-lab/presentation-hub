import { describe, expect, it } from 'vitest';
import { parseMessage, serializeMessage } from './link.wire.ts';
import { CommandMessage, CoveredBlack, CoveredWhite, InvalidMessage, StateMessage } from './message.model.ts';

// 화면 가리기의 규약. 가린 색은 상태에 있을 때만 싣고, 가리는 명령은 색마다 하나다.

const state = { restart: 'r1', rev: 4, at: 2, total: 9, time: 12.5, elapsedMs: 3000 };
const sender = { win: 'w1', seq: 5, restart: 'r1' };

describe('화면 가리기의 메시지', () => {
	it.each([['black', CoveredBlack], ['white', CoveredWhite]])('가린 색 %s 를 그대로 전한다', (cover, covered) => {
		const wire = { t: 'state', state: { ...state, cover } };
		const message = parseMessage(wire);
		if (!(message instanceof StateMessage)) throw new Error('상태가 아니다');
		expect(message.state.cover).toBeInstanceOf(covered);
		expect(serializeMessage(message)).toEqual(wire);
	});

	it('가리지 않았으면 싣지 않고, 모르는 색의 상태는 버린다', () => {
		const message = parseMessage({ t: 'state', state });
		if (!(message instanceof StateMessage)) throw new Error('상태가 아니다');
		expect(message.state.cover).toBeNull();
		expect(serializeMessage(message)).toEqual({ t: 'state', state });
		expect(parseMessage({ t: 'state', state: { ...state, cover: 'red' } })).toBeInstanceOf(InvalidMessage);
	});

	it.each(['coverBlack', 'coverWhite'])('명령 %s 를 그대로 전한다', (kind) => {
		const wire = { t: 'cmd', cmd: { ...sender, kind } };
		const message = parseMessage(wire);
		if (!(message instanceof CommandMessage)) throw new Error('명령이 아니다');
		expect(serializeMessage(message)).toEqual(wire);
	});
});
