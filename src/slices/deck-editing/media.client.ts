/** 파일 선택과 놓기 모두 이 탭에서 연 덱의 저장에 합류한다. 선택만으로 서버에는 쓰지 않는다. */
import { formatRefusal, typesFor, type MediaKind } from './media-kinds.client.ts';
import type { MediaFormats } from './ports.ts';
import { isJsonObject } from './props.values.ts';
import { SaveTag } from './save-state.values.ts';

const CHUNK = 512 * 1024;
const LIMIT = 128 * 1024 * 1024;
// 서버의 넣기 한도(매체 슬라이스의 MEDIA_FILE_LIMIT)와 같다. GitHub로 주고받을 수 있는 파일 하나의 크기다.
const FILE_LIMIT = 100 * 1024 * 1024;
const TICKET = 'x-deck-media';

/** 구간의 내용에 든 글을 깊이와 관계없이 모은다. 쓰지 않는 버전의 내용도 덱 파일에 남으므로 함께 본다. 노트나 열쇠는 보지 않는다. */
function contentStrings(segments: readonly unknown[]) {
	const found = new Set<string>();
	for (const segment of segments) {
		if (!isJsonObject(segment)) continue;
		const takes = Array.isArray(segment.takes) ? segment.takes : [];
		const values = [segment, ...takes].flatMap((look) => (isJsonObject(look) && look.props !== undefined ? [look.props] : []));
		for (let value = values.pop(); value !== undefined; value = values.pop()) {
			if (typeof value === 'string') found.add(value);
			else if (value && typeof value === 'object') {
				for (const child of Object.values(value)) values.push(child);
			}
		}
	}
	return found;
}

export const mediaRefs = (segments: readonly unknown[]) =>
	new Set([...contentStrings(segments)].filter((text) => /^media:[0-9a-f]{64}$/.test(text)));

function usedFiles(segments: readonly unknown[], selected: ReadonlyMap<string, File>) {
	const files = new Map<string, File>();
	for (const value of contentStrings(segments)) {
		const file = selected.get(value);
		if (file) files.set(value, file);
	}
	return files;
}

/** 구간을 지우거나 되돌린 경우, 노트나 열쇠에 같은 글이 남아 있어도 파일을 보내지 않는다. */
export function pendingFiles(text: string, selected: ReadonlyMap<string, File>) {
	const deck: unknown = JSON.parse(text);
	return usedFiles(isJsonObject(deck) && Array.isArray(deck.segments) ? deck.segments : [], selected);
}

