import { Fraction, type AnchorName } from './deck.values.ts';
import { errorMessage } from './message.wire.ts';
import { capture, readScreen, release, type Picture } from './morph-capture.client.ts';
import { enteringOpacity } from './morph.decide.ts';
import type { MorphRect } from './morph.values.ts';
import type { Placed } from './place.client.ts';

type Excluded = { readonly name: string; readonly reason: string };

export type MorphComposition = {
	readonly matched: readonly string[];
	readonly excluded: readonly Excluded[];
	/** 들어오는 구간의 이징을 이미 한 번 적용한 몫이다. */
	draw(u: Fraction): void;
	/** 두 무대의 fit 뒤에 부른다. 기준 그림과 논리 좌표는 바뀌지 않는다. */
	fit(): void;
	close(): void;
};

type Pair = { readonly name: string; readonly before: Picture; readonly after: Picture };
type Active = Pair & { readonly from: HTMLElement; readonly to: HTMLElement; readonly restore: (() => void)[] };

function wrap(picture: Picture, name: string, side: string): HTMLElement {
	const frame = picture.node.ownerDocument.createElement('div');
	frame.dataset.morphAnchor = name;
	frame.dataset.morphSide = side;
	Object.assign(frame.style, {
		position: 'absolute', left: '0', top: '0', transformOrigin: '0 0',
		width: `${picture.rect.width}px`, height: `${picture.rect.height}px`
	});
	frame.append(picture.node);
	return frame;
}

function show(frame: HTMLElement, source: MorphRect, box: MorphRect, opacity: Fraction): void {
	frame.style.transform = `translate(${box.x}px, ${box.y}px) scale(${box.width / source.width}, ${box.height / source.height})`;
	frame.style.opacity = String(opacity.value);
}

function dispose(pair: Pair, restore: readonly (() => void)[]): void {
	const failed = (error: unknown): void => { console.error(`모핑 앵커 ${pair.name}을 복구하지 못했다`, error); };
	for (const undo of restore) {
		try {
			// () => void로 받은 장면의 복구 함수가 약속을 돌려주는 경우에도 다른 짝을 계속 복구한다.
			const result: unknown = undo();
			if (result !== undefined) void Promise.resolve(result).catch(failed);
		} catch (error) {
			failed(error);
		}
	}
	release(pair.before);
	release(pair.after);
}

/**
 * 두 기준 화면의 준비와 움직임 맞추기가 끝난 뒤 한 번만 부른다. 모든 그림을 먼저 떠야 같은 캔버스에서
 * 첫 앵커를 가리는 일이 다음 그림에 섞이지 않는다. 무대 두 장의 배경 교차는 호출하는 쪽이 맡는다.
 */
export function composeMorph(leaving: Placed, entering: Placed, candidates: readonly AnchorName[]): MorphComposition {
	const first = readScreen(leaving);
	const last = readScreen(entering);
	const root = first?.stage.parentElement;
	const names = new Set(candidates.map((candidate) => candidate.text));
	const excluded: Excluded[] = [];
	const empty: MorphComposition = { matched: [], excluded, draw() {}, fit() {}, close() {} };
	if (!first || !last || !root || root !== last.stage.parentElement) {
		for (const name of names) excluded.push({ name, reason: '두 무대의 자리를 얻지 못했다' });
		return empty;
	}
	const pairs: Pair[] = [];
	for (const name of names) {
		const before = capture(leaving, first, name);
		const after = capture(entering, last, name);
		if (typeof before === 'string' || typeof after === 'string') {
			excluded.push({ name, reason: typeof before === 'string' ? `앞 장면에서 ${before}` : `뒤 장면에서 ${after}` });
			if (typeof before !== 'string') release(before);
			if (typeof after !== 'string') release(after);
		} else pairs.push({ name, before, after });
	}
	if (!pairs.length) return empty;

	// 무대 안에 넣으면 교차 중인 무대의 불투명도까지 물려받는다. 같은 부모 아래 맞춤 변형만 따라간다.
	const layer = root.ownerDocument.createElement('div');
	layer.className = 'ph-morph';
	layer.setAttribute('inert', '');
	layer.setAttribute('aria-hidden', 'true');
	Object.assign(layer.style, {
		position: 'absolute', left: '0', top: '0', transformOrigin: '0 0', overflow: 'hidden',
		width: `${first.width}px`, height: `${first.height}px`, pointerEvents: 'none', zIndex: '3'
	});
	let stage: HTMLElement | null = first.stage;
	const fit = (): void => {
		if (stage) layer.style.transform = stage.style.transform;
	};
	const active: Active[] = [];
	for (const pair of pairs) {
		const restore: (() => void)[] = [];
		try {
			for (const picture of [pair.before, pair.after]) {
				const undo = picture.hide();
				if (typeof undo !== 'function') throw new Error('복구 함수를 받지 못했다');
				restore.push(undo);
			}
			const from = wrap(pair.before, pair.name, 'leaving');
			const to = wrap(pair.after, pair.name, 'entering');
			layer.append(from, to);
			active.push({ ...pair, from, to, restore });
		} catch (error) {
			dispose(pair, restore);
			excluded.push({ name: pair.name, reason: `원본을 가리지 못했다(${errorMessage(error)})` });
		}
	}
	if (!active.length) return empty;
	const draw = (u: Fraction): void => {
		for (const { before, after, from, to } of active) {
			const box = before.rect.toward(after.rect, u);
			const opacity = enteringOpacity(before.title, after.title, u);
			show(from, before.rect, box, opacity.complement());
			show(to, after.rect, box, opacity);
		}
	};
	const close = (): void => {
		stage = null;
		layer.remove();
		for (const pair of active.splice(0)) dispose(pair, pair.restore);
		layer.replaceChildren();
	};
	try {
		fit();
		draw(Fraction.zero());
		root.append(layer);
	} catch (error) {
		for (const { name } of active) excluded.push({ name, reason: `합성층을 올리지 못했다(${errorMessage(error)})` });
		close();
		return empty;
	}
	return { matched: active.map(({ name }) => name), excluded, draw, fit, close };
}
