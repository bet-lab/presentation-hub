/** 발표자 보기에서 고른 표시 한 건만 허브의 수정 요청으로 보낸다. 확인 여부는 연습 기록이 따로 맡는다. */
import type { PresenterDeck } from './boot.model.ts';
import { readDeckInput, readPresenterInput } from './input.wire.ts';
import { requestKey } from './mark-receipt.client.ts';
import {
	fileTag, findReceipt, matchesSegment, matchesStops, readAnswer, requestId, selectedBody,
	type RequestBody, type RequestMemo, type RequestPin
} from './mark-request.wire.ts';
import { markScope } from './marks.client.ts';
import type { NoteStore } from './notes-store.client.ts';
import { originalIndex, readNoteFile, readReason } from './notes.wire.ts';

export type { RequestMemo, RequestPin };
export type MarkRequestResult =
	| { state: 'sent'; id: string; status: 'open' | 'doing' | 'done'; reply: string | null }
	| { state: 'unread'; id: string }
	| { state: 'unsent' | 'pending' | 'blocked' | 'stale' | 'changed' | 'invalid' | 'offline' }
	/** 저장하지 않은 것이 확실하다. reason은 허브가 검사를 끝내지 못한 까닭이다 */
	| { state: 'refused'; http: number; reason?: string };

export type MarkRequests = {
	/** 노트 추가와 다시 연습은 지금 발표 중인 원문과 장면을 확인한다. */
	current(item: RequestMemo): Promise<boolean>;
	/** 물체를 고를 때는 판이 달라진 경우와 판을 확인하지 못한 경우를 구별한다. */
	checkPicture(item: RequestMemo): Promise<boolean | 'changed'>;
	/** 편집기가 읽는 원문도 같은 판일 때만 새 탭의 주소를 준다. */
	editor(item: RequestMemo): Promise<string | { state: 'uncommitted' } | null>;
	list: string;
	/** 저장소만 읽는다. 보낸 뒤 사라진 요청도 다시 보내지 않는다. */
	local(item: RequestMemo): 'unsent' | 'pending' | 'sent' | 'blocked';
	/** 전송 기록이 있는 한 건만 조회한다. */
	check(item: RequestMemo): Promise<MarkRequestResult>;
	/** 사용자가 전송을 선택한 때만 부른다. 대기하는 동안 선택이 사라지면 취소할 수 있다. */
	send(item: RequestMemo, pins?: readonly RequestPin[], stillSelected?: () => boolean): Promise<MarkRequestResult>;
};

const presenter = /^(?:\/w\/([a-z0-9]+(?:-[a-z0-9]+)*))?\/decks\/([a-z0-9]+(?:-[a-z0-9]+)*)\/presenter$/;
const options = { cache: 'no-store', redirect: 'error', mode: 'same-origin' } as const;
const pending = { state: 'pending' } as const;
const blocked = { state: 'blocked' } as const;

