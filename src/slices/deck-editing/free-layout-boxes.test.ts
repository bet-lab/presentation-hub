/** 자유 배치의 상자를 복제하고, 단축키로 담아 다른 구간과 다른 탭에 붙인다. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { heldBoxes } from './box-choice.client.ts';
import { mergeDecks } from './deck-merge.client.ts';
import { contentName } from './picture-look.client.ts';
import { editSegments, passSegments } from './segment-command.client.ts';
import { bindEditorKeys } from './editor-keys.client.ts';
import { createEditorSession } from './editor-session.client.ts';
import { formatDeck, type DeckJson, type JsonObject, type SegmentJson } from './format.wire.ts';
import { duplicateBoxes, pasteBoxes, readBoxes, removeBoxes } from './free-layout-boxes.client.ts';
import { corners, isBox } from './free-layout.client.ts';
import { changeProp } from './inspector.client.ts';
import type { FieldJson } from './ports.ts';
import { lookOwner, switchTake } from './take-view.client.ts';

const words = (label: string) => ({ kind: 'text' as const, label, description: null });
const amount = (label: string) => ({ kind: 'number' as const, label, description: null, unit: null, min: null, max: null, step: null });
const frame = {
	...Object.fromEntries(['x', 'y', 'width', 'height', 'rotation', 'group'].map((name) => [name, amount(name)])),
	appear: { kind: 'beat' as const, label: '등장', description: null }
};
const boxes: FieldJson = {
	kind: 'list', description: null, item: { kind: 'variant', label: '상자', description: null, tag: 'kind', cases: {
		text: { ...frame, text: words('글') }, image: { ...frame, src: { kind: 'media', label: '그림', description: null, pixels: false }, alt: words('설명') }
	} }
};
const scene = (id: string, fields: Record<string, FieldJson>) => ({
	id, version: id === 'words' ? 1 : 3, name: id, kind: 'slide' as const, fields, anchors: [], beats: [], beatDur: 500, continuable: false, variantOf: null
});
/** 장면 코드가 바뀌기 전의 자유 배치 */
const past = 'free-layout@' + 'a'.repeat(40);
const generation = {
	id: '1'.repeat(16), player: '', scenes: { 'free-layout': { js: '', css: [] }, [past]: { js: '', css: [] } }, themes: {},
	sceneMetas: { scenes: [scene('free-layout', { boxes }), scene(past, { boxes }), scene('words', { title: words('제목') })] }
};
const old = 'media:' + 'a'.repeat(64);
const text = (more: JsonObject = {}) => ({ kind: 'text', x: 100, y: 200, width: 400, height: 80, rotation: 0, group: 0, appear: 0, text: '글', ...more });
const image: JsonObject = { kind: 'image', x: 100, y: 200, width: 400, height: 80, rotation: 0, group: 0, appear: 0, src: old, alt: '' };
const free = (id: string, list: JsonObject[], more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'free-layout', sceneVersion: 3, seed: 1, props: { boxes: JSON.parse(JSON.stringify(list)) }, beats: [], ...more });
const deckOf = (segments: SegmentJson[], more: Partial<DeckJson> = {}): DeckJson =>
	({ id: 'one', v: 1, title: '하나', theme: 'default', canvas: { w: 1280, h: 720 }, segments, ...more });

const stops: (() => void)[] = [];
afterEach(() => {
	for (const stop of stops.splice(0)) stop();
	document.body.replaceChildren();
});

