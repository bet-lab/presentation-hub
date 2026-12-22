import { formatReference, type ReferenceTargetJson, type RequestJson } from './request.wire.ts';
import type { RequestState } from './request.client.ts';

/** 조각이 없으면 항목 전체다. 다른 공간, 덱 사본과 대상이 사라진 줄은 섞지 않는다. */
export function referenceRequests(state: RequestState, reference: string): RequestJson[] {
	return state.requests.flatMap(({ workspace, deck, request, issues }) =>
		workspace === state.workspace && deck === null && request && !issues.length && formatReference(request.target) === reference
			? [request] : []
	).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** 다른 탭에서 같은 화면을 열도록 경로는 두고 대상과 요청만 명시한다. */
export function referenceSearch(target: ReferenceTargetJson, id: string) {
	return '?' + new URLSearchParams({ ...target, request: id }).toString();
}

export type ReferenceDraft = { workspace: string | null; text: string; saving: boolean; error: string; saved: string };
