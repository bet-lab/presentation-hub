/** 같은 작업 공간의 다른 덱에서 슬라이드를 골라 이 덱에 넣는다. 원래 덱은 읽기만 한다. */
import { copySegments } from './edit.client.ts';
import { partlyChosen, placeClip } from './editor-clipboard.client.ts';
import type { EditorActions, EditorView } from './editor.client.ts';
import type { DeckJson } from './format.wire.ts';
import type { SceneMetaListJson } from './ports.ts';
import type { DeckAddress, DeckSaveState } from './save-api.wire.ts';
import { placeSegments } from './segment-list.client.ts';
import { placesIn, READ_MS, readNow, type Place } from './segment-send.client.ts';
import { keptCount } from './takes.client.ts';

/** 가져올 덱의 지금 판. 읽지 못하면 null이다 */
export async function openSource(
	address: DeckAddress, scenes: SceneMetaListJson, signal: AbortSignal, request: typeof fetch = fetch
): Promise<DeckJson | null> {
	const now = await readNow(address, scenes, AbortSignal.any([signal, AbortSignal.timeout(READ_MS)]), request);
	return typeof now === 'string' ? null : now.deck;
}

/** 누른 슬라이드를 고르거나 푼다. from을 주면 거기부터 누른 것까지 모두 더한다. 차례는 원래 덱을 따른다 */
export function pickSlides({ segments }: DeckJson, picked: readonly string[], id: string, from: string | null): string[] {
	const all = segments.map((row) => row.id);
	const [a, b] = [from === null ? -1 : all.indexOf(from), all.indexOf(id)];
	const next = new Set(picked);
	if (a >= 0) for (const row of all.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(row);
	else if (!next.delete(id)) next.add(id);
	return all.filter((row) => next.has(row));
}

/** 붙여넣기처럼 함께 고른 것의 마지막 뒤다. 방금 가져온 여러 장 사이에 끼어들지 않는다 */
export function firstPlace({ deck: { segments }, chosen }: Pick<EditorView, 'deck' | 'chosen'>) {
	const last = chosen.at(-1);
	return !last || last === segments.at(-1)?.id ? 'last' : 'after:' + last;
}

/** 놓을 자리의 선택지. 그 구간이 없어졌으면 undefined이고, 마지막이 되었으면 맨 뒤다 */
export function spotIn(places: ReturnType<typeof placesIn>, place: string, { segments }: DeckJson) {
	const last = segments.at(-1);
	return places.find(({ value }) => value === place) ?? (last && place === 'after:' + last.id ? places.at(-1) : undefined);
}

/** 이 덱에 지금 넣을 수 없는 까닭. 넣을 수 있으면 빈 글이다 */
export function notNow({ peek, writable }: Pick<EditorView, 'peek' | 'writable'>, { error, hold, readOnly }: DeckSaveState) {
	if (peek) return '이력을 보고 있어 넣을 수 없습니다. 창을 닫고 지금 덱으로 돌아온 뒤 다시 여세요.';
	if (writable) return '';
	return error ?? hold ?? (readOnly ? '읽기 전용 덱이라 넣을 수 없습니다.' : '이 덱을 저장하는 중이라 잠시 넣을 수 없습니다.');
}

/** 고른 슬라이드가 이 덱에서 달라지는 것 */
export function broughtTerms(source: DeckJson, picked: readonly string[], deck: DeckJson) {
	const rows = source.segments.filter(({ id }) => picked.includes(id));
	return {
		/** 비율이 다른 덱의 비율로 만들어, 모양을 고를 슬라이드가 있다. 전부터 비율이 적힌 것은 맞춤까지 그대로 온다 */
		reshaped: source.canvas.h !== deck.canvas.h && rows.some((row) => !row.canvas),
		theme: source.theme !== deck.theme,
		letters: JSON.stringify(source.type ?? null) !== JSON.stringify(deck.type ?? null),
		/** 쪽 번호와 출처 표시. 구간이 스스로 꺼 두었으면 어느 덱에서나 없다 */
		frame: !!source.pageFrame !== !!deck.pageFrame && rows.some((row) => row.pageFrame !== false),
		linked: partlyChosen(source, picked).length,
		spare: keptCount(rows)
	};
}

/** 고른 슬라이드를 넣는다. 보통의 편집 한 번이라 되돌리기 한 번으로 빠진다. 넣을 자리의 구간이 없어졌으면 넣지 않는다 */
export function bringSlides(
	actions: EditorActions, source: DeckJson, picked: readonly string[], { place, redraw }: { place: Place; redraw: boolean }
): boolean {
	const { deck } = actions.current();
	const after = typeof place === 'string' ? null : deck.segments.findIndex(({ id }) => id === place.after);
	const copied = copySegments(source, picked);
	if (after === -1 || !copied.ok) return false;
	const op = placeClip(deck, copied.clip, after !== null ? after + 1 : place === 'first' ? 0 : deck.segments.length, actions.freshId);
	return placeSegments(actions, { ...op, ...(redraw && { redraw }) });
}