async function open(deck: DeckJson, missing: string[] = []) {
	const notify = vi.fn(), tell = vi.fn(), clipped = vi.fn();
	const session = createEditorSession({
		id: deck.id, workspace: undefined, position: null, previews: {}, library: 0, notify, tell, generation, publish() {}, focus() {}, onposition() {},
		request: async (url, init = {}) => init.method === 'POST' ? new Response(null, { status: 204, headers: { 'x-deck-media': '3'.repeat(32) } }) :
			String(url).includes('/media?') ? Response.json({ missing }) :
				new Response(formatDeck(deck), { headers: { etag: '"' + 'b'.repeat(64) + '"', 'x-deck-writable': '1' } })
	});
	const { actions } = session;
	await session.saving.refresh();
	const root = document.body.appendChild(document.createElement('div'));
	const cover = root.appendChild(document.createElement('button'));
	cover.dataset.slot = 'covered-frame-cover';
	const state: { picked: number[]; busy: string; parked: boolean } = { picked: [], busy: '', parked: false };
	stops.push(session.dispose, bindEditorKeys(root, session, vi.fn(), undefined, undefined, clipped, undefined, undefined, undefined, {
		boxes: () => state.picked, busy: () => state.busy, parked: () => state.parked, chooseBoxes: (indexes) => { state.picked = indexes; }
	}));
	const segment = (id: string) => {
		const row = session.now().segments.find((row) => row.id === id);
		if (!row) throw new Error('구간이 없다');
		return row;
	};
	const list = (id: string) => {
		const value = segment(id).props.boxes;
		return Array.isArray(value) ? value.filter(isBox) : [];
	};
	const fire = (type: 'copy' | 'cut' | 'paste', held = '') => {
		const event = new Event(type, { bubbles: true, cancelable: true });
		Object.defineProperty(event, 'clipboardData', { value: { files: [], setData: (_: string, value: string) => { held = value; }, getData: () => held } });
		cover.dispatchEvent(event);
		return held;
	};
	return {
		session, actions, notify, tell, clipped, state, segment, list, fire, cover,
		part: () => ({ view: actions.current(), actions }),
		go: (id: string, ...picked: number[]) => { actions.select({ segment: id, beat: 0 }); state.picked = picked; },
		erase: () => cover.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backspace', key: 'Backspace', bubbles: true, cancelable: true })),
		press: () => cover.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', key: 'ㅇ', metaKey: true, bubbles: true, cancelable: true }))
	};
}

describe('상자 도구가 내려가 있는 동안의 키', () => {
	it.each([[[0], '고른 상자가 있을 때'], [[], '고른 상자를 놓았을 때']])('자르기, 복제, 지우기는 상자도 구간도 고치지 않고 까닭을 알린다 %j %s', async (picked) => {
		const deck = deckOf([free('a', [text(), text({ y: 500 })]), free('b', [text()])]);
		const h = await open(deck);
		h.go('a', ...picked);
		Object.assign(h.state, { busy: '서식 복사를 끝낸 뒤', parked: true });
		for (const [act, words] of [[() => h.fire('cut'), '잘라내세요'], [h.press, '복제하세요'], [h.erase, '삭제하세요']] as const) {
			h.notify.mockClear();
			act();
			expect(h.notify).toHaveBeenCalledExactlyOnceWith(`서식 복사를 끝낸 뒤 상자를 ${words}.`);
		}
		expect(h.session.now()).toEqual(JSON.parse(formatDeck(deck)));
	});
});

describe('고른 상자와 지금 목록', () => {
	const [a, b, c] = [text({ text: 'A' }), text({ x: 300, text: 'B' }), text({ x: 600, text: 'C' })];
	const slide = free('a', [a, b, c]);
	const held = { segment: 'a', owner: lookOwner(slide), indexes: [1, 0], items: [a, b, c], outside: 0 };
	it.each<[string, JsonObject[], number, number[]]>([
		['그대로', [a, b, c], 0, [1, 0]],
		['이 탭에서 고침', [{ ...a, x: 1 }, b, c], 0, [1, 0]],
		['이 탭에서 하나를 지움', [a, c], 0, [0]],
		['바깥에서 차례를 바꿈', [c, b, a], 1, [1]],
		['바깥에서 차례를 바꾸고 고침', [c, { ...b, y: 1 }, a], 1, []],
		['바깥에서 다른 상자만 고침', [a, b, { ...c, y: 1 }], 1, [1, 0]],
		['바깥에서 모두 지움', [], 1, []]
	])('%s', (_, list, outside, left) => {
		expect(heldBoxes(held, free('a', list), outside)).toEqual(left);
	});
	it('다른 구간이나 다른 버전의 것이면 하나도 남기지 않는다', () => {
		expect(heldBoxes(held, free('b', [a, b, c]), 0)).toEqual([]);
		expect(heldBoxes({ ...held, owner: 'other' }, slide, 0)).toEqual([]);
		expect(heldBoxes(null, slide, 0)).toEqual([]);
	});
});

