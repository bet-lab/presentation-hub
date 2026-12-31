/**
 * 여러 덱에서 고른 슬라이드를 덱 하나에 넣거나, 새 덱의 내용으로 묶거나, 있는 덱에서 지운다. 장면 선언 없이 덱의 꼴만 보고 바꾸고, 내용은
 * 저장할 때 서버가 검사한다. 덱마다 읽은 판의 태그로만 쓰고, 답을 받지 못하면 다시 보내지 않고 덱을 읽어 결과를 가린다.
 */
import { applyEdit, copySegments, transferredLinks } from './edit.client.ts';
import { otherRatio, placeClip } from './editor-clipboard.client.ts';
import { formatDeck, type DeckJson } from './format.wire.ts';
import { wholeName } from './picture-look.client.ts';
import type { DeckLanguage, SceneMetaListJson } from './ports.ts';
import { fitsRequest } from './save-api.wire.ts';
import { CHOSEN_CHANGED, openReceiver, READ_MS, readNow, RECEIVER_CHANGED, write, type Place, type Receiver } from './segment-send.client.ts';
import { sameDeck, slideKey, type Slide } from './slide-find.client.ts';
import { keptCount, written } from './takes.client.ts';

const NO_SCENES: SceneMetaListJson = { scenes: [] };
const freshId = () => crypto.randomUUID();
const quote = (title: string) => `「${title}」`;

type Space = { workspace?: string; request?: typeof fetch };
type Failed = { ok: false; message: string };

/** 덱마다 고른 슬라이드. 고른 차례에 처음 나온 덱부터다 */
const byDeck = (slides: readonly Slide[]) => [...Map.groupBy(slides, ({ deck }) => deck.id).values()];

/** 고른 슬라이드가 든 덱들의 지금 내용. 하나라도 읽지 못하면 그 덱을 알린다 */
async function origins(slides: readonly Slide[], signal: AbortSignal, { workspace, request = fetch }: Space, known?: DeckJson) {
	const limit = AbortSignal.any([signal, AbortSignal.timeout(READ_MS)]);
	const read = await Promise.all(byDeck(slides).map(async ([{ deck: { id, title } }]) => {
		if (known?.id === id) return known;
		const now = await readNow({ id, workspace }, NO_SCENES, limit, request);
		return typeof now === 'string' ? { failed: title } : now.deck;
	}));
	const decks = new Map<string, DeckJson>();
	for (const deck of read) {
		if ('failed' in deck) return { ok: false, message: `${quote(deck.failed)} 덱을 읽지 못했습니다. 다시 시도하세요.` } satisfies Failed;
		decks.set(deck.id, deck);
	}
	return { ok: true as const, decks };
}

/**
 * 고른 차례를 지키면서, 한 덱에서 앞에서 뒤로 잇달아 고른 것끼리 묶는다. 이어진 슬라이드를 함께 골랐으면 그 연결이 남는다. 앞뒤는 방금
 * 읽은 덱에서 본다. 복사는 그 차례로 나오므로 목록을 받은 뒤에 차례가 바뀌었어도 고른 차례가 남는다
 */
function runs(slides: readonly Slide[], decks: ReadonlyMap<string, DeckJson>): Slide[][] {
	const at = ({ deck, id }: Slide) => decks.get(deck.id)?.segments.findIndex((segment) => segment.id === id) ?? -1;
	const rows: Slide[][] = [];
	for (const slide of slides) {
		const last = rows.at(-1)?.at(-1);
		if (last && last.deck.id === slide.deck.id && at(last) < at(slide)) rows.at(-1)?.push(slide);
		else rows.push([slide]);
	}
	return rows;
}

/** 목록에서 본 그 덱에 노트와 버전, 화면 비율까지 그대로 있는 슬라이드인지. 바뀐 것은 본 적이 없는 내용이다 */
export const unchanged = ({ id, whole, deck: seen }: Slide, deck: DeckJson): boolean =>
	sameDeck(seen, deck) && seen.canvas.w === deck.canvas.w && seen.canvas.h === deck.canvas.h &&
	deck.segments.some((segment) => segment.id === id && wholeName(segment) === whole);

