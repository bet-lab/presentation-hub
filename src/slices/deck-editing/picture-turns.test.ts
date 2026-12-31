/** 고른 그림의 파일이나 크기를 읽는 동안 사람이 다른 일을 해도, 고른 칸에만 들어가거나 까닭을 남기는지 본다. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditorSession } from './editor-session.client.ts';
import { formatDeck, type DeckJson, type JsonObject } from './format.wire.ts';
import { changeProp, propAt, type FieldPath } from './inspector.client.ts';
import { closedToPictures } from './picture-insert.client.ts';
import { CHANGED, createPictureTurns, OUTRUN, type Show, type Shown } from './picture-turns.client.ts';
import type { FieldJson } from './ports.ts';

const number = (min: number, max: number): FieldJson => ({ kind: 'number', label: '수', description: null, min, max, step: null, unit: null });
const picture = (label: string): FieldJson => ({
	kind: 'variant', label, description: null, tag: 'kind', cases: { picture: {
		image: { kind: 'media', label, description: null, pixels: false },
		fit: { kind: 'select', label: '맞춤', description: null, options: ['fill', 'whole'] }, zoom: number(1, 8), centerX: number(0, 1), centerY: number(0, 1)
	} }
});
const generation = { id: '1'.repeat(16), player: '', scenes: {}, themes: {}, sceneMetas: { scenes: [{
	id: 'pair', version: 1, name: '두 그림', kind: 'slide' as const, anchors: [], beats: [], beatDur: 500, continuable: false, variantOf: null,
	fields: { title: { kind: 'text' as const, label: '제목', description: null }, left: picture('왼쪽'), right: picture('오른쪽') }
}] } };
const old = 'media:' + 'a'.repeat(64);
const side = { kind: 'picture', image: old, fit: 'fill', zoom: 2, centerX: 0.4, centerY: 0.4 };
const props: JsonObject = { title: '제목', left: side, right: side };
const row = (id: string) => ({ id, scene: 'pair', sceneVersion: 1, seed: 1, props, beats: [] });
const deck: DeckJson = { id: 'demo', v: 1, title: '덱', theme: 'default', canvas: { w: 1280, h: 720 }, segments: [row('one'), row('two')] };
const LEFT: FieldPath = ['left', 'image'], RIGHT: FieldPath = ['right', 'image'];
const nothing = { pinning: false, interactive: false, playing: false, previewing: false };

const stops: (() => void)[] = [];
afterEach(() => { for (const stop of stops.splice(0)) stop(); });

async function open(hold: '파일' | '크기' | null = null) {
	const state = { writable: true, shape: { w: 600, h: 900, own: true }, doing: nothing };
	const session = createEditorSession({
		id: deck.id, workspace: undefined, position: null, previews: {}, library: 0, notify() {}, tell() {}, generation, publish() {}, focus() {}, onposition() {},
		request: async (_, init = {}) => init.method === 'POST' ? new Response(null, { status: 204, headers: { 'x-deck-media': '3'.repeat(32) } }) :
			new Response(formatDeck(deck), { headers: { etag: '"' + 'b'.repeat(64) + '"', 'x-deck-writable': state.writable ? '1' : '0' } })
	});
	const { actions } = session;
	await session.saving.refresh();
	actions.select({ segment: 'one', beat: 0 });
	/** 붙들어 둔 읽기를 고른 차례로 */
	const held: (() => void)[] = [];
	const wait = () => new Promise<void>((resolve) => { held.push(resolve); });
	/** 떠 있는 창. 열린 차례로 적고 닫히면 뺀다 */
	const windows: { at: string; shown: Shown }[] = [];
	function openAt(at: string, show: Show) {
		const row = { at, shown: show(() => { windows.splice(windows.indexOf(row), 1); }) };
		windows.push(row);
		return row;
	}
	const turns = createPictureTurns(actions, {
		closed: () => closedToPictures(actions.current(), state.doing),
		ask(path, ref, show) { openAt(path[0] + ' ' + ref, show); return true; }
	}, async (ref) => {
		if (ref === old) return { w: 600, h: 900, own: true };
		if (hold === '크기') await wait();
		return state.shape;
	});
	stops.push(session.dispose, turns.dispose);
	function pick(path: FieldPath | undefined, name: string, replaces = true) {
		const file = new File([name], name + '.png', { type: 'image/png' }), read = file.arrayBuffer.bind(file), tell = vi.fn();
		let first = true;
		file.arrayBuffer = async () => {
			if (hold === '파일' && first) {
				first = false;
				await wait();
			}
			return read();
		};
		return { tell, taken: turns.take({ path, replaces, source: { file, kind: 'image' }, tell }) };
	}
	return {
		state, session, actions, turns, held, windows, openAt, pick,
		current: (id = 'one') => session.now().segments.find((segment) => segment.id === id)?.props,
		/** 창의 「취소」 */
		dismiss() { windows.splice(0).forEach(({ shown }) => shown.closed()); },
		/** 되돌릴 수 있는 만큼 되돌린 횟수 */
		undone() { let count = 0; while (session.step('undo')) count++; return count; }
	};
}
type Tab = Awaited<ReturnType<typeof open>>;
const edit = ({ actions }: Tab, title: string) => expect(changeProp({ view: actions.current(), actions }, ['title'], title)).toBe('');
const ref = expect.stringMatching(/^media:(?!a{64})[0-9a-f]{64}$/);

