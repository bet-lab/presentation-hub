import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorActions, EditorView } from './editor.client.ts';
import { isBox } from './free-layout.client.ts';
import { bindLayoutTools } from './free-layout-input.client.ts';
import type { LayoutCommandJson } from './free-layout.wire.ts';

const generation = { id: 'a'.repeat(16), player: '', scenes: {}, themes: {}, sceneMetas: { scenes: [{ id: 'free-layout', version: 3, name: '자유 배치', kind: 'slide' as const, fields: {}, anchors: [], beats: [], beatDur: 400, continuable: false, variantOf: null }] } };
const box = { x: 40, y: 60, width: 120, height: 80, rotation: 5, kind: 'shape', appear: 0, fill: '--color-accent' };
const segment = { id: 'one', scene: 'free-layout', sceneVersion: 3, props: { boxes: [box] }, beats: [], seed: 1 };
const layout = { width: 1280, height: 720, s: 1, ox: 0, oy: 0, batch: 2, dpr: 1.25 };
const stamp = { generation: generation.id, document: 'b'.repeat(32), seq: 5, load: 4, segment: segment.id };
const cleanup: (() => void)[] = [];

afterEach(() => {
	for (const dispose of cleanup.splice(0)) dispose();
	document.body.replaceChildren();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

function start() {
	const frame = document.createElement('iframe');
	const cover = document.createElement('div');
	cover.dataset.slot = 'covered-frame-cover';
	cover.tabIndex = 0;
	document.body.append(frame, cover);
	const source = frame.contentWindow;
	if (!source) throw new Error('플레이어 창이 없다');
	// 바깥은 125% 확대, 안쪽은 실제 무대가 보고한 배치다.
	Object.defineProperties(source, {
		innerWidth: { value: 1280 }, innerHeight: { value: 720 }, devicePixelRatio: { value: 1.25 }
	});
	vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue(new DOMRect(40, 30, 1600, 900));
	const commands: LayoutCommandJson[] = [];
	vi.spyOn(source, 'postMessage').mockImplementation((command: LayoutCommandJson, origin: unknown) => {
		expect(origin).toBe(location.origin);
		commands.push(command);
	});
	let view: EditorView = {
		deck: { id: 'small', v: 1, title: '작은 규칙', canvas: { w: 1280, h: 720 }, theme: 'default', segments: [segment] },
		segment, chosen: [segment.id], target: { segment: segment.id, beat: 0 }, generation, writable: true, peek: null, readOnly: false, revision: 1, acts: 1,
		previews: {}, warnings: [], library: 0, savedTag: null,
		preview: { pending: false, error: null, result: { type: 'preview-drawn', ...stamp, layout,
			at: 0, time: 0, progress: 0, warnings: [], transition: null } }
	};
	const commit = vi.fn<EditorActions['commit']>(() => true), notify = vi.fn(), publish = vi.fn(), write = vi.fn();
	const tools = bindLayoutTools(frame, { commit, notify, current: () => view }, publish, undefined, write);
	if (!tools) throw new Error('편집 도구가 없다');
	cleanup.push(tools.dispose);
	tools.sync(view);
	const pointer = (type: string, dx = 0, id = 1, time?: number, more: MouseEventInit = {}) => {
		const event = new MouseEvent(type, { clientX: 165 + dx, clientY: 155, button: 0, cancelable: true, ...more });
		Object.assign(event, { isPrimary: id === 1, pointerId: id, pointerType: 'touch' });
		if (time !== undefined) Object.defineProperty(event, 'timeStamp', { value: time });
		cover.dispatchEvent(event);
	};
	function drop() {
		pointer('pointerdown');
		pointer('pointermove', 30);
		pointer('pointerup', 50);
		const last = commands.at(-1);
		if (!last?.rects) throw new Error('놓을 자리 없음');
		return { ...stamp, type: 'free-layout-drawn', batch: layout.batch, serial: last.serial };
	}
	const reply = (data: unknown, from: Window = source, origin = location.origin) =>
		window.dispatchEvent(new MessageEvent('message', { source: from, origin, data }));
	const update = (change: Partial<EditorView>) => { view = { ...view, ...change }; };
	/** 편집 판이 바뀌면 새 그림이 올 때까지 앞 그림을 쓰지 않는다. */
	const sync = (change: Partial<EditorView>) => { update(change); tools.sync(view); };
	const { preview } = view;
	return { frame, cover, commands, tools, pointer, drop, reply, commit, notify, publish, write, update, sync, preview, view: () => view };
}

describe('자유 배치 입력의 수명', () => {
	it('같은 배치에서 맨 마지막 자리를 그린 뒤에만 한 번 확정한다', () => {
		const h = start();
		const good = h.drop();
		h.reply(good, window);
		h.reply(good, undefined, 'https://elsewhere.test');
		for (const patch of [{ document: '0'.repeat(32) }, { generation: '1'.repeat(16) }, { serial: good.serial - 1 },
			{ segment: 'two' }, { load: 2 }, { seq: 4 }, { batch: 1 }]) h.reply({ ...good, ...patch });
		expect(h.commit).not.toHaveBeenCalled();
		h.reply(good);
		h.reply(good);
		expect(h.commit).toHaveBeenCalledExactlyOnceWith({ kind: 'setProps', id: 'one', props: { boxes: [{ ...box, x: 80 }] } });
	});
	it('만든 모양을 그대로 두는 구간에서는 줄여 놓은 배율과 자리로 좌표를 푼다', () => {
		const h = start();
		// 16:9 덱의 16:10 구간은 0.9 배로 줄어 왼쪽에서 64px 떨어진 자리에 놓인다. 누른 자리 (100, 100)은 구간의 (40, 111.1)이다
		h.sync({ revision: 2, segment: { ...segment, canvas: { w: 1280, h: 800 }, props: { boxes: [{ ...box, x: 20, y: 640 - 80 }, { ...box, x: 20, rotation: 0 }] } } });
		h.pointer('pointerdown');
		h.pointer('pointermove', 90);
		const [moved] = h.commands.slice(-1);
		expect(moved).toMatchObject({ picks: [1], rects: [{ y: 60 }] });
		expect(moved?.rects?.[0]?.x).toBeCloseTo(20 + 90 / 1.25 / 0.9, 6);
		h.cover.blur();
		// 상자는 덱의 720 이 아니라 구간의 800 까지 내려간다
		h.tools.choose([0]);
		for (let i = 0; i < 20; i++) h.cover.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true }));
		expect(h.commit).toHaveBeenLastCalledWith(expect.objectContaining({ props: { boxes: [expect.objectContaining({ y: 570 }), expect.anything()] } }));
	});
	it('겹치는 차례를 바꾸거나 상자를 지우면 어느 상자였는지 함께 넘긴다', () => {
		const h = start();
		const [back, front] = [{ ...box, x: 1 }, { ...box, x: 2 }];
		h.sync({ revision: 2, segment: { ...segment, props: { boxes: [back, front] } } });
		h.tools.choose([0]);
		h.tools.layer(1);
		expect(h.commit).toHaveBeenLastCalledWith({ kind: 'setProps', id: 'one', props: { boxes: [front, back] }, list: { at: '/boxes', move: [0, 1] } });
		h.tools.choose([1]);
		h.cover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' }));
		expect(h.commit).toHaveBeenLastCalledWith({ kind: 'setProps', id: 'one', props: { boxes: [back] }, list: { at: '/boxes', remove: 1 } });
	});
	it('무대에서 Enter를 누를 때마다 위에 그린 상자부터 하나씩 아래로 고르고, 맨 아래 다음은 맨 위로 돌아온다', () => {
		const h = start();
		h.sync({ revision: 2, segment: { ...segment, props: { boxes: [box, { ...box, x: 1 }, { ...box, appear: 1 }, { ...box, x: 2 }] } } });
		const picks = Array.from({ length: 4 }, () => {
			h.cover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
			return h.commands.at(-1)?.picks;
		});
		// 아직 나타나지 않은 셋째 상자는 건너뛴다
		expect(picks).toEqual([[3], [1], [0], [3]]);
	});
	it('글 상자를 두 번 누르고 떼면 글을 고치러 간다. 끌거나, 늦게 다시 누르거나, 글이 아닌 상자면 가지 않는다', () => {
		const h = start();
		const words = { ...box, kind: 'text', text: '글', color: '--color-accent', font: '--font-sans' };
		let time = 1000;
		const press = (later: number, dx = 0) => {
			time += later;
			h.pointer('pointerdown', 0, 1, time);
			if (dx) h.pointer('pointermove', dx, 1, time);
			h.pointer('pointerup', dx, 1, time);
		};
		press(0);
		press(100);
		expect(h.write).not.toHaveBeenCalled();
		h.sync({ revision: 2, segment: { ...segment, props: { boxes: [words] } } });
		press(5000);
		press(100);
		expect(h.write).toHaveBeenCalledExactlyOnceWith(0);
		press(5000);
		press(600);
		press(5000);
		press(100, 30);
		expect(h.write).toHaveBeenCalledOnce();
		h.cover.blur();
		press(5000);
		press(100, 3);
		expect(h.write).toHaveBeenCalledTimes(2);
		// 손이 떨린 만큼은 옮기지 않는다
		expect(h.commands.at(-1)).toMatchObject({ rects: [{ x: words.x, y: words.y }] });
	});
	it('응답이 없어도 원위치로 돌아오고 늦은 응답과 다음 놓기를 구분한다', () => {
		vi.useFakeTimers();
		const h = start();
		const late = h.drop();
		vi.advanceTimersByTime(2001);
		expect(h.notify).toHaveBeenCalledOnce();
		expect(h.commands.at(-1)).toMatchObject({ picks: [], rects: null });
		const next = h.drop();
		h.reply(late);
		expect(h.commit).not.toHaveBeenCalled();
		h.reply(next);
		expect(h.commit).toHaveBeenCalledOnce();
	});
	it('쓰던 글을 확정하느라 다시 그리는 사이에 눌러도 새 그림에서 그 상자를 고르고, 두 번 눌렀으면 그 글을 고치러 간다', () => {
		const h = start();
		const words = { ...box, kind: 'text', text: '글', color: '--color-accent', font: '--font-sans' };
		const boxes = [{ ...box, x: 700 }, words];
		const redraw = (revision: number, next: (typeof box)[]) => h.sync({ revision, segment: { ...segment, props: { boxes: next } }, preview: null });
		redraw(2, boxes);
		h.sync({ preview: h.preview });
		h.tools.choose([0]);
		h.pointer('pointerdown', 0, 1, 1000);
		redraw(3, boxes);
		h.pointer('pointerup', 0, 1, 1040);
		h.pointer('pointerdown', 0, 1, 1100);
		h.pointer('pointerup', 0, 1, 1140);
		expect(h.write).not.toHaveBeenCalled();
		h.sync({ preview: h.preview });
		expect(h.commands.at(-1)).toMatchObject({ picks: [1] });
		expect(h.write).toHaveBeenCalledExactlyOnceWith(1);

		// 한 번만 눌렀으면 고르기만 하고, 그사이 다른 칸으로 옮겨 갔으면 초점을 빼앗지 않는다
		h.tools.choose([0]);
		h.pointer('pointerdown', 0, 1, 5000);
		redraw(4, boxes);
		h.sync({ preview: h.preview });
		expect(h.commands.at(-1)).toMatchObject({ picks: [1] });
		h.tools.choose([0]);
		h.pointer('pointerdown', 0, 1, 9000);
		redraw(5, boxes);
		h.pointer('pointerdown', 0, 1, 9100);
		h.cover.dispatchEvent(new FocusEvent('blur'));
		h.sync({ preview: h.preview });
		// 그 번호에 다른 상자가 와 있으면 고르지 않는다
		h.tools.choose([1]);
		h.pointer('pointerdown', 0, 1, 12000);
		redraw(6, [words, { ...box, x: 700 }]);
		h.sync({ preview: h.preview });
		expect(h.commands.at(-1)).toMatchObject({ picks: [] });
		expect(h.write).toHaveBeenCalledOnce();
	});
	it('손가락으로 두 번 누르면 뒤따르는 click을 막는다. 한 번 누른 것은 막지 않는다', () => {
		const h = start();
		h.sync({ revision: 2, segment: { ...segment, props: { boxes: [{ ...box, kind: 'text', text: '글', color: '--color-accent', font: '--font-sans' }] } } });
		const tap = (time: number) => {
			h.pointer('pointerdown', 0, 1, time);
			h.pointer('pointerup', 0, 1, time);
			const event = new Event('touchend', { cancelable: true });
			h.cover.dispatchEvent(event);
			return event.defaultPrevented;
		};
		expect([tap(1000), tap(1100), tap(5000)]).toEqual([false, true, false]);
	});
	it('다른 손가락·한글 조합은 무시하고 덮개의 취소·초점 이동·캡처 상실을 복원한다', () => {
		const h = start();
		h.tools.choose([0]);
		const key = (key: string, isComposing = false) => h.cover.dispatchEvent(new KeyboardEvent('keydown', { key, isComposing }));
		key('ArrowRight', true);
		h.pointer('pointerdown', 0, 2);
		h.pointer('pointerup', 60, 2);
		expect(h.commands).toHaveLength(1);
		for (const cancel of [() => key('Escape'), () => h.cover.blur(), () => h.pointer('pointercancel'),
			() => h.pointer('lostpointercapture'), () => h.frame.dispatchEvent(new Event('load'))]) {
			h.pointer('pointerdown');
			h.pointer('pointermove', 10);
			cancel();
			h.pointer('pointerup', 50);
			expect(h.commands.at(-1)).toMatchObject({ picks: [0], rects: null });
		}
		expect(h.commit).not.toHaveBeenCalled();
		key('ArrowRight');
		expect(h.commit).toHaveBeenCalledOnce();
	});
	it.each([{ workspace: 'other' }, { revision: 3 }, { writable: false }, { generation: { ...generation, id: 'c'.repeat(16) } },
		{ target: { segment: 'one', t: 0.5 } }, { preview: null }])('응답 직전 판이 바뀌면 버린다 %j', (change) => {
		const h = start();
		const good = h.drop();
		h.update(change);
		h.reply(good);
		expect(h.commit).not.toHaveBeenCalled();
		expect(h.commands.at(-1)).toMatchObject({ picks: [], rects: null });
	});
	it('누르는 사이에 다시 그리면 새 그림에서 누른 상자를 고른다. 상자가 바뀌었거나 끌던 중이면 고르지 않는다', () => {
		const h = start();
		const other = { ...box, x: 700 };
		const press = (revision: number, boxes: (typeof box)[], dx = 0) => {
			h.tools.choose([0]);
			h.pointer('pointerdown');
			if (dx) h.pointer('pointermove', dx);
			h.sync({ revision, segment: { ...segment, props: { boxes } }, preview: null });
			h.sync({ preview: h.preview });
			return h.commands.at(-1)?.picks;
		};
		press(2, [other, box]);
		expect(press(3, [other, box])).toEqual([1]);
		expect(press(4, [box, other])).toEqual([]);
		press(5, [other, box]);
		// 고치던 상자를 다시 눌렀으면 자리가 달라져도 같은 상자다
		expect(press(6, [other, { ...box, x: 60 }])).toEqual([1]);
		expect(press(7, [other, { ...box, x: 60 }], 30)).toEqual([0]);
	});
	it('초점을 잃은 칸이 누르는 그 자리에서 글을 확정해도 새 그림에서 누른 상자를 고르고, 그 전에는 고른 상자를 바꾸지 않는다', () => {
		const h = start();
		h.sync({ revision: 2, segment: { ...segment, props: { boxes: [{ ...box, x: 700 }, box] } } });
		h.tools.choose([0]);
		h.cover.addEventListener('focus', () => h.update({ revision: 3, preview: null }), { once: true });
		h.publish.mockClear();
		h.pointer('pointerdown');
		h.sync({});
		h.pointer('pointerup');
		expect(h.publish.mock.calls.map(([state]) => state.picks)).not.toContainEqual([1]);
		h.sync({ preview: h.preview });
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [1] }));
		expect(h.commands.at(-1)).toMatchObject({ picks: [1], rects: null });
	});
	it('다시 그리는 동안 고른 상자는 새 그림이 온 뒤에 고르고 지금 보이지 않는 상자는 고르지 않는다', () => {
		const h = start();
		h.sync({ revision: 2, preview: null });
		const sent = h.commands.length;
		h.tools.choose([0]);
		expect(h.commands).toHaveLength(sent);
		h.sync({ preview: h.preview });
		expect(h.commands.at(-1)).toMatchObject({ picks: [0], rects: null });
		h.tools.choose([1]);
		expect(h.commands.at(-1)).toMatchObject({ picks: [], rects: null });
	});
	it('기다리는 사이 편집 대상이 바뀌면 고르지 않는다', () => {
		const h = start();
		h.sync({ revision: 2, preview: null });
		h.tools.choose([0]);
		h.sync({ workspace: 'other' });
		const sent = h.commands.length;
		h.sync({ writable: true, preview: h.preview });
		expect(h.commands.slice(sent).filter(({ picks }) => picks.length)).toEqual([]);
	});
	it.each(['pointermove', 'pointerup'])('끌거나 놓기를 기다리는 사이 구간이 바뀌면 앞 구간의 선택을 새 구간의 것으로 알리지 않는다 %s', (last) => {
		const h = start();
		h.tools.choose([0]);
		h.pointer('pointerdown');
		h.pointer(last, 50);
		h.publish.mockClear();
		h.sync({ segment: { ...segment, id: 'two' }, target: { segment: 'two', beat: 0 }, preview: null });
		expect(h.publish.mock.calls.map(([state]) => [state.segment, state.picks])).toEqual([['one', [0]], ['two', []]]);
	});
});

