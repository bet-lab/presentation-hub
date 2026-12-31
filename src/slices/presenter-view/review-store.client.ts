import type { PresenterDeck } from './boot.model.ts';
import type { MarkRequests, MarkRequestResult, RequestPin } from './mark-request.client.ts';
import { requestKey, requestPrefix } from './mark-receipt.client.ts';
import { matchesSegment, requestId } from './mark-request.wire.ts';
import { markedAt, type MarkBook } from './marks.client.ts';
import type { Mark } from './marks.wire.ts';
import { originalIndex } from './notes.wire.ts';
import type { Notes } from './notes.client.ts';

export type NotePreview = Exclude<ReturnType<NonNullable<Notes['preview']>>, string>;
export type ReviewResult = MarkRequestResult | { state: 'added' | 'adding' } | { state: 'error'; message: string };

const prefix = 'ph-presenter:review:1:';
const blocked = { state: 'blocked' } as const;
const stale = { state: 'stale' } as const;

const records = {
	added: {
		label: '노트에 추가함',
		warning: '노트에 추가한 글은 그대로 남습니다. 이 브라우저에서만 표시와 메모, 발표 확인 기록을 지웁니다.'
	},
	sent: {
		label: '수정 요청 보냄',
		warning: '공동 요청과 답변은 그대로 남습니다. 이 브라우저에서 표시와 메모, 발표 확인 기록을 지우면 여기서 답변을 추적할 수 없습니다.'
	},
	adding: {
		label: '노트 저장 중이거나 결과를 확인하지 못했습니다.',
		warning: '이미 저장됐을 수 있습니다. 편집기에서 노트를 확인하세요. 이 브라우저의 표시와 메모, 발표 확인 기록만 지웁니다.'
	},
	pending: {
		label: '요청 전송 중이거나 결과를 확인하지 못했습니다.',
		warning: '이미 접수됐을 수 있습니다. 공동 요청 목록을 확인하세요. 이 브라우저의 표시와 메모, 발표 확인 기록을 지우면 여기서 답변을 추적할 수 없습니다.'
	},
	blocked: { label: '반영 기록을 읽지 못했습니다. 브라우저 저장소를 확인하세요.' }
};
export type MarkHistory = Pick<ReturnType<typeof reviewStore>, 'record' | 'edit' | 'remove' | 'watch'>;

/** 구운 파일에도 남기는 개인 확인 기록과 다른 창의 저장 알림. */
export function reviewMemory(win: Window, book: MarkBook, requestPrefix?: string) {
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
	return {
		key, read, save,
		confirmed: (item: Mark) => read(key(item) + ':confirmed') === '1',
		confirm: (item: Mark, yes: boolean) => book.stored(item) && save(key(item) + ':confirmed', yes ? '1' : null),
		watch(refresh: () => void) {
			const changed = ({ key }: StorageEvent) => {
				if (!key || key.startsWith(prefix) || (requestPrefix && key.startsWith(requestPrefix))) refresh();
			};
			win.addEventListener('storage', changed);
			return () => win.removeEventListener('storage', changed);
		}
	};
}

/** 노트 반영 여부와 마지막으로 본 요청 상태만 보관한다. 전송 기록은 요청 모듈이 관리한다. */
export function reviewStore(win: Window, deck: PresenterDeck, book: MarkBook, requests: MarkRequests | undefined) {
	const { key, read, save, ...memory } = reviewMemory(win, book, requestPrefix);
	// 사본처럼 보낼 수 없는 문서도 같은 덱에서 이미 반영했거나 결과를 기다리는 원문을 지킨다.
	const recorded = (item: Mark) => {
		if (book.temporary(item)) return null;
		const note = read(key(item));
		if (note === 'added' || note === 'adding') return note;
		const receipt = read(requestKey(item));
		if (note !== null || receipt === undefined) return 'blocked';
		if (receipt !== null) return requestId.test(receipt) ? 'sent' : 'pending';
		return read(key(item) + ':status') === null ? null : 'blocked';
	};
	const record = (item: Mark) => {
		const value = recorded(item);
		return value ? records[value] : null;
	};
	const state = (item: Mark) => {
		if (book.temporary(item) || book.unreadable()) return 'blocked';
		return recorded(item) ?? requests?.local(item) ?? 'blocked';
	};
	const remember = (item: Mark, result: MarkRequestResult) => {
		if (result.state === 'sent') save(key(item) + ':status', result.status);
		return result;
	};

	// 확정과 같은 잠금을 쓴다. 전송 중이면 기다렸다가 뒤늦게 글을 바꾸거나 지우지 않는다.
	async function change<T>(item: Mark, expected: ReturnType<typeof record>, apply: () => T) {
		const update = () => record(item) === expected ? apply() : null;
		try {
			if (book.temporary(item)) return update();
			if (!win.navigator.locks) return expected ? null : update();
			return await win.navigator.locks.request(key(item), { ifAvailable: true }, (lock) => lock ? update() : null);
		} catch {
			return null;
		}
	}
	const remove = (item: Mark, expected: ReturnType<typeof record>) => change(item, expected, () => {
		if (expected && !('warning' in expected)) return false;
		if (!book.remove(item)) return false;
		const name = key(item);
		for (const field of [name, name + ':confirmed', name + ':status', requestKey(item)]) save(field, null);
		return true;
	});

	/** 두 탭이 한 메모를 노트와 요청으로 각각 확정하는 일도 직렬화한다. 잠금을 얻은 뒤와 쓰기 직전에 다시 대조한다. */
	async function commit(item: Mark, choice: NotePreview | readonly RequestPin[], active: () => boolean): Promise<ReviewResult> {
		if (!requests || !deck.source?.screen || !item.memo.trim()) return blocked;
		const name = key(item);
		const selected = () => active() && markedAt(deck, book.scope, item) !== null && book.stored(item) && state(item) === 'unsent';
		try {
			return await win.navigator.locks.request(name, async (): Promise<ReviewResult> => {
				if (!selected()) return stale;
				if (!('save' in choice)) return remember(item, await requests.send(item, choice, selected));
				if (!await requests.current(item) || !selected()) return stale;
				const problem = await choice.save({
					begin(file) {
						const { segment, beat } = item.target;
						const row = file.segments[originalIndex(file, segment, item.target.segmentId)];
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
		...memory, requests, state, commit, record, remove,
		edit: (item: Mark, memo: string) => change(item, null, () => book.save({ ...item, memo }, item)),
		async check(item: Mark) {
			if (!requests) return blocked;
			try {
				return await win.navigator.locks.request(key(item), async () =>
					book.stored(item) ? remember(item, await requests.check(item)) : blocked);
			} catch {
				return blocked;
			}
		},
		status: (item: Mark) => read(key(item) + ':status')
	};
}
