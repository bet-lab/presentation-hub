import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorView } from './editor.client.ts';
import { bindLayoutTools } from './free-layout-input.client.ts';
import type { LayoutCommandJson } from './free-layout.wire.ts';

const generation = { id: 'a'.repeat(16), player: '', scenes: {}, themes: {}, sceneMetas: { scenes: [{ id: 'free-layout', version: 2, name: '자유 배치', kind: 'slide' as const, fields: {}, anchors: [], beats: [], beatDur: 400, continuable: false, variantOf: null }] } };
const box = { x: 40, y: 60, width: 120, height: 80, rotation: 5, kind: 'shape', appear: 0, fill: '--color-accent' };
const segment = { id: 'one', scene: 'free-layout', sceneVersion: 2, props: { boxes: [box] }, beats: [], seed: 1 };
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
	const commit = vi.fn(() => true), notify = vi.fn(), publish = vi.fn(), write = vi.fn();
	const tools = bindLayoutTools(frame, { commit, notify, current: () => view }, publish, undefined, write);
	if (!tools) throw new Error('편집 도구가 없다');
	cleanup.push(tools.dispose);
	tools.sync(view);
	const pointer = (type: string, dx = 0, id = 1, time?: number) => {
		const event = new MouseEvent(type, { clientX: 165 + dx, clientY: 155, button: 0, cancelable: true });
		Object.assign(event, { isPrimary: id === 1, pointerId: id, pointerType: 'touch' });
		if (time !== undefined) Object.defineProperty(event, 'timeStamp', { value: time });
		cover.dispatchEvent(event);
	};
	function drop() {
		pointer('pointerdown');
		pointer('pointermove', 30);
		pointer('pointerup', 50);
		const last = commands.at(-1);
		if (!last?.rect) throw new Error('놓을 자리 없음');
		return { ...stamp, type: 'free-layout-drawn', batch: layout.batch, serial: last.serial };
	}
	const reply = (data: unknown, from: Window = source, origin = location.origin) =>
		window.dispatchEvent(new MessageEvent('message', { source: from, origin, data }));
	const update = (change: Partial<EditorView>) => { view = { ...view, ...change }; };
	/** 편집 판이 바뀌면 새 그림이 올 때까지 앞 그림을 쓰지 않는다. */
	const sync = (change: Partial<EditorView>) => { update(change); tools.sync(view); };
	const { preview } = view;
	return { frame, cover, commands, tools, pointer, drop, reply, commit, notify, publish, write, update, sync, preview };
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
		expect(moved).toMatchObject({ pick: 1, rect: { y: 60 } });
		expect(moved?.rect?.x).toBeCloseTo(20 + 90 / 1.25 / 0.9, 6);
		h.cover.blur();
		// 상자는 덱의 720 이 아니라 구간의 800 까지 내려간다
		h.tools.choose(0);
		for (let i = 0; i < 20; i++) h.cover.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true }));
		expect(h.commit).toHaveBeenLastCalledWith(expect.objectContaining({ props: { boxes: [expect.objectContaining({ y: 570 }), expect.anything()] } }));
	});
	it('겹치는 차례를 바꾸거나 상자를 지우면 어느 상자였는지 함께 넘긴다', () => {
		const h = start();
		const [back, front] = [{ ...box, x: 1 }, { ...box, x: 2 }];
		h.sync({ revision: 2, segment: { ...segment, props: { boxes: [back, front] } } });
		h.tools.choose(0);
		h.tools.layer(1);
		expect(h.commit).toHaveBeenLastCalledWith({ kind: 'setProps', id: 'one', props: { boxes: [front, back] }, list: { at: '/boxes', move: [0, 1] } });
		h.tools.choose(1);
		h.cover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' }));
		expect(h.commit).toHaveBeenLastCalledWith({ kind: 'setProps', id: 'one', props: { boxes: [back] }, list: { at: '/boxes', remove: 1 } });
	});
	it('무대에서 Enter를 누를 때마다 위에 그린 상자부터 하나씩 아래로 고르고, 맨 아래 다음은 맨 위로 돌아온다', () => {
		const h = start();
		h.sync({ revision: 2, segment: { ...segment, props: { boxes: [box, { ...box, x: 1 }, { ...box, appear: 1 }, { ...box, x: 2 }] } } });
		const picks = Array.from({ length: 4 }, () => {
			h.cover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
			return h.commands.at(-1)?.pick;
		});
		// 아직 나타나지 않은 셋째 상자는 건너뛴다
		expect(picks).toEqual([3, 1, 0, 3]);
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
		expect(h.commands.at(-1)).toMatchObject({ rect: { x: words.x, y: words.y } });
	});
	it('응답이 없어도 원위치로 돌아오고 늦은 응답과 다음 놓기를 구분한다', () => {
		vi.useFakeTimers();
		const h = start();
		const late = h.drop();
		vi.advanceTimersByTime(2001);
		expect(h.notify).toHaveBeenCalledOnce();
		expect(h.commands.at(-1)).toMatchObject({ pick: null, rect: null });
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
		h.tools.choose(0);
		h.pointer('pointerdown', 0, 1, 1000);
		redraw(3, boxes);
		h.pointer('pointerup', 0, 1, 1040);
		h.pointer('pointerdown', 0, 1, 1100);
		h.pointer('pointerup', 0, 1, 1140);
		expect(h.write).not.toHaveBeenCalled();
		h.sync({ preview: h.preview });
		expect(h.commands.at(-1)).toMatchObject({ pick: 1 });
		expect(h.write).toHaveBeenCalledExactlyOnceWith(1);

		// 한 번만 눌렀으면 고르기만 하고, 그사이 다른 칸으로 옮겨 갔으면 초점을 빼앗지 않는다
		h.tools.choose(0);
		h.pointer('pointerdown', 0, 1, 5000);
		redraw(4, boxes);
		h.sync({ preview: h.preview });
		expect(h.commands.at(-1)).toMatchObject({ pick: 1 });
		h.tools.choose(0);
		h.pointer('pointerdown', 0, 1, 9000);
		redraw(5, boxes);
		h.pointer('pointerdown', 0, 1, 9100);
		h.cover.dispatchEvent(new FocusEvent('blur'));
		h.sync({ preview: h.preview });
		// 그 번호에 다른 상자가 와 있으면 고르지 않는다
		h.tools.choose(1);
		h.pointer('pointerdown', 0, 1, 12000);
		redraw(6, [words, { ...box, x: 700 }]);
		h.sync({ preview: h.preview });
		expect(h.commands.at(-1)).toMatchObject({ pick: null });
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
		h.tools.choose(0);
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
			expect(h.commands.at(-1)).toMatchObject({ pick: 0, rect: null });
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
		expect(h.commands.at(-1)).toMatchObject({ pick: null, rect: null });
	});
	it('누르는 사이에 다시 그리면 새 그림에서 누른 상자를 고른다. 상자가 바뀌었거나 끌던 중이면 고르지 않는다', () => {
		const h = start();
		const other = { ...box, x: 700 };
		const press = (revision: number, boxes: (typeof box)[], dx = 0) => {
			h.tools.choose(0);
			h.pointer('pointerdown');
			if (dx) h.pointer('pointermove', dx);
			h.sync({ revision, segment: { ...segment, props: { boxes } }, preview: null });
			h.sync({ preview: h.preview });
			return h.commands.at(-1)?.pick;
		};
		press(2, [other, box]);
		expect(press(3, [other, box])).toBe(1);
		expect(press(4, [box, other])).toBe(null);
		press(5, [other, box]);
		// 고치던 상자를 다시 눌렀으면 자리가 달라져도 같은 상자다
		expect(press(6, [other, { ...box, x: 60 }])).toBe(1);
		expect(press(7, [other, { ...box, x: 60 }], 30)).toBe(0);
	});
	it('초점을 잃은 칸이 누르는 그 자리에서 글을 확정해도 새 그림에서 누른 상자를 고르고, 그 전에는 고른 상자를 바꾸지 않는다', () => {
		const h = start();
		h.sync({ revision: 2, segment: { ...segment, props: { boxes: [{ ...box, x: 700 }, box] } } });
		h.tools.choose(0);
		h.cover.addEventListener('focus', () => h.update({ revision: 3, preview: null }), { once: true });
		h.publish.mockClear();
		h.pointer('pointerdown');
		h.sync({});
		h.pointer('pointerup');
		expect(h.publish.mock.calls.map(([state]) => state.pick)).not.toContain(1);
		h.sync({ preview: h.preview });
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ pick: 1 }));
		expect(h.commands.at(-1)).toMatchObject({ pick: 1, rect: null });
	});
	it('다시 그리는 동안 고른 상자는 새 그림이 온 뒤에 고르고 지금 보이지 않는 상자는 고르지 않는다', () => {
		const h = start();
		h.sync({ revision: 2, preview: null });
		const sent = h.commands.length;
		h.tools.choose(0);
		expect(h.commands).toHaveLength(sent);
		h.sync({ preview: h.preview });
		expect(h.commands.at(-1)).toMatchObject({ pick: 0, rect: null });
		h.tools.choose(1);
		expect(h.commands.at(-1)).toMatchObject({ pick: null, rect: null });
	});
	it.each([{ writable: false }, { workspace: 'other' }])('기다리는 사이 편집할 수 없게 되거나 편집 대상이 바뀌면 고르지 않는다 %j', (change) => {
		const h = start();
		h.sync({ revision: 2, preview: null });
		h.tools.choose(0);
		h.sync(change);
		const sent = h.commands.length;
		h.sync({ writable: true, preview: h.preview });
		expect(h.commands.slice(sent).filter(({ pick }) => pick !== null)).toEqual([]);
	});
	it.each(['pointermove', 'pointerup'])('끌거나 놓기를 기다리는 사이 구간이 바뀌면 앞 구간의 선택을 새 구간의 것으로 알리지 않는다 %s', (last) => {
		const h = start();
		h.tools.choose(0);
		h.pointer('pointerdown');
		h.pointer(last, 50);
		h.publish.mockClear();
		h.sync({ segment: { ...segment, id: 'two' }, target: { segment: 'two', beat: 0 }, preview: null });
		expect(h.publish.mock.calls.map(([state]) => [state.segment, state.pick])).toEqual([['one', 0], ['two', null]]);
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
	h.tools.choose(1);
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ pick: null, chosen: 1 }));
	expect(cut()).toBe(false);
	h.sync({ preview: at(1) });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ pick: 1, chosen: 1 }));
	h.sync({ preview: at(0) });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ pick: null, chosen: 1 }));
	h.cover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ pick: null, chosen: null }));
	expect(cut()).toBe(true);
	h.sync({ preview: at(1) });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ pick: null, chosen: null }));
	// 새 그림이 오기 전에 고른 것도 바로 알린다. 앞서 고른 상자가 대신 잘리지 않는다
	h.tools.choose(0);
	h.sync({ revision: 3, preview: null });
	h.tools.choose(1);
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: 1 }));
	h.sync({ segment: { ...segment, id: 'two' }, target: { segment: 'two', beat: 0 } });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ segment: 'two', chosen: null }));
});