it('보이지 않는 상자를 골라도 고른 것으로 알리고, 나타나면 무대에서도 고른다. 빈 곳을 누르거나 Escape로 풀면 잊는다', () => {
	const h = start();
	const late = { ...box, appear: 1 };
	const at = (progress: number) => {
		if (!h.preview?.result) throw new Error('그림이 없다');
		return { ...h.preview, result: { ...h.preview.result, progress, seq: stamp.seq + progress } };
	};
	h.sync({ revision: 2, segment: { ...segment, props: { boxes: [box, late] }, beats: [{ at: 1 }] } });
	const cut = () => {
		const event = new Event('cut', { cancelable: true });
		h.cover.dispatchEvent(event);
		return event.defaultPrevented;
	};
	h.tools.choose([1]);
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [], chosen: [1] }));
	expect(cut()).toBe(false);
	h.sync({ preview: at(1) });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [1], chosen: [1] }));
	h.sync({ preview: at(0) });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [], chosen: [1] }));
	h.cover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [], chosen: [] }));
	expect(cut()).toBe(true);
	h.sync({ preview: at(1) });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [], chosen: [] }));
	// 새 그림이 오기 전에 고른 것도 바로 알린다. 앞서 고른 상자가 대신 잘리지 않는다
	h.tools.choose([0]);
	h.sync({ revision: 3, preview: null });
	h.tools.choose([1]);
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: [1] }));
	h.sync({ segment: { ...segment, id: 'two' }, target: { segment: 'two', beat: 0 } });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ segment: 'two', chosen: [] }));
});

