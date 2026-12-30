/**
 * 새로 넣은 장면은 보기의 그림과 영상을 달고 들어온다. 허브의 기본 장면이 쓰는 매체는 허브에만 있고 내용 저장소에는 등록되지 않았을 수 있다.
 * 그런 매체는 허브에서 받아 직접 고른 파일처럼 다음 저장에 실어, 덱과 한 커밋에 등록한다.
 */
import { missingMedia } from './editor-clipboard.client.ts';
import { mediaRefs, type createDeckMedia } from './media.client.ts';
import { isJsonObject, type JsonObject } from './props.values.ts';

export function createSceneMedia(media: Pick<ReturnType<typeof createDeckMedia>, 'carry' | 'request'>, send: typeof fetch) {
	/** 넣은 장면이 가리키는 매체. 등록된 것을 확인하면 뺀다 */
	const brought = new Set<string>();

	/** 저장할 덱에 남아 있는 것만 받는다. 확인하지 못했거나 받지 못한 것은 그대로 두어 저장의 답을 따르고, 다음 저장에서 다시 본다. */
	async function collect(url: string, text: string, signal: AbortSignal) {
		const deck: unknown = JSON.parse(text);
		const used = isJsonObject(deck) && Array.isArray(deck.segments) ? mediaRefs(deck.segments) : new Set<string>();
		const refs = [...brought].filter((ref) => used.has(ref));
		if (!refs.length) return;
		const missing = await missingMedia(url, refs.map((ref) => ref.slice(6)), send, signal);
		if (!missing) return;
		for (const ref of refs) {
			const hash = ref.slice(6);
			if (missing.includes(hash)) {
				const response = await send('/media/' + hash, { redirect: 'error', signal }).catch(() => null);
				if (!response?.ok) continue;
				const type = response.headers.get('content-type') ?? '';
				const picked = await media.carry(new File([await response.arrayBuffer()], '템플릿 보기 ' + hash.slice(0, 8), { type }), signal);
				if (!picked.ok || picked.ref !== ref) continue;
			}
			brought.delete(ref);
		}
	}

	const request: typeof fetch = async (url, init) => {
		if (brought.size && init?.method === 'PUT' && typeof url === 'string' && typeof init.body === 'string') {
			await collect(url, init.body, init.signal ?? new AbortController().signal);
		}
		return media.request(url, init);
	};

	return {
		request,
		/** 등록된 것을 아직 확인하지 못했다 */
		unsure: (ref: string) => brought.has(ref),
		inserted(props: JsonObject) {
			for (const ref of mediaRefs([{ props }])) brought.add(ref);
		}
	};
}