type Case = {
	doing: string; during(t: Tab): unknown;
	/** 고른 그림의 끝. 알렸으면 그 글이다 */
	end: '넣음' | '버림' | string;
	/** 다른 일이 바꾼 것. 나머지는 그대로여야 한다 */
	left?: unknown; right?: unknown; title?: string; steps?: number;
};
const doing = (key: keyof typeof nothing) => (t: Tab) => { t.state.doing = { ...nothing, [key]: true }; };
const cases: Case[] = [
	{ doing: '아무 일도 하지 않음', during() {}, end: '넣음', left: ref, steps: 1 },
	{ doing: '되돌리기', during: (t) => expect(t.session.step('undo')).toBe(true), end: CHANGED, title: '제목', steps: -1 },
	{ doing: '다른 장으로 이동', during: (t) => t.actions.select({ segment: 'two', beat: 0 }), end: CHANGED },
	{ doing: '같은 장의 다른 편집', during: (t) => edit(t, '다시 고친 제목'), end: CHANGED, title: '다시 고친 제목', steps: 1 },
	{ doing: '버전 미리보기', during: doing('previewing'), end: '버전 미리보기를 끝낸 뒤 그림을 넣으세요.' },
	{ doing: '직접 조작', during: doing('interactive'), end: '직접 조작을 끝낸 뒤 그림을 넣으세요.' },
	{ doing: '재생', during: doing('playing'), end: '재생을 멈춘 뒤 그림을 넣으세요.' },
	{ doing: '요청 작성', during: doing('pinning'), end: '요청을 쓰는 동안에는 그림을 넣을 수 없습니다.' },
	{ doing: '저장 잠금', end: '저장이 잠겨 그림을 넣을 수 없습니다. 잠시 뒤에 다시 넣으세요.',
		async during(t) {
			const { current } = t.actions;
			vi.spyOn(t.actions, 'current').mockImplementation(() => ({ ...current(), writable: false }));
		} },
	{ doing: '이력 보기', end: '이력을 보고 있어 그림을 넣을 수 없습니다. 지금 덱으로 돌아와 다시 넣으세요.',
		during: (t) => t.session.peek({ deck, commit: '1'.repeat(40), at: 0, difference: null, dropped: 0, blocked: null, unregistered: [] }) },
	{ doing: '같은 칸에 다시 고르기', end: '버림', left: ref, steps: 1,
		async during(t) {
			const next = t.pick(LEFT, 'b');
			await vi.waitFor(() => expect(t.held).toHaveLength(2));
			t.held[1]();
			expect(await next.taken.done).toMatchObject({ kind: 'placed' });
		} },
	{ doing: '다른 칸에 고르기', end: '넣음', left: ref, right: ref, steps: 2,
		async during(t) {
			const next = t.pick(RIGHT, 'b');
			await vi.waitFor(() => expect(t.held).toHaveLength(2));
			t.held[1]();
			expect(await next.taken.done).toMatchObject({ kind: 'placed' });
		} },
	{ doing: '직접 「자르기」를 열었다 취소', end: OUTRUN,
		during(t) {
			t.openAt('left', t.turns.open(LEFT));
			t.dismiss();
		} },
	{ doing: '편집기 닫기', end: '버림', during: (t) => t.turns.dispose() }
];