it('되돌려 같은 번호에 아직 나타나지 않은 다른 상자가 오면 그 상자를 고른 것으로 보지 않고, 내용만 고친 상자는 계속 고른다', () => {
	const h = start();
	const late = { ...box, x: 700, appear: 1 };
	const boxes = (revision: number, ...items: object[]) => h.sync({ revision, segment: { ...segment, props: { boxes: JSON.parse(JSON.stringify(items)) }, beats: [{ at: 1 }] } });
	boxes(2, box, { ...box, x: 64 }, late);
	h.tools.choose([1]);
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [1], chosen: [1] }));
	// 새 그림이 오기 전에도 잘못 자르지 않는다
	h.update({ preview: null });
	boxes(3, box, late);
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: [] }));
	h.sync({ preview: h.preview });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [], chosen: [] }));
	h.tools.choose([1]);
	boxes(4, box, { ...late, x: 710 });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [], chosen: [1] }));
	// 풀겠다는 뜻은 새 그림을 기다리는 동안에도 받는다
	h.sync({ preview: null });
	h.cover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
	h.sync({ preview: h.preview });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [], chosen: [] }));
});

it('새 그림을 기다리는 동안 복제하고 되돌리거나 멈춤점을 옮기고 되돌려도, 같은 번호에 온 숨은 상자를 고르지 않는다', () => {
	const late = { ...box, x: 700, appear: 1 };
	const props = (...boxes: object[]): EditorView['segment'] => ({ ...segment, props: { boxes: JSON.parse(JSON.stringify(boxes)) }, beats: [{ at: 1 }] });
	const none = expect.objectContaining({ picks: [], chosen: [] });
	const h = start();
	h.sync({ revision: 2, segment: props(box, late) });
	h.tools.choose([0]);
	// 복제한 상자가 그려지기 전에 되돌린다
	h.sync({ revision: 3, segment: props(box, { ...box, x: 64 }, late), preview: null });
	h.tools.choose([1]);
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: [1] }));
	h.sync({ revision: 4, segment: props(box, late) });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: [] }));
	h.sync({ preview: h.preview });
	expect(h.publish).toHaveBeenLastCalledWith(none);
	// 다 펼친 자리에서 고른 뒤 앞의 멈춤점으로 옮기고, 그 그림이 오기 전에 되돌린다
	if (!h.preview?.result) throw new Error('그림이 없다');
	h.sync({ revision: 5, segment: props(box, { ...box, x: 64 }, late), preview: { ...h.preview, result: { ...h.preview.result, progress: 1, seq: 6 } } });
	h.tools.choose([1]);
	h.sync({ preview: null });
	h.sync({ revision: 6, segment: props(box, late) });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: [] }));
	h.sync({ preview: h.preview });
	expect(h.publish).toHaveBeenLastCalledWith(none);
});

