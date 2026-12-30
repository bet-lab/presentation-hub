import { describe, expect, it, vi } from 'vitest';
import { applyEdit, type EditJson } from './edit.client.ts';
import type { EditorPart, EditorView } from './editor.client.ts';
import { beatNotes, changeProp, compatible, initialValue, itemAt, itemFor, itemName, mediaKind, numericInput, propAt, sameItem, sameSelection, shownNumber, submit, textField, themeOptions } from './inspector.client.ts';
import { readInspectorLibrary } from './inspector.wire.ts';
import type { JsonValue } from './format.wire.ts';
import type { FieldJson, SceneMetaJson } from './ports.ts';

const width = { kind: 'number', label: '폭', description: null, unit: null, min: Number.MIN_VALUE, max: 500, step: 0.5 } as const;
const common = { width, appear: { kind: 'beat', label: '등장', description: null } } as const;
const ref = 'media:' + '1'.repeat(64);
const box = {
	kind: 'variant', tag: 'kind', label: '상자', description: null,
	cases: {
		text: { ...common, 'a/b~c': { kind: 'text', label: '글', description: null } },
		image: { ...common, src: { kind: 'media', label: '그림', description: null, pixels: true } },
		video: { ...common, src: { kind: 'media', label: '영상', description: null, pixels: false } }
	}
} satisfies FieldJson;
const meta: SceneMetaJson = {
	id: 'scene', version: 1, name: '장면', kind: 'continuous', beats: [0.3, 0.5], beatDur: 200, variantOf: null,
	continuable: true, anchors: [], fields: { boxes: { kind: 'list', description: null, item: box } }
};

function fixture() {
	const segment = {
		id: 'a', scene: meta.id, sceneVersion: 1, seed: 0, part: 'pair',
		beats: [{ at: 0.3, dur: 150, auto: 0, notes: '한 번만' }, { at: 0.5 }],
		props: { boxes: [{ kind: 'text', width: 20, appear: 1, 'a/b~c': '내용' }] }
	};
	const view: EditorView = {
		deck: {
			v: 1, id: 'example', title: '한 묶음', theme: 'old', canvas: { w: 1280, h: 720 },
			segments: [segment, { ...segment, id: 'b', beats: [{ at: 1 }] }]
		},
		segment, chosen: [segment.id], generation: { id: 'v1', scenes: {}, player: '', themes: { default: { css: '', fonts: [] } }, sceneMetas: { scenes: [meta] } },
		asset: 'asset-2', library: 1, revision: 3, acts: 1, target: { segment: 'a', beat: 0 }, writable: true, peek: null, readOnly: false,
		previews: {}, preview: null, warnings: [], savedTag: null
	};
	const actions = {
		current: vi.fn(() => view), commit: vi.fn<(op: EditJson) => boolean>(() => true), preview: vi.fn(() => true),
		media: vi.fn(), freshId: vi.fn(), select: vi.fn(), choose: vi.fn(), cancel: vi.fn(), notify: vi.fn(),
		draft: vi.fn(() => () => undefined), lost: vi.fn(), saved: async () => true, presentCopy: vi.fn(), withCommit: (run: () => void) => run(), transfer: vi.fn(),
		stands: vi.fn(), takeBack: vi.fn(), forget: vi.fn(), unsent: vi.fn()
	};
	return { view, actions } satisfies EditorPart;
}

