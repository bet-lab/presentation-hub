// 무대의 요소 도구가 받을 명령과 거절할 명령. 편집기가 보내는 쪽의 꼴은 편집 화면이 생기면 여기서 견준다.
import { describe, expect, it } from 'vitest';
import { elementReply, readElementCommand, type ElementCommandJson } from '../../src/slices/stage/element-tool.wire.ts';

const stamp = {
	type: 'element-tool', generation: '1'.repeat(16), document: '2'.repeat(32), segment: 'photo', load: 2, seq: 3, batch: 1, serial: 7
} as const;
const accepted: ElementCommandJson[] = [
	{ ...stamp, act: 'look', place: null },
	{ ...stamp, act: 'look', place: { at: '/title' } },
	{ ...stamp, act: 'look', place: { at: '/points/1', text: '나' } },
	{ ...stamp, act: 'look', place: { at: '1/2/1', text: '글', tag: 'p', of: 3 } },
	{ ...stamp, act: 'pick', x: -4.5, y: 12.25 },
	{ ...stamp, act: 'hover', x: 640, y: 0 },
	{ ...stamp, act: 'up' },
	{ ...stamp, act: 'try', adjust: null },
	{ ...stamp, act: 'try', adjust: [{ at: '/title', size: 64 }] }
];

describe('무대의 요소 도구', () => {
	it.each(accepted)('$act 명령을 받은 그대로 읽는다', (command) => {
		expect(readElementCommand(structuredClone(command))).toEqual(command);
	});

	it('표식이 틀렸거나 명령의 꼴이 어긋난 것은 버린다', () => {
		const pick = { ...stamp, act: 'pick', x: 1, y: 2 };
		for (const patch of [
			{ generation: '' }, { document: '0' }, { load: 4 }, { load: 0 }, { seq: -2 }, { serial: 0 }, { serial: 1.5 }, { batch: 0 }, { segment: '' },
			{ x: NaN }, { y: Infinity }, { x: '1' }, { act: 'drop' }, { act: 'up' }, { act: undefined }, { place: null }, { type: 'free-layout-tool' }
		]) expect(readElementCommand({ ...pick, ...patch }), JSON.stringify(patch)).toBeNull();
		for (const place of [undefined, '/title', { at: '' }, { at: 3 }, { at: '/title', size: 40 }, { at: '1', tag: '' }, { at: '1', tag: 'p', of: 0 }, { at: '/a', text: '' }]) {
			expect(readElementCommand({ ...stamp, act: 'look', place }), JSON.stringify(place)).toBeNull();
		}
		for (const adjust of [undefined, {}, '[]', 3]) expect(readElementCommand({ ...stamp, act: 'try', adjust })).toBeNull();
		for (const data of [null, 'element-tool', [], {}]) expect(readElementCommand(data)).toBeNull();
	});

	it('답은 명령의 표식을 그대로 싣고 명령의 내용은 싣지 않는다', () => {
		const command: ElementCommandJson = { ...stamp, act: 'hover', x: 3, y: 4 };
		const box = { x: 1, y: 2, w: 3, h: 4 };
		expect(elementReply(command, { act: 'hover', over: box })).toEqual({ ...stamp, type: 'element-state', act: 'hover', over: box });
	});
});