it('쓰는 버전이 바뀌면 상자 수가 같아도 고른 것을 잊고, 같은 버전의 값만 바뀌면 이어서 고른다', () => {
	const h = start();
	const at = (used: string, more: object): EditorView['segment'] => ({ ...segment, props: { boxes: JSON.parse(JSON.stringify([{ ...box, ...more }])) }, beats: [{ at: 1 }],
		takes: ['before', 'after'].map((id) => id === used ? { id, name: id, use: true } : { id, name: id, scene: 'free-layout', sceneVersion: 1, seed: 1, props: {}, beats: [] }) });
	h.sync({ revision: 2, segment: at('after', {}) });
	h.tools.choose([0]);
	h.sync({ revision: 3, segment: at('after', { x: 44 }) });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [0], chosen: [0] }));
	// 버전 적용을 되돌리거나 다시 한다. 앞 버전의 상자는 아직 나타나지 않았다
	for (const [revision, used, more] of [[4, 'before', { appear: 1 }], [5, 'after', { x: 44 }]] as const) {
		h.sync({ revision, segment: at(used, more) });
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [], chosen: [] }));
		h.tools.choose([0]);
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: [0] }));
	}
});

it('새 그림을 기다리는 동안에도 고른 상자의 ⌘X와 ⌘D는 넘긴다. 번호의 주인이 불분명하거나 누른 상자를 아직 못 정했으면 막는다', () => {
	const h = start();
	const blocked = () => [new Event('cut', { cancelable: true }), new KeyboardEvent('keydown', { code: 'KeyD', metaKey: true, cancelable: true })].map((event) => {
		h.cover.dispatchEvent(event);
		return event.defaultPrevented;
	});
	const props = (...boxes: object[]): EditorView['segment'] => ({ ...segment, props: { boxes: JSON.parse(JSON.stringify(boxes)) } });
	h.tools.choose([0]);
	h.sync({ revision: 2, segment: props(box, { ...box, x: 64 }), preview: null });
	h.tools.choose([1]);
	expect(blocked()).toEqual([false, false]);
	// 편집 자료가 앞서 있으면 아직 맞춰 보지 못했다
	h.update({ revision: 3 });
	expect(blocked()).toEqual([true, true]);
	h.sync({ revision: 3, segment: props(box, { ...box, x: 700 }) });
	expect(blocked()).toEqual([false, false]);
	h.pointer('pointerdown');
	h.sync({ revision: 4, segment: props(box) });
	expect(blocked()).toEqual([true, true]);
});

it('놓기를 확인하는 동안에는 고른 상자의 ⌘X와 ⌘D도 막는다', () => {
	const h = start();
	h.drop();
	for (const event of [new Event('cut', { cancelable: true }), new KeyboardEvent('keydown', { code: 'KeyD', metaKey: true, cancelable: true })]) {
		h.cover.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(true);
	}
});

it('되돌려서 고른 번호에 온 상자가 보이지 않으면 그 번호를 놓았다고 한 번 알린다', () => {
	const h = start();
	const props = (...boxes: object[]): EditorView['segment'] => ({ ...segment, props: { boxes: JSON.parse(JSON.stringify(boxes)) }, beats: [{ at: 1 }] });
	const late = { ...box, x: 700, appear: 1 };
	h.sync({ revision: 2, segment: props(box, { ...box, x: 64 }, late) });
	h.tools.choose([1]);
	h.publish.mockClear();
	h.sync({ revision: 3, segment: props(box, late), preview: null });
	expect(h.publish.mock.calls.every(([state]) => state.lost === null)).toBe(true);
	h.sync({ preview: h.preview });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [], chosen: [], lost: 1 }));
	h.tools.choose([]);
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ lost: null }));
});

it('덮개에서는 잘라 내기와 ⌘D를 받아 막아 구간 단축키로 넘기지 않는다', () => {
	const h = start();
	const events = [new Event('cut', { cancelable: true }), ...[{ metaKey: true }, { ctrlKey: true }].map((modifier) =>
		new KeyboardEvent('keydown', { key: 'd', code: 'KeyD', cancelable: true, ...modifier }))];
	for (const event of events) {
		h.cover.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(true);
	}
	expect(h.commit).not.toHaveBeenCalled();
});

