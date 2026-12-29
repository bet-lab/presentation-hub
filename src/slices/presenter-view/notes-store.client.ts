import type { PresenterDeck, StopNotes } from './boot.model.ts';
import { NoteSource } from './boot.values.ts';
import { readPresenterInput, type DeckInput } from './input.wire.ts';
import { browserMemory } from './memory.client.ts';
import { changeNotes, readNoteFile, type NoteChange, type NoteFile } from './notes.wire.ts';

// 표시에서 추가할 때만 쓴다. PUT 직전에 선택과 원문을 다시 보고, 서버가 명시적으로 거절한 때만 보류를 푼다.
export type NoteGuard = { begin(file: NoteFile): boolean; refused(): void };

export type NoteWriter = {
	start(ready: (writable: boolean) => void): () => void;
	linked?(): void;
	save(target: StopNotes, change: NoteChange, guard?: NoteGuard): Promise<string | null>;
	matches(input: string): boolean;
};
export type NoteStore = NoteWriter & {
	/** 이 문서를 열거나 이 창에서 노트를 저장했을 때 받은 원문 태그. 저장 중이거나 충돌한 경우는 제외한다. */
	reviewTag(): string | undefined;
	/** 이 세션에서 직접 노트를 저장하기 전의 입력인지 확인한다. */
	reviewInput(input: string): boolean;
	/** 저장의 답과 목록 알림은 어느 쪽이 먼저 올지 모른다. */
	onSave(check: (input?: string) => void): void;
	saving(): boolean;
	saved(list: DeckInput): boolean;
	comparison(): Promise<string | undefined>;
};

const conflict = '다른 곳에서 덱을 저장했습니다. 쓴 글을 복사한 뒤 두 창을 다시 열어 주세요.';
const failed = '저장을 확인하지 못했습니다. 연결을 확인하고 다시 시도하세요.';
const deckPath = /^(?:\/w\/[a-z0-9]+(?:-[a-z0-9]+)*)?\/decks\/([a-z0-9]+(?:-[a-z0-9]+)*)\/presenter$/;

