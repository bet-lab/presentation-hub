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

it('펜의 시작과 끝, 모아 보낸 점의 순서, 지우기를 그대로 전한다', () => {
	const points = Array.from({ length: 180 }, (_, i) => ({ x: i, y: 40 + Math.sin(i) }));
	for (const data of [{ kind: 'start', points: points.slice(0, 1) }, { kind: 'add', points }, { kind: 'end' }, { kind: 'undo' }, { kind: 'clear' }]) {
		const wire = { ...trace, data };
		const message = parseMessage(wire);
		if (message instanceof InvalidMessage) throw new Error('필기를 읽지 못했다');
		expect(serializeMessage(message)).toEqual(wire);
	}
	for (const bad of [[], [{ x: -5, y: 0 }], [{ x: 12, y: Infinity }]]) {
		expect(parseMessage({ ...trace, data: { kind: 'add', points: bad } })).toBeInstanceOf(InvalidMessage);
	}
});