it('되돌려 같은 번호에 아직 나타나지 않은 다른 상자가 오면 그 상자를 고른 것으로 보지 않고, 내용만 고친 상자는 계속 고른다', () => {
	const h = start();
	const late = { ...box, x: 700, appear: 1 };
	const boxes = (revision: number, ...items: object[]) => h.sync({ revision, segment: { ...segment, props: { boxes: JSON.parse(JSON.stringify(items)) }, beats: [{ at: 1 }] } });
	boxes(2, box, { ...box, x: 64 }, late);
	h.tools.choose(1);
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ pick: 1, chosen: 1 }));
	// 새 그림이 오기 전에도 잘못 자르지 않는다
	h.update({ preview: null });
	boxes(3, box, late);
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: null }));
	h.sync({ preview: h.preview });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ pick: null, chosen: null }));
	h.tools.choose(1);
	boxes(4, box, { ...late, x: 710 });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ pick: null, chosen: 1 }));
	// 풀겠다는 뜻은 새 그림을 기다리는 동안에도 받는다
	h.sync({ preview: null });
	h.cover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
	h.sync({ preview: h.preview });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ pick: null, chosen: null }));
});

it('새 그림을 기다리는 동안 복제하고 되돌리거나 멈춤점을 옮기고 되돌려도, 같은 번호에 온 숨은 상자를 고르지 않는다', () => {
	const late = { ...box, x: 700, appear: 1 };
	const props = (...boxes: object[]): EditorView['segment'] => ({ ...segment, props: { boxes: JSON.parse(JSON.stringify(boxes)) }, beats: [{ at: 1 }] });
	const none = expect.objectContaining({ pick: null, chosen: null });
	const h = start();
	h.sync({ revision: 2, segment: props(box, late) });
	h.tools.choose(0);
	// 복제한 상자가 그려지기 전에 되돌린다
	h.sync({ revision: 3, segment: props(box, { ...box, x: 64 }, late), preview: null });
	h.tools.choose(1);
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: 1 }));
	h.sync({ revision: 4, segment: props(box, late) });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: null }));
	h.sync({ preview: h.preview });
	expect(h.publish).toHaveBeenLastCalledWith(none);
	// 다 펼친 자리에서 고른 뒤 앞의 멈춤점으로 옮기고, 그 그림이 오기 전에 되돌린다
	if (!h.preview?.result) throw new Error('그림이 없다');
	h.sync({ revision: 5, segment: props(box, { ...box, x: 64 }, late), preview: { ...h.preview, result: { ...h.preview.result, progress: 1, seq: 6 } } });
	h.tools.choose(1);
	h.sync({ preview: null });
	h.sync({ revision: 6, segment: props(box, late) });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: null }));
	h.sync({ preview: h.preview });
	expect(h.publish).toHaveBeenLastCalledWith(none);
});

