/** 파일 한 개의 GET 원문과 태그를 한 쌍으로 든다. 목록 재조회는 초안의 출발점을 바꾸지 않는다. */
import { errorMessage, readTag } from './screen.wire.ts';

/** 이 태그가 가리키는 파일을 읽어 검증한 값이다. */
type Version<T> = { value: T; tag: string };

/** 화면은 한 파일의 수정만 받아 서버가 허용하는 부분 변경만 만든다. */
export type FilePort<T, P> = {
	url: string;
	parse(raw: unknown): T | null;
	writable(): boolean;
	saved(): void;
	signal: AbortSignal;
	/** 응답을 잃었을 때만, 새 판에 전송한 칸이 이미 반영되었는지 검사한다. */
	confirmed?(actual: T, sent: P): boolean;
	request?: typeof fetch;
};

/** PUT은 submit에서만 보낸다. 알림, 다른 항목 선택과 재시도용 GET은 PUT을 부르지 않는다. */
export function createEditor<T, P>(port: FilePort<T, P>) {
	let base = $state.raw<Version<T> | null>(null);
	let remote = $state.raw<Version<T> | null>(null);
	let draft = $state.raw<P | null>(null);
	let saving = $state(false);
	let failure = $state('');
	let readError = $state('');
	let saved = $state(false);
	let accepted = $state(false);
	let verifying = $state(false);
	let sequence = 0;
	let uncertainTag: string | undefined;
	/** 원문 없이 받은 목록만으로는 쓰기를 열지 않는다. */
	function editable() {
		return port.writable() && !!base && !saving && !accepted && !verifying;
	}

	/** 서버 값 선택이나 진술 수정 취소로만 저장 전 초안을 버린다. */
	function discard() {
		if (saving || verifying || accepted) return;
		uncertainTag = undefined;
		base = remote ?? base;
		remote = null;
		draft = null;
		failure = '';
		saved = false;
	}

	/** 작성 중의 변경은 낙관적으로 보여 주되 네트워크 동작을 일으키지 않는다. */
	function change(patch: P | null) {
		if (!editable()) return;
		if (patch === null) return discard();
		saved = false;
		uncertainTag = undefined;
		draft = patch;
	}

	/** 늦은 GET과 PUT을 가로지른 응답은 버린다. 204 뒤 읽기 실패는 다시 읽기만 허용한다. */
	async function refresh() {
		if (saving || port.signal.aborted) return;
		const mine = ++sequence;
		const { url, parse, request = fetch, signal } = port;
		try {
			const response = await request(url, { cache: 'no-store', signal, redirect: 'error' });
			const raw: unknown = await response.json().catch(() => null);
			if (mine !== sequence || signal.aborted) return;
			const tag = readTag(response.headers.get('etag'));
			const value = response.ok && tag ? parse(raw) : null;
			if (!tag || !value) {
				readError = errorMessage(raw, '파일과 판 정보를 다시 읽지 못했습니다.');
				return;
			}
			readError = '';
			const next = { value, tag };
			if (uncertainTag && uncertainTag !== tag && draft !== null && port.confirmed?.(value, draft)) {
				accepted = true;
			}
			uncertainTag = undefined;
			if (accepted || draft === null) {
				saved = accepted || (saved && base?.tag === tag);
				base = next;
				accepted = false;
				remote = null;
				draft = null;
				failure = '';
			} else {
				remote = base?.tag === tag ? null : next;
			}
		} catch {
			if (mine === sequence && !signal.aborted) readError = '파일을 다시 읽지 못했습니다.';
		}
	}

	/** 충돌일 때는 사용자가 화면에서 확인한 판과 지금 비교 중인 판이 같아야 한다. */
	async function submit(approved?: string) {
		if (!editable() || !base || !draft || readError || approved !== remote?.tag) return;
		saving = true;
		sequence++;
		failure = '';
		const { url, request = fetch, signal } = port;
		const tag = approved ?? base.tag;
		uncertainTag = undefined;
		try {
			const response = await request(url, {
				method: 'PUT', redirect: 'error', signal,
				headers: { 'Content-Type': 'application/json', 'If-Match': tag },
				body: JSON.stringify(draft)
			});
			if (response.status === 204) {
				accepted = true;
			} else {
				failure = errorMessage(await response.json().catch(() => null), '저장하지 못했습니다.');
			}
		} catch {
			uncertainTag = tag;
			failure = '저장 결과를 확인하지 못했습니다. 서버 값을 확인해 주세요.';
		} finally {
			saving = false;
		}
		if (signal.aborted) return;
		verifying = true;
		await refresh();
		verifying = false;
		if (!signal.aborted) port.saved();
	}

	return {
		get base() { return base; }, get remote() { return remote; }, get draft() { return draft; },
		get saving() { return saving || verifying; }, get failure() { return failure; }, get readError() { return readError; },
		get saved() { return saved; }, get editable() { return editable(); },
		change, discard, refresh, submit
	};
}

/** 템플릿에서는 읽기 전용 상태와 명시적인 변경 동작만 연다. */
export type Editor<T, P> = ReturnType<typeof createEditor<T, P>>;
