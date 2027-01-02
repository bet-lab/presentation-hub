// 탭 안의 편집 세션. 한 동작마다 이전 덱을 되살리는 역연산을 스택에 쌓는다.
// 파일·클립보드·장면 메타는 JSON으로 받고, 역연산은 저장하거나 다른 탭에 전송하지 않는다.
import type { TextSteps } from './emphasis.values.ts';
import { parseDeck, readSceneMetas, revision, type DeckIssueJson } from './deck.wire.ts';
import { decideEdit } from './edit.decide.ts';
import { Changed } from './edit.model.ts';
import { readEdit, refusalJson } from './edit.wire.ts';
import { formatDeck, type AdjustJson, type BeatJson, type DeckJson, type DeckTypeJson, type JsonObject, type SegmentJson, type TransitionJson } from './format.wire.ts';
import type { SceneMetaListJson } from './ports.ts';
import { migratedDeck, type Migration } from './migrate-scenes.client.ts';
import { replaceText, type ReplaceText } from './replace-text.client.ts';
import { applyTakeEdit, applyTakeMove, type TakeEditJson, type TakeMoveJson } from './take-edit.client.ts';
import { followed, type Followers } from './take-follow.client.ts';
import { editSection, placedSections, restoredSection, tidySections, type SectionEdit } from './sections.client.ts';
import { withoutTakes, written } from './takes.client.ts';

/** 요소를 가리키는 부분 */
export type AdjustPlace = Pick<AdjustJson, 'at' | 'text' | 'tag' | 'of'>;
/** 덧씌울 값 부분 */
export type AdjustValues = Omit<AdjustJson, keyof AdjustPlace>;

/** 구간에 자리와 함께 적는 값. 항목을 옮기면 자리의 번호도 함께 바뀐다 */
export type Overlays = Pick<SegmentJson, 'adjust' | 'links' | 'marks'>;

/** canvas는 복사한 덱의 비율이다. 없으면 붙이는 덱과 같다고 본다 */
export type ClipJson = { deckId: string; canvas?: DeckJson['canvas']; sections?: DeckJson['sections']; cutSections?: string[]; segments: SegmentJson[] };
/** 목록에서 끼우거나 빼거나 옮긴 항목. count는 끼우는 개수로, 생략하면 하나다. 여럿을 빼면 빼기 전의 번호를 커지는 차례로 적는다. move는 [지금 번호, 뺀 뒤에 넣을 번호]다 */
export type ItemShift = { insert: number; count?: number } | { remove: number | readonly number[] } | { move: [number, number] };
/** 목록 하나에서 끼우거나 빼거나 옮긴 항목. at은 목록의 자리(/points)다 */
export type ListShift = { at: string } & ItemShift;
export type EditJson =
	| { kind: 'insert'; index: number; side?: 'before' | 'after'; id: string; scene: string; seed: number; props: JsonObject }
	/** index는 묶음을 뺀 목록에서 묶음의 첫 구간이 놓일 자리다. 묶음은 덱에 있던 차례를 지킨다 */
	| { kind: 'move'; ids: string[]; index: number; side?: 'before' | 'after' }
	/** redraw는 붙이는 덱과 비율이 달라 만든 비율을 새로 적는 구간을 덱의 비율로 다시 그린다 */
	| { kind: 'duplicate'; index: number; ids: string[]; parts: string[]; clip: ClipJson; redraw?: true }
	| { kind: 'remove'; ids: string[] }
	| { kind: 'setSkip'; ids: string[]; skip: true | null }
	| { kind: 'unlinkPart'; id: string }
	| { kind: 'split'; id: string; at: number; newId: string; part?: string }
	/** follow는 고친 내용을 함께 적을 버전이다. own은 list로 끼운 항목이 갖고 온 값이고, 끼운 뒤의 번호로 적는다 */
	| { kind: 'setProps'; id: string; props: JsonObject; list?: ListShift; edits?: TextSteps; follow?: Followers; own?: Overlays }
	| { kind: 'swapScene'; id: string; scene: string }
	| { kind: 'setBeats'; id: string; beats: BeatJson[] }
	| { kind: 'setRange'; id: string; range: [number, number] | null }
	| { kind: 'setEnter'; id: string; enter: TransitionJson | null }
	/** 구간마다 전환을 따로 받아 한 번에 바꾼다 */
	| { kind: 'setEnters'; items: { id: string; enter: TransitionJson | null }[] }
	| { kind: 'setNotes'; id: string; notes: string | null }
	| { kind: 'setFrame'; id: string; source?: string | null; pageFrame?: false | null }
	| { kind: 'setLinks'; id: string; links: NonNullable<SegmentJson['links']> }
	| { kind: 'setMarks'; id: string; marks: SegmentJson['marks'] | null }
	| { kind: 'setAdjust'; id: string; adjust: AdjustJson[] | null }
	/** 요소마다의 값을 차례로 적는다. values가 null이면 그 요소의 값을 지운다 */
	| { kind: 'spreadAdjust'; id: string; ids: string[]; items: { place: AdjustPlace; values: AdjustValues | null }[] }
	| { kind: 'setCanvas'; canvas: DeckJson['canvas']; redraw: string[] }
	| { kind: 'setFit'; keep: string[]; redraw: string[] }
	| { kind: 'setDeck'; runs?: DeckJson['runs'] | null; title?: string; theme?: string; pageFrame?: boolean | null; footer?: DeckJson['footer'] | null; firstPage?: number | null; type?: DeckTypeJson | null; language?: DeckJson['language'] | null }
	/** deck은 이 덱의 지난 판이다. 역연산 restore와 달리 저장하는 새 편집이다 */
	| { kind: 'restoreDeck'; deck: DeckJson }
	| { kind: 'restoreSegment'; deck: DeckJson; id: string }
	| TakeEditJson | TakeMoveJson | ReplaceText | Migration | SectionEdit;

