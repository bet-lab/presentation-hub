/** 명령이 덱 파일의 글을 편집기와 같은 연산으로 바꾼다. 구간을 적은 차례와 상관없이 덱의 차례를 지킨다. */
import { openDeckText } from './deck.wire.ts';
import { applyEdit, copySegments, type EditJson } from './edit.client.ts';
import { partlyChosen, placeClip } from './editor-clipboard.client.ts';
import { formatDeck, type DeckJson } from './format.wire.ts';
import type { SceneMetaListJson } from './ports.ts';
import { fitsRequest } from './save-api.wire.ts';
import type { Place } from './segment-send.client.ts';
import { keptCount } from './takes.client.ts';

export type { Place };
export type DeckText = { id: string; text: string };
export type SegmentEdit = { kind: 'dup' } | { kind: 'rm' } | { kind: 'mv'; place: Place };
/** each는 여럿을 한꺼번에 하려다 막힌 까닭을 하나씩 적은 것이다 */
export type Refused = { ok: false; message: string; each?: string[] };
/** ids는 새로 준 id, linked는 일부만 고른 이어진 구간의 수, kept는 구간을 지우거나 옮기면서 함께 사라진 쓰지 않는 버전의 수다 */
type Edited = { ok: true; text: string; ids: string[]; count: number; linked: number; kept: number };

export const refused = (message: string): Refused => ({ ok: false, message });
export const wrong = (id: string, detail = '') => refused(`${id} 덱에 잘못이 있어 고치지 않았습니다. hub deck check ${id}로 확인하세요.${detail && ' ' + detail}`);

/** 고를 구간을 덱의 차례로 준다. 쓰지 않는 버전은 고치지 않으므로 그 버전의 경고는 막지 않는다. 장면의 선언이 없는 구간은 고친 뒤를 검사할 수 없으므로 모두 지울 때만 받는다. */
function open({ id, text }: DeckText, chosen: readonly string[], scenes: SceneMetaListJson, removing = false) {
	const opened = openDeckText({ id, text }, scenes);
	if (!opened.ok) return wrong(id, opened.errors[0]?.message);
	const { deck, warnings } = opened;
	for (const { rule, path } of warnings) {
		const at = Number(/^\/segments\/(\d+)\/(?!takes\/)/.exec(path)?.[1]);
		const segment = deck.segments[at];
		if (!segment || !['unknown-scene', 'scene-version-newer'].includes(rule) || (removing && chosen.includes(segment.id))) continue;
		return wrong(id, `${at + 1}번 구간${rule === 'unknown-scene' ? `의 ${segment.scene} 장면 선언이 없습니다.` : `이 ${segment.scene} 장면의 더 새로운 판을 씁니다.`} ` +
			'저장하지 않은 장면이 있으면 hub save를 먼저 실행하세요.');
	}
	const ids = deck.segments.flatMap((segment) => chosen.includes(segment.id) ? [segment.id] : []);
	const missing = absent(deck, chosen);
	return missing ?? { ok: true as const, deck, ids, linked: partlyChosen(deck, ids).length };
}

function absent({ id, segments }: DeckJson, wanted: readonly string[]) {
	const missing = [...new Set(wanted)].filter((name) => !segments.some((segment) => segment.id === name));
	return missing.length ? refused(`${id} 덱에 ${missing.join(', ')} 구간이 없습니다. id를 확인하세요.`) : null;
}

/** 이 구간들을 빼면 함께 사라지는, 쓰지 않는 버전의 수 */
const droppedWith = ({ segments }: DeckJson, ids: readonly string[]) => keptCount(segments.filter(({ id }) => ids.includes(id)));

/** 자리를 구간 목록의 번호로 바꾼다. */
const landing = (segments: DeckJson['segments'], place: Place) =>
	place === 'first' ? 0 : place === 'last' ? segments.length : segments.findIndex(({ id }) => id === place.after) + 1;

const size = (text: string) => new TextEncoder().encode(text).length;

