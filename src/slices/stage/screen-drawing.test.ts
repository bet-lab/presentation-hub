import { expect, it, vi } from 'vitest';
import { deckBoot, flush, start } from './deck-player-harness.client.ts';
import type { TraceJson } from './ports.ts';

async function screen() {
	const h = start({ boot: deckBoot('present') });
	const shown: TraceJson[] = [];
	h.begin(0, undefined, undefined, (_, data) => shown.push(data));
	await flush();
	const { state, onCommand } = h.linkSource;
	const turn = () => state().zoomTurn ?? -1;
	const select = (action: 'laser' | 'pen' | 'off') => onCommand({ action, win: 'one', turn: turn() });
	const trace = (data: TraceJson, seen = turn()) => h.linkSource.onTrace?.('one', seen, data);
	return { h, shown, state, turn, select, trace, onCommand };
}
const dot: TraceJson = { kind: 'laser', point: { x: 123, y: 456 } };

it('포인터를 껐다 켜거나 가림을 걷은 뒤 앞 차례의 점과 캔버스 밖의 점은 그리지 않는다', async () => {
	const { select, trace, shown, turn, onCommand } = await screen();
	select('laser');
	const first = turn();
	trace(dot);
	select('off');
	select('laser');
	trace(dot, first);
	trace({ kind: 'laser', point: { x: 1290, y: 1 } });
	const second = turn();
	onCommand({ action: 'coverWhite' });
	onCommand({ action: 'coverWhite' });
	select('laser');
	trace(dot, second);
	expect(shown).toEqual([dot]);
});

it('가리키는 창이 떠나거나 3.5초 동안 소식이 없으면 포인터를 거둔다', async () => {
	const { h, state, select, trace } = await screen();
	select('laser');
	trace(dot);
	h.linkSource.left?.('other');
	expect(state().tool).toBe('laser');
	h.linkSource.left?.('one');
	expect(state().tool).toBe('off');
	select('laser');
	trace(dot);
	h.fire(3500);
	expect(state().tool).toBe('off');
});

it('확대 고르기는 레이저를 끄고, 확대한 동안에는 레이저를 켜지 못한다', async () => {
	const { state, select, turn, onCommand } = await screen();
	select('laser');
	onCommand({ action: 'aim', win: 'one', at: 0, turn: turn() });
	expect(state().tool).toBe('off');
	onCommand({ action: 'zoom', win: 'one', at: 0, turn: turn(), zoom: { x: 0, y: 0, w: 640, h: 400 } });
	select('laser');
	expect(state().tool).toBe('off');
	expect(state().zoom).toBeDefined();
});

it('펜을 다시 켜도 앞 차례에서 늦게 온 획과 지우기를 받지 않는다', async () => {
	const { select, turn, trace, shown, h } = await screen();
	select('pen');
	const first = turn();
	select('off');
	select('pen');
	const points = [{ x: 60, y: 30 }];
	trace({ kind: 'start', points }, first);
	trace({ kind: 'add', points }, first);
	trace({ kind: 'undo' }, first);
	trace({ kind: 'clear' }, first);
	expect(h.linkSource.lines?.()).toEqual([]);
	expect(shown).toEqual([]);
});

it('레이저를 켠 창만 도구를 거둔다. 가린 동안에도 그 창의 떠남을 기억한다', async () => {
	const { h, turn, state, onCommand } = await screen();
	onCommand({ action: 'laser', win: 'one', turn: turn() });
	h.linkSource.left?.('two');
	expect(state().tool).toBe('laser');
	onCommand({ action: 'coverWhite' });
	expect(state().tool).toBe('laser');
	h.linkSource.left?.('one');
	onCommand({ action: 'coverWhite' });
	expect(state().tool).toBe('off');
});

it('새 창에 다시 보내는 선은 한 자리에서 32,768점까지다. 지우면 그만큼 다시 받는다', async () => {
	const { h, select, trace } = await screen();
	// jsdom이 제공하지 않는 SVG의 점 목록만 대신한다.
	const svg = h.root.querySelector('.ph-drawing svg');
	if (!svg) throw new Error('필기 층이 없다');
	Object.assign(svg, { createSVGPoint: () => ({}) });
	const create = document.createElementNS.bind(document);
	const fake = vi.spyOn(document, 'createElementNS').mockImplementation((ns, name) => {
		const el = create(ns, name);
		if (name === 'polyline') Object.assign(el, { points: { appendItem() {} } });
		return el;
	});
	try {
		select('pen');
		const p = { x: 10, y: 20 };
		trace({ kind: 'start', points: [p] });
		trace({ kind: 'add', points: Array.from({ length: 33000 }, () => p) });
		trace({ kind: 'end' });
		expect(h.linkSource.lines?.()[0].length).toBe(32768);
		trace({ kind: 'undo' });
		trace({ kind: 'start', points: [p] });
		expect(h.linkSource.lines?.()).toEqual([[p]]);
	} finally {
		fake.mockRestore();
	}
});
