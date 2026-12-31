/**
 * 칸을 떠나기 전의 글을 이 브라우저에 적어 두었다가, 저장하지 못하고 닫힌 탭의 것을 돌려준다. 파일에는 닿지 않는다.
 * 저장 공간이나 잠금을 쓸 수 없으면 아무것도 적지 않고 편집은 그대로 된다.
 */
import * as v from 'valibot';
import { canonical } from './edit.values.ts';
import type { DeckJson, LookJson } from './format.wire.ts';
import { propAt, stepsOf, type FieldPath } from './inspector.client.ts';
import { pointerOf } from './overlay.values.ts';
import { isJsonObject } from './props.values.ts';
import { takeLook, usedId } from './takes.client.ts';

const GATHER_MS = 2000;
const DAY = 86_400_000;
const OLD = 7 * DAY;
/** Date가 나타내는 가장 늦은 때. 넘으면 날짜로 적다가 던진다 */
const LATEST = 8.64e15;

/**
 * 칸 하나. 덱 전체의 칸이면 segment가 null이다. take는 그 구간의 어느 버전에 쓰던 글인지다.
 * at은 내용의 JSON 포인터이거나 title, source, notes, notes@<멈춤점의 진행도>다
 */
export type DraftCell = { segment: string | null; take?: string; at: string; label: string };
type Place = Pick<DraftCell, 'segment' | 'take' | 'at'>;
/** 쓰던 글과 그 글이 출발한 값 */
export type DraftText = { text: string; origin: string };
/** 남은 글을 이어서 쓸 칸. 그 칸이 글을 받으면 taken을 부른다 */
export type ResumedDraft = Pick<DraftCell, 'segment' | 'at'> & DraftText & { taken(): void };

const kept = v.object({
	v: v.literal(1), segment: v.nullable(v.string()), take: v.optional(v.string()), at: v.string(), label: v.string(),
	/** 구간이 지워진 뒤에도 어느 구간이었는지 알 수 있게 적을 때의 이름을 둔다 */
	name: v.string(), text: v.string(), origin: v.string(), time: v.pipe(v.number(), v.minValue(0), v.maxValue(LATEST)),
	/** 목록 안의 칸이면 적을 때의 목록 */
	list: v.optional(v.unknown())
});
export type KeptDraft = v.InferOutput<typeof kept> & { key: string };
/**
 * open은 그 칸에 이어서 쓸 수 있는 글이다. gone은 구간이나 버전, 칸이 없어졌고, moved는 그 번호에 같은 항목이 있는지 알 수 없고,
 * old는 7일이 지나 그 덱을 이어 고치는 글로 보지 않고, unused는 지금 쓰지 않는 버전의 글이다. 넷 다 복사만 할 수 있다.
 */
export type Leftover = { draft: KeptDraft; state: 'open' | 'gone' | 'moved' | 'old' | 'unused' };

const segmentOf = (deck: DeckJson, { segment }: Place) => deck.segments.find(({ id }) => id === segment);
/** 그 글을 쓰던 버전이 지금 쓰는 버전이다 */
const inUse = (deck: DeckJson, place: Place) => {
	const segment = segmentOf(deck, place);
	return !segment || place.take === undefined || usedId(segment) === place.take;
};
/** 그 칸이 든 모습. 지금 쓰지 않는 버전이면 구간이 남겨 둔 것이다 */
function lookAt(deck: DeckJson, place: Place): LookJson | null {
	const segment = segmentOf(deck, place);
	if (!segment || place.take === undefined || inUse(deck, place)) return segment ?? null;
	return takeLook(segment, place.take);
}

/** 그 칸에 지금 적힌 글. 구간이나 버전, 칸이 없으면 null이다 */
export function cellText(deck: DeckJson, place: Place): string | null {
	const { segment, at } = place;
	if (segment === null) {
		if (at === 'footer.text' && deck.pageFrame) return deck.footer?.text ?? '';
		if (at === 'footer.date' && deck.pageFrame) return deck.footer?.date ?? '';
		return at === 'title' ? deck.title : null;
	}
	const look = lookAt(deck, place);
	if (!look) return null;
	if (at === 'notes') return look.notes ?? '';
	if (at === 'source') return look.source ?? '';
	if (at.startsWith('notes@')) {
		const beat = look.beats.find((row) => 'notes@' + row.at === at);
		return beat ? beat.notes ?? '' : null;
	}
	const path = stepsOf(at);
	const value = path && propAt(look.props, path);
	return typeof value === 'string' ? value : null;
}

