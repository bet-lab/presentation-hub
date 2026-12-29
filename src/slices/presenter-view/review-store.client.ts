import type { PresenterDeck } from './boot.model.ts';
import { markRequests, type MarkRequestResult, type RequestPin } from './mark-request.client.ts';
import { matchesSegment } from './mark-request.wire.ts';
import { markedAt, type MarkBook } from './marks.client.ts';
import type { Mark } from './marks.wire.ts';
import type { Notes } from './notes.client.ts';

export type NotePreview = Exclude<ReturnType<NonNullable<Notes['preview']>>, string>;
export type ReviewResult = MarkRequestResult | { state: 'added' | 'adding' } | { state: 'error'; message: string };

const prefix = 'ph-presenter:review:1:';
const blocked = { state: 'blocked' } as const;
const stale = { state: 'stale' } as const;

/** 전송 기록은 요청 모듈이 관리한다. 여기에는 노트 반영 여부, 마지막으로 본 상태와 본인의 확인만 두고 글은 복사하지 않는다. */
export function reviewStore(win: Window, deck: PresenterDeck, book: MarkBook) {
	const requests = markRequests(win, deck);
	const key = (item: Mark) => prefix + JSON.stringify([item.baked, item.workspace, item.deck, item.id]);
	const save = (name: string, value: string | null) => {
		try {
			if (value === null) win.localStorage.removeItem(name);
			else win.localStorage.setItem(name, value);
			return win.localStorage.getItem(name) === value;
		} catch {
			return false;
		}
	};
	const read = (name: string) => {
		try { return win.localStorage.getItem(name); }
		catch { return undefined; }
	};
	const state = (item: Mark) => {
		const note = read(key(item));
		if (note === 'added' || note === 'adding') return note;
		if (note !== null || book.temporary(item) || book.unreadable()) return 'blocked';
		const request = requests?.local(item) ?? 'blocked';
		if (request === 'unsent' && read(key(item) + ':status') !== null) return 'blocked';
		return request;
	};
	const remember = (item: Mark, result: MarkRequestResult) => {
		if (result.state === 'sent') save(key(item) + ':status', result.status);
		return result;
	};

	/** 두 탭이 한 메모를 노트와 요청으로 각각 확정하는 일도 직렬화한다. 잠금을 얻은 뒤와 쓰기 직전에 다시 대조한다. */
	async function commit(item: Mark, choice: NotePreview | readonly RequestPin[], active: () => boolean): Promise<ReviewResult> {
		if (!requests || !deck.source?.screen || !item.memo.trim()) return blocked;
		const name = key(item);
		const selected = () => active() && markedAt(deck, book.scope, item) !== null && book.stored(item) && state(item) === 'unsent';
		try {
			return await win.navigator.locks.request(name, async (): Promise<ReviewResult> => {
				if (!selected()) return stale;
				if (!('save' in choice)) return remember(item, await requests.send(item, choice, selected));
				if (!await requests.editor(item) || !selected()) return stale;
				const problem = await choice.save({
					begin(file) {
						const { segment, beat } = item.target;
						const row = file.segments[segment];
						if (!selected() || !row || !matchesSegment(row, item.target) || !Array.isArray(row.beats)) return false;
						const field = beat ? row.beats[beat - 1] : row;
						// 화면에 생략된 공백이나 다른 창에서 바뀐 내용도 미리 본 원문과 다르면 덮지 않는다.
						return (field.notes ?? '') === choice.original && save(name, 'adding');
					},
					refused: () => { save(name, null); }
				});
				if (problem) return read(name) === null ? { state: 'error', message: problem } : { state: 'adding' };
				return { state: save(name, 'added') ? 'added' : 'adding' };
			});
		} catch {
			return blocked;
		}
	}

	return {
		requests, state, commit,
		check: async (item: Mark) => requests ? remember(item, await requests.check(item)) : blocked,
		status: (item: Mark) => read(key(item) + ':status'),
		confirmed: (item: Mark) => read(key(item) + ':confirmed') === '1',
		confirm: (item: Mark, yes: boolean) => book.stored(item) && save(key(item) + ':confirmed', yes ? '1' : null),
		watch(refresh: () => void) {
			const changed = ({ key }: StorageEvent) => {
				if (!key || key.startsWith(prefix) || key.startsWith('ph-presenter:mark-request:1:')) refresh();
			};
			win.addEventListener('storage', changed);
			return () => win.removeEventListener('storage', changed);
		}
	};
}
