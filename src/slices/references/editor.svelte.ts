/** 파일 한 개의 GET 원문과 태그를 한 쌍으로 든다. 목록 재조회는 초안의 출발점을 바꾸지 않는다. */
import { errorMessage, readTag } from './screen.wire.ts';

/** 이 태그가 가리키는 파일을 읽어 검증한 값이다. */
type Version<T> = { value: T; tag: string };

/** 한 번에 쓸 변경과 저장 뒤에도 확인이 필요한 초안을 구별한다. */
type Submission<T, P> = { patch: P; remaining?: P | null; matches?(value: T): boolean };

/** 화면은 한 파일의 수정만 받아 서버가 허용하는 부분 변경만 만든다. */
export type FilePort<T, P> = {
	url: string;
	parse(raw: unknown): T | null;
	prepare?(base: T, draft: P, latest: T): Submission<T, P>;
	writable(): boolean;
	/** 목록과 쓰기 권한을 다시 읽는다. 「다시 읽기」는 그 조회가 끝나기를 기다린다. */
	saved(): Promise<unknown> | void;
	signal: AbortSignal;
	/** 응답을 잃었을 때만, 새 판에 전송한 칸이 이미 반영되었는지 검사한다. */
	confirmed?(actual: T, sent: P): boolean;
	request?: typeof fetch;
	/** 저장을 부른 차례대로 하나씩 보낼 때 준다. 저장과 그 확인을 묶은 일을 받는다. */
	inTurn?(job: () => Promise<void>): Promise<void>;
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
	let accepted = $state.raw<Submission<T, P> | null>(null);
	let partial = $state(false);
	let verifying = $state(false);
	let sequence = 0;
	let uncertainTag: string | undefined;
	const plan: Submission<T, P> | null = $derived(base && draft
		? port.prepare?.(base.value, draft, (remote ?? base).value) ?? { patch: draft }
		: null);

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
		partial = false;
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

	/** 개별 조회와 목록에서 받은 원문과 태그를 같은 규칙으로 반영한다. */
	function apply(value: T, tag: string) {
		readError = '';
		const next = { value, tag };
		if (uncertainTag && uncertainTag !== tag && draft !== null && port.confirmed?.(value, draft)) {
			accepted = { patch: draft };
		}
		uncertainTag = undefined;
		if (accepted?.matches && !accepted.matches(value)) {
			// 204와 확인 사이에도 다른 사람이 쓸 수 있다. 원래 초안과 새 판을 함께 보인다.
			accepted = null;
			saved = false;
			remote = next;
			failure = '저장한 뒤 확인한 값이 다릅니다.';
			return;
		}
		if (accepted || draft === null) {
			draft = accepted?.remaining ?? null;
			partial = draft !== null;
			saved = !partial && (!!accepted || (saved && base?.tag === tag));
			base = next;
			accepted = null;
			remote = null;
			failure = '';
		} else {
			remote = base?.tag === tag ? null : next;
		}
	}

	/** 목록 요청 뒤에 시작한 개별 조회나 저장은 먼저 온 목록으로도 덮지 않는다. */
	function catalogReader() {
		const mine = sequence;
		return (value: T, tag: string) => {
			if (mine !== sequence || port.signal.aborted || saving || verifying) return;
			sequence++;
			apply(value, tag);
		};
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
				readError = errorMessage(raw, '파일과 버전 정보를 다시 불러오지 못했습니다.');
				return;
			}
			apply(value, tag);
		} catch {
			if (mine === sequence && !signal.aborted) readError = '파일을 다시 불러오지 못했습니다.';
		} finally {
			// 저장 직후 알림으로 다시 읽었다면 그 응답까지 기다린다.
			if (mine === sequence) verifying = false;
		}
	}

	/** 「다시 읽기」는 파일을 다시 읽는다. 쓰기가 잠겼으면 그것만으로는 풀리지 않으므로 목록과 쓰기 권한부터 읽는다. 초안은 그대로 둔다. */
	async function reload() {
		if (saving || verifying) return;
		const mine = sequence;
		if (!port.writable()) await port.saved();
		// 목록을 읽었으면 이 파일도 새로 읽기 시작했다. 목록을 읽지 못했어도 파일은 읽는다.
		if (mine === sequence) await refresh();
	}

	/** 충돌일 때는 사용자가 화면에서 확인한 판과 지금 비교 중인 판이 같아야 한다. */
	async function submit(approved?: string) {
		const current = plan;
		if (!editable() || !base || !current || readError || approved !== remote?.tag) return;
		saving = true;
		sequence++;
		failure = '';
		uncertainTag = undefined;
		// 차례를 기다리는 동안에도 누를 때 본 판의 태그를 든다. 그사이 다른 사람이 고쳤으면 서버가 거절한다.
		const tag = approved ?? base.tag;
		const job = () => send(current, tag);
		await (port.inTurn?.(job) ?? job());
		if (!port.signal.aborted) void port.saved();
	}

	/** 조건부로 저장하고, 성패와 상관없이 파일을 다시 읽어 확인한다. */
	async function send(current: Submission<T, P>, tag: string) {
		const { url, request = fetch, signal } = port;
		try {
			const response = await request(url, {
				method: 'PUT', redirect: 'error', signal,
				headers: { 'Content-Type': 'application/json', 'If-Match': tag },
				body: JSON.stringify(current.patch)
			});
			if (response.status === 204) {
				accepted = current;
			} else {
				failure = errorMessage(await response.json().catch(() => null), '저장하지 못했습니다.');
			}
		} catch {
			uncertainTag = tag;
			failure = '저장 결과를 확인하지 못했습니다. 저장된 값을 확인해 주세요.';
		} finally {
			saving = false;
		}
		if (signal.aborted) return;
		verifying = true;
		await refresh();
	}

	return {
		get base() { return base; }, get remote() { return remote; }, get draft() { return draft; },
		get saving() { return saving || verifying; }, get failure() { return failure; }, get readError() { return readError; },
		get saved() { return saved; }, get editable() { return editable(); }, get writable() { return port.writable(); },
		get split() { return !!plan?.remaining; }, get partial() { return partial; },
		change, discard, refresh, reload, catalogReader, submit
	};
}

/** 템플릿에서는 읽기 전용 상태와 명시적인 변경 동작만 연다. */
export type Editor<T, P> = ReturnType<typeof createEditor<T, P>>;