describe('여러 상자 고르기', () => {
	// 누른 자리 (100, 100)에서 화면의 1.25px가 장면의 1px이다. 셋은 가로로 나란하다
	const row = [{ ...box, rotation: 0, x: 60, y: 60, width: 80 }, { ...box, rotation: 0, x: 260, y: 70, width: 80 }, { ...box, rotation: 0, x: 560, y: 90, width: 80 }];
	const AT = [0, 250, 625];
	const props = (...boxes: object[]): EditorView['segment'] => ({ ...segment, props: { boxes: JSON.parse(JSON.stringify(boxes)) }, beats: [{ at: 1 }] });
	function open(boxes: object[] = row) {
		const h = start();
		h.sync({ revision: 2, segment: props(...boxes) });
		const press = (at: number, more: MouseEventInit = {}, by = 0) => {
			h.pointer('pointerdown', at, 1, undefined, more);
			if (by) h.pointer('pointermove', at + by, 1, undefined, more);
			h.pointer('pointerup', at + by, 1, undefined, more);
		};
		const key = (key: string, more: KeyboardEventInit = {}) => {
			const event = new KeyboardEvent('keydown', { key, cancelable: true, ...more });
			h.cover.dispatchEvent(event);
			return event;
		};
		/** 지금 그린 마지막 자리를 그렸다고 답한다 */
		const drawn = () => h.reply({ ...stamp, type: 'free-layout-drawn', batch: layout.batch, serial: h.commands.at(-1)?.serial });
		const picks = () => h.publish.mock.lastCall?.[0].picks;
		return { ...h, press, key, drawn, picks };
	}

	it('Shift를 누른 채 누르면 하나씩 더하고 빼며, 여럿을 고르면 손잡이를 거둔다', () => {
		const h = open();
		h.press(AT[0]);
		expect(h.commands.at(-1)).toMatchObject({ picks: [0], handles: true });
		h.press(AT[2], { shiftKey: true });
		h.press(AT[1], { shiftKey: true });
		expect(h.commands.at(-1)).toMatchObject({ picks: [0, 2, 1], handles: false });
		h.press(AT[2], { shiftKey: true });
		expect(h.picks()).toEqual([0, 1]);
		// 빈 곳을 Shift와 함께 눌러도 고른 것을 잃지 않고, 그냥 누르면 푼다
		h.press(450, { shiftKey: true });
		expect(h.picks()).toEqual([0, 1]);
		h.press(450);
		expect(h.picks()).toEqual([]);
		expect(h.commit).not.toHaveBeenCalled();
	});
	it('여러 개 고르기를 켜면 손가락으로 누를 때마다 더하고 뺀다. 떨린 손은 옮기지 않고, Escape는 고르기도 끝낸다', () => {
		const h = open();
		h.tools.gather();
		h.press(AT[0]);
		h.press(AT[1], {}, 8);
		expect(h.picks()).toEqual([0, 1]);
		h.press(AT[0], {}, 8);
		expect(h.picks()).toEqual([1]);
		expect(h.commands.at(-1)).toMatchObject({ handles: false });
		expect(h.commit).not.toHaveBeenCalled();
		h.key('Escape');
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [], several: false }));
	});
	it('고른 것 하나를 끌면 모두 사이를 지키며 한 번에 옮기고, 끌지 않고 떼면 그것만 고른다', () => {
		const h = open();
		h.tools.choose([0, 1]);
		h.press(AT[1], {}, 50);
		expect(h.commands.at(-1)).toMatchObject({ picks: [0, 1], rects: [{ x: 100, y: 60 }, { x: 300, y: 70 }] });
		expect(h.commit).not.toHaveBeenCalled();
		h.drawn();
		expect(h.commit).toHaveBeenCalledExactlyOnceWith({ kind: 'setProps', id: 'one', props: { boxes: [{ ...row[0], x: 100 }, { ...row[1], x: 300 }, row[2]] } });
		expect(h.picks()).toEqual([0, 1]);
		h.press(AT[0]);
		expect(h.picks()).toEqual([0]);
		expect(h.commit).toHaveBeenCalledOnce();
	});
	it.each(['Escape', 'blur', 'pointercancel'])('끌던 여럿과 둘러 고르던 손은 %s에서 누르기 전으로 돌아간다', (way) => {
		const h = open();
		const stop = () => way === 'Escape' ? h.key('Escape') : way === 'blur' ? h.cover.blur() : h.pointer(way);
		h.cover.focus();
		h.tools.choose([0, 2]);
		h.pointer('pointerdown', AT[0]);
		h.pointer('pointermove', AT[0] + 60);
		stop();
		h.pointer('pointerup', AT[0] + 60);
		expect(h.commands.at(-1)).toMatchObject({ picks: [0, 2], rects: null });
		h.cover.focus();
		h.pointer('pointerdown', 450);
		h.pointer('pointermove', -150);
		stop();
		h.pointer('pointerup', -150);
		expect(h.commands.at(-1)).toMatchObject({ picks: [0, 2], area: null });
		expect(h.commit).not.toHaveBeenCalled();
	});
	it('빈 곳에서 끌면 다 든 상자만 고르고, Shift를 누르면 앞에 고른 것에 더한다', () => {
		const h = open();
		h.pointer('pointerdown', 450, 1, undefined, { clientY: 60 });
		h.pointer('pointermove', 200, 1, undefined, { clientY: 300 });
		expect(h.commands.at(-1)).toMatchObject({ picks: [1], area: { width: 200, height: 192 } });
		// 왼쪽 상자는 반만 들었다
		h.pointer('pointermove', 0, 1, undefined, { clientY: 300 });
		expect(h.commands.at(-1)).toMatchObject({ picks: [1] });
		h.pointer('pointerup', -80, 1, undefined, { clientY: 300 });
		expect(h.commands.at(-1)).toMatchObject({ picks: [0, 1], area: null });
		h.pointer('pointerdown', 750, 1, undefined, { clientY: 60, shiftKey: true });
		h.pointer('pointerup', 500, 1, undefined, { clientY: 400, shiftKey: true });
		expect(h.picks()).toEqual([0, 1, 2]);
		expect(h.commit).not.toHaveBeenCalled();
	});
	it('키보드로 하나를 건너뛰고 더하며, 방향키는 모두 옮기고 크기는 바꾸지 않는다', () => {
		const h = open();
		h.key('Enter');
		h.key('Enter', { shiftKey: true });
		expect(h.picks()).toEqual([2, 1]);
		h.key(' ', { shiftKey: true });
		expect(h.picks()).toEqual([2]);
		h.key('Enter', { shiftKey: true });
		expect(h.picks()).toEqual([2, 0]);
		h.key(' ', { shiftKey: true });
		h.key(' ', { shiftKey: true });
		expect(h.picks()).toEqual([2, 0]);
		expect(h.key('ArrowRight', { altKey: true }).defaultPrevented).toBe(true);
		expect(h.commit).not.toHaveBeenCalled();
		h.key('ArrowDown', { shiftKey: true });
		expect(h.commit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ props: { boxes: [{ ...row[0], y: 70 }, row[1], { ...row[2], y: 100 }] } }));
		h.key('Escape');
		expect(h.picks()).toEqual([]);
	});
	it('정렬과 간격은 고른 것만 연산 하나로 옮기고, 새 그림이 오기 전에 이어 눌러도 앞의 결과에서 셈한다', () => {
		const h = open([...row, { ...box, x: 5, y: 400 }]);
		h.tools.choose([2, 0, 1]);
		h.commit.mockImplementationOnce(() => true);
		h.tools.align('top', 'picks');
		const level = row.map((one) => ({ ...one, y: 60 }));
		const rest = { ...box, x: 5, y: 400 };
		expect(h.commit).toHaveBeenLastCalledWith({ kind: 'setProps', id: 'one', props: { boxes: [...level, rest] } });
		h.sync({ revision: 3, segment: props(...level, rest), preview: null });
		expect(h.picks()).toEqual([2, 0, 1]);
		h.tools.distribute('x');
		expect(h.commit).toHaveBeenLastCalledWith({ kind: 'setProps', id: 'one', props: { boxes: [level[0], { ...level[1], x: 310 }, level[2], rest] } });
		expect(h.commit).toHaveBeenCalledTimes(2);
	});
	it('자리가 모자라면 까닭을 알리고 옮기지 않으며, 이미 맞았으면 저장하지 않는다', () => {
		const tight = row.map((one, i) => ({ ...one, x: 40 + i * 60 }));
		const h = open(tight);
		h.tools.choose([0, 1, 2]);
		h.tools.distribute('x');
		expect(h.notify).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('가로로 40px'));
		h.tools.align('left', 'slide');
		expect(h.commit).toHaveBeenCalledOnce();
		h.commit.mockClear();
		h.sync({ revision: 3, segment: props(...tight.map((one) => ({ ...one, x: 0 }))) });
		h.tools.align('left', 'slide');
		expect(h.commit).not.toHaveBeenCalled();
	});
	it('고른 여럿을 한 번에 지우고 뺀 번호를 함께 넘긴다. 앞뒤 순서는 바꾸지 않는다', () => {
		const h = open();
		h.tools.choose([2, 0]);
		h.tools.layer(1);
		expect(h.commit).not.toHaveBeenCalled();
		h.key('Delete');
		expect(h.commit).toHaveBeenCalledExactlyOnceWith({ kind: 'setProps', id: 'one', props: { boxes: [row[1]] }, list: { at: '/boxes', remove: [0, 2] } });
		expect(h.picks()).toEqual([]);
	});
	it('목록이 바뀌면 같은 상자라고 할 수 있는 것만 고른 채로 두고, 보이지 않게 된 상자는 함께 옮기지 않게 놓는다', () => {
		const h = open();
		h.tools.choose([0, 1, 2]);
		// 가운데 상자를 지웠다. 마지막 상자는 번호가 바뀌어 놓는다
		h.sync({ revision: 3, segment: props(row[0], row[2]) });
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [0], chosen: [0], lost: 2 }));
		h.sync({ revision: 4, segment: props(row[0], row[2], { ...row[1], appear: 1 }) });
		if (!h.preview?.result) throw new Error('그림이 없다');
		h.sync({ preview: { ...h.preview, result: { ...h.preview.result, progress: 1, seq: 6 } } });
		h.tools.choose([0, 2]);
		expect(h.picks()).toEqual([0, 2]);
		h.sync({ preview: { ...h.preview, result: { ...h.preview.result, progress: 0, seq: 7 } } });
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [0], chosen: [0] }));
	});
	it('누르는 사이에 다시 그려도 새 그림에서 앞에 고른 것에 더한다', () => {
		const h = open();
		h.tools.choose([0]);
		h.pointer('pointerdown', AT[1], 1, undefined, { shiftKey: true });
		h.sync({ revision: 3, segment: props(...row), preview: null });
		h.sync({ preview: h.preview });
		expect(h.commands.at(-1)).toMatchObject({ picks: [0, 1], rects: null });
	});
	it.each(['그리던 중', '누르며 글을 확정한 때'])('Shift로 빼는 사이에 다시 그려도(%s) 뺀 상자는 다시 고르지 않는다', (when) => {
		const h = open();
		h.tools.choose([0, 1, 2]);
		const typed = props(row[0], row[1], { ...row[2], x: 575 });
		if (when === '그리던 중') h.pointer('pointerdown', AT[0], 1, undefined, { shiftKey: true });
		else {
			// 덮개가 초점을 받으면 앞의 칸이 수를 확정한다
			h.cover.addEventListener('focus', () => h.update({ revision: 3, segment: typed, preview: null }), { once: true });
			h.pointer('pointerdown', AT[0], 1, undefined, { shiftKey: true });
			// 잘라내기와 복제는 새 그림을 기다리지 않고 chosen을 읽는다
			expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [0, 1, 2], chosen: [1, 2] }));
		}
		h.sync({ revision: 3, segment: typed, preview: null });
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: [1, 2] }));
		h.pointer('pointerup', AT[0], 1, undefined, { shiftKey: true });
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: [1, 2] }));
		h.sync({ preview: h.preview });
		expect(h.picks()).toEqual([1, 2]);
		h.key('Delete');
		expect(h.commit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ list: { at: '/boxes', remove: [1, 2] } }));
	});
	it.each([[[0, 1, 2], [1, 2]], [[1], [1, 0]]])('그림을 기다리는 사이 저장이 잠겼다 풀려도 Shift로 더하거나 뺀 결과가 남는다 %j → %j', (before, after) => {
		const h = open();
		h.tools.choose(before);
		h.cover.addEventListener('focus', () => h.update({ revision: 3, preview: null }), { once: true });
		h.pointer('pointerdown', AT[0], 1, undefined, { shiftKey: true });
		h.sync({ writable: false });
		// 잠긴 동안에는 정렬할 것이 없어 단추가 꺼진다
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: after, aim: [] }));
		h.sync({ writable: true, preview: h.preview });
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: after, chosen: after, aim: after }));
	});
	it('Shift로 더하고 새 그림이 오기 전에도 정렬 메뉴가 세는 상자를 그대로 옮긴다', () => {
		const h = open();
		h.tools.choose([1]);
		h.cover.addEventListener('focus', () => h.update({ revision: 3, preview: null }), { once: true });
		h.pointer('pointerdown', AT[0], 1, undefined, { shiftKey: true });
		h.sync({});
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [1], aim: [1, 0] }));
		h.tools.align('top', 'picks');
		const level = [row[0], { ...row[1], y: 60 }, row[2]];
		expect(h.commit).toHaveBeenCalledExactlyOnceWith({ kind: 'setProps', id: 'one', props: { boxes: level } });
		h.sync({ revision: 4, segment: props(...level) });
		h.sync({ preview: h.preview });
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [1, 0], chosen: [1, 0], aim: [1, 0] }));
	});
	it('정렬한 직후에도 옮길 상자를 센 채로 둔다. 잠깐이라도 0이 되면 정렬 단추가 꺼져 초점을 잃는다', () => {
		const h = open();
		h.tools.choose([1, 0]);
		h.commit.mockImplementationOnce(() => {
			h.update({ revision: 3, segment: props(row[0], { ...row[1], y: 60 }, row[2]), preview: null });
			return true;
		});
		h.tools.align('top', 'picks');
		expect(h.commit).toHaveBeenCalledOnce();
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: [1, 0], aim: [1, 0] }));
	});
	it('이 구간 밖만 바뀐 것을 합친 뒤에 고친 상자는 고른 채로 둔다', () => {
		const h = open();
		h.tools.choose([0, 1]);
		h.sync({ outside: 1 });
		h.sync({ revision: 3, segment: props(row[0], { ...row[1], y: 73 }, row[2]) });
		expect(h.picks()).toEqual([0, 1]);
	});
	it('바깥에서 바뀐 목록에서는 내용까지 그대로인 상자만 고른 채로 둔다. 하나를 골랐어도 같다', () => {
		const [a, b, c] = row, moved = { ...b, y: b.y + 25 };
		const h = open();
		h.tools.choose([0, 1]);
		h.sync({ revision: 3, outside: 1, segment: props(c, moved, a) });
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [], chosen: [], lost: 1 }));
		h.key('Delete');
		expect(h.commit).not.toHaveBeenCalled();
		h.tools.choose([2]);
		h.sync({ revision: 4, outside: 2, segment: props(a, moved, c) });
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [], chosen: [], lost: 2 }));
		h.tools.choose([0, 1, 2]);
		h.sync({ revision: 5, outside: 3, segment: props(a, b, c) });
		expect(h.picks()).toEqual([0, 2]);
		// 이 탭에서 고친 것은 그대로 따라간다
		h.sync({ revision: 6, segment: props({ ...a, x: 90 }, b, c) });
		expect(h.picks()).toEqual([0, 2]);
	});
	it('지난 판을 보는 동안의 목록으로는 고른 것을 놓지 않고, 그 판으로 되돌리면 견준다', () => {
		const h = open(), { deck } = h.view();
		const peek = { deck, now: deck, commit: 'c'.repeat(40), at: 0, difference: null, dropped: 0, blocked: null, unregistered: null };
		h.tools.choose([0, 1]);
		h.sync({ revision: 3, writable: false, peek, segment: props(row[2]) });
		h.sync({ revision: 4, writable: true, peek: null, segment: props(...row) });
		expect(h.picks()).toEqual([0, 1]);
		h.sync({ revision: 5, writable: false, peek, segment: props(row[2], row[1]) });
		h.sync({ revision: 6, outside: 1, writable: true, peek: null, segment: props(row[2], row[1]) });
		expect(h.picks()).toEqual([1]);
	});
	it('멈춤 지점을 옮기면 새 그림이 오기 전에도 거기서 보이지 않을 상자는 정렬하지 않는다', () => {
		const h = open([row[0], row[1], { ...row[2], appear: 1 }]);
		if (!h.preview?.result) throw new Error('그림이 없다');
		h.sync({ target: { segment: 'one', beat: 1 }, preview: { ...h.preview, result: { ...h.preview.result, progress: 1, seq: 6 } } });
		h.tools.choose([0, 1, 2]);
		h.sync({ target: { segment: 'one', beat: 0 }, preview: null });
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: [0, 1], lost: 2 }));
		h.tools.align('top', 'picks');
		expect(h.commit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ props: { boxes: [row[0], { ...row[1], y: 60 }, { ...row[2], appear: 1 }] } }));
		h.sync({ target: { segment: 'one', t: 0.5 }, preview: null });
		h.tools.align('left', 'picks');
		expect(h.commit).toHaveBeenCalledOnce();
	});
});

