import type { NoteDraft } from './note-agent.wire.ts';

/** 응답을 받기 전에는 같은 탭·덱에서 다시 보낼 요청의 번호와 지문만 보관한다. */
export function noteSendAttempt(win: Window, path: string) {
	const key = 'ph-presenter:note-send:' + path;
	let pending: { id: string; digest?: string } | undefined;
	let lastInput: string | undefined;
	try {
		const stored = win.sessionStorage.getItem(key);
		const match = stored && /^([a-f0-9]{64}):([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.exec(stored);
		if (match) pending = { id: match[2], digest: match[1] };
	} catch {
		// 저장소를 쓸 수 없어도 열린 창에서는 같은 번호를 쓴다.
	}
	function remember(value?: typeof pending) {
		pending = value;
		try {
			if (value?.digest) win.sessionStorage.setItem(key, value.digest + ':' + value.id);
			else win.sessionStorage.removeItem(key);
		} catch {
			// 현재 창에서는 메모리에 보관한 번호로 재시도할 수 있다.
		}
	}
	function issue(digest?: string) {
		const id = win.crypto.randomUUID();
		remember({ id, digest });
		return id;
	}
	return {
		pending: () => !!pending,
		async begin(draft: NoteDraft, tag: string, source: string) {
			const input = JSON.stringify([draft, tag, source]);
			if (pending && input === lastInput) return pending.id;
			let digest: string | undefined;
			try {
				const bytes = new TextEncoder().encode(input);
				digest = new Uint8Array(await win.crypto.subtle.digest('SHA-256', bytes)).toHex();
			} catch {
				// 지문을 만들 수 없으면 원문을 저장소에 남기지 않는다.
			}
			lastInput = digest ? undefined : input;
			if (digest && pending?.digest === digest) return pending.id;
			return issue(digest);
		},
		/** 새 번호의 응답도 끊길 수 있어 전송 전에 같은 지문으로 교체한다. */
		replace() {
			return issue(pending?.digest);
		},
		confirm() {
			lastInput = undefined;
			remember();
		}
	};
}