describe('상자 복제', () => {
	it('바로 위 차례에 비켜 놓고, 회전과 등장, 덧씌운 값을 함께 옮긴다. 되돌리기 한 번으로 돌아온다', async () => {
		const own = { at: '/boxes/0/text', size: 40 }, above = { at: '/boxes/1/text', size: 20 };
		const deck = deckOf([free('a', [text({ rotation: 30, appear: 1 }), text({ y: 500, text: '위' })], {
			beats: [{ at: 1 }], adjust: [own, above], marks: [{ at: '/boxes/0/text', text: '글', bold: true }], links: [{ at: '/boxes/0/text', to: { segment: 'a' } }]
		})]);
		const { list, segment, press, state, go, session } = await open(deck);
		go('a', 0);
		press();
		expect(state.picked).toEqual([1]);
		expect(list('a')).toEqual([text({ rotation: 30, appear: 1 }), text({ x: 124, y: 224, rotation: 30, appear: 1 }), text({ y: 500, text: '위' })]);
		expect(segment('a').adjust).toEqual(expect.arrayContaining([own, { ...own, at: '/boxes/1/text' }, { ...above, at: '/boxes/2/text' }]));
		expect(segment('a').adjust).toHaveLength(3);
		expect(segment('a').marks?.map(({ at }) => at)).toEqual(['/boxes/0/text', '/boxes/1/text']);
		expect(segment('a').links?.map(({ at }) => at)).toEqual(['/boxes/0/text', '/boxes/1/text']);
		expect(session.step('undo')).toBe(true);
		expect(session.now()).toEqual(JSON.parse(formatDeck(deck)));
	});
	it('가장자리에 붙거나 회전한 상자도 화면 밖으로 밀려나지 않고, 거듭 복제해도 같은 자리에 겹치지 않는다', async () => {
		const edge = text({ x: 880, y: 640 }), turned = text({ x: 1040, y: 320, rotation: 90 }), out = text({ x: -60, y: 100, width: 200 });
		const { list, go, press } = await open(deckOf([free('a', [edge]), free('b', [turned]), free('c', [out]), free('d', [text({ x: 0, y: 0, width: 1280, height: 720 })])]));
		for (const id of ['a', 'b', 'c']) {
			go(id, 0);
			for (let i = 0; i < 40; i++) press();
			expect(new Set(list(id).map(({ x, y }) => x + ',' + y)).size).toBe(41);
			for (const box of list(id)) for (const { x, y } of Object.values(corners(box))) {
				expect(x).toBeGreaterThanOrEqual(id === 'c' ? -60 : -1e-6);
				expect(x).toBeLessThanOrEqual(1280 + 1e-6);
				expect(y).toBeGreaterThanOrEqual(-1e-6);
				expect(y).toBeLessThanOrEqual(720 + 1e-6);
			}
		}
		go('d', 0);
		press();
		expect(list('d').map(({ x, y }) => [x, y])).toEqual([[0, 0], [0, 0]]);
	});
	it.each([
		['가로세로 1px', { width: 1279, height: 719 }, 4], ['가로세로 20px', { width: 1260, height: 700 }, 120],
		['가로 3.5px', { width: 1276.5, height: 720 }, 4], ['1px 미만', { width: 1279.5, height: 719.5 }, 1]
	])('여유가 %s뿐이면 빈 자리가 없을 때까지 정수 자리로 비킨다', async (_, size, count) => {
		const { list, go, press } = await open(deckOf([free('a', [text({ x: 0, y: 0, ...size })])]));
		go('a', 0);
		for (let i = 1; i < count; i++) press();
		expect(new Set(list('a').map(({ x, y }) => x + ',' + y)).size).toBe(count);
		if (count < 100) {
			press();
			expect(list('a')[1]).toMatchObject(count === 1 ? { x: 0, y: 0 } : {});
			expect(new Set(list('a').map(({ x, y }) => x + ',' + y)).size).toBe(count);
		}
		for (const { x, y } of list('a')) {
			expect([x, y].every(Number.isInteger)).toBe(true);
			expect(x >= 0 && x + size.width <= 1280 && y >= 0 && y + size.height <= 720).toBe(true);
		}
	});
	it('화면에 24px보다 작은 여유만 남아도 남은 만큼 비키고, 거듭 복제해도 똑같은 자리에 놓지 않는다', async () => {
		const { list, go, press } = await open(deckOf([free('a', [text({ x: 0, y: 0, width: 1260, height: 700 })]), free('b', [text({ x: 10, y: 0, width: 1260, height: 720 })])]));
		go('a', 0);
		press();
		expect(list('a').map(({ x, y }) => [x, y])).toEqual([[0, 0], [20, 20]]);
		for (let i = 0; i < 4; i++) press();
		expect(new Set(list('a').map(({ x, y }) => x + ',' + y)).size).toBe(6);
		expect(list('a').every(({ x, y }) => x >= 0 && x <= 20 && y >= 0 && y <= 20)).toBe(true);
		go('b', 0);
		press();
		expect(list('b').map(({ x, y }) => [x, y])).toEqual([[10, 0], [20, 0]]);
	});
	it('여러 상자를 받으면 서로의 자리를 지킨 채 맨 위에 고른 것 다음에 차례대로 놓는다', async () => {
		const { part, list, go } = await open(deckOf([free('a', [text(), text({ x: 300, text: '사이' }), text({ x: 600, y: 300 }), text({ y: 600 })])]));
		go('a');
		expect(duplicateBoxes(part(), [2, 0])).toEqual([3, 4]);
		expect(list('a').slice(3, 5)).toMatchObject([{ x: 124, y: 224 }, { x: 624, y: 324 }]);
		expect(duplicateBoxes(part(), [9])).toBe('복제할 상자를 다시 고르세요.');
	});
});