export type InverseJson = { kind: 'restore'; deck: Readonly<Record<string, unknown>>; expected: string };

/** 편집 입력과 분리한 사본만 이력에 둔다. 다음 칸을 늦게 읽어도 같은 판이어야 한다. */
export function inverseOf(deck: InverseJson['deck'], expected: string): InverseJson {
	function freeze(value: unknown) {
		if (value && typeof value === 'object') {
			Object.freeze(value);
			for (const child of Object.values(value)) freeze(child);
		}
	}
	freeze(deck);
	return Object.freeze({ kind: 'restore', deck, expected });
}

type Failure = { ok: false; errors: DeckIssueJson[] };
type Applied = { ok: true; deck: DeckJson; inverse: InverseJson; warnings: DeckIssueJson[] };

/** 선택을 복사한 시점의 덱 순서를 보존한다. 쓰지 않는 버전은 덱 밖으로 나가지 않게 뗀다. 붙일 때는 대상 덱의 장면 선언으로 다시 읽는다. */
export function copySegments(deck: DeckJson, ids: readonly string[]): { ok: true; clip: ClipJson } | Failure {
	const selected = new Set(ids);
	const segments = withoutTakes(deck).segments.filter((segment) => selected.has(segment.id));
	if (!ids.length || selected.size !== ids.length || segments.length !== ids.length) {
		return { ok: false, errors: [{ rule: 'invalid-selection', path: '/ids', message: '덱에서 복사할 슬라이드를 겹치지 않게 고른다' }] };
	}
	const sections = deck.sections?.filter(({ id }) => segments.some((row) => row.section === id));
	const clip: ClipJson = JSON.parse(JSON.stringify({ deckId: deck.id, canvas: deck.canvas, segments, ...(sections?.length && { sections }) }));
	return { ok: true, clip };
}

/** 연산이 만든 덱과, 되돌릴 때 되살릴 덱 */
type Candidate = { ok: true; next: unknown; original: unknown };

/** 받는 덱에서 같은 id는 다른 슬라이드일 수 있다. 함께 온 구간에만 새 id로 잇는다. */
export function transferredLinks(links: SegmentJson['links'], target: (id: string) => string | undefined) {
	return links?.map(({ to, ...place }) => {
		if (!to) return place;
		if ('url' in to) return { ...place, to };
		const segment = target(to.segment);
		return segment === undefined ? place : { ...place, to: { segment } };
	});
}

function transferred(deck: DeckJson, rows: SegmentJson[], ids: string[]): SegmentJson[] {
	const sections = new Set(deck.sections?.map(({ id }) => id));
	const targets = new Map(rows.map(({ id }, index) => [id, ids[index]]));
	return rows.map((row) => written({
		...row, section: row.section && sections.has(row.section) ? row.section : undefined,
		links: transferredLinks(row.links, (id) => targets.get(id))
	}));
}

