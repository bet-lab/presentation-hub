import { expect, it } from 'vitest';
import { deckBoot, flush, start } from './deck-player-harness.client.ts';
import type { TraceJson } from './ports.ts';

async function screen() {
	const h = start({ boot: deckBoot('present') });
	const shown: TraceJson[] = [];
	h.begin(0, undefined, undefined, (_, data) => shown.push(data));
	await flush();
	const { state, onCommand } = h.linkSource;
	const turn = () => state().zoomTurn ?? -1;
	const select = (action: 'laser' | 'pen' | 'off') => onCommand({ action, turn: turn() });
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
