// OS 클립보드로 창 사이를 건넌다. 일반 텍스트나 입력 칸의 복사·붙여넣기는 가로채지 않는다.
import { validateDeck } from './deck.wire.ts';
import { copySegments, type ClipJson, type EditJson } from './edit.client.ts';
import type { EditorView } from './editor.client.ts';
import type { DeckJson } from './format.wire.ts';
import { mediaRefs } from './media.client.ts';
import type { DeckLanguage } from './ports.ts';
import { isJsonObject } from './props.values.ts';
import { keptCount, lookOf, withoutTakes } from './takes.client.ts';

const prefix = 'presentation-hub/segments@1\n';

export const LIMIT = 1024 * 1024;

export const onApple = () => /mac|iphone|ipad|ipod/i.test(navigator.platform);
/** 단축키를 적는 글. 맥이 아니면 Ctrl+로 적는다. */
export const shortcut = (key: string) => (onApple() ? '⌘' : 'Ctrl+') + key;
/** 되돌리기와 다시 실행 단추의 이름표. 편집 화면과 버전 고르기 화면이 같은 키를 받는다. */
export const undoTitle = () => `되돌리기 (${shortcut('Z')})`;
export const redoTitle = () => `다시 실행 (${onApple() ? '⇧⌘Z' : 'Ctrl+Shift+Z'})`;

type Unstored = (ref: string) => boolean;

/** 담을 구간의 매체 가운데 아직 서버에 없을 수 있는 것. 저장을 마친 덱의 매체는 모두 서버에 있다. */
export const unsavedMedia = ({ savedTag }: EditorView, segments: readonly unknown[], unstored: Unstored = () => false) =>
	savedTag === null ? [...mediaRefs(segments)].filter(unstored) : [];

/** 담은 허브와 작업 공간. 작업 공간만으로는 허브를 가리지 못한다. 라이브는 어느 허브에서나 null이다 */
export const clipSource = ({ workspace }: EditorView, unsaved: string[]) => ({ origin: location.origin, workspace: workspace ?? null, unsaved });

/** 함께 고른 구간을 덱 차례로 담은 글이다. source는 담은 허브와 작업 공간, 그때 저장되지 않은 매체다. */
export function copyText(view: EditorView, unstored: Unstored = () => false, cut = false) {
	const { deck, chosen, peek } = view;
	const result = copySegments(deck, chosen);
	// 지난 판의 매체는 지금 작업 공간에 없을 수 있어 붙일 때 묻게 한다.
	if (!result.ok) return null;
	const cutSections = cut && result.clip.sections?.filter(({ id }) =>
		deck.segments.every(row => row.section !== id || chosen.includes(row.id))).map(item => item.id);
	const clip = { ...result.clip, ...(cutSections && { cutSections }), ...(deck.language && { language: deck.language }) };
	if (peek) return prefix + JSON.stringify(clip);
	const { unsaved, ...from } = clipSource(view, unsavedMedia(view, result.clip.segments, unstored));
	// source를 모르는 앞 판의 탭은 바깥의 origin과 workspace가 같으면 묻지 않고 붙인다. 저장되지 않은 매체가 있으면 적지 않아 묻게 한다.
	return prefix + JSON.stringify({ ...clip, ...(!unsaved.length && from), source: { ...from, unsaved } });
}

/** 담은 결과의 알림. all은 이어진 구간을 일부만 담았을 때 모두 고르면 고를 구간이다. */
export type Clipped = { message: string; all: string[] | null };

/** 이어진 구간을 일부만 골랐으면 그 묶음의 구간 전부다. */
export function partlyChosen({ segments }: DeckJson, chosen: readonly string[]) {
	const left = new Set(segments.flatMap(({ id, part }) => part === undefined || chosen.includes(id) ? [] : [part]));
	const taken = new Set(segments.flatMap(({ id, part }) => part !== undefined && chosen.includes(id) ? [part] : []));
	return segments.filter(({ part }) => part !== undefined && left.has(part) && taken.has(part)).map(({ id }) => id);
}

