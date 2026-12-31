import { afterEach, beforeAll } from 'vitest';
import { PresenterDeck } from './boot.model.ts';
import { readPresenterBoot } from './boot.wire.ts';
import { startView, type LinkAction, type LinkState, type ViewOptions } from './view.client.ts';

// 발표자 보기 시험이 함께 쓰는 창. 시험 덱 하나를 띄우고, 발표 화면 쪽과 시계를 손으로 움직인다.

// jsdom 에는 scrollIntoView 가 없다. 화면은 지금 자리의 단추를 보이는 곳으로 굴린다
beforeAll(() => {
	Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
});

const stop = (segment: number, beat: number, notes: string | null = null, beatNotes: string | null = null) => ({
	segment,
	beat,
	notes,
	beatNotes
});

/** 구간 셋, 정지 자리 여섯: 구간 1 은 도착과 멈춤점 둘, 구간 2 는 도착만, 구간 3 은 도착과 멈춤점 하나 */
function sampleDeck(firstPage?: number): PresenterDeck {
	const read = readPresenterBoot(
		JSON.stringify({
			mode: 'presenter',
			title: '작은 규칙',
			canvas: { w: 1280, h: 720 },
			stops: [
				stop(0, 0, '첫 문단\n둘째 줄\n\n둘째 문단'),
				stop(0, 1, '첫 문단\n둘째 줄\n\n둘째 문단', '멈춤점에서만'),
				stop(0, 2, '첫 문단\n둘째 줄\n\n둘째 문단'),
				stop(1, 0),
				stop(2, 0, '셋째 구간'),
				stop(2, 1, '셋째 구간')
			].map((row) => firstPage ? { ...row, page: firstPage + row.segment } : row),
			frame: '/decks/sample/card?input=' + 'a'.repeat(64)
		}),
		'https://hub.test/decks/sample/presenter'
	);
	if (!(read instanceof PresenterDeck)) throw new Error('시험 덱을 읽지 못했다');
	return read;
}

let close: (() => void) | null = null;
/** 띄운 발표자 보기를 거둔다 */
export const closeView = (): void => {
	close?.();
	close = null;
};
afterEach(() => {
	closeView();
	document.body.replaceChildren();
	document.documentElement.className = '';
	delete document.documentElement.dataset.presenter;
});

/** 발표자 보기를 띄우고, 발표 화면 쪽과 시계를 손으로 움직인다 */
export function openView(more: Partial<ViewOptions> = {}, firstPage?: number) {
	let now = 1000;
	let receive: ((state: LinkState) => void) | null = null;
	let changed: ((different: boolean) => void) | null = null;
	const sent: [LinkAction, number | undefined][] = [];
	const zooms: LinkState['zoom'][] = [];
	const ticks: (() => void)[] = [];
	const life = { portClosed: false, ticking: true, reopened: 0 };
	const root = document.createElement('div');
	document.body.append(root);
	close = startView(root, sampleDeck(firstPage), {
		watchInput: (notify) => {
			changed = notify;
			return () => {
				changed = null;
			};
		},
		connect: (onState) => {
			receive = onState;
			return {
				send: (action, at, zoom) => {
					sent.push([action, at]);
					if (zoom !== undefined) zooms.push(zoom);
				},
				reopen: () => {
					life.reopened += 1;
				},
				close: () => {
					life.portClosed = true;
				}
			};
		},
		now: () => now,
		every: (_ms, tick) => {
			ticks.push(tick);
			return () => {
				life.ticking = false;
			};
		},
		...more
	});
	const q = <E extends Element>(selector: string): E => {
		const found = root.querySelector<E>(selector);
		if (found === null) throw new Error(`${selector} 가 없다`);
		return found;
	};
	const stops = (): HTMLButtonElement[] => [...root.querySelectorAll<HTMLButtonElement>('.ph-presenter-stop')];
	const [prev, next, all] = [...root.querySelectorAll<HTMLButtonElement>('.ph-presenter-step')];
	if (prev === undefined || next === undefined || all === undefined) throw new Error('이전·다음·전체 보기 단추가 없다');
	return {
		root,
		sent,
		/** zoom 명령에 실은 영역 */
		zooms,
		life,
		prev,
		next,
		all,
		q,
		stops,
		changed: (different: boolean) => changed?.(different),
		state: (s: Partial<LinkState> = {}) => receive?.({ at: 0, total: 6, time: 0, elapsedMs: 0, connected: true, ...s }),
		pass: (ms: number) => {
			now += ms;
			for (const tick of ticks) tick();
		},
		link: () => q<HTMLElement>('.ph-presenter').dataset.link,
		text: (selector: string) => q(selector).textContent,
		key: (code: string) => {
			document.body.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }));
			document.body.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
		}
	};
}