describe('상자 담기와 붙이기', () => {
	it('여럿을 고르면 ⌘D, ⌘C, ⌘X가 고른 것 모두에 걸리고, 남은 상자의 덧씌운 값은 제 상자를 따라간다', async () => {
		const row = [text({ text: '하나' }), text({ x: 300, text: '둘' }), text({ x: 500, text: '셋' }), text({ x: 700, text: '넷' })];
		const deck = deckOf([free('a', row, { adjust: [{ at: '/boxes/0/text', size: 40 }, { at: '/boxes/1/text', size: 20 }, { at: '/boxes/3/text', size: 30 }] }), free('b', [])]);
		const { list, segment, press, fire, go, state, session } = await open(deck);
		// 나중에 고른 것이 앞에 있어도 무대에서 앞뒤로 놓인 차례를 지킨다
		go('a', 2, 0);
		press();
		expect(list('a').map(({ text }) => text)).toEqual(['하나', '둘', '셋', '하나', '셋', '넷']);
		expect(state.picked).toEqual([3, 4]);
		expect(session.step('undo')).toBe(true);
		go('a', 2, 0);
		const held = fire('copy');
		expect(list('a')).toHaveLength(4);
		fire('cut');
		expect(list('a')).toEqual([row[1], row[3]]);
		expect(segment('a').adjust).toEqual([{ at: '/boxes/0/text', size: 20 }, { at: '/boxes/1/text', size: 30 }]);
		expect(state.picked).toEqual([]);
		go('b');
		fire('paste', held);
		await vi.waitFor(() => expect(list('b')).toEqual([row[0], row[2]]));
		expect(state.picked).toEqual([0, 1]);
		expect(session.step('undo')).toBe(true);
		expect(session.step('undo')).toBe(true);
		expect(session.now()).toEqual(JSON.parse(formatDeck(deck)));
	});
	it('다른 자유 배치 구간의 같은 자리에 맨 위로 붙이고, 같은 구간이면 비켜 놓는다', async () => {
		const { fire, go, list, segment, state, session, clipped } = await open(deckOf([
			free('a', [text({ appear: 2 }), image], { beats: [{ at: 0.5 }, { at: 1 }], adjust: [{ at: '/boxes/0/text', size: 40 }] }), free('b', [text({ text: '밑' })])
		]));
		go('a', 0);
		const held = fire('copy');
		expect(clipped).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ all: null, message: expect.stringContaining('상자를 복사했습니다.') }));
		fire('paste', held);
		await vi.waitFor(() => expect(list('a')).toHaveLength(3));
		expect(list('a')[2]).toMatchObject({ x: 124, y: 224, appear: 2 });
		expect(state.picked).toEqual([2]);
		go('b');
		fire('paste', held);
		await vi.waitFor(() => expect(list('b')).toHaveLength(2));
		// 이 구간에는 멈춤점이 없어 처음부터 보인다. 밑의 상자와 자리가 같아 비켜 놓는다.
		expect(list('b')[1]).toMatchObject({ x: 124, y: 224, appear: 0 });
		expect(segment('b').adjust).toEqual([{ at: '/boxes/1/text', size: 40 }]);
		expect(session.step('undo')).toBe(true);
		expect(list('b')).toHaveLength(1);
		expect(segment('b').adjust).toBeUndefined();
	});
	it('잘라낸 상자를 비율이 다른 덱의 탭에 붙이면 화면 안에 들어온다. 그 덱에 없는 그림이면 붙이지 않고 알린다', async () => {
		const one = await open(deckOf([free('a', [text(), { ...image, y: 640 }])]));
		one.go('a', 1);
		const held = one.fire('cut');
		expect(one.list('a')).toEqual([text()]);
		expect(one.state.picked).toEqual([]);
		const wide = deckOf([free('z', [])], { id: 'two', canvas: { w: 1280, h: 800 } });
		const other = await open(wide);
		other.go('z');
		const taller = held.replace('"h":720', '"h":960').replace('"y":640', '"y":900');
		other.fire('paste', taller);
		await vi.waitFor(() => expect(other.list('z')).toMatchObject([{ x: 100, y: 720, src: old }]));
		const lost = await open({ ...wide, id: 'three' }, ['a'.repeat(64)]);
		lost.go('z');
		lost.fire('paste', held.replace(location.origin, 'http://other.test'));
		await vi.waitFor(() => expect(lost.notify).toHaveBeenCalledWith(expect.stringContaining('여기에 없는 그림')));
		expect(lost.list('z')).toEqual([]);
	});
	it('아직 저장하지 않은 그림이 든 상자는 잘라내지 않고 알린다. 복사는 된다', async () => {
		const { actions, go, fire, list, tell } = await open(deckOf([free('a', [text()])]));
		go('a', 1);
		const file = await actions.media(new File(['새'], '새.png', { type: 'image/png' }));
		if (!file.ok) throw new Error(file.message);
		actions.commit({ kind: 'setProps', id: 'a', props: { boxes: [text(), { ...JSON.parse(JSON.stringify(image)), src: file.ref }] }, list: { at: '/boxes', insert: 1 } });
		expect(fire('cut')).toBe('');
		expect(list('a')).toHaveLength(2);
		expect(tell).toHaveBeenCalledWith(expect.stringContaining('그림을 저장하는 중이라 아직 잘라낼 수 없습니다.'), undefined);
		expect(fire('copy')).toContain('"unsaved":["' + file.ref + '"]');
	});
	it('상자를 고르지 않았으면 구간을 담고, 자유 배치가 아닌 구간이나 깨진 상자는 까닭을 알린다', async () => {
		const { go, fire, notify, session, part } = await open(deckOf([
			free('a', [text()]), { id: 'w', scene: 'words', sceneVersion: 1, seed: 1, props: { title: '글' }, beats: [] }
		]));
		go('a');
		expect(fire('copy')).toMatch(/^presentation-hub\/segments@1\n/);
		go('a', 0);
		const held = fire('copy');
		go('w');
		fire('paste', held);
		expect(notify).toHaveBeenLastCalledWith('상자는 자유 배치 슬라이드에만 붙여넣을 수 있습니다.');
		go('a');
		fire('paste', held.replace('"width":400', '"width":"넓게"'));
		expect(notify).toHaveBeenCalledTimes(2);
		fire('paste', 'presentation-hub/boxes@1\n{');
		expect(notify).toHaveBeenLastCalledWith('복사한 상자를 읽지 못했습니다.');
		expect(session.step('undo')).toBe(false);
		const clip = readBoxes(held, part().view);
		if (!clip || typeof clip === 'string') throw new Error('상자를 읽지 못했다');
		expect(pasteBoxes(part(), clip, '없음')).toBe('붙여넣을 자유 배치 슬라이드가 사라졌습니다.');
	});
});

