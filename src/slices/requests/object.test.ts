/** 무대가 답한 물체를 요청에 적을 꼴로 바꾸는 일과, 묻고 답을 기다리는 차례를 본다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createObjectFinder, objectJson, objectRegion } from './object.client.ts';
import { codeName, objectName } from './object.values.ts';
import type { FoundObjectJson } from './object.wire.ts';

const canvas = { w: 1280, h: 720 };
const code = { file: 'scenes/load/mount.ts', line: 7, nth: 2, of: 4, by: [{ file: 'scenes/load/chart.ts', line: 30 }] };
const bar: FoundObjectJson = { name: '막대', id: '2', data: { 값: '41 kW' }, from: '/values/1', code, rect: { x: 100, y: 80, w: 40, h: 200 } };
const plain: FoundObjectJson = {
	name: '사각형', id: null, data: {}, from: null, code: { file: 'scenes/load/mount.ts', line: 7, nth: null, of: null, by: [] }, rect: bar.rect
};

describe('요청에 적을 꼴', () => {
	it('아는 것은 그대로 적고 모르는 칸은 적지 않는다', () => {
		expect(objectJson(bar)).toStrictEqual({ name: '막대', id: '2', data: { 값: '41 kW' }, from: '/values/1', code });
		expect(objectJson(plain)).toStrictEqual({ name: '사각형', code: { file: 'scenes/load/mount.ts', line: 7 } });
		expect(objectJson({ ...plain, code: null })).toStrictEqual({ name: '사각형' });
	});

	it('영역은 물체의 둘레를 캔버스 안으로 자른 것이고, 보이는 몫이 없으면 고르지 못한다', () => {
		expect(objectRegion(bar, canvas)).toEqual({ x: 100, y: 80, w: 40, h: 200 });
		expect(objectRegion({ ...bar, rect: { x: -10, y: 700, w: 40, h: 200 } }, canvas)).toEqual({ x: 0, y: 700, w: 30, h: 20 });
		expect(objectRegion({ ...bar, rect: { x: 1280, y: 80, w: 40, h: 200 } }, canvas)).toBeNull();
	});

	it('화면에서는 이름과 번호로 부르고, 줄은 장면 폴더의 이름부터 적는다', () => {
		expect([objectName({ name: '막대', id: '2' }), objectName({ name: '사각형' })]).toEqual(['막대 2', '사각형']);
		expect(codeName(code)).toBe('load/mount.ts 7번째 줄 (4개 중 2번째)');
		expect(codeName({ file: 'hub/src/scenes/title/Scene.svelte', line: 3 })).toBe('title/Scene.svelte 3번째 줄');
	});
});

describe('무대에 묻는 차례', () => {
	const layout = { s: 1, ox: 0, oy: 0, width: 1280, height: 720, dpr: 1, batch: 1 };
	const picture = { layout, generation: 'g', document: 'd', segment: 'load', progress: 1, seq: 5 };
	const frame = document.createElement('iframe');
	let asked: { serial: number; x: number }[] = [];
	/** 실제 무대처럼 그림의 세대와 구간도 돌려준다. */
	const reply = (serial: number, object: FoundObjectJson | null, patch = {}) => window.dispatchEvent(new MessageEvent('message', {
		origin: location.origin, source: frame.contentWindow, data: { type: 'object-found', ...picture, serial, object, ...patch }
	}));
	const at = (x: number) => ({ x, y: 0 });

	beforeEach(() => {
		vi.useFakeTimers();
		document.body.append(frame);
		asked = [];
		if (!frame.contentWindow) throw new Error('시험의 결함: 무대의 창이 없다');
		vi.spyOn(frame.contentWindow, 'postMessage').mockImplementation((message: { serial: number; x: number }) => void asked.push(message));
	});
	afterEach(() => {
		frame.remove();
		vi.useRealTimers();
	});
	const finder = () => createObjectFinder({ frame: () => frame, picture: () => picture, canvas: () => canvas });

	it('답을 기다리는 사이 지나간 점은 마지막 것만 묻고 나머지는 못 찾은 것으로 끝낸다', async () => {
		const { find, close } = finder();
		const [first, passed, last] = [find(at(1)), find(at(2)), find(at(3))];
		expect(asked.map(({ x }) => x)).toEqual([1]);
		expect(await passed).toBeNull();
		reply(1, bar);
		expect(await first).toEqual({ object: objectJson(bar), region: bar.rect });
		expect(asked.map(({ x }) => x)).toEqual([1, 3]);
		reply(2, plain);
		expect((await last)?.object.name).toBe('사각형');
		close();
	});

	it('누르면 하던 물음을 버리고 바로 묻는다. 버린 물음의 늦은 답은 쓰지 않는다', async () => {
		const { find, press, close } = finder();
		const [before, queued, pressed] = [find(at(1)), find(at(2)), press(at(9))];
		expect(await Promise.all([before, queued])).toEqual([null, null]);
		expect(asked.map(({ x }) => x)).toEqual([1, 9]);
		reply(1, plain);
		reply(2, bar);
		expect((await pressed)?.object.name).toBe('막대');
		close();
	});

	it('답이 오지 않으면 못 찾은 것으로 끝낸다. 누른 물음은 더 오래 기다린다', async () => {
		const { find, press, close } = finder();
		const looked = find(at(1));
		vi.advanceTimersByTime(1000);
		expect(await looked).toBeNull();
		const pressed = press(at(2));
		vi.advanceTimersByTime(1000);
		reply(2, bar);
		expect((await pressed)?.object.name).toBe('막대');
		const lost = press(at(3));
		vi.advanceTimersByTime(10_000);
		expect(await lost).toBeNull();
		close();
	});

	it('그사이 그림이 바뀌었거나, 다른 창이나 다른 문서가 보낸 답이면 쓰지 않는다', async () => {
		const { find, close } = finder();
		const changed = find(at(1));
		reply(1, bar, { seq: 4 });
		vi.advanceTimersByTime(1000);
		expect(await changed).toBeNull();
		const waiting = find(at(2));
		window.dispatchEvent(new MessageEvent('message', {
			origin: location.origin, source: window, data: { type: 'object-found', ...picture, serial: 2, object: bar }
		}));
		window.dispatchEvent(new MessageEvent('message', {
			origin: location.origin, source: frame.contentWindow, data: { type: 'object-found', ...picture, document: 'other', serial: 2, object: bar }
		}));
		close();
		expect(await waiting).toBeNull();
	});

	it('같은 문서와 번호라도 다른 세대·구간·순번의 답은 건너뛰고 맞는 답을 기다린다', async () => {
		const { press, close } = finder();
		const hit = press(at(1));
		for (const patch of [{ generation: 'other' }, { segment: 'other' }, { seq: 4 }, { generation: undefined }]) reply(1, plain, patch);
		reply(1, bar);
		expect((await hit)?.object).toEqual(objectJson(bar));
		close();
	});

	it('연이어 누른 두 점에 답이 거꾸로 와도 두 점을 모두 받는다', async () => {
		const { press, close } = finder();
		const hits = [press(at(1)), press(at(2))];
		reply(2, plain);
		reply(1, bar);
		expect((await Promise.all(hits)).map((hit) => hit?.object.name)).toEqual(['막대', '사각형']);
		close();
	});

	it('선택 도구를 다시 열어도 앞 도구에 보낸 늦은 답과 섞이지 않는다', async () => {
		const old = finder();
		const gone = old.press(at(1));
		old.close();
		const current = finder();
		const next = current.press(at(2));
		reply(asked[0].serial, bar);
		reply(asked[1].serial, plain);
		expect([await gone, (await next)?.object.name]).toEqual([null, '사각형']);
		current.close();
	});
});
