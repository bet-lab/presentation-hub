import { expect, it } from 'vitest';
import { parseMessage, serializeMessage } from './link.wire.ts';
import { InvalidMessage } from './message.model.ts';

const trace = { t: 'trace', win: 'desk', restart: 'stage', turn: 4, data: { kind: 'laser', point: { x: 320, y: 180 } } };

it('레이저의 자리와 떠남은 넘김의 일련번호 없이 양쪽으로 오간다', () => {
	for (const wire of [trace, { ...trace, data: { kind: 'laser', point: null } }, { ...trace, win: null }]) {
		const message = parseMessage(wire);
		if (message instanceof InvalidMessage) throw new Error('포인터를 읽지 못했다');
		expect(serializeMessage(message)).toEqual(wire);
	}
});

it('차례가 없거나 점이 잘못된 포인터를 버린다', () => {
	for (const turn of [undefined, -1, 3.5]) expect(parseMessage({ ...trace, turn })).toBeInstanceOf(InvalidMessage);
	for (const x of [-1, Infinity, NaN]) {
		expect(parseMessage({ ...trace, data: { kind: 'laser', point: { x, y: 1 } } })).toBeInstanceOf(InvalidMessage);
	}
});