/** 덱마다 새 인스턴스를 만들고 createDeckSave에 request를 넘긴다. 탭을 떠날 때 둘 다 해제한다. formats를 주면 허브가 받는 형식만 고를 수 있다. */
export function createDeckMedia(send: typeof fetch = fetch, formats?: MediaFormats) {
	const selected = new Map<string, File>();
	/** selected 가운데 허브가 이미 /media/ 로 내주는 것 */
	const served = new Set<string>();
	const controller = new AbortController();

	/**
	 * 파일의 확장자나 브라우저가 제시한 형식은 사용하지 않는다. 서버처럼 바이트에서 형식을 읽어, 받지 않는 파일은 덱에 넣기 전에 거절한다.
	 * 취소된 결과로 칸을 바꾸지 않는다. kind는 그 파일을 넣을 칸이 받는 매체다.
	 */
	async function select(file: File, signal?: AbortSignal, kind: MediaKind = 'either'): Promise<{ ok: true; ref: string } | { ok: false; message: string }> {
		const stopped = () => controller.signal.aborted || signal?.aborted;
		const cancelled = { ok: false as const, message: '파일 선택을 취소했습니다.' };
		if (stopped()) return cancelled;
		if (!file.size) return { ok: false, message: '파일이 비어 있습니다. 다른 파일을 선택해 주세요.' };
		if (file.size > FILE_LIMIT) {
			return { ok: false, message: '파일 하나는 100 MiB까지 넣을 수 있습니다. 영상은 길이나 해상도를 줄여 다시 내보내고, 그림은 크기를 줄인 뒤 선택해 주세요.' };
		}
		if (!file.name || file.name === '.' || file.name === '..' || /[/\\\p{Cc}\p{Zl}\p{Zp}]/u.test(file.name) ||
			new TextEncoder().encode(file.name).length > 255) return { ok: false, message: '파일 이름을 확인해 주세요.' };
		try {
			const bytes = await file.arrayBuffer();
			if (stopped()) return cancelled;
			if (formats && !typesFor(kind, formats).includes(formats.typeOf(new Uint8Array(bytes)) ?? '')) return { ok: false, message: formatRefusal(kind, formats) };
			const hash = await crypto.subtle.digest('SHA-256', bytes);
			if (stopped()) return cancelled;
			const ref = 'media:' + Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
			selected.set(ref, file);
			return { ok: true, ref };
		} catch {
			return { ok: false, message: '선택한 파일을 읽지 못했습니다.' };
		}
	}

	/** 허브가 내주지만 내용 저장소에는 없는 파일을 다음 저장에 싣기만 한다. 무대는 그리던 주소를 그대로 쓴다. */
	async function carry(file: File, signal?: AbortSignal) {
		const picked = await select(file, signal);
		if (picked.ok) served.add(picked.ref);
		return picked;
	}

	/**
	 * 11B가 고정한 한 묶음의 원문에만 파일을 붙인다. 전송 뒤 편집은 다음 묶음의 원문을 따른다. 저장하지 않고 발표할 덱에는 허브가
	 * 아직 내주지 않는 파일만 붙이고, 다음 저장이 다시 싣도록 고른 것을 그대로 둔다.
	 */
	const request: typeof fetch = async (url, init) => {
		const signal = init?.signal ? AbortSignal.any([controller.signal, init.signal]) : controller.signal;
		signal.throwIfAborted();
		const presenting = init?.method === 'POST' && typeof url === 'string' && url.endsWith('/present');
		if (typeof url !== 'string' || (init?.method !== 'PUT' && !presenting) || typeof init?.body !== 'string' || !selected.size) {
			return send(url, { ...init, signal });
		}
		const files = pendingFiles(init.body, selected);
		if (presenting) for (const ref of served) files.delete(ref);
		if (!files.size) return send(url, { ...init, signal });
		if (files.size > 64 || [...files.values()].reduce((size, file) => size + file.size, 0) > LIMIT) {
			return Response.json({ message: '한 번에 파일 64개, 합계 128 MiB까지 저장할 수 있습니다.' }, { status: 413 });
		}
		const headers = new Headers(init.headers);
		const tag = SaveTag.parse(headers.get('if-match'));
		if (!tag || !/^\/api\/(?:w\/[a-z0-9-]+\/)?decks\/[a-z0-9-]+(?:\/present)?$/.test(url)) {
			return Response.json({ message: '덱과 저장할 내용을 확인해 주세요.' }, { status: 400 });
		}
		const endpoint = url + '/media';
		const upload = new Headers({ 'if-match': tag.text, 'content-type': 'application/octet-stream' });
		let key: string | null = null;
		try {
			for (const [ref, file] of files) {
				upload.set('x-file-name', encodeURIComponent(file.name));
				upload.set('x-file-sha256', ref.slice(6));
				for (let start = 0; start < file.size; start += CHUNK) {
					signal.throwIfAborted();
					const end = Math.min(start + CHUNK, file.size);
					upload.set('content-range', 'bytes ' + start + '-' + (end - 1) + '/' + file.size);
					const response = await send(endpoint, {
						method: 'POST', body: file.slice(start, end), headers: new Headers(upload), redirect: 'error', signal
					});
					if (!response.ok) return response;
					const next = response.headers.get(TICKET);
					if (response.status !== 204 || !next || !/^[a-f0-9]{32}$/.test(next) || (key && next !== key)) {
						return Response.json({ message: '파일 전송을 확인하지 못했습니다.' }, { status: 409 });
					}
					key = next;
					upload.set(TICKET, key);
				}
			}
			signal.throwIfAborted();
			if (!key) return Response.json({ message: '파일이 비어 있습니다.' }, { status: 400 });
			headers.set(TICKET, key);
			const saved = await send(url, { ...init, headers, signal });
			if (presenting && saved.status === 201) key = null;
			if (saved.status === 204 && SaveTag.parse(saved.headers.get('etag'))) {
				key = null;
				// 저장된 해시의 메타는 구간을 삭제해도 남는다. 다음 편집과 다시 하기는 참조만 보낸다.
				for (const [ref, file] of files) if (selected.get(ref) === file) selected.delete(ref);
			}
			return saved;
		} finally {
			// 이미 인수된 묶음은 취소되지 않는다. 연결이 끊겨도 서버가 만료시킨다.
			if (key) void send(endpoint, {
				method: 'DELETE', headers: { 'content-type': 'application/octet-stream', 'if-match': tag.text, [TICKET]: key }, redirect: 'error',
				signal: AbortSignal.timeout(5000)
			}).catch(() => {});
		}
	};

	/** 해시 계산 중이거나 전송 중이어도 이 탭의 File을 놓고 뒤늦은 PUT을 막는다. */
	function dispose() {
		controller.abort();
		selected.clear();
	}

	/** 이 탭에서 골라 다음 저장에 실을 파일인지 본다. */
	const chosen = (ref: string) => selected.has(ref);
	const unsent = (ref: string) => selected.get(ref) ?? false;
	/** 이 구간들이 쓰지만 아직 서버에 없는 파일. 무대가 저장을 기다리지 않고 그린다. */
	const unsaved = (segments: readonly unknown[]) => new Map([...usedFiles(segments, selected)].filter(([ref]) => !served.has(ref)));

	return { select, carry, request, chosen, unsent, unsaved, dispose };
}