describe('고른 상자의 일이 구간으로 넘어가지 않는다', () => {
	it.each([{ beat: 0 }, { progress: 0.2 }])('나타나기 전의 자리(%j)에서 복제하면 나타나는 멈춤점으로 간다', async (at) => {
		const { part, go, actions } = await open(deckOf([free('a', [text(), text({ appear: 1 })], { beats: [{ at: 0.5 }] })]));
		go('a');
		actions.select({ segment: 'a', ...at });
		expect(duplicateBoxes(part(), [0])).toEqual([1]);
		expect(actions.current().target).toEqual({ segment: 'a', ...at });
		expect(duplicateBoxes(part(), [2])).toEqual([3]);
		expect(actions.current().target).toEqual({ segment: 'a', beat: 1 });
	});
	it('속성의 목록에 초점이 있으면 고른 상자가 없어도 슬라이드를 담거나 자르거나 복제하지 않는다', async () => {
		const { go, fire, press, session, cover } = await open(deckOf([free('a', [text()]), free('b', [])]));
		go('a');
		const group = document.createElement('div');
		cover.replaceWith(group);
		group.append(cover);
		cover.focus();
		expect(fire('copy')).toMatch(/^presentation-hub\/segments@1/);
		group.dataset.fieldGroup = 'list';
		expect([fire('copy'), fire('cut')]).toEqual(['', '']);
		press();
		expect(session.now().segments.map(({ id }) => id)).toEqual(['a', 'b']);
		go('a', 0);
		expect(fire('copy')).toMatch(/^presentation-hub\/boxes@1/);
	});
	it('재생하거나 버전을 미리 보는 동안에는 상자도 구간도 잘라내거나 복제하거나 삭제하지 않고, 복사는 상자를 담는다', async () => {
		const { state, go, fire, press, erase, session, list, notify } = await open(deckOf([free('a', [text()]), free('b', [])]));
		go('a', 0);
		state.busy = '버전 미리보기를 끝낸 뒤';
		expect(fire('cut')).toBe('');
		press();
		erase();
		const held = fire('copy');
		expect(held).toMatch(/^presentation-hub\/boxes@1/);
		fire('paste', held);
		await vi.waitFor(() => expect(notify).toHaveBeenLastCalledWith(expect.stringContaining('버전 미리보기를 끝낸 뒤')));
		expect(session.now().segments.map(({ id }) => id)).toEqual(['a', 'b']);
		expect(list('a')).toEqual([text()]);
	});
});

