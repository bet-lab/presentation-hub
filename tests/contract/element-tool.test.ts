// 편집기와 무대가 요소 도구의 명령과 답을 같은 꼴로 읽는지, 무대가 틀린 명령을 버리는지 본다.
import { describe, expect, it } from 'vitest';
import {
	elementMessage, isAbout, readElementState, type ElementActJson, type ElementStateJson as ReadState
} from '../../src/slices/deck-editing/element-tool.wire.ts';
import { elementReply, readElementCommand, type ElementAnswerJson, type ElementCommandJson, type ElementStateJson } from '../../src/slices/stage/element-tool.wire.ts';

// 무대가 보내는 답은 모두 편집기가 읽는 꼴이고, 편집기가 읽은 답에 무대가 모르는 값은 없다. 어긋나면 형 검사가 막는다.
type Frozen<T> = T extends object ? { readonly [K in keyof T]: Frozen<T[K]> } : T;
const asSent = (state: ReadState): ElementStateJson => state;
const asRead = (state: ElementStateJson): Frozen<ReadState> => state;

const stamp = {
	type: 'element-tool', generation: '1'.repeat(16), document: '2'.repeat(32), segment: 'photo', load: 2, seq: 3, batch: 1, serial: 7
} as const;
const accepted: ElementCommandJson[] = [
	{ ...stamp, act: 'look', place: null },
	{ ...stamp, act: 'look', place: { at: '/title' } },
	{ ...stamp, act: 'look', place: { at: '/points/1', text: '나' } },
	{ ...stamp, act: 'look', place: { at: '1/2/1', text: '글', tag: 'p', of: 3 } },
	{ ...stamp, act: 'look', place: { at: '1/2', text: '글', tag: 'p', of: 0 } },
	{ ...stamp, act: 'pick', x: -4.5, y: 12.25 },
	{ ...stamp, act: 'hover', x: 640, y: 0 },
	{ ...stamp, act: 'up' },
	{ ...stamp, act: 'next-text' },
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
		for (const place of [undefined, '/title', { at: '' }, { at: 3 }, { at: '/title', size: 40 }, { at: '1', tag: '' }, { at: '1', tag: 'p', of: -1 }, { at: '/a', text: '' }]) {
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

	const picture = { ...stamp, layout: { batch: stamp.batch } };
	const box = { x: 1.5, y: -2, w: 3, h: 4 };
	const letters = { family: null, size: 28, weight: 400, align: 'left' } as const;
	const answers: ElementAnswerJson[] = [
		{ act: 'hover', over: null }, { act: 'hover', over: box }, { act: 'try', box }, { act: 'try', box: null }, { act: 'up', picked: null, columns: null },
		{
			act: 'pick',
			picked: {
				place: { at: '1/2', tag: 'p', of: 1, text: '글' }, list: { at: '/points', shown: 0 }, own: 0, all: null, letterItems: [1, 0], name: '글', text: '', top: true, box, unit: 0.5,
				shift: { x: [1, 0], y: [0, 1] }, lines: { x: [0, 640], y: [] }, letters: { now: { ...letters, family: 'body', role: 'sans' }, without: letters, scene: letters },
				width: { now: 10, without: 20 }, aligns: false, warn: ['outside', 'overlap', 'pushes']
			},
			columns: { place: { at: '1/2', tag: 'div' }, own: null, box, split: 5, widths: [1, 2], base: [2, 1], pair: true, swapped: false }
		},
		{
			act: 'look',
			picked: {
				place: { at: '/image' }, list: null, own: null, all: null, name: '그림', text: '', top: false, box, unit: 1, shift: null, lines: { x: [], y: [] },
				letters: null, width: null, aligns: false, warn: []
			},
			columns: null
		}
	];
	it.each(answers)('편집기는 무대의 $act 답을 보낸 그대로 읽는다', (answer) => {
		const sent = asRead(elementReply({ ...stamp, act: 'up' }, answer));
		const read = readElementState(structuredClone(sent));
		expect(read).toEqual(sent);
		expect(read && asSent(read)).toEqual(sent);
		expect(read && isAbout(read, picture)).toBe(true);
	});

	it('무대는 편집기가 보낸 명령을 그대로 읽는다', () => {
		const acts: ElementActJson[] = [
			{ act: 'look', place: null }, { act: 'look', place: { at: '1/2', tag: 'p', of: 1, text: '글' } }, { act: 'pick', x: 1, y: 2.5 }, { act: 'up' }, { act: 'next-text' },
			{ act: 'hover', x: -1, y: 0 }, { act: 'try', adjust: null }, { act: 'try', adjust: [{ at: '/title', move: [1, 2] }] }
		];
		for (const act of acts) expect(readElementCommand(structuredClone(elementMessage(picture, 7, act)))).toEqual({ ...stamp, ...act });
	});

	it('편집기는 다른 그림의 답과 꼴이 어긋난 답을 쓰지 않는다', () => {
		const good = elementReply({ ...stamp, act: 'up' }, { act: 'hover', over: box });
		for (const patch of [{ document: '3'.repeat(32) }, { generation: '4'.repeat(16) }, { segment: 'other' }, { load: 1 }, { seq: 4 }, { batch: 2 }]) {
			const read = readElementState({ ...good, ...patch });
			expect(read && isAbout(read, picture), JSON.stringify(patch)).toBe(false);
		}
		for (const patch of [{ load: 4 }, { over: { ...box, x: NaN } }, { act: 'drop' }, { type: 'free-layout-drawn' }, { serial: 0 }]) {
			expect(readElementState({ ...good, ...patch }), JSON.stringify(patch)).toBeNull();
		}
	});
});