const listAt = (path: FieldPath) => path.findIndex((step) => typeof step === 'number');

/** 그 칸이 든 가장 바깥 목록. 목록 안의 칸이 아니면 undefined다 */
export function cellList(deck: DeckJson, place: Place): unknown {
	const look = lookAt(deck, place);
	const path = stepsOf(place.at) ?? [];
	return look && listAt(path) >= 0 ? propAt(look.props, path.slice(0, listAt(path))) : undefined;
}

/** 그 칸의 글을 바꾼 내용. 없는 칸이면 그대로다 */
function withText(value: unknown, [step, ...rest]: FieldPath, text: string): unknown {
	if (step === undefined) return text;
	if (typeof step === 'number' && Array.isArray(value) && step < value.length) return value.with(step, withText(value[step], rest, text));
	if (typeof step === 'string' && isJsonObject(value) && Object.hasOwn(value, step)) return { ...value, [step]: withText(value[step], rest, text) };
	return value;
}

const count = (list: readonly unknown[], item: unknown) => list.filter((one) => canonical(one) === canonical(item)).length;

/** 그 항목에서 이 칸 말고는 고치기 전이나 고치려던 값 그대로인지. 그림 같은 다른 칸이 바뀌었으면 다른 항목이 온 것이다. 안쪽 목록은 sameItems가 본다 */
function sameRest(before: unknown, meant: unknown, after: unknown, [step, ...rest]: FieldPath): boolean {
	if (typeof step !== 'string') return true;
	const [was, wanted, now] = [before, meant, after].map((value) => new Map<string, unknown>(Object.entries(Object(value))));
	return [...new Set([...was.keys(), ...now.keys()])].every((key) => key === step ||
		[was, wanted].some((from) => from.has(key) === now.has(key) && canonical(from.get(key)) === canonical(now.get(key)))) &&
		sameRest(was.get(step), wanted.get(step), now.get(step), rest);
}

/**
 * 항목에는 id가 없다. 그 번호의 항목이 그대로이거나, 그 항목의 이 칸만 바뀌고 나머지가 그대로일 때만 같은 항목으로 본다.
 * 나머지도 바뀌었으면 그 번호에 고치려던 항목(meant)이 있어야 한다. 순서가 바뀌어 온 항목도 그 글일 수 있으므로, 고치기 전의 항목이
 * 남아 있거나 고친 항목의 수가 모자라면 같은 항목이 아니다. 목록 안의 목록도 안쪽까지 같은 규칙으로 본다.
 */
function sameItems(before: unknown, meant: unknown, after: unknown, [step, ...rest]: FieldPath): boolean {
	if (step === undefined) return true;
	if (typeof step === 'number') {
		if (!Array.isArray(before) || !Array.isArray(meant) || !Array.isArray(after)) return false;
		if (canonical(before[step]) === canonical(after[step])) return true;
		const alone = canonical(before.toSpliced(step, 1)) === canonical(after.toSpliced(step, 1)) &&
			sameRest(before[step], meant[step], after[step], rest);
		const written = canonical(meant[step]) === canonical(after[step]) &&
			count(after, meant[step]) >= count(meant, meant[step]) && count(after, before[step]) <= count(meant, before[step]);
		if (!alone && !written) return false;
	}
	const [was, wanted, now]: unknown[] = [before, meant, after].map((value) => Reflect.get(Object(value), step));
	return sameItems(was, wanted, now, rest);
}