describe.each(['파일', '크기'] as const)('%s을(를) 읽는 동안', (hold) => {
	it.each(cases)('$doing → $end', async ({ during, end, left = old, right = old, title = '고친 제목', steps = 0 }) => {
		const t = await open(hold);
		edit(t, '고친 제목');
		const { taken, tell } = t.pick(LEFT, 'a');
		await vi.waitFor(() => expect(t.held).toHaveLength(1));
		await during(t);
		t.held[0]();
		const outcome = await taken.done;
		if (outcome.kind === 'placed') expect(propAt(outcome.after.segment?.props ?? {}, LEFT)).toEqual(ref);
		expect(outcome.kind).toBe(end === '넣음' ? 'placed' : end === '버림' ? 'dropped' : 'refused');
		expect(tell.mock.calls).toEqual(['넣음', '버림'].includes(end) ? [] : [[end]]);
		await vi.waitFor(() => expect(t.windows).toEqual([]));
		vi.restoreAllMocks();
		t.session.peek(null);
		expect(t.current()).toEqual({ title, left: { ...side, image: left }, right: { ...side, image: right } });
		expect(t.current('two')).toEqual(props);
		// 되돌리기를 누른 뒤에 넣지 않은 그림이 「다시 실행」을 지우지 않는다
		if (steps < 0) {
			expect(t.session.step('redo')).toBe(true);
			expect(t.current()).toMatchObject({ title: '고친 제목' });
		}
		expect(t.undone()).toBe(1 + Math.max(0, steps));
		expect(t.current()).toEqual(props);
	});
});