const look = (list: JsonObject[], more: Partial<SegmentJson> = {}) => ({ scene: 'free-layout', sceneVersion: 3, seed: 1, props: { boxes: list }, beats: [], ...more });
describe('버전이 여럿인 구간의 상자', () => {
	it('매체를 확인하는 사이 버전을 바꾸면 다른 버전에 붙이지 않고 알린다', async () => {
		const other = 'media:' + 'd'.repeat(64);
		const { session, part, go, fire, list, notify, actions } = await open(deckOf([free('a', [image]), free('b', [text()], {
			takes: [{ id: 'before', name: '앞', use: true }, { id: 'after', name: '뒤', ...look([text({ text: '뒤의 글' })]) }]
		})]));
		go('a', 0);
		const held = fire('copy').replace(location.origin, 'https://different.test').replace(old, other);
		const proof = Promise.withResolvers<null>();
		vi.spyOn(session, 'mediaProblem').mockReturnValue(proof.promise);
		go('b');
		actions.followDesigns?.(false);
		fire('paste', held);
		switchTake(part(), 'after');
		await vi.waitFor(() => expect(list('b')).toEqual([text({ text: '뒤의 글' })]));
		proof.resolve(null);
		await vi.waitFor(() => expect(notify).toHaveBeenLastCalledWith(expect.stringContaining('버전이 바뀌어')));
		expect(list('b')).toEqual([text({ text: '뒤의 글' })]);
	});

	const two = [text(), text({ x: 330, text: '끝' })];
	const own = {
		adjust: [{ at: '/boxes/0/text', size: 40 }], marks: [{ at: '/boxes/1/text', text: '끝', bold: true as const }],
		links: [{ at: '/boxes/1/text', to: { segment: 'a' } }]
	};
	/** 목록이 같은 버전과 다른 버전 */
	const many = () => deckOf([free('a', two, { ...own, takes: [
		{ id: 'a', name: '지금', use: true }, { id: 'same', name: '같은 목록', at: 'a'.repeat(40), ...look(two, own) },
		{ id: 'other', name: '다른 목록', at: 'a'.repeat(40), ...look([text()], { adjust: own.adjust }) }
	] })]);
	type Opened = Awaited<ReturnType<typeof open>>;
	it.each<[string, (h: Opened) => void]>([
		['복제', (h) => { h.go('a', 0); h.press(); }],
		['붙여넣기', (h) => { h.go('a', 0); const clip = readBoxes(h.fire('copy'), h.actions.current()); if (clip && typeof clip !== 'string') pasteBoxes(h.part(), clip, 'a'); }],
		['잘라내기', (h) => { h.go('a', 0); h.fire('cut'); }],
		['맨 앞에 추가', (h) => { h.go('a'); changeProp(h.part(), ['boxes'], [text({ text: '새 글' }), ...two], false, { insert: 0 }); }],
		['삭제', (h) => { h.go('a'); removeBoxes(h.part(), [0]); }],
		['순서 변경', (h) => { h.go('a'); changeProp(h.part(), ['boxes'], two.toReversed(), false, { move: [0, 1] }); }]
	])('%s: 목록이 함께 바뀐 버전에는 덧씌운 값과 강조, 링크도 똑같이 적고, 목록이 다른 버전은 그대로 둔다', async (_, change) => {
		const h = await open(many());
		const before = h.segment('a').takes?.[2];
		change(h);
		const { props, adjust, marks, links, takes } = h.segment('a');
		expect(props.boxes).not.toEqual(two);
		expect(takes?.[1]).toEqual({ id: 'same', name: '같은 목록', at: 'a'.repeat(40), ...look([]), props, ...(adjust && { adjust }), ...(marks && { marks }), ...(links && { links }) });
		expect(takes?.[2]).toEqual(before);
		expect(h.session.step('undo')).toBe(true);
		expect(h.segment('a').props.boxes).toEqual(two);
	});
});