/** 원문은 저장 API에서만 받는다. 구운 문서와 최종본, 다른 사본의 카드를 여는 문서에는 연결하지 않는다. */
export function noteStore(win: Window, deck: PresenterDeck): NoteStore | undefined {
	const source = deck.source;
	const page = new URL(win.location.href);
	const card = new URL(deck.frame.href);
	const id = deckPath.exec(page.pathname)?.[1];
	const base = page.pathname.slice(0, -'/presenter'.length);
	if (!source || !id || win.top !== win || !['https:', 'http:'].includes(page.protocol)
		|| card.origin !== page.origin || card.pathname !== base + '/card') return;
	const path = '/api' + base;
	let tag = source.tag;
	let writable = false;
	let saving: Promise<void> | undefined;
	let blocked = false;
	let available: (writable: boolean) => void = () => {};
	let refresh = (): void => {};
	let check: (input?: string) => void = () => {};
	let comparison: string | undefined;
	const opened = card.searchParams.get('input');
	const copy = card.searchParams.has('copy');
	const workspace = base.slice(0, base.lastIndexOf('/decks/'));
	const memory = browserMemory(win);
	const name = 'note-save:' + base;
	const session = () => new URLSearchParams(win.location.hash.slice(1)).get('s');
	let current = session();
	const signature = source.screen;
	// 같은 세션에서 직접 저장한 판만 다시 잇는다. 글은 기억하지 않는다.
	const [token, screen, before, after, ...known] = memory.get(name)?.split('|') ?? [];
	const same = !!current && current === token && screen === (signature ?? '');
	const continuing = same && after === tag;
	// 다른 발표 화면에 이어 준 카드 기록은 남기되, 그 세션이 직접 저장한 것으로 보지 않는다.
	const linked = known[0] === 'linked';
	if (linked) known.shift();
	let savedBy = continuing && !linked ? current : null;
	const inputs = new Set(continuing ? known : []);
	if (opened) inputs.add(opened);
	let savedTag = continuing ? tag : null;
	const withoutCopy = (): URL => {
		const location = new URL(win.location.href);
		location.searchParams.delete('copy');
		return location;
	};
	// 발표 화면에 남은 사본 주소로 P를 다시 누른 경우도 이 세션에서 저장한 노트를 연다.
	const reopen = copy && same && before === tag && after !== tag && (!opened || known.includes(opened));
	const remember = (): void => {
		current = session();
		if (!savedTag || !current || (!signature && !copy && !continuing)) return;
		const history = current === savedBy ? [...inputs] : ['linked', ...inputs];
		memory.set(name, [current, signature, continuing ? before : source.tag, savedTag, ...history].join('|'));
	};
	const refuse = (): string => {
		blocked = true;
		available(false);
		return conflict;
	};
	const accept = (version: Partial<DeckInput>): boolean => {
		if (!savedTag || savedTag !== version.tag || !signature || version.screen !== signature) return false;
		comparison = version.comparison;
		if (version.input && !inputs.has(version.input)) {
			inputs.add(version.input);
			remember();
		}
		return true;
	};
	// 목록이 생략한 중간 판도 다음 저장 전에 확인한다. 확인이 끊겨도 이미 끝난 PUT은 되풀이하지 않는다.
	const verify = async (): Promise<string | undefined> => {
		if (!signature || !savedTag) return;
		const verifying = savedTag;
		try {
			const response = await win.fetch(page.pathname, {
				method: 'HEAD', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000)
			});
			if (!response.ok || verifying !== savedTag) return;
			const version = readPresenterInput(response.headers, !workspace);
			if (!version) return;
			if (accept(version)) return version.input;
			refuse();
		} catch {
			// 다음 목록이나 전체 보기에서 다시 확인한다.
		}
	};

	return {
		start(ready) {
			available = ready;
			const abort = new AbortController();
			const { signal } = abort;
			// 작업 공간에는 라이브 목록 구독이 없다. 편집기가 사본과 같은 판을 저장할 때까지만 듣는다.
			const events = copy && workspace && typeof EventSource !== 'undefined' ? new EventSource(workspace + '/events') : null;
			let reading = false;
			let again = false;
			const read = async (): Promise<void> => {
				if (writable || signal.aborted) return;
				if (reading) {
					again = true;
					return;
				}
				reading = true;
				try {
					const response = await win.fetch(path, { method: 'HEAD', cache: 'no-store', redirect: 'error', signal });
					if (!response.ok || signal.aborted) return;
					const current = response.headers.get('etag');
					if (reopen && current === after) {
						win.location.replace(withoutCopy());
						return;
					}
					if (response.headers.get('x-deck-writable') === '1' && !response.headers.has('x-deck-held') && current === tag) {
						events?.close();
						writable = true;
						ready(true);
					}
				} catch {
					// 발표는 계속한다. 다시 연결하거나 창으로 돌아오면 읽기를 다시 시도한다.
				} finally {
					reading = false;
					if (again) {
						again = false;
						void read();
					}
				}
			};
			refresh = () => void read();
			events?.addEventListener('decks', refresh);
			signal.addEventListener('abort', () => events?.close());
			win.addEventListener('focus', refresh, { signal });
			win.addEventListener('online', refresh, { signal });
			refresh();
			return () => {
				abort.abort();
				available = () => {};
			};
		},
		linked() {
			// 발표 화면을 다시 열거나 다른 발표 화면을 찾으면 문서를 새로 읽지 않고도 세션이 바뀐다.
			if (savedTag && current !== session()) remember();
		},
		async save(target, change, guard) {
			if (blocked) return conflict;
			if (!writable || saving) return failed;
			const writingSession = session();
			const done = Promise.withResolvers<void>();
			saving = done.promise;
			let verified: string | undefined;
			try {
				const original = await win.fetch(path, { cache: 'no-store', redirect: 'error' });
				if (!original.ok) return failed;
				if (original.headers.get('etag') !== tag) return refuse();
				if (original.headers.get('x-deck-writable') !== '1' || original.headers.has('x-deck-held')) return '지금은 덱을 저장할 수 없습니다. 쓰기 권한을 확인하세요.';
				const file = readNoteFile(await original.json(), id);
				const next = file && changeNotes(file, target, change);
				if (!file || !next) return refuse();
				if (guard && !guard.begin(file)) return '표시나 원문이 바뀌었거나 저장 기록을 남길 수 없습니다.';
				const response = await win.fetch(path, {
					method: 'PUT', redirect: 'error', body: JSON.stringify(next, null, 2) + '\n',
					headers: { 'content-type': 'application/json', 'if-match': tag, 'x-deck-operations': 'setNotes' }
				});
				if ([403, 409, 412, 413, 422].includes(response.status)) guard?.refused();
				if (response.status === 412) return refuse();
				if (response.status === 413) return '덱 크기가 저장 한도를 넘었습니다. 노트를 줄여 주세요.';
				if (response.status === 409 || response.status === 403) return '저장이 잠겨 있습니다. 덱의 쓰기 권한과 외부 변경을 확인하세요.';
				if (response.status === 422) return '덱을 저장하지 못했습니다. 편집기에서 덱의 오류를 확인하세요.';
				const saved = NoteSource.parse(response.headers.get('etag'));
				if (response.status !== 204 || !(saved instanceof NoteSource)) return failed;
				tag = savedTag = saved.tag;
				savedBy = writingSession;
				comparison = undefined;
				remember();
				if (copy) win.history.replaceState(win.history.state, '', withoutCopy());
				verified = await verify();
				return null;
			} catch {
				return failed;
			} finally {
				saving = undefined;
				done.resolve();
				check(verified);
			}
		},
		reviewTag: () => blocked || saving ? undefined : tag,
		reviewInput(input) {
			if (blocked || saving || !signature || !savedBy || savedBy !== session() || savedTag !== tag) return false;
			if (tag !== source.tag) return inputs.has(input);
			return continuing && !!opened && known.includes(opened) && known.includes(input);
		},
		saving: () => saving !== undefined,
		onSave: (listener) => { check = listener; },
		saved(list) {
			if (!writable && copy && list.tag === tag) refresh();
			return accept(list);
		},
		matches: (input) => inputs.has(input),
		async comparison() {
			if (saving) await saving;
			if (!comparison && savedTag && savedTag !== source.tag && !blocked) {
				const verified = await verify();
				if (verified) check(verified);
			}
			return comparison;
		}
	};
}