/** 고친 덱의 글. 저장할 수 없는 크기로는 키우지 않는다. 이미 넘은 덱은 줄이거나 차례를 바꿀 수 있다. */
export function rewritten(deck: DeckJson, next: DeckJson) {
	const text = formatDeck(next);
	if (!fitsRequest(text) && size(text) > size(formatDeck(deck))) {
		return refused(`고친 ${deck.id} 덱이 512 KiB를 넘어 저장할 수 없으므로 고치지 않았습니다. 구간을 줄이거나 다른 덱으로 나누세요.`);
	}
	return { ok: true as const, text };
}

function apply(deck: DeckJson, op: EditJson, scenes: SceneMetaListJson) {
	const done = applyEdit(deck, op, scenes);
	return done.ok ? rewritten(deck, done.deck) : refused(done.errors[0]?.message ?? `${deck.id} 덱을 고칠 수 없습니다.`);
}

export function editSegments(
	file: DeckText, chosen: readonly string[], change: SegmentEdit, scenes: SceneMetaListJson, freshId: () => string
): Edited | Refused {
	const opened = open(file, chosen, scenes, change.kind === 'rm');
	if (!opened.ok) return opened;
	const { deck, ids, linked } = opened;
	const rest = deck.segments.filter(({ id }) => !ids.includes(id));
	let op: EditJson;
	if (change.kind === 'dup') {
		const copied = copySegments(deck, ids);
		if (!copied.ok) return wrong(deck.id);
		op = placeClip(deck, copied.clip, deck.segments.findLastIndex(({ id }) => ids.includes(id)) + 1, freshId);
	} else if (change.kind === 'rm') {
		if (!rest.length) return refused(`${deck.id} 덱의 마지막 구간은 지울 수 없습니다. 하나는 남기세요.`);
		op = { kind: 'remove', ids };
	} else {
		const { place } = change;
		if (typeof place !== 'string') {
			const missing = absent(deck, [place.after]);
			if (missing) return missing;
			if (ids.includes(place.after)) return refused(`놓을 자리로 적은 ${place.after} 구간도 옮기는 구간입니다. 옮기지 않는 구간을 적으세요.`);
		}
		op = { kind: 'move', ids, index: landing(rest, place) };
	}
	const done = apply(deck, op, scenes);
	const kept = change.kind === 'rm' ? droppedWith(deck, ids) : 0;
	return done.ok ? { ...done, ids: op.kind === 'duplicate' ? op.ids : [], count: ids.length, linked, kept } : done;
}

/** text는 받는 덱, left는 옮긴 뒤의 원본이다. 두 덱을 모두 만들 수 있을 때만 준다. */
export function passSegments(
	from: DeckText, to: DeckText, chosen: readonly string[],
	{ place, redraw, move }: { place: Place; redraw: boolean; move: boolean }, scenes: SceneMetaListJson, freshId: () => string
): (Edited & { left: string | null }) | Refused {
	const source = open(from, chosen, scenes);
	if (!source.ok) return source;
	const target = open(to, typeof place === 'string' ? [] : [place.after], scenes);
	if (!target.ok) return target;
	const { deck, ids, linked } = source;
	if (move && ids.length === deck.segments.length) return refused(`${deck.id} 덱의 마지막 구간은 옮길 수 없습니다. 하나는 남기거나 cp로 복사하세요.`);
	const copied = copySegments(deck, ids);
	if (!copied.ok) return wrong(deck.id);
	const op = placeClip(target.deck, copied.clip, landing(target.deck.segments, place), freshId);
	const received = apply(target.deck, { ...op, ...(redraw && { redraw }) }, scenes);
	if (!received.ok) return received;
	const left = move ? apply(deck, { kind: 'remove', ids }, scenes) : null;
	if (left && !left.ok) return left;
	return { ...received, ids: op.ids, count: ids.length, linked, kept: move ? droppedWith(deck, ids) : 0, left: left && left.text };
}
