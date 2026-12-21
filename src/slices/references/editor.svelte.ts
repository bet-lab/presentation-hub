/** 파일 한 개의 GET 원문과 태그를 한 쌍으로 든다. 목록 재조회는 초안의 출발점을 바꾸지 않는다. */
import { errorMessage, readTag } from './screen.wire.ts';

/** 이 태그가 가리키는 파일을 읽어 검증한 값이다. */
type Version<T> = { value: T; tag: string };

/** 화면은 한 파일의 수정만 받아 서버가 허용하는 부분 변경만 만든다. */
export type FilePort<T> = {
	url: string;
	parse(raw: unknown): T | null;
	writable(): boolean;
	saved(): void;
	signal: AbortSignal;
	request?: typeof fetch;
};

/** PUT은 submit에서만 보낸다. 알림, 다른 항목 선택과 재시도용 GET은 PUT을 부르지 않는다. */
export class Editor<T, P> {
	base = $state.raw<Version<T> | null>(null);
	remote = $state.raw<Version<T> | null>(null);
	draft = $state.raw<P | null>(null);
	saving = $state(false);
	failure = $state('');
	readError = $state('');
	saved = $state(false);
	private accepted = false;
	private sequence = 0;
	private port: FilePort<T>;

	/** 같은 작업 공간에서 열어 본 파일마다 하나만 만든다. */
	constructor(port: FilePort<T>) {
		this.port = port;
	}

	/** 원문 없이 받은 목록만으로는 쓰기를 열지 않는다. */
	get editable() {
		return this.port.writable() && !!this.base && !this.saving && !this.accepted;
	}

	/** 서버 값 선택이나 진술 수정 취소로만 저장 전 초안을 버린다. */
	discard() {
		if (this.saving || this.accepted) return;
		this.base = this.remote ?? this.base;
		this.remote = null;
		this.draft = null;
		this.failure = '';
		this.saved = false;
	}

	/** 작성 중의 변경은 낙관적으로 보여 주되 네트워크 동작을 일으키지 않는다. */
	change(patch: P | null) {
		if (!this.editable) return;
		if (patch === null) return this.discard();
		this.saved = false;
		this.draft = patch;
	}

	/** 늦은 GET과 PUT을 가로지른 응답은 버린다. 204 뒤 읽기 실패는 다시 읽기만 허용한다. */
	async refresh() {
		if (this.saving || this.port.signal.aborted) return;
		const mine = ++this.sequence;
		const { url, parse, request = fetch, signal } = this.port;
		try {
			const response = await request(url, { cache: 'no-store', signal, redirect: 'error' });
			const raw: unknown = await response.json().catch(() => null);
			if (mine !== this.sequence || signal.aborted) return;
			const tag = readTag(response.headers.get('etag'));
			const value = response.ok && tag ? parse(raw) : null;
			if (!tag || !value) {
				this.readError = errorMessage(raw, '파일과 판 정보를 다시 읽지 못했습니다.');
				return;
			}
			this.readError = '';
			const next = { value, tag };
			if (this.accepted || this.draft === null) {
				this.saved = this.accepted || (this.saved && this.base?.tag === tag);
				this.base = next;
				this.accepted = false;
				this.remote = null;
				this.draft = null;
				this.failure = '';
			} else {
				this.remote = this.base?.tag === tag ? null : next;
			}
		} catch {
			if (mine === this.sequence && !signal.aborted) this.readError = '파일을 다시 읽지 못했습니다.';
		}
	}

	/** 충돌일 때는 사용자가 화면에서 확인한 판과 지금 비교 중인 판이 같아야 한다. */
	async submit(approved?: string) {
		if (!this.editable || !this.base || !this.draft || this.readError || approved !== this.remote?.tag) return;
		this.saving = true;
		this.sequence++;
		this.failure = '';
		const { url, request = fetch, signal } = this.port;
		const tag = approved ?? this.base.tag;
		try {
			const response = await request(url, {
				method: 'PUT', redirect: 'error', signal,
				headers: { 'Content-Type': 'application/json', 'If-Match': tag },
				body: JSON.stringify(this.draft)
			});
			if (response.status === 204) {
				this.accepted = true;
			} else {
				this.failure = errorMessage(await response.json().catch(() => null), '저장하지 못했습니다.');
			}
		} catch {
			this.failure = '저장 결과를 확인하지 못했습니다. 서버 값을 확인해 주세요.';
		} finally {
			this.saving = false;
		}
		if (signal.aborted) return;
		await this.refresh();
		if (!signal.aborted) this.port.saved();
	}
}