/** 클립보드에 쓸 글과 다 쓴 뒤의 알림. unsaved는 담은 매체 가운데 저장을 확인하지 못한 것이다 */
export type Taken = Clipped & { text: string; unsaved: string[] };

/** 붙일 수 없는 크기면 담지 않는 까닭을, 담을 것이 없으면 null을 돌려준다. */
export function clipChosen(view: EditorView, cut: boolean, unstored: Unstored = () => false): Taken | string | null {
	const text = copyText(view, unstored, cut);
	if (!text) return null;
	if (text.length > LIMIT) return `슬라이드가 너무 커서 ${cut ? '잘라내지' : '복사하지'} 않았습니다. 나누어 담으세요.`;
	const { deck, chosen } = view;
	const linked = partlyChosen(deck, chosen);
	const kept = cut ? keptCount(deck.segments.filter(({ id }) => chosen.includes(id))) : 0;
	return {
		text, unsaved: unsavedMedia(view, deck.segments.filter(({ id }) => chosen.includes(id)).map(lookOf), unstored),
		all: linked.length ? [...new Set([...chosen, ...linked])] : null,
		message: `슬라이드 ${chosen.length}장을 ${cut ? '잘라냈습니다' : '복사했습니다'}. ${shortcut('V')}로 붙여넣으세요.` +
			(linked.length ? ` 이어진 슬라이드 ${linked.length}장 가운데 일부입니다.` : '') +
			(kept ? ` 쓰지 않는 버전 ${kept}개는 담지 않고 함께 삭제했습니다.` : '')
	};
}

/** 담은 구간을 놓는 연산. 구간마다 새 id를, 함께 담은 묶음마다 새 이름을 준다. */
export function placeClip(deck: DeckJson, clip: ClipJson, index: number, freshId: () => string) {
	const groups = new Map<string, number>();
	for (const { part } of clip.segments) if (part !== undefined) groups.set(part, (groups.get(part) ?? 0) + 1);
	const parts = [...groups.values()].filter((count) => count > 1 || clip.deckId !== deck.id).map(freshId);
	return { kind: 'duplicate', clip, index, ids: clip.segments.map(freshId), parts } satisfies EditJson;
}

/** 붙이는 덱과 비율이 달라 만든 비율을 새로 적을 구간의 새 id */
export function otherRatio({ canvas }: DeckJson, { clip, ids }: EditJson & { kind: 'duplicate' }) {
	if (!clip.canvas || clip.canvas.h === canvas.h) return [];
	return ids.filter((_, index) => !clip.segments[index]?.canvas);
}

/** 다른 덱에서 담은 글에 적힌 그 덱의 언어. 이 덱에서 담았거나 적혀 있지 않으면 undefined다. 이름이 같아도 다른 허브나 작업 공간의 덱이면 다른 덱이다 */
export function broughtLanguage(text: string, { deck, workspace }: Pick<EditorView, 'deck' | 'workspace'>): DeckLanguage | undefined {
	const clip: unknown = JSON.parse(text.slice(prefix.length));
	if (!isJsonObject(clip)) return undefined;
	const source = isJsonObject(clip.source) ? clip.source : clip;
	const here = source.origin === undefined || (source.origin === location.origin && source.workspace === (workspace ?? null));
	if (clip.deckId === deck.id && here) return undefined;
	return (['ko', 'en', 'mixed'] as const).find((language) => language === clip.language);
}

/** 붙이기 전에 여기에 있는지 물을 매체. here면 같은 작업 공간의 덱이 아직 저장하지 않은 것이다 */
export type AskedMedia = { hashes: string[]; here: boolean };

/**
 * 붙이기 전에 여기에 있는지 물어야 하는 매체. 이 덱의 것과 이 탭에서 넣은 것은 묻지 않는다.
 * 같은 허브의 같은 작업 공간에서 담았으면 담을 때 저장되지 않았던 것만 묻는다. 저장 여부를 적지 않는 앞 판의 탭에서 담았으면 모두 묻는다.
 */