it('복제와 붙여넣기는 원본과 다른 번호로 묶고 하나만 복제하거나 지워 남은 하나는 따로 둔다', async () => {
	const first = text({ group: 7 });
	const other = text({ group: 7, x: 550 });
	const h = await open(deckOf([free('a', [first, image, other])]));
	h.go('a', 0, 2);
	const clip = readBoxes(h.fire('copy'), h.actions.current());
	if (!clip || typeof clip === 'string') throw new Error('복사한 상자가 없다');
	expect(duplicateBoxes(h.part(), [0, 2])).toEqual([3, 4]);
	expect(pasteBoxes(h.part(), clip, 'a')).toEqual([5, 6]);
	const ids = () => h.list('a').map(({ group }) => group);
	const [, , , copy, , pasted] = ids();
	expect(ids()).toEqual([7, 0, 7, copy, copy, pasted, pasted]);
	expect(new Set(ids()).size).toBe(4);
	expect(duplicateBoxes(h.part(), [0])).toEqual([1]);
	expect(ids()).toEqual([7, 0, 0, 7, copy, copy, pasted, pasted]);
	expect(removeBoxes(h.part(), [3])).toBe('');
	expect(ids()).toEqual([0, 0, 0, copy, copy, pasted, pasted]);
	expect(h.session.step('undo')).toBe(true);
	expect(ids()).toEqual([7, 0, 0, 7, copy, copy, pasted, pasted]);
});