/** 허브가 내준 최상위 문서와 카드에서만 주소와 판을 얻는다. 표시나 창의 해시에서는 주소를 읽지 않는다. */
export function markRequests(
	win: Window, deck: PresenterDeck, writer?: Pick<NoteStore, 'reviewTag' | 'reviewInput'>
): MarkRequests | undefined {
	const page = new URL(win.location.href);
	const card = new URL(deck.frame.href);
	const path = presenter.exec(page.pathname);
	const tag = deck.source?.tag;
	if (!path || !tag || win.top !== win || !['https:', 'http:'].includes(page.protocol)) return;
	const [, workspace = null, id] = path;
	const base = page.pathname.slice(0, -'/presenter'.length);
	const here = () => win.location.origin === page.origin && win.location.pathname === page.pathname &&
		!new URL(win.location.href).searchParams.has('copy');
	if (!here() || card.origin !== page.origin || card.pathname !== base + '/card' || card.searchParams.has('copy')) return;
	const picture = deck.pictures && new URL(deck.pictures.of(0));
	if (picture && (picture.origin !== page.origin || picture.pathname !== base + '/thumbnails/0' || picture.searchParams.has('copy'))) return;
	const comparison = picture?.searchParams.get('comparison');
	const generation = picture?.searchParams.get('generation');
	const input = card.searchParams.get('input');
	if (workspace === null ? !input : !comparison || !generation || input) return;
	const revision = markScope(deck)?.revision;
	if (!revision || deck.baked) return;
	const expectedTag = () => writer ? writer.reviewTag() : tag;
	const requests = '/api' + (workspace ? '/w/' + workspace : '') + '/requests';
	const belongs = (item: RequestMemo) => here() && item.baked === false && item.deck === id && item.workspace === workspace &&
		/^[a-f0-9]{32}$/.test(item.id);
	const runId = page.searchParams.get('run');
	const versionOf = async () => {
		const head = await win.fetch(page.pathname + (runId ? '?run=' + encodeURIComponent(runId) : ''), { ...options, method: 'HEAD' });
		return head.ok ? readPresenterInput(head.headers, workspace === null) : null;
	};
	// 노트만 바뀌어도 원문 태그나 비교값이 달라진다. 새 표시가 필요한지는 화면 서명으로 확인한다.
	const checkConflict = async (): Promise<false | 'changed'> => {
		const screen = deck.source?.screen;
		const version = screen && await versionOf().catch(() => null);
		return version && version.screen !== screen ? 'changed' : false;
	};

	/** 노트를 직접 저장했을 때만 새 원문 태그를 쓴다. 같은 화면임을 확인한 뒤에도 목록이나 실험의 멈춤점을 대조한다. */
	async function current(item: RequestMemo, writing = true): Promise<boolean | 'changed' | { filesTag: string }> {
		const spot = item.target;
		const stop = deck.stops[spot.at];
		if (!stop || item.revision !== revision || stop.segment.value !== spot.segment || stop.beat.value !== spot.beat) return false;
		const screen = deck.source?.screen;
		if (screen && (stop.anchor?.id !== spot.segmentId || stop.anchor.progress !== spot.progress)) return false;
		const expected = expectedTag();
		if (!expected || (expected !== tag && !screen)) return false;
		// 파일 편집 실험의 발표는 마지막 커밋보다 앞설 수 있다. 연 원문과 같은 파일만 요청한다.
		const original = await win.fetch('/api' + base, workspace && screen
			? { ...options, headers: { 'x-presenter-tag': expected } } : options);
		const actual = original.headers.get('etag');
		if (original.status === 412) return checkConflict();
		if (original.status !== 200 || !actual || !fileTag.test(actual)) return false;
		if (actual !== expected) return checkConflict();
		const writable = original.headers.get('x-deck-writable');
		const files = workspace !== null && screen && writable === '0' && original.headers.get('x-deck-owner') === 'files';
		if (writing && (original.headers.has('x-deck-held') || (writable !== '1' && !files))) return false;
		const file = readNoteFile(await original.json(), id, runId ? deck.stops : undefined);
		if (!file || !matchesSegment(file.segments[originalIndex(file, spot.segment, spot.segmentId)], spot)) return false;
		let liveInput = input;
		let compared = comparison;
		if (screen) {
			const version = await versionOf();
			if (!version) return false;
			if (version.screen !== screen) return 'changed';
			if (version.tag !== expected) return false;
			if (expected === tag && (version.comparison !== comparison || (workspace === null && version.input !== input))) return false;
			compared = version.comparison;
			liveInput = version.input ?? null;
		}
		if (workspace === null) {
			const list = await win.fetch('/decks.json', options);
			const listed = list.status === 200 && readDeckInput(await list.json(), id);
			if (!listed || expectedTag() !== expected) return false;
			if (listed.input === liveInput) return (listed.tag ?? listed.checkingTag ?? expected) === expected;
			// 이 세션이 저장한 태그와 확인한 앞 판이 섞인 목록만 예외다. 다시 연 문서도 디스크에서 판을 재확인한다.
			if (listed.checkingTag !== expected || !writer?.reviewInput(listed.input)) return false;
			const fresh = await versionOf();
			if (fresh && fresh.screen !== screen) return 'changed';
			return !!fresh && fresh.tag === expected && fresh.input === liveInput
				&& fresh.comparison === compared && expectedTag() === expected && writer.reviewInput(listed.input);
		}
		if (!compared || !generation) return false;
		const query = new URLSearchParams({ comparison: compared, generation });
		if (runId) query.set('run', runId);
		const stops = await win.fetch(base + '/stops?' + query, options);
		if (stops.status === 409) return checkConflict();
		if (stops.status !== 200 || !matchesStops(await stops.json(), compared + '/' + generation, deck.stops.length)
			|| expectedTag() !== expected) return false;
		return files ? { filesTag: expected } : true;
	}

	async function scene(item: RequestMemo) {
		try {
			if (!belongs(item) || !deck.source?.screen) return false;
			const same = await current(item, false);
			return here() && same;
		} catch {
			return false;
		}
	}

	async function checkPicture(item: RequestMemo) {
		const same = await scene(item);
		return same === 'changed' ? same : !!same;
	}

	// 요청 id를 서버가 정하므로 전송 결과를 잃으면 임의로 재시도할 수 없다. 글이나 답을 따로 보관하지 않는다.
	function remember(key: string, value: string): boolean {
		try {
			win.localStorage.setItem(key, value);
			return win.localStorage.getItem(key) === value;
		} catch {
			return false;
		}
	}

	async function follow(item: RequestMemo, key: string, saved: string): Promise<MarkRequestResult> {
		let known = requestId.test(saved) ? saved : null;
		try {
			// 201 머리는 도착하고 본문이 끊긴 경우에만 목록이 필요하다.
			if (fileTag.test(saved)) {
				const list = await win.fetch(requests, options);
				if (list.status === 200) known = findReceipt(await list.json(), item, saved);
			}
			if (!known) return pending;
			if (known !== saved) remember(key, known);
			const response = await win.fetch(requests + '/decks/' + id + '/' + known, options);
			if (response.status === 200 && fileTag.test(response.headers.get('etag') ?? '')) {
				const answer = readAnswer(await response.json(), item.target, known);
				if (answer) return { state: 'sent', ...answer };
			}
		} catch {
			// 파일을 읽지 못해도 전송 기록은 남는다.
		}
		return known ? { state: 'unread', id: known } : pending;
	}

	async function post(item: RequestMemo, key: string, body: RequestBody, selected: () => boolean): Promise<MarkRequestResult> {
		const { segment, marks } = body.target;
		const picture = marks && deck.requestPictures?.get(segment);
		// 예전 문서의 영역은 그대로 보낸다. 객체나 그림 표가 있는 표시는 구간 그림 없이 보내지 않는다.
		if (marks && !picture && (deck.requestPictures || marks.some((m) => m.object))) return { state: 'stale' };
		const json = JSON.stringify(picture ? { ...body, picture } : body);
		if (new TextEncoder().encode(json).length > 64 * 1024) return { state: 'invalid' };
		try {
			if (!selected()) return { state: 'stale' };
			const same = await current(item);
			if (!same || !here() || !selected()) return { state: 'stale' };
			if (same === 'changed') return { state: 'changed' };
		} catch {
			return { state: 'offline' };
		}
		const saved = win.localStorage.getItem(key);
		if (saved !== null) return follow(item, key, saved);
		if (!remember(key, 'pending')) return blocked;
		try {
			const response = await win.fetch(requests, { ...options, method: 'POST', headers: { 'content-type': 'application/json' }, body: json });
			if ([400, 403, 404, 409, 412, 413, 415, 422, 424].includes(response.status)) {
				win.localStorage.removeItem(key);
				const reason = response.status === 424 ? readReason(await response.json().catch(() => null)) : null;
				return { state: 'refused', http: response.status, ...(reason && { reason }) };
			}
			const etag = response.headers.get('etag');
			if (response.status !== 201 || !etag || !fileTag.test(etag)) return pending;
			remember(key, etag);
			const raw: unknown = await response.json().catch(() => null);
			// 201 머리만 남으면 사용자가 답변을 열 때 해당 태그를 확인한다.
			if (raw === null) return pending;
			const answer = readAnswer(raw, item.target, body);
			if (!answer) {
				// 받은 파일이 제출 내용과 다르면 그 태그로 다른 요청을 따라가지 않는다.
				remember(key, 'pending');
				return pending;
			}
			remember(key, answer.id);
			return { state: 'sent', ...answer };
		} catch {
			return pending;
		}
	}

	/** 탭 사이에 같은 표시의 확인과 전송을 직렬화한다. 잠금과 영속 기록 중 하나라도 없으면 보내지 않는다. */
	async function run(
		original: RequestMemo, pins?: readonly RequestPin[], selected = () => true
	): Promise<MarkRequestResult> {
		if (!belongs(original)) return blocked;
		const item = { ...original, target: { ...original.target } };
		const key = requestKey(item);
		const body = pins && selectedBody(item, pins, deck.canvas);
		try {
			return await win.navigator.locks.request(key, async (): Promise<MarkRequestResult> => {
				if (!here()) return blocked;
				const saved = win.localStorage.getItem(key);
				if (saved !== null) return follow(item, key, saved);
				if (pins === undefined) return { state: 'unsent' };
				return body ? post(item, key, body, selected) : { state: 'invalid' };
			});
		} catch {
			return blocked;
		}
	}

	return {
		list: (workspace ? '/w/' + workspace : '') + '/requests',
		checkPicture,
		current: async (item) => await checkPicture(item) === true,
		async editor(item) {
			const same = await scene(item);
			if (!same || same === 'changed') return null;
			try {
				// 편집기는 마지막 커밋을 연다. 자동 저장을 기다리는 동안에는 주소를 주지 않는다.
				if (same !== true) {
					const saved = await win.fetch('/api' + base, { ...options, method: 'HEAD' });
					const headers = saved.headers;
					if (!here() || expectedTag() !== same.filesTag || headers.has('x-deck-held')) return null;
					if (saved.status === 404 && headers.get('x-deck-missing') === '1') return { state: 'uncommitted' };
					const committed = headers.get('etag');
					if (saved.status !== 200 || headers.get('x-deck-owner') !== 'files' || headers.get('x-deck-writable') !== '0'
						|| !committed || !fileTag.test(committed)) return null;
					if (committed !== same.filesTag) return { state: 'uncommitted' };
				}
				return base + '/edit?' + new URLSearchParams({ segment: item.target.segmentId, beat: String(item.target.beat) });
			} catch {
				return null;
			}
		},
		local(item) {
			try {
				if (!belongs(item) || !win.navigator.locks) return 'blocked';
				const saved = win.localStorage.getItem(requestKey(item));
				return saved === null ? 'unsent' : requestId.test(saved) ? 'sent' : 'pending';
			} catch {
				return 'blocked';
			}
		},
		check: (item) => run(item),
		send: (item, pins = [], selected) => run(item, pins, selected)
	};
}