describe('자르기 창', () => {
	const wide = { w: 1200, h: 400, own: true };
	/** 왼쪽 칸과 오른쪽 칸에 차례로 고르고 둘 다 크기를 읽는 데까지 간다 */
	async function two(t: Tab) {
		const first = t.pick(LEFT, 'a');
		await vi.waitFor(() => expect(t.held).toHaveLength(1));
		const next = t.pick(RIGHT, 'b');
		await vi.waitFor(() => expect(t.held).toHaveLength(2));
		return [first, next];
	}
	it('비율이 다르면 넣지 않고 창을 연다. 적용한 것은 다른 칸에서 읽던 그림의 기준을 잇고, 취소하면 아무것도 바꾸지 않는다', async () => {
		const t = await open('크기');
		const [first, other] = await two(t);
		t.state.shape = wide;
		t.held[0]();
		expect(await first.taken.done).toEqual({ kind: 'asked' });
		expect(t.current()).toEqual(props);
		t.state.shape = { ...wide, w: 600, h: 900 };
		t.held[1]();
		// 창이 필요 없는 그림은 창에서 정하던 구도를 버리지 않게 닫힐 때까지 기다린다
		await new Promise((done) => setTimeout(done, 20));
		expect(other.taken.outcome).toBeUndefined();
		expect(t.windows).toHaveLength(1);
		const [{ shown }] = t.windows;
		expect(shown.commit(() => changeProp({ view: t.actions.current(), actions: t.actions }, LEFT, 'media:' + 'c'.repeat(64)))).toBe('');
		t.dismiss();
		expect(await other.taken.done).toMatchObject({ kind: 'placed' });
		expect(t.current()).toEqual({ ...props, left: { ...side, image: 'media:' + 'c'.repeat(64) }, right: { ...side, image: ref } });
		expect([first.tell, other.tell].flatMap((tell) => tell.mock.calls)).toEqual([]);
		expect(t.undone()).toBe(2);
	});
	it.each([['먼저', [0, 1]], ['늦게', [1, 0]]])('다른 칸의 그림 둘이 모두 창을 띄울 일이면, 앞 그림을 %s 읽어도 나중 것이 창을 갖고 앞 그림은 까닭을 알린다', async (_, order) => {
		const t = await open('크기');
		t.state.shape = wide;
		const picks = await two(t);
		for (const at of order) {
			t.held[at]();
			await picks[at].taken.done;
		}
		expect(t.windows.map(({ at }) => at.split(' ')[0])).toEqual(['right']);
		expect(picks.map(({ tell }) => tell.mock.calls)).toEqual([[[OUTRUN]], []]);
		expect(t.current()).toEqual(props);
	});
	it.each(['취소', '적용', '직접 연 창'])('나중에 연 창을 닫은 뒤에 읽힌 앞 그림은 창을 뒤늦게 띄우지 않고 까닭을 알린다 (%s)', async (way) => {
		const t = await open('크기');
		t.state.shape = wide;
		const [first, next] = await two(t);
		if (way === '직접 연 창') {
			next.taken.cancel();
			t.openAt('right', t.turns.open(RIGHT));
		} else {
			t.held[1]();
			await next.taken.done;
		}
		const put = 'media:' + 'c'.repeat(64), applied = way === '적용';
		if (applied) expect(t.windows[0].shown.commit(() => changeProp({ view: t.actions.current(), actions: t.actions }, RIGHT, put))).toBe('');
		t.dismiss();
		t.held[0]();
		expect(await first.taken.done).toEqual({ kind: 'refused', reason: OUTRUN });
		expect(first.tell.mock.calls).toEqual([[OUTRUN]]);
		expect(t.windows).toEqual([]);
		expect(t.current()).toEqual({ ...props, right: { ...side, image: applied ? put : old } });
	});
	it('같은 칸에 다시 고르면 그 칸의 창을 알리지 않고 닫는다. 이미 든 그림이면 창 없이 까닭을 알린다', async () => {
		const t = await open();
		t.state.shape = wide;
		const first = t.pick(LEFT, 'a');
		await first.taken.done;
		expect(t.windows).toHaveLength(1);
		const tell = vi.fn();
		const same = t.turns.take({ path: LEFT, replaces: true, source: { ref: old }, tell });
		expect(t.windows).toEqual([]);
		expect(await same.done).toEqual({ kind: 'refused', reason: '이미 들어 있는 그림입니다.' });
		expect([first.tell.mock.calls, tell.mock.calls]).toEqual([[], [['이미 들어 있는 그림입니다.']]]);
	});
});

it('읽을 것이 없으면 take 가 돌아올 때 이미 넣었고, 고를 때부터 하던 일은 속성의 칸을 막지 않는다', async () => {
	const t = await open();
	expect(changeProp({ view: t.actions.current(), actions: t.actions }, ['left'], { ...side, zoom: 1, centerX: 0.5, centerY: 0.5 })).toBe('');
	t.state.doing = { ...nothing, interactive: true };
	const tell = vi.fn();
	expect(t.turns.take({ path: LEFT, replaces: true, source: { ref: 'media:' + 'c'.repeat(64) }, tell }).outcome).toMatchObject({ kind: 'placed' });
	expect(tell).not.toHaveBeenCalled();
});