describe('끄는 동안의 안내선', () => {
	// 화면의 1.25px가 장면의 1px이다. 장면에서 12px 안쪽이면 이웃을 따른다
	const still = { ...box, rotation: 0, x: 400, y: 300, width: 200, height: 100 };
	const own = { ...box, rotation: 0, x: 60, y: 60, width: 80, height: 80 };
	function open(more: object[] = []) {
		const h = start();
		h.sync({ revision: 2, segment: { ...segment, props: { boxes: JSON.parse(JSON.stringify([own, still, ...more])) }, beats: [{ at: 1 }] } });
		h.cover.focus();
		const key = (type: string, init: KeyboardEventInit) => {
			const event = new KeyboardEvent(type, { cancelable: true, ...init });
			h.cover.dispatchEvent(event);
			return event;
		};
		/** 잡은 상자를 장면의 x로 옮긴다 */
		const to = (x: number, more: MouseEventInit = {}) => h.pointer('pointermove', (x - own.x) * 1.25, 1, undefined, more);
		return { ...h, key, to, now: () => h.commands.at(-1) };
	}

	it('이웃의 끝에 가까우면 그 자리에 그리고 선을 보이며, 놓으면 선을 지우고 그 자리를 저장한다', () => {
		const h = open();
		h.pointer('pointerdown');
		h.to(396);
		expect(h.now()).toMatchObject({ rects: [{ x: 400, y: 60 }], guides: [{ kind: 'line', axis: 'x', at: 400, low: 60, high: 400 }] });
		h.to(386);
		expect(h.now()).toMatchObject({ rects: [{ x: 386 }], guides: [] });
		h.pointer('pointerup', (397 - own.x) * 1.25);
		expect(h.now()).toMatchObject({ rects: [{ x: 400 }], guides: [] });
		h.reply({ ...stamp, type: 'free-layout-drawn', batch: layout.batch, serial: h.now()?.serial });
		expect(h.commit).toHaveBeenCalledExactlyOnceWith({ kind: 'setProps', id: 'one', props: { boxes: [{ ...own, x: 400 }, still] } });
	});
	it.each([1.5, 0.51, 0.27])('무대가 화면에서 %f배여도 같은 자리에 놓으면 같은 곳에 맞는다', (scale) => {
		const h = open();
		vi.mocked(h.frame.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 1280 * scale, 720 * scale));
		const at = (x: number) => ({ clientX: (x - own.x + 100) * scale, clientY: 100 * scale });
		h.pointer('pointerdown', 0, 1, undefined, at(own.x));
		h.pointer('pointermove', 0, 1, undefined, at(389));
		expect(h.now()).toMatchObject({ rects: [{ x: 400 }], guides: [{ at: 400 }] });
		h.pointer('pointermove', 0, 1, undefined, at(387));
		expect(h.now()?.rects?.[0].x).toBeCloseTo(387);
		expect(h.now()?.guides).toEqual([]);
	});
	it.each([1, 2])('화면 너비가 소수여서 플레이어의 너비가 반올림돼도 맞춤 거리의 경계에서 같은 자리에 놓는다. 상자 %i개', (count) => {
		const pair = { ...own, x: 160, y: 200 };
		const drop = (outer: number, scale: number, x: number) => {
			// 앞의 무대가 남아 있으면 그 덮개를 잡는다
			for (const dispose of cleanup.splice(0)) dispose();
			document.body.replaceChildren();
			const h = open([pair]);
			const inner = Math.round(outer);
			const result = h.preview?.result;
			if (!result) throw new Error('그림이 없다');
			Object.defineProperties(h.frame.contentWindow, { innerWidth: { value: inner }, innerHeight: { value: 500 } });
			h.sync({ preview: { ...result, pending: false, error: null, result: { ...result, seq: 6, layout: { ...result.layout, width: inner, height: 500, s: scale, batch: 3 } } } });
			vi.mocked(h.frame.getBoundingClientRect).mockReturnValue(new DOMRect(10.3, 7, outer, 500));
			if (count > 1) h.tools.choose([2, 0]);
			const at = (x: number) => ({ clientX: 10.3 + (x - own.x + 100) * scale, clientY: 7 + 100 * scale });
			h.pointer('pointerdown', 0, 1, undefined, at(own.x));
			h.pointer('pointermove', 0, 1, undefined, at(x));
			return h.now()?.rects?.map((rect) => rect.x);
		};
		for (const [x, to] of [[389, 400], [388, 400], [387, 387]]) {
			for (const [outer, scale] of [[890.265625, 890 / 1280], [488.5, 0.38055419921875], [655, 655 / 1280], [363.4, 364 / 1280]]) {
				expect(drop(outer, scale, x), `${outer} ${x}`).toEqual(count === 1 ? [to] : [to + 100, to]);
			}
		}
	});
	it('격자를 켰어도 이웃이 가까우면 이웃을 따르고, 멀면 격자를 따르며 선이 없다', () => {
		const h = open([{ ...still, x: 803, y: 500 }]);
		h.tools.snap();
		h.pointer('pointerdown');
		h.to(801);
		expect(h.now()).toMatchObject({ grid: true, rects: [{ x: 803, y: 60 }], guides: [{ at: 803 }] });
		h.to(700);
		expect(h.now()).toMatchObject({ rects: [{ x: 704, y: 60 }], guides: [] });
	});
	it.each([['metaKey', 'Meta'], ['ctrlKey', 'Control'], ['altKey', 'Alt']])('%s를 누르는 동안에는 격자에도 이웃에도 맞추지 않고, 손을 멈춘 채 누르고 떼어도 바로 바뀐다', (held, key) => {
		const h = open();
		h.tools.snap();
		h.pointer('pointerdown');
		h.to(398);
		expect(h.now()).toMatchObject({ rects: [{ x: 400 }] });
		expect(h.key('keydown', { key, [held]: true }).defaultPrevented).toBe(true);
		expect(h.now()).toMatchObject({ rects: [{ x: 398 }], guides: [] });
		h.to(397, { [held]: true });
		expect(h.now()).toMatchObject({ rects: [{ x: 397 }], guides: [] });
		h.key('keyup', { key });
		expect(h.now()).toMatchObject({ rects: [{ x: 400 }], guides: [{ axis: 'x', at: 400 }] });
		// 누른 채로도 취소한다
		h.key('keydown', { key, [held]: true });
		h.key('keydown', { key: 'Escape', [held]: true });
		expect(h.now()).toMatchObject({ rects: null, guides: [] });
		h.pointer('pointerup', 300);
		expect(h.commit).not.toHaveBeenCalled();
	});
	it.each(['Escape', 'blur', 'pointercancel'])('%s로 그만두면 선이 사라진다', (way) => {
		const h = open();
		h.pointer('pointerdown');
		h.to(398);
		expect(h.now()?.guides).toHaveLength(1);
		if (way === 'Escape') h.key('keydown', { key: way });
		else if (way === 'blur') h.cover.blur();
		else h.pointer(way);
		expect(h.now()).toMatchObject({ rects: null, guides: [] });
		expect(h.commit).not.toHaveBeenCalled();
	});
	it('누르며 손이 떨린 만큼으로는 이웃에 끌려가지 않고, 방향키도 1px씩 옮긴다', () => {
		const near = { ...still, x: 62, y: 400 };
		const h = open([near]);
		h.pointer('pointerdown');
		h.pointer('pointermove', 1);
		expect(h.now()).toMatchObject({ rects: [{ x: 60.8 }], guides: [] });
		h.key('keydown', { key: 'Escape' });
		h.tools.choose([0]);
		h.key('keydown', { key: 'ArrowRight' });
		expect(h.commit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ props: { boxes: [{ ...own, x: 61 }, still, near] } }));
	});
	it('여럿을 끌면 감싼 외곽을 맞추고, 함께 끄는 상자에는 맞추지 않는다', () => {
		const pair = { ...own, x: 160, width: 100 };
		const h = open([pair]);
		h.tools.choose([2, 0]);
		h.pointer('pointerdown');
		h.to(397);
		expect(h.now()).toMatchObject({ picks: [2, 0], rects: [{ x: 500, y: 60 }, { x: 400, y: 60 }] });
		// 감싼 외곽(400–600)의 왼쪽, 가운데, 오른쪽이 모두 맞는다
		expect(h.now()?.guides.map(({ at }) => at)).toEqual([400, 500, 600]);
	});
});