describe('속성 패널의 검사와 이력 경계', () => {
	it('슬래시와 물결표를 담은 칸의 글도 원본을 건드리지 않고 같은 묶음 전체에 한 동작으로 바꾼다', () => {
		const part = fixture();
		const path = ['boxes', 0, 'a/b~c'];
		const { deck, generation } = part.view;
		const before = structuredClone(deck);
		expect(changeProp(part, path, '미리', true)).toBe('');
		expect(part.actions.preview).toHaveBeenCalledTimes(1);
		expect(part.actions.commit).not.toHaveBeenCalled();
		expect(changeProp(part, path, '바뀐 글')).toBe('');
		expect(part.actions.commit).toHaveBeenCalledTimes(1);
		const result = applyEdit(deck, part.actions.commit.mock.calls[0][0], generation.sceneMetas);
		if (!result.ok) throw new Error(JSON.stringify(result.errors));
		expect(result.deck.segments.map((item) => propAt(item.props, path))).toEqual(['바뀐 글', '바뀐 글']);
		expect(deck).toStrictEqual(before);
		expect(propAt({}, ['toString'])).toBeUndefined();
	});

	it('목록에서 옮긴 항목을 칸의 자리와 함께 넘기고, 다른 칸은 list 를 적지 않는다', () => {
		const part = fixture();
		const first = propAt(part.view.segment?.props ?? {}, ['boxes', 0]) ?? null;
		expect(changeProp(part, ['boxes'], [first, first], false, { insert: 1 })).toBe('');
		expect(part.actions.commit).toHaveBeenLastCalledWith(expect.objectContaining({ list: { at: '/boxes', insert: 1 } }));
		expect(changeProp(part, ['boxes', 0, 'a/b~c'], '글')).toBe('');
		expect(part.actions.commit.mock.lastCall?.[0]).not.toHaveProperty('list');
		expect(changeProp(part, ['boxes'], [first, first], false, { remove: 0 })).toContain('/list');
	});

	it('다른 구간에 없는 등장 번호와 잘못된 폭은 미리보기와 저장 모두 거절하고 경로를 알린다', () => {
		const part = fixture();
		expect(changeProp(part, ['boxes', 0, 'appear'], 2)).toContain('/segments/1/props/boxes/0/appear');
		expect(changeProp(part, ['boxes', 0, 'width'], 0, true)).toContain('/segments/0/props/boxes/0/width');
		expect(changeProp(part, ['boxes', 4], null)).toBeTruthy();
		expect(part.actions.commit).not.toHaveBeenCalled();
		expect(part.actions.preview).not.toHaveBeenCalled();
	});

	it('최신 값에서 다른 칸을 보존하고 구간·세대·판·공간·쓰기 권한이 바뀌면 오래된 입력을 버린다', () => {
		const part = fixture();
		const { view, actions } = part;
		const current = structuredClone(view);
		if (!current.segment) throw new Error('구간 없음');
		current.segment.props.boxes = [{ kind: 'text', width: 40, appear: 1, 'a/b~c': '먼저 바뀐 글' }];
		actions.current.mockReturnValue(current);
		expect(changeProp(part, ['boxes', 0, 'width'], 80)).toBe('');
		expect(actions.commit).toHaveBeenCalledWith(expect.objectContaining({ props: { boxes: [expect.objectContaining({ 'a/b~c': '먼저 바뀐 글', width: 80 })] } }));
		for (const patch of [{ workspace: 'another' }, { revision: 4 }, { segment: null }, { writable: false }, { generation: { ...view.generation, id: 'v2' } }]) {
			actions.current.mockReturnValue({ ...view, ...patch });
			expect(sameSelection(view, actions.current())).toBe(false);
			expect(changeProp(part, ['boxes', 0, 'width'], 60)).toBeTruthy();
		}
		expect(actions.commit).toHaveBeenCalledTimes(1);
	});

	it('노트 하나를 지워도 시간과 자동 넘김, 다른 노트와 구간의 출처가 남는다', () => {
		const part = fixture();
		const op = beatNotes(part.view, 0, '');
		expect(op).toEqual({ kind: 'setBeats', id: 'a', beats: [{ at: 0.3, dur: 150, auto: 0 }, { at: 0.5 }] });
		expect(beatNotes(part.view, 2, '범위 밖')).toBeNull();
		expect(submit(part, { kind: 'setDeck', title: ' ' })).toContain('/title');
		expect(submit(part, { kind: 'setFrame', id: 'a', source: '출처', pageFrame: false })).toBe('');
		const result = applyEdit(part.view.deck, part.actions.commit.mock.calls[0][0], part.view.generation.sceneMetas);
		if (!result.ok) throw new Error(JSON.stringify(result.errors));
		expect(result.deck.segments.map(({ source, pageFrame }) => [source, pageFrame])).toEqual([['출처', false], ['출처', undefined]]);
	});

	it('켜기/끄기 칸의 새 항목과 갈래 전환의 첫 값은 꺼짐이고, 목록 항목 이름은 켜짐과 꺼짐이다', () => {
		const flag = { kind: 'boolean', label: '표시', description: null } as const;
		expect(initialValue(flag, [true])).toBe(false);
		const choice = { kind: 'variant', label: '상자', description: null, tag: 'kind', cases: { a: {}, b: { flag } } } as const;
		expect(initialValue(choice, [], 'b', { kind: 'a' })).toEqual({ kind: 'b', flag: false });
		expect(initialValue(choice, [], 'b', { kind: 'b', flag: true })).toEqual({ kind: 'b', flag: true });
		expect([itemName(true, flag), itemName(false, flag)]).toEqual(['켜짐', '꺼짐']);
	});

	it('숫자 입력 도중인 값, 유효한 소수와 거절할 폭을 구분한다', () => {
		for (const raw of ['', '-', '+.', '1e-']) expect(numericInput(raw, width)).toBeNull();
		for (const raw of ['0', '-1', '501', '1e500', '0xff', '18px']) expect(numericInput(raw, width)).toBeTypeOf('string');
		expect(numericInput('1.25', width)).toBe(1.25);
	});

	it('무대에서 끌어 생긴 긴 소수는 px 칸에서만 둘째 자리까지 보인다', () => {
		const px = { ...width, unit: 'px' };
		expect([464.1379310344828, 464, 0.004, -12.5].map((value) => shownNumber(value, px))).toEqual(['464.14', '464', '0', '-12.5']);
		expect(shownNumber(0.125, width)).toBe('0.125');
	});

	it('목록의 길이나 차례가 바뀌면 번호가 같아도 밀려온 항목일 수 있는 자리를 구별한다', () => {
		const same = (before: string, after: string, index: number) => sameItem([...before], [...after], index);
		// 그 항목의 내용이나 다른 항목만 바뀌었거나 뒤에서만 늘고 줄었다.
		for (const [before, after, index] of [['abc', 'abc', 1], ['abc', 'xbc', 0], ['aab', 'bab', 0], ['abc', 'acb', 0], ['abc', 'abcd', 1], ['abc', 'ab', 0], ['abc', 'abxc', 1]] as const) {
			expect(same(before, after, index), before + ' → ' + after).toBe(true);
		}
		// 차례가 바뀌었거나, 그 항목이나 앞 항목이 지워졌거나, 앞에 끼어들었다. 같은 값이 이어지면 어느 쪽인지 알 수 없다.
		for (const [before, after, index] of [['abc', 'bac', 0], ['abc', 'cab', 2], ['abc', 'bc', 0], ['abc', 'bc', 1], ['abc', 'xabc', 0], ['aac', 'ac', 0], ['ab', '', 0]] as const) {
			expect(same(before, after, index), before + ' → ' + after).toBe(false);
		}
	});

	it('무대에서 고른 글이 목록의 몇째 항목에 든 것인지 찾고, 그 목록 밖의 글이면 답하지 않는다', () => {
		expect(itemAt('/items/2/name', ['items'])).toBe(2);
		expect(itemAt('/points/0', ['points'])).toBe(0);
		expect(itemAt('/groups/1/rows/12/name', ['groups', 1, 'rows'])).toBe(12);
		expect(itemAt('/a~1b/3', ['a/b'])).toBe(3);
		expect(itemAt('/groups/0/rows/1', ['groups', 1, 'rows'])).toBeUndefined();
		for (const at of [undefined, '/title', '/items', '/itemsets/1', '/items/name', '1/2/3']) {
			expect(itemAt(at, ['items'])).toBeUndefined();
		}
	});

	it('갈래를 바꾸면 공통 좌표와 등장만 남고 다른 종류의 매체를 섞지 않는다', () => {
		const video = { width: 50, appear: 1, kind: 'video', src: 'media:' + '2'.repeat(64) };
		const picture = { kind: 'image', width: 10, appear: 3, src: ref };
		expect(initialValue(box, [picture], 'image', video)).toEqual({ ...picture, width: 50, appear: 1 });
		expect(initialValue(box, [], 'text', video)).toEqual({ kind: 'text', width: 50, appear: 1, 'a/b~c': '' });
	});
});