/** 버전을 다루지 않는 연산. 복사 원본은 id와 part 교체 전에 한 번 더 본다. */
function segmentEdit(deck: DeckJson, op: Exclude<EditJson, TakeEditJson | TakeMoveJson | ReplaceText | Migration | SectionEdit> | InverseJson, metas: ReturnType<typeof readSceneMetas>): Candidate | Failure {
	let restored: DeckJson['sections'];
	const command = readEdit(op, metas, (clip) => {
		const copied = parseDeck({
			...deck, id: clip.deckId, canvas: clip.canvas ?? deck.canvas, segments: clip.segments, ...(clip.sections && { sections: clip.sections })
		}, { id: clip.deckId, scenes: metas });
		if (!copied.ok) return copied;
		if (op.kind !== 'duplicate' || clip.deckId === deck.id) {
			// 마지막 장을 잘라냈으면 이름도 함께 사라진다. 그사이 바꾼 이름은 덮지 않는다.
			if (!clip.sections) return revision(copied.deck);
			const missing = new Set(copied.deck.sections?.map(({ id }) => id));
			for (const item of deck.sections ?? []) missing.delete(item.id);
			restored = copied.deck.sections?.filter(({ id }) => missing.has(id) && clip.cutSections?.includes(id) &&
				copied.deck.segments.some(row => row.section === id) &&
				!deck.segments.some(row => copied.deck.segments.some(source => source.section === id && source.id === row.id)));
			for (const item of restored ?? []) missing.delete(item.id);
			return revision({ ...copied.deck, segments: copied.deck.segments.map(row =>
				row.section && missing.has(row.section) ? written({ ...row, section: undefined }) : row) });
		}
		return revision({ ...copied.deck, segments: transferred(deck, copied.deck.segments, op.ids) });
	}, (version) => {
		const past = parseDeck(version, { id: deck.id, scenes: metas });
		return past.ok ? revision(past.deck) : past;
	}, (expected) => expected === formatDeck(deck));
	if ('errors' in command) return command;
	const result = decideEdit(revision(deck), command, metas);
	if (!(result instanceof Changed)) return refusalJson(result);
	const next = result.candidate.data;
	return { ok: true, next: restored?.length ? { ...next, sections: [...deck.sections ?? [], ...restored] } : next, original: result.inverse.original.data };
}

/** 내용을 고치고, 고친 것을 그림이 다른 버전에도 적는다. 버전마다 그 장면의 선언으로 확인해 맞지 않으면 그 버전만 그대로 둔다 */
function propsEdit(deck: DeckJson, op: Extract<EditJson, { kind: 'setProps' }>, scenes: SceneMetaListJson): Candidate | Failure {
	const { own } = op;
	const made = followedEdit(deck, op, scenes);
	if (!made.ok || !own) return made;
	const next = parseDeck(made.next, { id: deck.id, scenes: readSceneMetas(scenes) });
	if (!next.ok) return next;
	const segments = next.deck.segments.map((row) => {
		if (row.id !== op.id) return row;
		const { adjust = [], links = [], marks = [] } = row;
		const all = { adjust: [...adjust, ...own.adjust ?? []], links: [...links, ...own.links ?? []], marks: [...marks, ...own.marks ?? []] };
		return { ...row, ...Object.fromEntries(Object.entries(all).filter(([, items]) => items.length)) };
	});
	return { ...made, next: { ...next.deck, segments } };
}

/** 목록이 함께 바뀐 버전에는 끼운 항목이 갖고 온 값도 적는다 */
function followedEdit(deck: DeckJson, { follow, own, ...op }: Extract<EditJson, { kind: 'setProps' }>, scenes: SceneMetaListJson): Candidate | Failure {
	const metas = readSceneMetas(scenes);
	const made = segmentEdit(deck, op, metas);
	const before = deck.segments.find(({ id }) => id === op.id);
	if (!made.ok || !follow || !before?.takes) return made;
	const next = parseDeck(made.next, { id: deck.id, scenes: metas });
	if (!next.ok) return next;
	const change = { before: before.props, followers: follow, list: op.list };
	const segments = next.deck.segments.map((segment) => segment.id !== op.id ? segment : followed(segment, change, (look, props, list) => {
		const done = applyEdit({ ...deck, segments: [look] }, { kind: 'setProps', id: op.id, props, ...(op.edits && { edits: op.edits }), ...(list && { list, own }) }, scenes);
		return done.ok ? done.deck.segments[0] : null;
	}));
	return { ...made, next: { ...next.deck, segments } };
}