/** 같은 탭이 같은 구간의 같은 버전에 쓰던 글은 열쇠의 앞부분이 같다 */
const placeKey = ({ key, at }: KeptDraft) => key.slice(0, -at.length);
/** 목록 안의 칸이면, 그 번호에 쓰던 항목이 그대로 있는지. 같은 탭에서 함께 고친 다른 칸은 그 글로 바뀌었을 수 있다 */
function inPlace(draft: KeptDraft, deck: DeckJson, drafts: readonly KeptDraft[]): boolean {
	const path = stepsOf(draft.at) ?? [];
	const at = listAt(path);
	if (at < 0) return true;
	const list = pointerOf(path.slice(0, at)) + '/';
	const meant = drafts.filter((other) => placeKey(other) === placeKey(draft) && other.at.startsWith(list))
		.reduce((value, other) => withText(value, (stepsOf(other.at) ?? []).slice(at), other.text), draft.list);
	return sameItems(draft.list, meant, cellList(deck, draft), path.slice(at));
}

function stateOf(draft: KeptDraft, deck: DeckJson, now: number, drafts: readonly KeptDraft[]): Leftover['state'] {
	if (cellText(deck, draft) === null) return 'gone';
	if (!inPlace(draft, deck, drafts)) return 'moved';
	if (now - draft.time > OLD) return 'old';
	return inUse(deck, draft) ? 'open' : 'unused';
}

/** 남은 글을 지금 덱과 견준다. 이미 덱에 적힌 글은 settled로 돌려주어 지우게 한다. 글이 같아도 다른 항목의 글일 수 있으면 남긴다 */
export function sortLeftovers(drafts: readonly KeptDraft[], deck: DeckJson, now: number) {
	const rows: Leftover[] = [];
	const settled: KeptDraft[] = [];
	for (const draft of drafts) {
		const state = stateOf(draft, deck, now, drafts);
		if (state !== 'moved' && cellText(deck, draft) === draft.text) settled.push(draft);
		else rows.push({ draft, state });
	}
	return { rows, settled };
}

/** 목록 안의 칸은 몇째 항목인지까지 적는다 */
export function cellName({ at, label }: Pick<DraftCell, 'at' | 'label'>): string {
	const index = stepsOf(at)?.find((step) => typeof step === 'number');
	return typeof index === 'number' ? `항목 ${index + 1} · ${label}` : label;
}

type Store = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;
type Locks = { request(name: string, options: { signal: AbortSignal }, run: () => unknown): Promise<unknown> };
export type DraftBrowser = { storage: Store; locks: Locks };

/** 저장 공간을 막은 브라우저에서는 읽기만 해도 던진다. 잠금은 https와 이 기기의 주소에서만 있다 */
export function draftBrowser(): DraftBrowser | null {
	try {
		const { localStorage: storage, navigator: { locks } } = window;
		return storage && locks ? { storage, locks } : null;
	} catch {
		return null;
	}
}

