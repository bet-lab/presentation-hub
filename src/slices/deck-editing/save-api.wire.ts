/** 클라이언트 쪽 덱 저장 HTTP 형식. 원문 대조와 저장용 직렬화를 구분한다. */
import { DeckId, InvalidValue } from './deck-id.values.ts';
import { SaveBatch, SavedDeck, SaveConflict, Sent, type SaveState } from './save-state.model.ts';
import { SaveStep, SaveTag, SaveText, type SaveOperation } from './save-state.values.ts';

/** 편집기 한 곳에서 여는 작업 공간의 덱 하나다. */
export type DeckAddress = { id: string; workspace?: string };

/** 같은 슬라이스의 덱 검사와 직렬화를 사용한다. 장면 목록은 읽을 때의 세대로 검사한다. */
export type DeckCodec<D extends { id: string }> = {
	parse(text: string): D | null;
	format(deck: D): string;
};

/** 주소에서 점 또는 빈 경로 조각이 다른 덱이나 위치를 가리키지 않도록 한다. */
export function deckUrl({ id, workspace }: DeckAddress) {
	if (DeckId.parse(id) instanceof InvalidValue) return null;
	if (workspace !== undefined && (workspace.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(workspace))) return null;
	const prefix = workspace === undefined ? '/api' : '/api/w/' + encodeURIComponent(workspace);
	return prefix + '/decks/' + encodeURIComponent(id);
}

/** 덱 하나를 저장할 글로 고정한다. */
export const textOf = <D extends { id: string }>(deck: D, port: DeckCodec<D>) => new SaveText(port.format(deck));

/** 연산이 반환한 결과 하나를 독립된 저장 본문으로 고정한다. */
export function confirmed<D extends { id: string }>(op: SaveOperation, deck: D, port: DeckCodec<D> & DeckAddress) {
	const step = SaveStep.parse(op);
	return step && deck.id === port.id ? new SaveBatch([step], textOf(deck, port)) : null;
}

/** 이 덱을 함께 바꾼 다른 요청의 답에서 새 판을 읽는다. 태그가 없으면 결과를 모르는 것이다. */
export function savedAs<D extends { id: string }>(raw: string | null, deck: D, port: DeckCodec<D>) {
	const tag = SaveTag.parse(raw);
	return tag && new SavedDeck(tag, textOf(deck, port));
}

/** 허브 밖의 변경 때문에 저장이 잠긴 곳이다. 실험은 라이브가 잠겨도 함께 멈춘다. */
export type DeckHold = 'live' | 'experiment';

/** 모르는 값은 잠시 잠긴 것으로 보지 않는다. 늘 읽기 전용인 곳을 되풀이해 묻지 않게 한다. */
export function readHold(headers: Headers): DeckHold | null {
	const value = headers.get('x-deck-held');
	return value === 'live' || value === 'experiment' ? value : null;
}

/** 같은 응답에서 정상 파일, 쓰기 권한, 파일 태그가 모두 확인되어야 기준 판을 바꾼다. */
export function readRevision<D extends { id: string }>(
	bytes: ArrayBuffer, headers: Headers, port: DeckCodec<D> & DeckAddress
) {
	const tag = SaveTag.parse(headers.get('etag'));
	const access = headers.get('x-deck-writable');
	if (!tag || (access !== '0' && access !== '1') || !bytes.byteLength) return null;
	// Response.text()는 잘못된 바이트와 BOM을 바꾸므로 보낸 원문과 잘못 일치할 수 있다.
	let original: string;
	try {
		original = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
	} catch {
		return null;
	}
	const deck = port.parse(original);
	if (!deck || deck.id !== port.id) return null;
	return {
		deck, writable: access === '1', held: readHold(headers), original: new SaveText(original),
		saved: new SavedDeck(tag, textOf(deck, port))
	};
}

/** 헤더가 한도를 넘더라도 연산과 덱은 잘라 보내지 않는다. */
export function writeHeaders(sent: Sent) {
	const headers = new Headers({ 'Content-Type': 'application/json', 'If-Match': sent.base.tag.text });
	const summary = sent.batch.steps.map((step) => step.name).join(',');
	if (summary.length <= 2048) headers.set('X-Deck-Operations', summary);
	return headers;
}

/** 512 KiB는 문자 수가 아니라 실제 보내는 UTF-8 바이트 수다. */
export function fitsRequest(text: string) {
	return new TextEncoder().encode(text).length <= 512 * 1024;
}

/** 새 덱 또는 복제할 원본과 그 판이다. */
export type DeckSource<D extends { id: string }> = { deck: D } | { from: string; etag: string; title?: string } | { final: string; title: string };

/** 허용된 필드만 사용한다. 원본의 태그로 새 덱을 덮어쓸 수는 없다. */
export function creationBody<D extends { id: string }>(id: string, source: DeckSource<D>) {
	if ('deck' in source) return source.deck.id === id ? JSON.stringify({ deck: source.deck }) : null;
	if ('final' in source) return JSON.stringify({ final: source.final, title: source.title });
	if (source.from === id || DeckId.parse(source.from) instanceof InvalidValue || !SaveTag.parse(source.etag)) return null;
	return JSON.stringify({ from: source.from, etag: source.etag, title: source.title });
}

/** 접속 오류나 중간 장비가 반환한 원문 대신 서버가 제공한 진단만 보여 준다. */
export function readFailure(raw: unknown, fallback: string) {
	if (raw && typeof raw === 'object' && 'message' in raw && typeof raw.message === 'string' && raw.message.trim()) {
		return raw.message;
	}
	return fallback;
}

/** 편집기의 저장을 거절한 까닭. 검사를 끝내지 못한 것이면 고친 내용이 화면에 남아 있다고 먼저 알린다. */
export function readSaveFailure(raw: unknown, fallback: string) {
	if (raw && typeof raw === 'object' && 'code' in raw && raw.code === 'check-interrupted' && 'reason' in raw && typeof raw.reason === 'string') {
		return '고친 내용은 화면에 남아 있습니다. ' + raw.reason;
	}
	return readFailure(raw, fallback);
}

/** 화면에 공개하는 값에는 전송 중인 연산도 남는다. 충돌 번호는 한 번의 선택에만 유효하다. */
export type DeckSaveState = {
	label: '저장됨' | '저장 중' | '저장 못 함' | '둘러보는 중';
	writable: boolean;
	/** 화면에 「읽기 전용」이라고 적을 때다. 다른 덱과 함께 저장하느라 잠시 막은 동안은 아니다. */
	readOnly: boolean;
	pending: number;
	/** 아직 전송을 시작하지 않고 연속된 편집을 모으고 있다. */
	gathering?: true;
	conflict: number | null;
	/** 잠시 잠긴 까닭이다. 풀리면 새로고침 없이 이어서 저장한다. */
	hold: string | null;
	error: string | null;
};

/** 읽지 못한 덱 또는 확인이 끝나지 않은 저장을 성공으로 표시하지 않는다. */
export function saveView(
	current: SaveState | null, access: { writable: boolean; hold: string | null }, error: string | null, choice: number | null
): DeckSaveState {
	const pending = current === null || current instanceof SavedDeck ? 0 :
		current instanceof Sent ? current.batch.steps.length + (current.later?.steps.length ?? 0) : current.draft.steps.length;
	return {
		label: error || current instanceof SaveConflict ? '저장 못 함' : current instanceof SavedDeck ? '저장됨' : '저장 중',
		...access, readOnly: current !== null && !access.writable, pending, conflict: choice, error
	};
}
