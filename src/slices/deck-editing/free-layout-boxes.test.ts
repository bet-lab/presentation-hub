/** 자유 배치의 상자를 복제하고, 단축키로 담아 다른 구간과 다른 탭에 붙인다. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindEditorKeys } from './editor-keys.client.ts';
import { createEditorSession } from './editor-session.client.ts';
import { formatDeck, type DeckJson, type JsonObject, type SegmentJson } from './format.wire.ts';
import { duplicateBoxes, pasteBoxes, readBoxes } from './free-layout-boxes.client.ts';
import { corners, isBox } from './free-layout.client.ts';
import type { FieldJson } from './ports.ts';

const words = (label: string) => ({ kind: 'text' as const, label, description: null });
const amount = (label: string) => ({ kind: 'number' as const, label, description: null, unit: null, min: null, max: null, step: null });
const frame = {
	...Object.fromEntries(['x', 'y', 'width', 'height', 'rotation'].map((name) => [name, amount(name)])),
	appear: { kind: 'beat' as const, label: '등장', description: null }
};
const boxes: FieldJson = {
	kind: 'list', description: null, item: { kind: 'variant', label: '상자', description: null, tag: 'kind', cases: {
		text: { ...frame, text: words('글') }, image: { ...frame, src: { kind: 'media', label: '그림', description: null, pixels: false }, alt: words('설명') }
	} }
};
const scene = (id: string, fields: Record<string, FieldJson>) => ({
	id, version: 1, name: id, kind: 'slide' as const, fields, anchors: [], beats: [], beatDur: 500, continuable: false, variantOf: null
});
const generation = {
	id: '1'.repeat(16), player: '', scenes: {}, themes: {}, sceneMetas: { scenes: [scene('free-layout', { boxes }), scene('words', { title: words('제목') })] }
};
const old = 'media:' + 'a'.repeat(64);
const text = (more: JsonObject = {}) => ({ kind: 'text', x: 100, y: 200, width: 400, height: 80, rotation: 0, appear: 0, text: '글', ...more });
const image: JsonObject = { kind: 'image', x: 100, y: 200, width: 400, height: 80, rotation: 0, appear: 0, src: old, alt: '' };
const free = (id: string, list: JsonObject[], more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'free-layout', sceneVersion: 1, seed: 1, props: { boxes: JSON.parse(JSON.stringify(list)) }, beats: [], ...more });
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
	const state: { picked: number[] } = { picked: [] };
	stops.push(session.dispose, bindEditorKeys(root, session, vi.fn(), undefined, undefined, clipped, undefined, undefined, undefined, {
		boxes: () => state.picked, chooseBoxes: (indexes) => { state.picked = indexes; }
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
		session, actions, notify, tell, clipped, state, segment, list, fire,
		part: () => ({ view: actions.current(), actions }),
		go: (id: string, ...picked: number[]) => { actions.select({ segment: id, beat: 0 }); state.picked = picked; },
		press: () => cover.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', key: 'ㅇ', metaKey: true, bubbles: true, cancelable: true }))
	};
}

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
	it('여러 상자를 받으면 서로의 자리를 지킨 채 맨 위에 고른 것 다음에 차례대로 놓는다', async () => {
		const { part, list, go } = await open(deckOf([free('a', [text(), text({ x: 300, text: '사이' }), text({ x: 600, y: 300 }), text({ y: 600 })])]));
		go('a');
		expect(duplicateBoxes(part(), [2, 0])).toEqual([3, 4]);
		expect(list('a').slice(3, 5)).toMatchObject([{ x: 124, y: 224 }, { x: 624, y: 324 }]);
		expect(duplicateBoxes(part(), [9])).toBe('복제할 상자를 다시 고르세요.');
	});
});

describe('상자 담기와 붙이기', () => {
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