/** 덱의 index부터 고른 슬라이드를 차례로 끼운다. 지금 쓰는 버전만 간다. redraw면 비율이 다른 것을 이 덱의 비율로 다시 그린다 */
function placed(
	start: DeckJson, slides: readonly Slide[], decks: ReadonlyMap<string, DeckJson>, { index, redraw }: { index: number; redraw: boolean }
): { ok: true; deck: DeckJson; ids: string[] } | Failed {
	let deck = start;
	const ids: string[] = [];
	const groups = runs(slides, decks);
	for (const run of groups) {
		const origin = decks.get(run[0].deck.id);
		const copied = origin && run.every((slide) => unchanged(slide, origin)) && copySegments(origin, run.map(({ id }) => id));
		if (!copied || !copied.ok) return { ok: false, message: CHOSEN_CHANGED };
		const op = placeClip(deck, copied.clip, index + ids.length, freshId);
		const next = applyEdit(deck, { ...op, ...(redraw && otherRatio(deck, op).length > 0 && { redraw }) }, NO_SCENES);
		if (!next.ok) return { ok: false, message: next.errors[0]?.message ?? '이 덱에 넣을 수 없는 슬라이드입니다.' };
		deck = next.deck;
		ids.push(...op.ids);
	}
	// 역순이나 여러 덱을 섞어 고르면 복사가 여러 번이다. 서로 다른 묶음에 있던 링크도 고른 전체에서 다시 잇는다.
	if (groups.length > 1) {
		const targets = new Map(slides.map(({ key }, i) => [key, ids[i]]));
		const segments = deck.segments.map((row, i) => {
			const slide = slides[i - index];
			if (!slide || slide.deck.id === start.id) return row;
			const from = slide.deck.id;
			const links = decks.get(from)?.segments.find(({ id }) => id === slide.id)?.links;
			return links ? written({ ...row, links: transferredLinks(links, (id) => targets.get(slideKey(from, id))) }) : row;
		});
		deck = { ...deck, segments };
	}
	return { ok: true, deck, ids };
}

/** 넣은 뒤 되돌릴 때 쓰는 것. ids는 넣은 슬라이드가 새로 받은 id다 */
export type Added = { id: string; title: string; ids: string[]; before: DeckJson; tag: string; since?: string };
export type AddResult =
	| { state: 'added'; added: Added }
	/** 받는 덱이 바뀌었다. 새 판에서 자리를 다시 골라야 한다 */
	| { state: 'stale'; receiver: Receiver }
	/** 넣지 않은 것이 확실하다 */
	| { state: 'failed'; message: string }
	| { state: 'unclear'; message: string };

/** 받는 덱을 장면 선언 없이 연다. 쓸 수 없으면 까닭을 준다 */
export const openTarget = (id: string, signal: AbortSignal, { workspace, request }: Space = {}) =>
	openReceiver({ id, workspace }, NO_SCENES, signal, request);

/** 고른 차례대로 덱 하나에 넣는다. 저장은 한 번이다. receiver는 자리를 고를 때 읽은 판이고, 그 뒤에 바뀌었으면 넣지 않는다 */
export async function addSlides(
	{ slides, receiver, place, redraw }: { slides: readonly Slide[]; receiver: Receiver; place: Place; redraw: boolean }, signal: AbortSignal, space: Space = {}
): Promise<AddResult> {
	const { deck, tag, since } = receiver;
	const { workspace, request = fetch } = space;
	const after = typeof place === 'string' ? null : deck.segments.findIndex(({ id }) => id === place.after);
	if (after === -1) return { state: 'failed', message: RECEIVER_CHANGED };
	const from = await origins(slides, signal, space, deck);
	if (!from.ok) return { state: 'failed', message: from.message };
	const made = placed(deck, slides, from.decks, { index: after !== null ? after + 1 : place === 'first' ? 0 : deck.segments.length, redraw });
	if (!made.ok) return { state: 'failed', message: made.message };
	if (signal.aborted) return { state: 'failed', message: '넣지 않았습니다.' };
	const result = await write({ id: deck.id, workspace }, { tag, deck: made.deck, since }, 'duplicate', NO_SCENES, request);
	switch (result.state) {
		case 'saved': return { state: 'added', added: { id: deck.id, title: deck.title, ids: made.ids, before: deck, tag: result.tag, since } };
		case 'refused': return { state: 'failed', message: result.message };
		case 'not-done': return { state: 'failed', message: '넣지 못했습니다. 받는 덱은 그대로입니다.' };
		case 'unclear': return { state: 'unclear', message: '넣었는지 확인하지 못했습니다. 받는 덱을 확인하세요.' };
		case 'changed': {
			const next = await openTarget(deck.id, new AbortController().signal, space);
			return next.ok ? { state: 'stale', receiver: { ...next.receiver, since } } : { state: 'failed', message: next.message };
		}
	}
}

/** 고른 슬라이드가 가장 많은 덱. 수가 같으면 먼저 고른 쪽이다 */
export const mostChosen = (slides: readonly Slide[]): Slide['deck'] => byDeck(slides).sort((a, b) => b.length - a.length)[0][0].deck;

/** 고른 슬라이드가 든 덱들의 언어를 합친 것. 하나라도 정하지 않았으면 undefined다 */
export function sharedLanguage(slides: readonly Slide[]): DeckLanguage | undefined {
	const [first, ...others] = new Set(slides.map(({ deck }) => deck.language));
	return !others.length ? first : first && others.every(Boolean) ? 'mixed' : undefined;
}