export function unknownMedia(text: string, segments: readonly unknown[], view: EditorView, unstored: Unstored): AskedMedia {
	const value: unknown = JSON.parse(text.slice(text.indexOf('\n') + 1));
	const clip = isJsonObject(value) ? value : {};
	const source = isJsonObject(clip.source) ? clip.source : clip;
	const here = source.origin === location.origin && source.workspace === (view.workspace ?? null);
	const unsaved = here && Array.isArray(source.unsaved) ? source.unsaved : null;
	const known = mediaRefs(view.deck.segments);
	return {
		here,
		hashes: [...mediaRefs(segments)].filter((ref) => !known.has(ref) && !unstored(ref) && (!unsaved || unsaved.includes(ref))).map((ref) => ref.slice(6))
	};
}

/** 물은 해시 가운데 여기에 없는 것. 확인하지 못하면 null이다. */
export async function missingMedia(url: string, hashes: readonly string[], request: typeof fetch, signal: AbortSignal) {
	const missing: string[] = [];
	try {
		for (let at = 0; at < hashes.length; at += 64) {
			const query = hashes.slice(at, at + 64).map((hash) => 'ref=' + hash).join('&');
			const response = await request(url + '/media?' + query, { cache: 'no-store', redirect: 'error', signal });
			const value: unknown = response.ok ? await response.json() : null;
			if (!isJsonObject(value) || !Array.isArray(value.missing)) throw new Error('매체 확인 응답');
			missing.push(...value.missing.map(String));
		}
	} catch {
		return null;
	}
	return missing;
}

/** 넣을 수 없는 매체가 있으면 붙이지 않는 까닭을, 모두 있으면 null을 돌려준다. */
export async function mediaProblem(url: string, { hashes, here }: AskedMedia, request: typeof fetch, signal: AbortSignal) {
	const missing = await missingMedia(url, hashes, request, signal);
	if (!missing) return '그림이 여기에 있는지 확인하지 못해 붙여넣지 않았습니다. 다시 붙여넣으세요.';
	if (missing.length && here) {
		return `아직 저장되지 않은 그림이나 영상이 ${missing.length}개 있어 붙여넣지 않았습니다. 원래 덱의 저장이 끝난 뒤 다시 붙여넣으세요.`;
	}
	return missing.length ? '여기에 없는 그림이나 영상이 ' + missing.length +
		'개 있어 붙여넣지 않았습니다. 원래 실험을 라이브에 먼저 합치거나 그 파일을 여기에 다시 넣으세요.' : null;
}

/** 고른 것의 마지막 구간 뒤에 놓는다. 읽기부터 판 1 검사를 거친다. 임의의 JSON을 명령으로 실행하지 않는다. */
export function pastedEdit(text: string, view: EditorView, freshId: () => string, after = view.chosen.at(-1)) {
	if (!text.startsWith(prefix)) return null;
	if (text.length > LIMIT) return '복사한 슬라이드가 너무 큽니다.';
	let value: unknown;
	try {
		value = JSON.parse(text.slice(prefix.length));
	} catch {
		return '복사한 슬라이드를 읽지 못했습니다.';
	}
	if (!isJsonObject(value) || typeof value.deckId !== 'string') return '복사한 덱을 알 수 없습니다.';
	const { deck, generation } = view;
	const read = validateDeck({ ...deck, id: value.deckId, canvas: value.canvas ?? deck.canvas, segments: value.segments, ...(value.sections !== undefined && { sections: value.sections }) }, {
		id: value.deckId, scenes: generation.sceneMetas
	});
	if (!read.ok) return read.errors[0]?.message ?? '붙여넣을 수 없는 슬라이드입니다.';
	const { segments, canvas, id: deckId } = withoutTakes(read.deck);
	if (!segments.length) return '복사한 슬라이드가 없습니다.';
	const cutSections = Array.isArray(value.cutSections) ? value.cutSections.filter((id): id is string => typeof id === 'string') : [];
	const names = value.sections && deckId === deck.id ? { sections: read.deck.sections, ...(cutSections.length && { cutSections }) } : {};
	return placeClip(deck, { deckId, canvas, segments, ...names }, deck.segments.findIndex((row) => row.id === after) + 1, freshId);
}