describe('자유 배치 상자 묶음', () => {
	it('아직 안 보이는 상자를 먼저 알리고 함께 옮긴다. 무대에는 보이는 상자만 보내고 한 번 더 누르면 하나만 고른다', () => {
		const h = start();
		const boxes = [{ ...box, group: 7 }, { ...box, x: 500, group: 0 }, { ...box, x: 800, group: 7, appear: 1 }];
		h.sync({ revision: 2, segment: { ...segment, props: { boxes }, beats: [{ at: 1 }] } });
		h.pointer('pointerdown');
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ later: 1, groupAction: 'ungroup' }));
		expect(h.commit).not.toHaveBeenCalled();
		h.pointer('pointermove', 50);
		h.pointer('pointerup', 50);
		const last = h.commands.at(-1);
		expect(last).toMatchObject({ picks: [0], handles: false, rects: [{ x: 80 }] });
		h.reply({ ...stamp, type: 'free-layout-drawn', batch: layout.batch, serial: last?.serial });
		expect(h.commit).toHaveBeenCalledExactlyOnceWith({ kind: 'setProps', id: 'one', props: { boxes: [{ ...boxes[0], x: 80 }, boxes[1], { ...boxes[2], x: 840 }] } });
		h.pointer('pointerdown');
		h.pointer('pointerup');
		expect(h.commands.at(-1)).toMatchObject({ picks: [0], handles: true });
	});
	it('묶고 풀 때 자리, 차례, 등장과 고르지 않은 상자는 건드리지 않는다', () => {
		const h = start();
		const boxes = [box, { ...box, x: 300 }, { ...box, x: 600 }].map((item) => ({ ...item, group: 0 }));
		h.sync({ revision: 2, segment: { ...segment, props: { boxes } } });
		h.tools.choose([2, 0]);
		h.tools.group('group');
		const edit = h.commit.mock.lastCall?.[0];
		if (edit?.kind !== 'setProps' || !Array.isArray(edit.props.boxes) || !edit.props.boxes.every(isBox)) throw new Error('상자 목록이 없다');
		const grouped = edit.props.boxes;
		const group = grouped[0].group;
		expect(group).toBeGreaterThan(0);
		expect(grouped).toEqual([{ ...boxes[0], group }, boxes[1], { ...boxes[2], group }]);
		h.sync({ revision: 3, segment: { ...segment, props: { boxes: grouped } } });
		h.tools.group('ungroup');
		expect(h.commit).toHaveBeenLastCalledWith({ kind: 'setProps', id: 'one', props: { boxes } });
	});
	it('상자를 옮긴 직후 새 그림이 오기 전에도 묶고 푼다. 덱을 못 쓰거나 아직 안 맞춘 자료면 하지 않는다', () => {
		const h = start();
		const boxes = [box, { ...box, x: 300 }, { ...box, x: 600 }].map((item) => ({ ...item, group: 0 }));
		h.sync({ revision: 2, segment: { ...segment, props: { boxes } } });
		h.tools.choose([0, 1]);
		h.sync({ revision: 3, preview: null });
		h.update({ revision: 4 });
		h.tools.group('group');
		h.sync({ writable: false });
		h.tools.group('group');
		expect(h.commit).not.toHaveBeenCalled();
		h.sync({ writable: true });
		h.commit.mockImplementation((edit) => {
			if (edit.kind === 'setProps') h.update({ revision: h.view().revision + 1, segment: { ...segment, props: edit.props } });
			return true;
		});
		const now = () => h.view().segment?.props.boxes;
		h.tools.group('group');
		const made = now();
		const group = Array.isArray(made) && isBox(made[0]) ? made[0].group : 0;
		expect(group).toBeGreaterThan(0);
		expect(made).toEqual([{ ...boxes[0], group }, { ...boxes[1], group }, boxes[2]]);
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: [0, 1], groupAction: 'ungroup' }));
		h.tools.group('ungroup');
		expect(now()).toEqual(boxes);
		h.sync({ preview: h.preview });
		expect(h.commands.at(-1)).toMatchObject({ picks: [0, 1] });
	});
});