/** 덱을 연 탭 하나의 글. 탭마다 열쇠가 달라 같은 칸을 쓰는 두 탭이 서로 덮지 않는다 */
export function createDraftStore({ deck, workspace = '', browser, tab = browser ? crypto.randomUUID() : '', publish, now = Date.now, after = setTimeout }: {
	deck: string; workspace?: string; browser: DraftBrowser | null; tab?: string; publish(left: KeptDraft[]): void;
	now?: () => number; after?(run: () => void, ms: number): unknown;
}) {
	const lock = (owner: string) => 'deck-draft:' + owner;
	const prefix = `deck-draft:${workspace}/${deck}/`;
	const mine = prefix + tab + '/';
	const closing = new AbortController();
	const { signal } = closing;
	/** 닫힌 것을 확인한 탭. 살아 있는 탭은 제 이름의 잠금을 쥐고 있다 */
	const dead = new Set<string>();
	const watched = new Set<string>();
	const waiting = new Map<string, v.InferOutput<typeof kept>>();
	/** 저장 공간에 적은 글 */
	const written = new Map<string, string>();
	/** 확정했지만 아직 저장되지 않은 글 */
	const confirmed = new Set<string>();
	let ready = false;
	let gathering = false;
	let release: (() => void) | undefined;

	const keyOf = ({ segment, take, at }: DraftCell) => mine + [segment, take].filter(Boolean).join('@') + '/' + at;
	const ownerOf = (key: string) => key.slice(prefix.length).split('/', 1)[0];

	/** 저장 공간이 막히거나 가득 차면 undefined다. 화면에 적은 글은 남아 있다 */
	function use<T>(work: (storage: Store) => T): T | undefined {
		try {
			return browser ? work(browser.storage) : undefined;
		} catch {
			return undefined;
		}
	}
	function read(storage: Store, key: string): KeptDraft | null {
		try {
			const result = v.safeParse(kept, JSON.parse(storage.getItem(key) ?? 'null'));
			return result.success ? { ...result.output, key } : null;
		} catch {
			return null;
		}
	}
	function scan() {
		if (signal.aborted) return;
		const others = use((storage) => Array.from({ length: storage.length }, (_, index) => storage.key(index) ?? '')
			.filter((key) => key.startsWith(prefix) && !key.startsWith(mine))
			.flatMap((key) => read(storage, key) ?? [])) ?? [];
		for (const owner of new Set(others.map(({ key }) => ownerOf(key)))) watch(owner);
		publish(others.filter(({ key }) => dead.has(ownerOf(key))).sort((a, b) => b.time - a.time));
	}
	/** 그 탭이 닫히면 잠금이 이 탭에 온다. 새로 고침으로 앞 문서가 아직 닫히는 중이어도 곧 알게 된다 */
	function watch(owner: string) {
		if (watched.has(owner)) return;
		watched.add(owner);
		browser?.locks.request(lock(owner), { signal }, () => {
			dead.add(owner);
			scan();
		}).catch(() => undefined);
	}
	/** 적지 못한 글은 waiting에 남겨 다음에 다시 적는다 */
	function flush() {
		if (!ready) return;
		for (const [key, draft] of waiting) {
			const done = use((storage) => {
				storage.setItem(key, JSON.stringify(draft));
				return true;
			});
			if (!done) continue;
			waiting.delete(key);
			written.set(key, draft.text);
		}
	}
	function gather() {
		if (gathering) return;
		gathering = true;
		after(() => {
			gathering = false;
			flush();
		}, GATHER_MS);
	}
	function erase(key: string) {
		confirmed.delete(key);
		waiting.delete(key);
		if (written.delete(key)) use((storage) => storage.removeItem(key));
	}

	// 잠금을 쥐기 전에 적으면 다른 탭이 닫힌 탭의 글로 본다.
	browser?.locks.request(lock(tab), { signal }, () => {
		ready = true;
		if (waiting.size) flush();
		return new Promise<void>((resolve) => { release = resolve; });
	}).catch(() => undefined);
	scan();

	return {
		scan, flush,
		/** 다른 탭이 적거나 지웠다 */
		changed(key: string | null) {
			if (key === null || key.startsWith(prefix)) scan();
		},
		/**
		 * 쓰는 중인 글을 적어 둔다. 몇 초에 한 번 모아 적고, null이면 확정했거나 버린 것이다. unsaved는 저장을 기다리는 덱에서 그 칸의 글이다.
		 * 쓰던 글과 같으면 확정한 것이므로 저장될 때까지 둔다. Chrome은 탭을 닫을 때도 칸을 떠난 것으로 알려 글이 확정되지만 그 저장은 대개 서버에 닿지 않는다.
		 */
		keep(cell: DraftCell, name: string, text: DraftText & Pick<KeptDraft, 'list'> | null, unsaved: string | null = null) {
			const key = keyOf(cell);
			if (!text?.text) {
				const own = waiting.get(key)?.text ?? written.get(key);
				if (own !== undefined && own === unsaved) confirmed.add(key);
				else erase(key);
				return;
			}
			confirmed.delete(key);
			gather();
			waiting.set(key, { v: 1, ...cell, name, ...text, time: now() });
		},
		/** 확정한 편집이 모두 저장됐다 */
		saved() {
			for (const key of confirmed) erase(key);
		},
		drop(draft: KeptDraft) {
			use((storage) => storage.removeItem(draft.key));
			scan();
		},
		/** 버린 글을 되돌린다 */
		restore({ key, ...draft }: KeptDraft) {
			use((storage) => storage.setItem(key, JSON.stringify(draft)));
			scan();
		},
		dispose() {
			flush();
			closing.abort();
			release?.();
		}
	};
}

export type DraftStore = ReturnType<typeof createDraftStore>;
