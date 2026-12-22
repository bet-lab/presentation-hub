/** 편집 탭 한 곳의 덱 저장. 알림은 GET을 요청할 뿐, 확인되지 않은 태그로 PUT하지 않는다. */
import type { DeckJson } from './format.wire.ts';
import {
	confirmed, creationBody, deckUrl, fitsRequest, readFailure, readRevision, saveView, writeHeaders,
	type DeckAddress, type DeckCodec, type DeckSaveState, type DeckSource
} from './save-api.wire.ts';
import { accepted, appendEdit, changedOutside, reconcile, rejected } from './save-state.decide.ts';
import { Editing, SaveConflict, SavedDeck, Sent, type SaveState } from './save-state.model.ts';
import { SaveTag, type SaveOperation } from './save-state.values.ts';

export type { DeckSaveState, SaveOperation };

const GATHER_MS = 500;
const TOO_LARGE = '저장할 덱이 512 KiB를 넘습니다.';
const READ_FAILED = '덱과 판 정보를 다시 읽지 못했습니다.';
const UNKNOWN_WRITE = '저장 결과를 확인하지 못했습니다. 서버에 연결한 뒤 다시 시도해 주세요.';
const READ_ONLY = '이 작업 공간에서는 덱을 저장할 수 없습니다.';

/** 이력은 편집기가 소유한다. replace는 최초 열기 또는 서버 값 채택에만 쓴다. */
type SavePort = DeckAddress & DeckCodec<DeckJson> & {
	replace(deck: DeckJson): void;
	publish(state: DeckSaveState): void;
	request?: typeof fetch;
	after?(ms: number, run: () => void): () => void;
};

/** 새 파일의 생성과 복제는 조건부 요청 한 번으로 끝낸다. 결과가 불분명해도 자동 반복하지 않는다. */
export async function createDeckFile(
	input: DeckAddress & { source: DeckSource<DeckJson>; signal: AbortSignal; request?: typeof fetch }
): Promise<{ ok: true; etag: string } | { ok: false; message: string }> {
	const url = deckUrl(input);
	const { id, source, signal, request = fetch } = input;
	const fallback = '덱을 만들지 못했습니다.';
	const unknown = '덱 생성 결과를 확인하지 못했습니다. 목록을 다시 읽어 주세요.';
	try {
		const body = creationBody(id, source);
		if (!url || !body || signal.aborted) return { ok: false, message: fallback };
		if (!fitsRequest(body)) return { ok: false, message: TOO_LARGE };
		const response = await request(url, {
			method: 'POST', redirect: 'error', signal, body,
			headers: { 'Content-Type': 'application/json', 'If-None-Match': '*' }
		});
		const tag = SaveTag.parse(response.headers.get('etag'));
		if (response.status === 201 && tag && !signal.aborted) return { ok: true, etag: tag.text };
		if (response.ok || response.status >= 500) return { ok: false, message: unknown };
		return { ok: false, message: readFailure(await response.json().catch(() => null), fallback) };
	} catch {
		return { ok: false, message: unknown };
	}
}

/** 모으는 시간을 새 입력마다 연장하지 않는다. 호출자는 탭을 떠날 때 반환값을 부른다. */
function schedule(ms: number, run: () => void) {
	const timer = setTimeout(run, ms);
	return () => clearTimeout(timer);
}