it('아직 한 상자만 보일 때 풀었다가 되돌려도 묶음의 일부만 잡고 있지 않는다', () => {
	const h = start();
	const boxes = [{ ...box, group: 7 }, { ...box, group: 7, x: 500, appear: 1 }];
	const grouped = { ...segment, props: { boxes }, beats: [{ at: 1 }] };
	h.sync({ revision: 2, segment: grouped });
	h.pointer('pointerdown');
	h.pointer('pointerup');
	h.tools.group('ungroup');
	h.sync({ revision: 3, segment: { ...grouped, props: { boxes: boxes.map((item) => ({ ...item, group: 0 })) } } });
	h.sync({ revision: 4, segment: grouped });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ picks: [] }));
});

it('다른 칸의 글을 확정하는 사이 묶인 글 상자를 두 번 누르면 그 상자만 골라 글을 연다', () => {
	const h = start();
	const boxes = [{ ...box, x: 700, group: 7 }, { ...box, group: 7, kind: 'text', text: '글' }];
	h.sync({ revision: 2, segment: { ...segment, props: { boxes } } });
	h.pointer('pointerdown', 0, 1, 1000);
	h.sync({ revision: 3, preview: null });
	h.pointer('pointerup', 0, 1, 1040);
	h.pointer('pointerdown', 0, 1, 1100);
	h.pointer('pointerup', 0, 1, 1140);
	h.sync({ preview: h.preview });
	expect(h.commands.at(-1)).toMatchObject({ picks: [1] });
	expect(h.write).toHaveBeenCalledExactlyOnceWith(1);
});