describe('슬라이드의 묶음 번호', () => {
	const file = (deck: DeckJson) => ({ id: deck.id, text: formatDeck(deck) });
	const slide = (id: string, ...xs: number[]) => free(id, xs.map((x) => text({ x, group: xs.length > 1 ? 7 : 0 })), { part: 'p' });
	const from = deckOf([slide('a', 1), slide('b', 2, 3), free('c', [])]);
	const to = { ...deckOf([free('d', [])]), id: 'other' };
	it.each(['복제', '다른 덱에 복사', '다른 덱으로 이동'])('%s 뒤에도 같은 part 안의 서로 다른 상자 목록을 보존한다', (how) => {
		let serial = 0;
		const fresh = () => 'copy-' + ++serial;
		const ids = ['a', 'b'];
		const done = how === '복제' ? editSegments(file(from), ids, { kind: 'dup' }, generation.sceneMetas, fresh)
			: passSegments(file(from), file(to), ids, { place: 'last', redraw: false, move: how === '다른 덱으로 이동' }, generation.sceneMetas, fresh);
		if (!done.ok) throw new Error(done.message);
		const result: DeckJson = JSON.parse(done.text);
		const copies = result.segments.filter(({ id }) => done.ids.includes(id));
		expect(copies.map(({ props }) => props)).toEqual(from.segments.slice(0, 2).map(({ props }) => props));
		expect(copies.map(contentName)).toEqual(from.segments.slice(0, 2).map(contentName));
	});
	it('한 장만 복제해도 같은 슬라이드로 찾는다', () => {
		const done = editSegments(file(from), ['b'], { kind: 'dup' }, generation.sceneMetas, () => 'copy');
		if (!done.ok) throw new Error(done.message);
		const result: DeckJson = JSON.parse(done.text);
		expect(contentName(result.segments[2])).toBe(contentName(from.segments[1]));
	});
	it('둘이 한 슬라이드의 다른 상자를 묶으면 자동으로 섞지 않고 결정을 기다린다', () => {
		const make = (...ids: number[]) => deckOf([free('a', ids.map((group, x) => text({ group, x })))]);
		const base = make(0, 0, 0, 0), mine = make(7, 7, 0, 0);
		for (const id of [7, 8]) expect(mergeDecks(base, mine, make(0, 0, id, id))).toBeNull();
	});
});

it('판 3의 묶음을 판 2에 붙이면 번호를 빼고 알리며, 판 3으로 다시 가져오면 따로 놓는다', async () => {
	const h = await open(deckOf([free('a', [text({ group: 7 }), text({ x: 550, group: 7 })]), free('b', [], { sceneVersion: 2 })]));
	h.go('a', 0, 1);
	const clip = h.fire('copy');
	h.go('b');
	h.fire('paste', clip);
	await vi.waitFor(() => expect(h.list('b')).toHaveLength(2));
	expect(h.list('b').map((box) => 'group' in box)).toEqual([false, false]);
	expect(h.notify).toHaveBeenCalledWith(expect.stringContaining('묶음을 풀어'));
	h.go('b', 0, 1);
	const plain = h.fire('copy');
	h.go('a');
	h.fire('paste', plain);
	await vi.waitFor(() => expect(h.list('a').map(({ group }) => group)).toEqual([7, 7, 0, 0]));
});

it.each([false, true])('상자 도구가 내려가면 묶기 키의 기본 동작을 막고 까닭을 알린다 (Shift %s)', async (shiftKey) => {
	const h = await open(deckOf([free('a', [text(), text({ x: 550 })])]));
	h.go('a', 0, 1);
	Object.assign(h.state, { busy: '서식 복사를 끝낸 뒤', parked: true });
	const event = new KeyboardEvent('keydown', { code: 'KeyG', key: 'ㅎ', metaKey: true, shiftKey, bubbles: true, cancelable: true });
	h.cover.dispatchEvent(event);
	expect(event.defaultPrevented).toBe(true);
	expect(h.notify).toHaveBeenCalledExactlyOnceWith('서식 복사를 끝낸 뒤 상자를 ' + (shiftKey ? '풀어 주세요.' : '묶어 주세요.'));
});