/** 고른 슬라이드로 시작할 새 덱의 내용. 테마, 비율, 쪽 번호, 글자 설정은 mostChosen에서 가져온다. id와 제목, 언어는 창에서 정한다 */
export async function deckOfSlides(slides: readonly Slide[], signal: AbortSignal, space: Space = {}): Promise<{ ok: true; deck: DeckJson } | Failed> {
	const from = await origins(slides, signal, space);
	if (!from.ok) return from;
	const most = from.decks.get(mostChosen(slides).id);
	if (!most) return { ok: false, message: CHOSEN_CHANGED };
	const { canvas, theme, pageFrame, type } = most;
	const blank: DeckJson = {
		v: 1, id: freshId(), title: '새 덱', canvas, theme, ...(pageFrame !== undefined && { pageFrame }), ...(type && { type }), segments: []
	};
	const made = placed(blank, slides, from.decks, { index: 0, redraw: false });
	return made.ok ? { ok: true, deck: made.deck } : made;
}

/** 한 덱에서 지운 것. before는 되돌릴 때 쓸 앞 내용이고 kept는 함께 지운, 쓰지 않는 버전의 수다 */
export type Removed = { id: string; title: string; count: number; kept: number; before: DeckJson; tag: string; since: string };
export type RemoveResult = { removed: Removed[]; failed: { id: string; title: string; message: string }[] };

/** 덱 하나에서 고른 슬라이드를 뺀다 */
async function removeFrom(slides: readonly Slide[], { workspace, request = fetch }: Space): Promise<Removed | string> {
	const [{ deck: { id, title, since } }] = slides;
	// 새 덱을 커밋하기 전이나 이력을 읽지 못한 때의 목록이다. 지우기를 마치면 목록을 다시 받으므로 다시 고를 수 있다.
	if (since === undefined) return '어느 덱인지 확인하지 못해 삭제하지 않았습니다. 다시 골라 삭제하세요.';
	const now = await readNow({ id, workspace }, NO_SCENES, AbortSignal.timeout(READ_MS), request);
	if (typeof now === 'string') return '덱을 읽지 못해 삭제하지 않았습니다.';
	const { deck, tag, writable, held } = now;
	if (!writable) return held ? '허브 밖에서 덱 파일이 바뀌어 저장이 잠겨 있습니다.' : '읽기 전용 덱입니다.';
	if (!slides.every((slide) => unchanged(slide, deck))) return '그 사이 슬라이드가 바뀌어 삭제하지 않았습니다.';
	if (!fitsRequest(formatDeck(deck))) return '덱의 내용이 512 KiB를 넘어 되돌릴 수 없으므로 삭제하지 않았습니다. 덱을 열어 삭제하세요.';
	const ids = slides.map((slide) => slide.id);
	const next = applyEdit(deck, { kind: 'remove', ids }, NO_SCENES);
	if (!next.ok) return next.errors[0]?.message ?? '삭제하지 못했습니다.';
	// 읽은 뒤에 내용이 같은 다른 덱이 이 이름을 이어 써도 서버가 가린다.
	const result = await write({ id, workspace }, { tag, deck: next.deck, since }, 'remove', NO_SCENES, request);
	switch (result.state) {
		case 'saved': return {
			id, title, count: ids.length, kept: keptCount(deck.segments.filter((segment) => ids.includes(segment.id))), before: deck, tag: result.tag, since
		};
		case 'refused': return result.message;
		case 'changed': return '그 사이 덱이 바뀌어 삭제하지 않았습니다.';
		case 'not-done': return '삭제하지 못했습니다. 덱은 그대로입니다.';
		case 'unclear': return '삭제했는지 확인하지 못했습니다. 덱을 확인하세요.';
	}
}

/** 덱마다 한 번씩 차례로 저장한다. 한 덱에서 지우지 못해도 나머지는 지우고, 어느 덱이 남았는지 알린다 */
export async function removeSlides(slides: readonly Slide[], space: Space = {}): Promise<RemoveResult> {
	const result: RemoveResult = { removed: [], failed: [] };
	for (const own of byDeck(slides)) {
		const [{ deck: { id, title } }] = own;
		const done = await removeFrom(own, space);
		if (typeof done === 'string') result.failed.push({ id, title, message: done });
		else result.removed.push(done);
	}
	return result;
}

/** 저장한 판 그대로인 덱만 앞 내용으로 돌린다. 그 뒤에 고친 덱은 건드리지 않고 이름과 까닭을 준다 */
export async function restoreDecks(
	decks: readonly { id: string; title: string; before: DeckJson; tag: string; since?: string }[], { workspace, request = fetch }: Space = {}
): Promise<RemoveResult['failed']> {
	const failed: RemoveResult['failed'] = [];
	for (const { id, title, before, tag, since } of decks) {
		const result = await write({ id, workspace }, { tag, deck: before, since }, 'undo', NO_SCENES, request);
		if (result.state === 'saved') continue;
		failed.push({ id, title, message: result.state === 'changed' ? '그 뒤에 고친 내용이 있어 되돌리지 않았습니다.' :
			result.state === 'refused' ? result.message : result.state === 'not-done' ? '되돌리지 못했습니다. 덱은 그대로입니다.' :
				'되돌렸는지 확인하지 못했습니다. 덱을 확인하세요.' });
	}
	return failed;
}