it('쓰는 버전이 바뀌면 상자 수가 같아도 고른 것을 잊고, 같은 버전의 값만 바뀌면 이어서 고른다', () => {
	const h = start();
	const at = (used: string, more: object): EditorView['segment'] => ({ ...segment, props: { boxes: JSON.parse(JSON.stringify([{ ...box, ...more }])) }, beats: [{ at: 1 }],
		takes: ['before', 'after'].map((id) => id === used ? { id, name: id, use: true } : { id, name: id, scene: 'free-layout', sceneVersion: 1, seed: 1, props: {}, beats: [] }) });
	h.sync({ revision: 2, segment: at('after', {}) });
	h.tools.choose(0);
	h.sync({ revision: 3, segment: at('after', { x: 44 }) });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ pick: 0, chosen: 0 }));
	// 버전 적용을 되돌리거나 다시 한다. 앞 버전의 상자는 아직 나타나지 않았다
	for (const [revision, used, more] of [[4, 'before', { appear: 1 }], [5, 'after', { x: 44 }]] as const) {
		h.sync({ revision, segment: at(used, more) });
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ pick: null, chosen: null }));
		h.tools.choose(0);
		expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ chosen: 0 }));
	}
});

it('새 그림을 기다리는 동안에도 고른 상자의 ⌘X와 ⌘D는 넘긴다. 번호의 주인이 불분명하거나 누른 상자를 아직 못 정했으면 막는다', () => {
	const h = start();
	const blocked = () => [new Event('cut', { cancelable: true }), new KeyboardEvent('keydown', { code: 'KeyD', metaKey: true, cancelable: true })].map((event) => {
		h.cover.dispatchEvent(event);
		return event.defaultPrevented;
	});
	const props = (...boxes: object[]): EditorView['segment'] => ({ ...segment, props: { boxes: JSON.parse(JSON.stringify(boxes)) } });
	h.tools.choose(0);
	h.sync({ revision: 2, segment: props(box, { ...box, x: 64 }), preview: null });
	h.tools.choose(1);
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
	h.tools.choose(1);
	h.publish.mockClear();
	h.sync({ revision: 3, segment: props(box, late), preview: null });
	expect(h.publish.mock.calls.every(([state]) => state.lost === null)).toBe(true);
	h.sync({ preview: h.preview });
	expect(h.publish).toHaveBeenLastCalledWith(expect.objectContaining({ pick: null, chosen: null, lost: 1 }));
	h.tools.choose(null);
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
