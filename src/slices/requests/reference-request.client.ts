/** 공용 장면·테마와 참고 대상별 요청의 글, 표시와 목록을 함께 다룬다. */
import type { Snippet } from 'svelte';
import { markName } from './object.values.ts';
import { marksInText, nextMarkNumber, pointDescription } from './point-label.client.ts';
import { formatReference, requestPath, type FocusJson, type MarkJson, type ReferenceTargetJson, type RequestJson } from './request.wire.ts';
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
export type ReferenceDraft = PictureText & { workspace: string | null; ask: Ask['id'] | null; saving: boolean; error: string; saved: string };

/** 그린 판, 시점과 캔버스는 첫 표시가 정한다. 정지 그림은 두 축 모두 0부터 1까지다. */
export type PictureBasis = Omit<FocusJson, 'marks'> & { picture: string };

/** 저장한 구판에 그림 판이 없으면 이름과 데이터만 읽는다. */
export type PictureFocus = FocusJson;

/** 표시를 다 지우면 글만 남고 대상은 원래 주소가 된다. */
export type PictureText = { text: string; focus?: PictureFocus };

/** 접힌 줄에도 계열과 값은 그대로 둔다. 긴 본문은 자료를 펼치면 전부 읽을 수 있다. */
export function markSummary({ n, object }: MarkJson): string {
	const description = pointDescription(object, true);
	const data = object?.data;
	const letters = [...description];
	const short = data && !data.계열 && !data.범주 && !data.값 && letters.length > 72;
	return markName(n) + ' ' + (short ? letters.slice(0, 72).join('') + '…' : description);
}

/** 장면·테마는 준비된 무대만 넘기며, 외부 자료는 격리된 원본 문서 대신 정지 그림을 쓴다. */
export type RequestPicture = {
	label: string; basis: PictureBasis;
} & ({ src: string } | {
	render: Snippet<[Snippet<[HTMLIFrameElement]>]>; stop?: number;
	/** 접힌 판정 칸에서 보낸 요청을 저장한 뒤 같은 테마의 칸을 편다. */
	unfold?: (theme: string) => void;
});

/** 글과 함께 남긴 자리와 지금 보이는 자리가 같은지 확인한다. */
export function matchingPicture(focus: PictureFocus, basis: PictureBasis | undefined): boolean {
	return !!basis && !!focus.picture && focus.picture === basis.picture && focus.scene === basis.scene
		&& focus.progress === basis.progress && focus.canvas.w === basis.canvas.w && focus.canvas.h === basis.canvas.h;
}

/** 번호가 마지막 한 글자까지 지워졌을 때 표시도 버린다. 같은 번호를 다시 써도 되살리지 않는다. */
export function reviseText(focus: PictureFocus | undefined, text: string): PictureText {
	const marks = focus && marksInText(text, focus.marks);
	return focus && marks?.length ? { text, focus: { ...focus, marks } } : { text };
}

/** 첫 클릭 때의 그림에만 추가한다. 커서로 고른 글을 바꾸면서 비워진 번호는 곧바로 다시 쓸 수 있다. */
export function insertPlace(
	draft: PictureText, basis: PictureBasis, place: Omit<MarkJson, 'n'>, start: number, end: number
): (PictureText & { caret: number }) | null {
	if (draft.focus && !matchingPicture(draft.focus, basis)) return null;
	const before = draft.text.slice(0, start);
	const after = draft.text.slice(end);
	const rest = before + after;
	const n = nextMarkNumber(rest);
	if (n === null) return null;
	const marks = [...marksInText(rest, draft.focus?.marks ?? []), { ...place, n }].sort((a, b) => a.n - b.n);
	return { text: before + markName(n) + after, focus: { ...basis, marks }, caret: start + 1 };
}

/** 서버에서 확인한 원본 파일만 새 요청에 한 번 붙인다. */
export function withRelated(text: string, id: string, deck: string | null = null): string {
	const file = requestPath(deck, id);
	const line = '[관련 요청] ' + file;
	return !file || text.includes(line) ? text : (text ? text + '\n\n' : '') + line;
}

/** 한글 입력 상태에서는 글자가 ㄱ으로 오므로 R 자리도 본다. 입력·한글 조합·메뉴와 다른 창의 키 처리를 가로채지 않는다. */
export function pointShortcut(event: KeyboardEvent): boolean {
	return !event.defaultPrevented && !event.repeat && !event.isComposing && event.keyCode !== 229
		&& !event.metaKey && !event.altKey && !event.ctrlKey && !event.shiftKey
		&& (event.code === 'KeyR' || event.key.toLowerCase() === 'r')
		&& !(event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=searchbox],[role=combobox],[data-slot=sidebar]'))
		&& !document.querySelector('[role=dialog]:not([data-state=closed]),[role=alertdialog],[role=menu],[role=listbox]');
}
