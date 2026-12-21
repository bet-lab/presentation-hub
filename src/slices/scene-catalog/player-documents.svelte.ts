// 플레이어를 띄운 iframe 에 다 읽힌 플레이어 문서를 센다. 장면 화면과 플레이어를 넣은 화면이 같은 판정을 쓴다.
// src 가 없을 때 뜨는 빈 문서(about:blank)와 아직 읽는 문서는 세지 않고, 하이드레이션 때와 load 이벤트 때 같은 문서를 두 번 세지 않는다.
// 새 문서를 띄우는 동안(iframe 의 src 를 바꿨지만 그 문서가 아직 다 읽히지 않은 동안)에는 앞 문서가 아직 iframe 에 있으므로
// 메시지를 보내지 않는다. 새 문서가 다 읽히면 그 문서에 보낸다.

/** iframe 의 contentDocument 에서 이 판정이 읽는 것 */
export type FrameDocument = {
	readonly URL: string;
	readonly readyState: DocumentReadyState;
	readonly location: { readonly pathname: string } | null;
};

export type PlayerDocuments = {
	/** iframe 의 지금 문서를 본다. 다 읽힌 새 플레이어 문서면 센다 */
	note(doc: FrameDocument | null | undefined): void;
	/**
	 * 띄우려는 문서(src, 세대 안의 경로)가 다 읽혀 메시지를 받을 수 있는지. 새 문서를 셀 때마다 다시 계산되므로, 이 값을 읽는
	 * $effect 는 같은 주소의 문서가 다시 읽혀도 다시 돈다. 현재 문서가 주어지면 센 문서와 같은지까지 본다
	 */
	ready(src: string | null, current?: FrameDocument | null): boolean;
};

export function createPlayerDocuments(): PlayerDocuments {
	let counted: FrameDocument | null = null;
	const state = $state<{ count: number; loaded: string | null }>({ count: 0, loaded: null });
	return {
		note: (doc) => {
			if (doc === null || doc === undefined || doc === counted || doc.URL === 'about:blank' || doc.readyState !== 'complete') return;
			counted = doc;
			state.loaded = doc.location?.pathname ?? null;
			state.count += 1;
		},
		ready: (src, current = counted) => {
			const count = state.count;
			return count > 0 && current === counted && src !== null && state.loaded === src;
		}
	};
}
