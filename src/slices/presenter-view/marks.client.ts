import type { PresenterDeck } from './boot.model.ts';
import { readMark, type Mark, type MarkPoint, type MarkScope } from './marks.wire.ts';

/** 원본은 노트만 뺀 화면 판으로 잇는다. 사본과 서명이 없는 문서는 입력 판, 구운 덱은 굽기 때 넣은 판을 쓴다. */
export function markScope(deck: PresenterDeck): MarkScope | null {
	if (deck.baked) return { deck: deck.baked.deck, workspace: null, baked: true, revision: deck.baked.revision };
	const frame = new URL(deck.frame.href);
	const path = /^(?:\/w\/([^/]+))?\/decks\/([^/]+)\/card$/.exec(frame.pathname);
	if (!path?.[2]) return null;
	const pictures = deck.pictures && new URL(deck.pictures.of(0)).searchParams;
	const generation = pictures?.get('generation');
	const comparison = pictures?.get('comparison');
	const screen = !frame.searchParams.has('copy') && !pictures?.has('copy') && deck.source?.screen;
	const revision = screen ? 'screen:' + screen + (path[1] && generation ? '/' + generation : '') :
		frame.searchParams.get('input') || (comparison && generation ? comparison + '/' + generation : deck.source?.tag);
	return revision ? { deck: path[2], workspace: path[1] ?? null, baked: false, revision } : null;
}

function pointAt(deck: PresenterDeck, at: number): MarkPoint | null {
	const stop = deck.stops[at];
	if (!stop?.anchor) return null;
	return {
		at, segment: stop.segment.value, ...(stop.page && { page: stop.page.value }), beat: stop.beat.value,
		segmentId: stop.anchor.id, progress: stop.anchor.progress
	};
}

/** 같은 판에서만 연결한다. 같은 순번이라도 구간이나 멈춤점이 다르면 원래 기록으로만 보여 준다. */
export function markedAt(deck: PresenterDeck, scope: MarkScope, mark: Mark): number | null {
	if (mark.revision !== scope.revision || mark.deck !== scope.deck || mark.workspace !== scope.workspace || mark.baked !== scope.baked) return null;
	const { at, segment, segmentId, beat, progress } = mark.target;
	const stop = deck.stops[at];
	return stop?.anchor?.id === segmentId && stop.anchor.progress === progress && stop.segment.value === segment && stop.beat.value === beat
		? at : null;
}

// 시계가 발표 중에 계속 흘러도 표시하거나 작성을 시작한 순간을 유지한다.
type Seen = { at: number; run?: string; clockWaiting?: true; spot?: { id: string; progress: number; from?: number } };
export function markTarget(deck: PresenterDeck, state: Seen | null) {
	if (!state?.spot || !state.run) return null;
	const target = pointAt(deck, state.at);
	if (target?.segmentId !== state.spot.id || target.progress !== state.spot.progress) return null;
	const from = state.spot.from === undefined ? null : pointAt(deck, state.spot.from);
	return { run: state.run, clockWaiting: !!state.clockWaiting, target, from };
}

function makeId(): string {
	return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
}

export function newMark(scope: MarkScope, place: NonNullable<ReturnType<typeof markTarget>>, elapsed: number): Mark {
	return { ...scope, ...place, id: makeId(), createdAt: Date.now(), elapsedMs: Math.round(elapsed), memo: '' };
}

type Host = Pick<Window, 'localStorage' | 'addEventListener' | 'removeEventListener'>;

/** 한 건에 한 열쇠. 다른 창이 추가한 행을 덱 전체 덮어쓰기로 지우지 않는다. */
export function openMarks(win: Host, scope: MarkScope) {
	const prefix = 'ph-presenter:mark:1:' + JSON.stringify([scope.baked, scope.workspace, scope.deck]) + ':';
	const rows = new Map<string, Mark>();
	const temporary = new Set<string>();
	const listeners = new Set<() => void>();
	const notify = () => listeners.forEach((listener) => listener());
	let unreadable = false;
	const keyOf = (mark: Mark) => prefix + mark.id;
	const read = (key: string) => {
		const mark = readMark(win.localStorage.getItem(key));
		return mark && key === keyOf(mark) && scope.workspace === mark.workspace && scope.deck === mark.deck
			&& scope.baked === mark.baked ? mark : null;
	};

	const refresh = () => {
		try {
			const storage = win.localStorage;
			const saved = new Map<string, Mark>();
			for (let i = 0; i < storage.length; i++) {
				const key = storage.key(i);
				if (!key?.startsWith(prefix)) continue;
				const mark = read(key);
				if (mark) saved.set(mark.id, mark);
			}
			for (const id of rows.keys()) if (!temporary.has(id)) rows.delete(id);
			for (const [id, mark] of saved) rows.set(id, mark);
			unreadable = false;
		} catch {
			unreadable = true;
		}
		notify();
	};
	const onStorage = (event: StorageEvent) => {
		if (event.key === null || event.key.startsWith(prefix)) refresh();
	};
	win.addEventListener('storage', onStorage);
	win.addEventListener('pageshow', refresh);
	refresh();

	// 편집을 시작한 뒤 다른 창에서 고치거나 지웠으면 그 선택을 덮지 않는다.
	const unchanged = (original: Mark) => JSON.stringify(original) === JSON.stringify(read(keyOf(original)));
	const save = (mark: Mark, original?: Mark): Mark | null => {
		try {
			if (original && !temporary.has(original.id) && !unchanged(original)) {
				refresh();
				return null;
			}
			win.localStorage.setItem(keyOf(mark), JSON.stringify(mark));
			temporary.delete(mark.id);
		} catch {
			// 이미 저장한 글은 그대로 남는다. 두 글을 모두 확인하고 별도로 내보낼 수 있게 한다.
			if (original && !temporary.has(original.id)) {
				if (!mark.memo) return null;
				mark = { ...mark, id: makeId() };
			}
			temporary.add(mark.id);
		}
		rows.set(mark.id, mark);
		notify();
		return mark;
	};
	const remove = (mark: Mark): boolean => {
		if (!temporary.has(mark.id)) {
			try {
				if (!unchanged(mark)) {
					refresh();
					return false;
				}
				win.localStorage.removeItem(keyOf(mark));
				if (win.localStorage.getItem(keyOf(mark)) !== null) return false;
			} catch {
				return false;
			}
		}
		rows.delete(mark.id);
		temporary.delete(mark.id);
		notify();
		return true;
	};
	return {
		scope, save, remove,
		// storage 알림이 아직 오지 않았어도 외부에 반영하기 직전에는 원본을 직접 대조한다.
		stored(mark: Mark): boolean {
			try { return !temporary.has(mark.id) && unchanged(mark); }
			catch { return false; }
		},
		list: () => [...rows.values()].reverse().sort((a, b) => b.createdAt - a.createdAt),
		temporary: (mark: Mark) => temporary.has(mark.id),
		unreadable: () => unreadable,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		close() {
			win.removeEventListener('storage', onStorage);
			win.removeEventListener('pageshow', refresh);
			listeners.clear();
		}
	};
}

export type MarkBook = ReturnType<typeof openMarks>;