/** 덱이나 작업 공간을 바꿀 때는 dispose 뒤 새 인스턴스를 만든다. 처음에는 refresh로 읽는다. */
export function createDeckSave(port: SavePort) {
	const url = deckUrl(port);
	const controller = new AbortController();
	const { signal } = controller;
	const { request = fetch, after = schedule } = port;
	let current: SaveState | null = null;
	let writable = false;
	let cancel: (() => void) | null = null;
	let running = false;
	let readRequested = false;
	let sceneChange = false;
	let stale = false;
	let retryRequested = false;
	let discard: SaveConflict | null = null;
	let readError: string | null = null;
	let writeError: string | null = null;
	let choice = 0;

	/** 조회 중이거나 실패해 원격 판을 알 수 없으면 예전 확인을 받지 않는다. */
	function approval() {
		return !running && !readError && current instanceof SaveConflict ? choice : null;
	}

	/** 저장 대기 중에 쓰기 권한이 바뀌어도 입력과 오류는 남긴다. */
	function publish() {
		if (signal.aborted) return;
		const locked = !writable && current && !(current instanceof SavedDeck) ? READ_ONLY : null;
		port.publish(saveView(current, writable, readError ?? writeError ?? locked, approval()));
	}

	/** 타이머가 이미 끝났거나 해제된 경우에도 안전하다. */
	function stopTimer() {
		cancel?.();
		cancel = null;
	}

	/** 뒤늦은 GET은 읽는 도중 확정된 연산도 대조한다. 더 새 알림이 있으면 그 조회로 넘긴다. */
	async function read(address: string) {
		readRequested = false;
		try {
			const response = await request(address, { cache: 'no-store', redirect: 'error', signal });
			if (signal.aborted || readRequested) return;
			if (response.status !== 200) {
				if (response.status === 403) writable = false;
				const raw: unknown = await response.json().catch(() => null);
				if (!signal.aborted && !readRequested) readError = readFailure(raw, READ_FAILED);
				return;
			}
			const bytes = await response.arrayBuffer();
			if (signal.aborted || readRequested) return;
			const file = readRevision(bytes, response.headers, port);
			if (!file) {
				readError = READ_FAILED;
				return;
			}
			const before = current;
			const open = !before || before === discard;
			let next = open ? file.saved : reconcile(before, file.saved, file.original);
			// 412 뒤 같은 태그로 되돌아왔어도 저장을 확인하기 전에는 다시 선택한다.
			if (sceneChange || (stale && next instanceof Sent)) next = changedOutside(next, file.saved);
			// 같은 출발 판이 남아 있다. 재시도할 때만 앞 묶음과 단절 중 편집을 합친다.
			if (retryRequested && next instanceof Sent && file.writable) next = rejected(next);
			if (next instanceof SaveConflict) choice++;
			if (next instanceof Sent) writeError = UNKNOWN_WRITE;
			else if (retryRequested || before !== next) writeError = null;
			if (retryRequested) stopTimer();
			const replace = open || (next instanceof SavedDeck && (sceneChange || (before instanceof SavedDeck && before !== next)));
			current = next;
			writable = file.writable;
			readError = null;
			stale = sceneChange = false;
			if (replace) port.replace(file.deck);
		} catch {
			if (!signal.aborted && !readRequested) readError = READ_FAILED;
		} finally {
			if (!readRequested) {
				discard = null;
				retryRequested = false;
			}
		}
	}

	/** 실패가 확실한 거절은 연산을 돌려 놓고, 응답 유실과 412는 GET으로 원문을 대조한다. */
	async function write(address: string, sent: Sent) {
		const body = sent.batch.body;
		if (!fitsRequest(body.text)) {
			current = rejected(sent);
			writeError = TOO_LARGE;
			return;
		}
		try {
			const response = await request(address, {
				method: 'PUT', body: body.text, headers: writeHeaders(sent), redirect: 'error', signal
			});
			const tag = SaveTag.parse(response.headers.get('etag'));
			if (signal.aborted || !(current instanceof Sent)) return;
			if (response.status === 204 && tag) {
				current = accepted(current, new SavedDeck(tag, body));
				return;
			}
			if (response.status >= 400 && response.status < 500 && response.status !== 412) {
				const raw: unknown = await response.json().catch(() => null);
				if (signal.aborted) return;
				current = rejected(current);
				if (response.status === 403) writable = false;
				writeError = current instanceof SavedDeck ? null : readFailure(raw, '덱을 저장하지 못했습니다.');
				return;
			}
			stale = response.status === 412;
		} catch {
			if (signal.aborted) return;
		}
		readRequested = true;
	}

	/** 한 번에 한 요청만 보낸다. PUT 앞뒤에 온 알림은 다음 묶음을 보내기 전에 확인한다. */
	async function run() {
		if (signal.aborted || running) return;
		if (!url) {
			readError = READ_FAILED;
			publish();
			return;
		}
		running = true;
		try {
			while (!signal.aborted) {
				if (readRequested) {
					publish();
					await read(url);
					continue;
				}
				if (readError || writeError || !writable || cancel || !(current instanceof Editing)) break;
				current = new Sent(current.base, current.draft, null);
				publish();
				await write(url, current);
			}
		} finally {
			if (current instanceof SavedDeck || current instanceof SaveConflict) stopTimer();
			running = false;
			publish();
		}
	}

	/** 같은 작업 공간에서 받은 덱 알림과 실제 장면 세대 변경을 구분한다. */
	function refresh(change?: 'scenes') {
		if (change === 'scenes') sceneChange = true;
		readRequested = true;
		return run();
	}

	/** 재연결과 수동 재시도 모두 처음에 서버 판부터 확인한다. */
	function retry() {
		retryRequested = true;
		return refresh();
	}

	/** 사용자가 본 충돌만 버린다. GET 도중 추가로 편집하면 discard와 다른 상태가 된다. */
	function reload(approved: number) {
		if (signal.aborted || approved !== approval() || !(current instanceof SaveConflict)) return;
		discard = current;
		return refresh();
	}

	/** 시간을 앞당겨도 원격 판을 모르는 상태나 충돌은 건너뛸 수 없다. */
	function flush() {
		stopTimer();
		return run();
	}

	/** 화면이 승인한 한 판만 조건으로 쓴다. 그사이 바뀌었으면 새로 선택해야 한다. */
	function overwrite(approved: number) {
		if (signal.aborted || !writable || approved !== approval() || !(current instanceof SaveConflict)) return;
		// 정규화한 결과가 같아도 사용자가 고른 원격 판이 그대로인지 서버에서 검사한다.
		current = new Editing(current.remote, current.draft);
		return flush();
	}

	/** 이력에서 확정된 연산만 호출자가 전달한다. 잘못된 대상은 화면 이력에도 적용하지 않는다. */
	function confirm(op: SaveOperation, deck: DeckJson) {
		if (signal.aborted || !writable || !current) return false;
		const batch = confirmed(op, deck, port);
		if (!batch) return false;
		current = appendEdit(current, batch);
		if (current instanceof SavedDeck) {
			stopTimer();
			writeError = null;
		} else if (current instanceof SaveConflict) {
			choice++;
		} else if (!cancel) {
			cancel = after(GATHER_MS, () => { void flush(); });
		}
		publish();
		return true;
	}

	/** 취소 신호를 무시하는 전송 수단이라도 이후 화면 갱신과 후속 요청은 막는다. */
	function dispose() {
		controller.abort();
		stopTimer();
	}

	return {
		refresh, retry, confirm, flush, reload, overwrite, dispose,
		/** 복제할 때 사용하는 원본 태그다. 편집 중이거나 새 판을 확인할 수 없으면 내주지 않는다. */
		get savedTag() {
			return !signal.aborted && !running && !readError && current instanceof SavedDeck ? current.tag.text : null;
		}
	};
}
