import { formatReference, type ReferenceTargetJson, type RequestJson } from './request.wire.ts';
import type { RequestState } from './request.client.ts';

/** 조각이 없으면 항목 전체다. 다른 공간, 덱 사본과 대상이 사라진 줄은 섞지 않는다. */
export function referenceRequests(state: RequestState, reference: string): RequestJson[] {
	return state.requests.flatMap(({ workspace, deck, request, issues }) =>
		workspace === state.workspace && deck === null && request && !issues.length && formatReference(request.target) === reference
			? [request] : []
	).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** 남긴 요청을 요청 화면에서 여는 주소다. 작업 공간의 요청은 그 공간의 화면에서 연다. */
export function requestHref(base: string, workspace: string | null, id: string) {
	return base + (workspace === null ? '' : '/w/' + encodeURIComponent(workspace)) + '/requests?' + new URLSearchParams({ request: id }).toString();
}

/** 대상에서 부탁할 수 있는 일 하나다. line은 요청 글의 첫 줄이 되어, 에이전트가 무엇을 만들지 이 줄로 가린다. */
export type Ask = { id: 'theme' | 'scene' | 'change'; action: string; line: string };
const theme: Ask = { id: 'theme', action: '이 참고로 테마 만들기', line: '이 참고로 테마를 만들어 주세요.' };
const scene: Ask = { id: 'scene', action: '이런 슬라이드 만들기', line: '이런 슬라이드를 만들어 주세요.' };
const change: Ask = { id: 'change', action: '이 테마 고쳐 줘', line: '' };

/** 항목 id는 종류로 시작한다. 애셋은 장면에 넣는 재료라 테마를 부탁하지 않는다. */
export function asksOf(target: ReferenceTargetJson): readonly Ask[] {
	if ('theme' in target) return [change];
	return 'item' in target && target.item.startsWith('asset-') ? [scene] : [theme, scene];
}

/** 첫 줄이 있으면 더 적지 않아도 요청이 된다. 적은 글은 띄어쓰기까지 그대로 둔다. */
export function requestText({ line }: Ask, text: string) {
	return !line ? text : text.trim() ? line + '\n' + text : line;
}

/** ask는 마지막으로 고른 일이다. 다른 일을 골라도 쓰던 글은 남긴다. */
export type ReferenceDraft = { workspace: string | null; ask: Ask['id'] | null; text: string; saving: boolean; error: string; saved: string };
