// 덱 카드의 그림 자리가 화면에 보이는지 본다. 조금이라도 보이면 보이는 것이다. 화면 위에 붙어 있는 줄들(틀의 머리줄과 목록의 조작부
// 줄)에 가린 부분은 보이는 것으로 치지 않으므로, 그 높이를 뺀 화면을 관찰자의 뿌리로 쓴다. 관찰자는 처음 볼 때 하나 만든다.
// 보이는 카드가 바뀔 때마다 보이는 카드의 id 를 알린다. 그만 본 카드(화면에서 걷힌 카드)는 보이지 않는 것이다.

type ObserverInit = { rootMargin: string; threshold: number };
type Entry = { readonly target: Element; readonly isIntersecting: boolean };
type Observer = { observe(el: Element): void; unobserve(el: Element): void; disconnect(): void };

/** 관찰자를 짓는다. 브라우저에서는 IntersectionObserver 를 짓고, 시험은 대역을 짓는다 */
export type MakeObserver = (callback: (entries: Entry[]) => void, init: ObserverInit) => Observer;

export type CardSight = {
	/** 그 카드의 그림 자리를 볼 attachment. 요소를 받아 보고, 돌려준 함수로 그만 본다 */
	watch(id: string): (el: Element) => () => void;
	/** 화면이 사라졌다. 관찰자를 끊고 더 알리지 않는다 */
	stop(): void;
};

/** 위에 붙어 있는 줄이 화면 위에서 가리는 높이(px). 그 줄이 붙는 자리(top)와 줄의 높이를 더한다 */
export function stuckBottom(bar: HTMLElement, win: { getComputedStyle(el: Element): { top: string } }): number {
	const top = Number.parseFloat(win.getComputedStyle(bar).top);
	return (Number.isFinite(top) ? top : 0) + bar.getBoundingClientRect().height;
}

/** covered 는 위에 붙은 줄들이 가리는 높이(px), changed 는 보이는 카드의 id 를 받는다 */
export function createCardSight(o: { observer: MakeObserver; covered(): number; changed(visible: ReadonlySet<string>): void }): CardSight {
	const ids = new Map<Element, string>();
	const visible = new Set<string>();
	let observer: Observer | null = null;
	let stopped = false;

	const tell = (): void => {
		if (!stopped) o.changed(new Set(visible));
	};

	const seen = (entries: Entry[]): void => {
		let moved = false;
		for (const entry of entries) {
			const id = ids.get(entry.target);
			if (id === undefined) continue;
			if (entry.isIntersecting && !visible.has(id)) {
				visible.add(id);
				moved = true;
			} else if (!entry.isIntersecting && visible.delete(id)) {
				moved = true;
			}
		}
		if (moved) tell();
	};

	const observerOf = (): Observer => {
		if (observer === null) {
			const covered = Math.max(0, Math.round(o.covered()));
			observer = o.observer(seen, { rootMargin: `-${covered}px 0px 0px 0px`, threshold: 0 });
		}
		return observer;
	};

	return {
		watch: (id) => (el) => {
			if (stopped) return () => {};
			ids.set(el, id);
			observerOf().observe(el);
			return () => {
				ids.delete(el);
				observer?.unobserve(el);
				if (visible.delete(id)) tell();
			};
		},
		stop: () => {
			stopped = true;
			observer?.disconnect();
			ids.clear();
			visible.clear();
		}
	};
}
