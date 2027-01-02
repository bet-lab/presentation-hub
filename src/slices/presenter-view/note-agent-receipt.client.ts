/** 덱 저장 뒤에 끊긴 요청 확인. 세션 저장소에는 요청 번호와 판·반영 범위만 남긴다. */
import { sameNotePosition } from './note-agent-change.client.ts';
import { readNoteApproval, readNoteReceipt, type NoteAccepted, type NoteReceipt, type NoteRequest } from './note-agent.wire.ts';
import { readNoteFile, requestedValues } from './notes.wire.ts';
import type { PresenterStore } from './notes-store.client.ts';

/** 최초 확인과 재전송에 같은 요청 판과 승인 범위를 쓴다. */
function body({ id, revision, applied, tag }: NoteReceipt, accepted?: NoteAccepted) {
	return { action: 'applied', applied, id, revision, tag, ...(accepted && { accepted }) };
}

/** 원안을 그대로 선택했으면 글을 전송하지 않는다. 태그의 길이는 저장 전후가 같아 확인 본문 한도를 미리 검사할 수 있다. */
export function customApproval(
	{ id, revision, tag, proposal }: NoteRequest, applied: NoteReceipt['applied'], accepted?: NoteAccepted
): NoteAccepted | undefined | null {
	if (!accepted) return;
	const changed = (applied !== 'screen' && accepted.note !== proposal?.note) ||
		(applied !== 'note' && Object.entries(proposal?.props ?? {}).some(([key, text]) => accepted.props?.[key] !== text));
	if (!changed) return;
	const ack = body({ id, revision, tag, applied, custom: true }, accepted);
	return new TextEncoder().encode(JSON.stringify(ack)).length <= 64 * 1024 ? accepted : null;
}

/** 저장에 성공한 덱의 태그로만 직접 다듬은 문구를 다시 읽는다. 원문 및 제안에 없는 칸은 복구 대상에서 제외한다. */
async function restored(
	win: Window, store: PresenterStore, item: NoteRequest, receipt: NoteReceipt, signal: AbortSignal
): Promise<NoteAccepted | null> {
	const response = await win.fetch(store.path, {
		cache: 'no-store', redirect: 'error', mode: 'same-origin', signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)])
	});
	if (!response.ok || response.headers.get('etag') !== receipt.tag || response.headers.get('x-deck-writable') !== '1' ||
		response.headers.has('x-deck-held')) return null;
	const file = readNoteFile(await response.json(), store.id, store.runStops);
	const values = file && sameNotePosition(file, item) && requestedValues(file, item);
	if (!values || (receipt.applied === 'screen' && values.note !== item.source) ||
		(receipt.applied === 'note' && Object.entries(values.props).some(([key, text]) => text !== item.props[key]))) return null;
	const accepted: NoteAccepted = {};
	if (receipt.applied !== 'screen') accepted.note = values.note;
	if (receipt.applied !== 'note') accepted.props = Object.fromEntries(
		Object.entries(values.props).filter(([key, text]) => text !== item.props[key])
	);
	// 직전에 저장한 글이므로 원문과는 다르다. 요청 범위와 승인할 수 있는 칸은 처음과 똑같이 검사한다.
	return readNoteApproval({ ...item, stale: false, unconfirmed: false }, receipt.applied, accepted) ? accepted : null;
}

/** 한 탭에서 저장한 최신 판 하나만 재확인할 수 있다. 다른 탭이나 다른 덱의 요청을 가져오지 않는다. */
export function noteAcknowledgement(win: Window, store: PresenterStore) {
	const key = 'ph-presenter:note-ack:' + store.path;
	let pending: NoteReceipt | undefined;
	let edited: NoteAccepted | undefined;
	try {
		pending = readNoteReceipt(win.sessionStorage.getItem(key), store.reviewTag());
	} catch {
		// 저장소를 막은 브라우저는 열린 창에서만 확인을 다시 청한다.
	}
	/** 저장소가 없어도 열린 탭에서는 같은 확인을 보낼 수 있다. 직접 다듬은 글은 메모리에만 둔다. */
	function remember(receipt?: NoteReceipt, accepted?: NoteAccepted) {
		pending = receipt;
		edited = accepted;
		try {
			if (receipt) win.sessionStorage.setItem(key, JSON.stringify(receipt));
			else win.sessionStorage.removeItem(key);
		} catch {
			// 저장소를 쓸 수 없는 경우 메모리만 갱신한다.
		}
	}
	return {
		current: () => pending,
		/** PUT이 돌려준 판을 즉시 기록한다. 이후에는 같은 답을 다시 저장하지 않는다. */
		saved({ id, revision }: NoteRequest, tag: string, applied: NoteReceipt['applied'], accepted?: NoteAccepted) {
			remember({ id, revision, tag, applied, custom: !!accepted }, accepted);
		},
		/** 서버에서 같은 판의 답이 아직 남은 경우에만 확인 복구를 표시한다. */
		mark(items: NoteRequest[], current?: string) {
			if (!pending) return items;
			const item = items.find(row => row.id === pending?.id);
			if (!item || item.state !== 'reply' || item.revision !== pending.revision || item.missing || current !== pending.tag) {
				remember();
				return items;
			}
			return items.map(row => row === item ? { ...row, unconfirmed: true } : row);
		},
		/** 서버가 확인할 수 있는 같은 요청과 저장 판에만 반영 확인을 재전송한다. */
		async message(item: NoteRequest, signal: AbortSignal) {
			if (!pending || pending.id !== item.id || pending.revision !== item.revision || item.state !== 'reply') return null;
			const receipt = pending;
			const accepted = receipt.custom ? edited ?? await restored(win, store, item, receipt, signal) : undefined;
			if (accepted === null || signal.aborted || pending !== receipt) return null;
			return body(receipt, accepted);
		}
	};
}