/** 받은 덱과 연산을 수정하지 않는다. */
export function applyEdit(deck: DeckJson, op: EditJson | InverseJson, scenes: SceneMetaListJson): Applied | Failure {
	const metas = readSceneMetas(scenes);
	const source = parseDeck(deck, { id: deck.id, scenes: metas });
	if (!source.ok) return source;
	let made: Candidate | Failure;
	switch (op.kind) {
		case 'groupSection': case 'renameSection': case 'ungroupSection': {
			const next = editSection(source.deck, op);
			if (!next) return { ok: false, errors: [{ rule: 'invalid-selection', path: '/sections', message: '구역 이름과 연속해서 고른 슬라이드를 확인하세요.' }] };
			made = { ok: true, next, original: source.deck };
			break;
		}
		case 'useTake': case 'keepTake': case 'labelTake': case 'removeTake': {
			const changed = applyTakeEdit(source.deck, op);
			made = changed.ok ? { ok: true, next: changed.deck, original: source.deck } : changed;
			break;
		}
		case 'migrateScenes': {
			const next = migratedDeck(source.deck, op, scenes);
			if (!next) return { ok: false, errors: [{ rule: 'scene-version', path: '', message: '옮길 슬라이드가 바뀌었습니다.' }] };
			made = { ok: true, next, original: source.deck };
			break;
		}
		case 'replaceText': made = { ok: true, next: replaceText(source.deck, scenes, op), original: source.deck }; break;
		case 'setProps': made = propsEdit(source.deck, op, scenes); break;
		case 'mergeTakes': case 'splitTake': {
			const changed = applyTakeMove(source.deck, op);
			made = changed.ok ? { ok: true, next: changed.deck, original: source.deck } : changed;
			break;
		}
		default: made = segmentEdit(source.deck, op, metas);
	}
	if (!made.ok) return made;
	const next = parseDeck(made.next, { id: deck.id, scenes: metas });
	if (!next.ok) return next;
	// 공통 검사를 통과한 뒤에만 직렬화한다. 입력 칸·복사 원본과 분리하고, 늦은 역연산은 이 판과 대조한다.
	const placed = op.kind === 'restoreSegment' ? restoredSection(source.deck, next.deck, op.deck, op.id) :
		op.kind === 'insert' || op.kind === 'move' ? placedSections(source.deck, next.deck, op) : next.deck;
	const expected = formatDeck(op.kind === 'restore' || op.kind === 'restoreDeck' ? placed : tidySections(source.deck, placed));
	const committed: DeckJson = JSON.parse(expected);
	const previous: InverseJson['deck'] = JSON.parse(JSON.stringify(made.original));
	return { ...next, deck: committed, inverse: inverseOf(previous, expected) };
}

export type EditHistory = { deck: DeckJson; past: readonly InverseJson[]; future: readonly InverseJson[] };
type Completed = { ok: true; history: EditHistory; warnings: DeckIssueJson[] };
type HistoryResult = Completed | Failure;

/** 가까운 칸부터 읽는다. 바깥 판과 합친 뒤에는 rest를 처음 읽을 때 다음 칸을 정한다. */
export type HistoryStack = { readonly step: InverseJson; readonly rest: HistoryStack } | null;
type Stacks = { past: HistoryStack; future: HistoryStack };
const stacks = new WeakMap<EditHistory, Stacks>();

/** 탭 밖에서 복사한 이력은 원래의 배열만 있다. */
export function stacksOf(history: EditHistory): Stacks {
	const from = (steps: readonly InverseJson[]) => steps.reduce<HistoryStack>((rest, step) => ({ step, rest }), null);
	return stacks.get(history) ?? { past: from(history.past), future: from(history.future) };
}

/** 전체 목록을 요청할 때만 끝까지 읽는다. 편집과 한 칸 이동은 맨 위 칸만 본다. */
export function historyOf(deck: DeckJson, sides: Stacks): EditHistory {
	function list(stack: HistoryStack) {
		const steps: InverseJson[] = [];
		for (let item = stack; item; item = item.rest) steps.push(item.step);
		return Object.freeze(steps.reverse());
	}
	const history = {
		deck,
		get past() { return list(sides.past); },
		get future() { return list(sides.future); }
	};
	stacks.set(history, sides);
	return history;
}

export const startHistory = (deck: DeckJson): EditHistory => historyOf(deck, { past: null, future: null });

export function edit(state: EditHistory, op: EditJson, scenes: SceneMetaListJson): HistoryResult {
	const result = applyEdit(state.deck, op, scenes);
	if (!result.ok) return result;
	const past = { step: result.inverse, rest: stacksOf(state).past };
	return { ok: true, history: historyOf(result.deck, { past, future: null }), warnings: result.warnings };
}

function step(state: EditHistory, scenes: SceneMetaListJson, from: 'past' | 'future'): HistoryResult {
	const sides = stacksOf(state);
	const top = sides[from];
	if (!top) return { ok: false, errors: [{ rule: 'empty-history', path: '', message: '이 방향으로 더 이동할 편집 이력이 없다' }] };
	const result = applyEdit(state.deck, top.step, scenes);
	if (!result.ok) return result;
	const other = from === 'past' ? 'future' : 'past';
	const history = historyOf(result.deck, { ...sides, [from]: top.rest, [other]: { step: result.inverse, rest: sides[other] } });
	return { ok: true, history, warnings: result.warnings };
}

export const undo = (state: EditHistory, scenes: SceneMetaListJson): HistoryResult => step(state, scenes, 'past');
export const redo = (state: EditHistory, scenes: SceneMetaListJson): HistoryResult => step(state, scenes, 'future');
