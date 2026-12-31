// 덱의 화면 비율과, 다른 비율로 만든 구간의 맞춤을 바꾼다. 찾는 일은 길어서 그사이의 편집과 떠나기를 여기서 가린다.
import type { EditorActions } from './editor.client.ts';
import { formatDeck, type DeckJson } from './format.wire.ts';
import { edgeSegments } from './picture-edge.client.ts';
import { WRITE_MS } from './segment-send.client.ts';

type Canvas = { w: number; h: number };
export type Ratio = '16:9' | '16:10';
export type FitWay = 'each' | 'keep' | 'redraw';
/** 읽은 그림의 수. 저장을 기다리는 동안에는 둘 다 0이다 */
export type RatioSearch = { done: number; total: number };

/** 이만큼 새 그림이 오지 않으면 그만 찾는다. 구간이 많은 덱은 다 읽는 데 몇 분이 걸린다 */
const WAIT_MS = 90_000;
const UNREAD = '그림을 다 확인하지 못해 모두 만든 모양 그대로 두었습니다. 아래에서 슬라이드마다 고칠 수 있습니다.';
const CHANGED = '찾는 동안 덱이 바뀌었습니다. 다시 누르세요.';

export const RATIOS: readonly Ratio[] = ['16:9', '16:10'];
export const ratioName = ({ h }: Canvas): Ratio => (h === 800 ? '16:10' : '16:9');
/** 「16:9로 만든」 */
export const madeWith = (ratio: Ratio) => ratio + (ratio === '16:9' ? '로' : '으로') + ' 만든';
const canvasOf = (ratio: Ratio): DeckJson['canvas'] => ({ w: 1280, h: ratio === '16:9' ? 720 : 800 });

/** 덱과 다른 비율로 만든 구간 */
const others = ({ canvas, segments }: DeckJson) => segments.filter((row) => row.canvas && row.canvas.h !== canvas.h);

/** 만든 비율이 다른 구간이 지금 어떻게 맞춰져 있는지. 그런 구간이 없으면 null이다 */
export function fitState(deck: DeckJson): { way: FitWay; ratio: Ratio; count: number; redraw: number } | null {
	const rows = others(deck);
	const made = rows[0]?.canvas;
	if (!made) return null;
	const redraw = rows.filter((row) => row.canvas?.fit).length;
	return { way: !redraw ? 'keep' : redraw === rows.length ? 'redraw' : 'each', ratio: ratioName(made), count: rows.length, redraw };
}

/** 덱을 여는 동안 하나만 둔다. 화면을 떠날 때 cancel을 부르고, 덱이 바뀔 때마다 check를 부른다 */
export function createDeckRatio({ current, commit, saved, regions, publish, tell, find = edgeSegments }:
	Pick<EditorActions, 'current' | 'commit' | 'saved'> & {
		/** 영역을 가리키는 열린 요청의 수 */
		regions(): number;
		publish(search: RatioSearch | null): void;
		tell(message: string): void;
		find?: typeof edgeSegments;
	}) {
	let running: { stop: AbortController; deck: DeckJson; before: string; timer: ReturnType<typeof setTimeout> } | null = null;

	function cancel() {
		if (!running) return;
		clearTimeout(running.timer);
		running.stop.abort();
		running = null;
		publish(null);
	}

	/** 그림은 찾기 시작할 때의 덱이다. 덱이 바뀌면 답을 쓸 수 없으므로 바로 그만둔다 */
	function check() {
		if (!running) return;
		const { deck } = current();
		if (deck === running.deck || formatDeck(deck) === running.before) return;
		cancel();
		tell(CHANGED);
	}

	/** 끝까지 찬 구간을 찾아 건넨다. 다 읽지 못했으면 null이고, 취소했거나 덱이 바뀌었으면 부르지 않는다 */
	async function search(ids: readonly string[], finish: (found: string[] | null) => void) {
		const { deck } = current();
		const rows = deck.segments.filter(({ id }) => ids.includes(id));
		// 이어진 장의 맞춤은 발표에 남은 조각의 그림으로 함께 정한다.
		const linked = new Set(rows.flatMap(({ skip, part }) => !skip && part ? [part] : []));
		const excluded = rows.filter(({ skip, part }) => skip && !(part && linked.has(part))).length;
		if (excluded) tell(`발표에서 제외한 슬라이드 ${excluded}장은 그림을 확인하지 않고 만든 모양 그대로 둡니다.`);
		if (excluded === ids.length) return finish([]);
		const stop = new AbortController();
		const { signal } = stop;
		const wait = (ms = WAIT_MS) => setTimeout(() => { stop.abort(); }, ms);
		const own = { stop, deck, before: formatDeck(deck), timer: wait(WRITE_MS) };
		running = own;
		publish({ done: 0, total: 0 });
		const progress = (done: number, total: number) => {
			if (running !== own) return;
			clearTimeout(own.timer);
			own.timer = wait();
			publish({ done, total });
		};
		const ready = await saved(signal);
		if (ready) progress(0, 0);
		const result = ready ? await find(current(), { ids, signal, progress }) : null;
		check();
		if (running !== own) return;
		cancel();
		// 새 덱을 받기 전에도 서버는 바뀐 것을 안다. 옛 덱에 적용하면 저장이 충돌한다
		if (result?.changed) tell(CHANGED);
		else finish(result?.complete ? result.ids : null);
	}

	function change(ratio: Ratio) {
		const { deck } = current();
		const canvas = canvasOf(ratio);
		if (running || canvas.h === deck.canvas.h) return;
		const apply = (redraw: string[]) => {
			if (!commit({ kind: 'setCanvas', canvas, redraw })) return false;
			const count = regions();
			if (count) tell(`열린 요청 ${count}건이 가리키는 위치가 어긋날 수 있습니다.`);
			return true;
		};
		// 낮은 화면에 다시 그리면 아래가 잘릴 수 있어 모두 모양을 그대로 둔다
		const ids = canvas.h < deck.canvas.h ? [] : deck.segments
			.filter((row) => !row.canvas || row.canvas.h === deck.canvas.h).map(({ id }) => id);
		if (!ids.length) apply([]);
		else void search(ids, (found) => { if (apply(found ?? []) && !found) tell(UNREAD); });
	}

	function fit(way: FitWay) {
		const { deck } = current();
		const rows = others(deck);
		if (running || !rows.length) return;
		const ids = rows.map(({ id }) => id);
		if (way !== 'each') {
			commit({ kind: 'setFit', keep: way === 'keep' ? ids : [], redraw: way === 'redraw' ? ids : [] });
			return;
		}
		void search(ids, (found) => {
			if (!found) {
				tell('그림을 다 확인하지 못해 맞춤을 바꾸지 않았습니다.');
				return;
			}
			const parts = new Set(rows.filter(({ id, part }) => part && found.includes(id)).map(({ part }) => part));
			const redraw = rows.filter(({ id, part }) => found.includes(id) || (part && parts.has(part))).map(({ id }) => id);
			const keep = ids.filter((id) => !redraw.includes(id));
			if (!commit({ kind: 'setFit', keep, redraw }) && current().writable) tell('다시 찾아도 맞춤이 지금과 같습니다.');
		});
	}

	return { change, fit, check, cancel };
}
