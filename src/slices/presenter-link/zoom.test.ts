import { describe, expect, it } from 'vitest';
import { parseMessage, serializeMessage } from './link.wire.ts';
import { CommandMessage, InvalidMessage, StateMessage } from './message.model.ts';

// 확대의 규약. 영역은 덱 캔버스의 좌표이고, 상태에는 확대했을 때만 싣는다. 확대를 모르는 앞 문서는 새 칸을 무시하고 모르는 명령을 버린다.

const state = { restart: 'r1', rev: 4, at: 2, total: 9, time: 12.5, elapsedMs: 3000 };
const sender = { win: 'w1', seq: 5, restart: 'r1' };
const area = { x: 320, y: 180, w: 640, h: 360 };

describe('확대의 메시지', () => {
	it('확대한 영역을 그대로 전하고, 원래 크기면 싣지 않는다', () => {
		for (const wire of [{ t: 'state', state: { ...state, zoom: area } }, { t: 'state', state }]) {
			const message = parseMessage(wire);
			if (!(message instanceof StateMessage)) throw new Error('상태가 아니다');
			expect(serializeMessage(message)).toEqual(wire);
		}
	});

	it('고르는 중이라는 알림, 고른 자리와 영역을 실은 명령, 원래 크기로 되돌리는 명령을 그대로 전한다', () => {
		for (const cmd of [{ ...sender, kind: 'aim', at: 2 }, { ...sender, kind: 'zoom', at: 2, area }, { ...sender, kind: 'unzoom' }]) {
			const message = parseMessage({ t: 'cmd', cmd });
			if (!(message instanceof CommandMessage)) throw new Error('명령이 아니다');
			expect(serializeMessage(message)).toEqual({ t: 'cmd', cmd });
		}
	});

	it('확대의 차례를 상태와 세 명령에 실어 그대로 전하고, 차례가 아닌 것은 버린다', () => {
		const wires = (turn: number): [object, object, object, object] => [
			{ t: 'state', state: { ...state, zoomTurn: turn } }, { t: 'cmd', cmd: { ...sender, kind: 'aim', at: 2, turn } },
			{ t: 'cmd', cmd: { ...sender, kind: 'zoom', at: 2, area, turn } }, { t: 'cmd', cmd: { ...sender, kind: 'unzoom', turn } }
		];
		for (const wire of wires(3)) {
			const message = parseMessage(wire);
			if (!(message instanceof StateMessage || message instanceof CommandMessage)) throw new Error('읽지 못했다');
			expect(serializeMessage(message)).toEqual(wire);
		}
		for (const bad of [-1, 0.5]) for (const wire of wires(bad)) expect(parseMessage(wire)).toBeInstanceOf(InvalidMessage);
	});

	it.each([
		{ ...area, w: 0 }, { ...area, h: -1 }, { ...area, x: Number.NaN }, { x: 0, y: 0 }
	])('영역이 아닌 것 %o 은 버린다', (bad) => {
		expect(parseMessage({ t: 'cmd', cmd: { ...sender, kind: 'zoom', at: 2, area: bad } })).toBeInstanceOf(InvalidMessage);
		expect(parseMessage({ t: 'state', state: { ...state, zoom: bad } })).toBeInstanceOf(InvalidMessage);
	});

	it('자리가 없는 고르기 알림은 버린다', () => {
		expect(parseMessage({ t: 'cmd', cmd: { ...sender, kind: 'aim' } })).toBeInstanceOf(InvalidMessage);
	});

	it('이 판이 모르는 명령은 던지지 않고 버린다', () => {
		expect(parseMessage({ t: 'cmd', cmd: { ...sender, kind: 'later' } })).toBeInstanceOf(InvalidMessage);
	});
});