describe('같은 작업 공간에서 읽은 애셋과 테마', () => {
	const source = { id: 'site-a', title: '원본' };
	const asset = { kind: 'asset', from: source.id, title: '공통', rights: { note: '표시' } };
	const listing = readInspectorLibrary({
		items: [source, ...['image', 'video', 'svg', 'palette', 'font'].map((kind, i) => ({
			...asset, id: 'asset-' + i, detail: { kind, value: ref }
		})), { ...asset, id: 'asset-x', detail: { kind: 'image', value: 'https://example.com' } }],
		themes: [
			{ id: 'new', name: '새것', status: 'candidate' }, { id: 'old', name: '옛것', status: 'retired' },
			{ id: 'default', name: '기본', status: 'adopted' }, { id: 'not-built', name: '다음', status: 'adopted' }
		]
	});
	it('주소의 id로 같은 공간의 실제 항목만 먼저 보여 주며, 종류가 다른 매체를 거절한다', () => {
		const assets = compatible(listing.assets, mediaKind('그림', 'src'), 'asset-2');
		expect(assets.map((item) => item.id)).toEqual(['asset-2', 'asset-0']);
		expect(assets[0]).toMatchObject({ source: '원본', rights: { note: '표시' } });
		expect(compatible(listing.assets, mediaKind('영상', 'src'), 'asset-0').map((item) => item.id)).toEqual(['asset-1']);
		expect(compatible(listing.assets, 'either')).toHaveLength(3);
	});
	it('고른 글의 자리로 그 글을 고치는 칸을 찾는다. 여러 줄 글의 한 줄은 그 글의 칸이고, 어느 칸인지 모르거나 칸이 없으면 찾지 않는다', () => {
		const { view } = fixture();
		const text = (value: string) => ({ kind: 'text', width: 20, appear: 1, 'a/b~c': value });
		const at = (items: JsonValue[], place: { at: string; text?: string }, version = 1) =>
			textField({ ...view, segment: view.segment && { ...view.segment, sceneVersion: version, props: { boxes: items } } }, place);
		const boxes = [text('첫 줄\n둘째 줄'), text('같은 글'), text('같은 글'), { kind: 'image', width: 20, appear: 1, src: ref }];
		expect(at(boxes, { at: '/boxes/0/a~1b~0c' })).toBe('/boxes/0/a~1b~0c');
		expect(at(boxes, { at: '/boxes/0/width' })).toBe('/boxes/0/width');
		expect(at(boxes, { at: '1/3', text: '둘째 줄' })).toBe('/boxes/0/a~1b~0c');
		expect(at(boxes, { at: '/boxes/0', text: '첫 줄' })).toBe('/boxes/0/a~1b~0c');
		expect(at(boxes, { at: '1/3', text: '같은 글' })).toBeNull();
		expect(at(boxes, { at: '1/3', text: '장면이 적은 글' })).toBeNull();
		expect(at(boxes, { at: '1/3' })).toBeNull();
		expect(at(boxes, { at: '/boxes/3/src' })).toBeNull();
		expect(at(boxes, { at: '/boxes/9/width' })).toBeNull();
		expect(at(boxes, { at: '/boxes/0/width' }, 2)).toBeNull();
	});
	it('애셋을 고르고 들어오면 그 종류를 받는 첫 항목을 연다. 받을 항목이 없으면 고르지 않는다', () => {
		const items: JsonValue[] = [{ kind: 'text' }, { kind: 'image', src: ref }, { kind: 'video', src: ref }];
		const [image, video] = listing.assets;
		expect(itemFor(box, items, image)).toBe(1);
		expect(itemFor(box, items, video)).toBe(2);
		expect(itemFor(box, items.slice(0, 2), video)).toBeUndefined();
		expect(itemFor(box.cases.image.src, [ref], image)).toBeUndefined();
	});
	it('채택을 먼저, 후보를 표시해 주고 현재 덱의 은퇴 테마는 그대로 둔다', () => {
		const { view } = fixture();
		const theme = { css: 'theme.css', fonts: [] };
		expect(themeOptions(listing, { ...view.generation, themes: { default: theme, old: theme, new: theme } }))
			.toEqual([{ value: 'default', label: '기본' }, { value: 'new', label: '새것 · 후보' }]);
		expect(view.deck.theme).toBe('old');
	});
});
