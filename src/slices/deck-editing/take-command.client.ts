/**
 * 명령이 덱 파일의 글에서 구간의 버전을 다룬다. 화면과 같은 순수 함수를 쓰고, 고친 덱을 다시 검사해 잘못이 생기면 글을 주지 않는다.
 * 버전을 그릴 장면은 허브가 지은 세대에서 재생과 같은 규칙으로 정한다. 어느 커밋의 장면 코드인지는 작업 사본을 읽는 쪽(SceneCode)에 묻는다.
 *
 * 그릴 장면을 바꾸지 않는 연산은 장면 선언 없이 불러도 된다. 빈 목록을 주면 덱과 버전의 꼴과 규칙은 그대로 보고, 구간의 칸이 장면의
 * 선언과 맞는지와 그 장면이 있는지는 보지 않는다. 그 둘은 hub deck check 와 반영 앞의 검사가 본다.
 */
import { openDeckText, readDeckShape } from './deck.wire.ts';
import { canonical } from './edit.values.ts';
import type { DeckJson, LookJson, SegmentJson, TakeJson } from './format.wire.ts';
import type { SceneMetaListJson } from './ports.ts';
import { refused, rewritten, wrong, type DeckText, type Refused } from './segment-command.client.ts';
import { segmentTitle } from './segment-title.wire.ts';
import { mergedRuns, mergeSegments, splitId, splitTake } from './take-merge.client.ts';
import { addTake, isPinned, keepTake, labelTake, lookOf, partnersOf, removeTakes, usedId, useTakes, type TakeAt } from './takes.client.ts';

/** 장면 이름과, 묶이지 않은 이름의 코드가 있던 커밋. at 이 없으면 작업 사본의 지금 코드다 */
type Drawn = { scene: string; at?: string };
/** 저장한 커밋의 세대가 묶은 장면을 짓지 못한 까닭과, 지어 보니 지금 장면과 같았던 이름 */
export type Pins = { failedPins: readonly { name: string; message: string }[]; samePins: readonly string[] };
/** 작업 사본의 장면 코드를 커밋과 견준 답. problem 은 정할 수 없는 까닭이다 */
export type SceneCode = {
	/** 재생이 모습을 그릴 장면을 고르는 규칙. 그릴 수 없으면 null 이다 */
	drawnScene(look: Drawn, generation: { scenes: Record<string, unknown>; failedPins: Pins['failedPins'] }): string | null;
	/** 지금 코드가 그대로 담긴 커밋 */
	keptAt(scene: string): Promise<{ commit: string } | { problem: string }>;
	/** 그 커밋이나 그 커밋의 장면을 찾지 못한 까닭 */
	missing(look: Drawn): Promise<string | null>;
	/** 두 모습의 코드가 파일까지 같은가. 같은 것을 다르다고 할 수는 있다 */
	same(a: Drawn, b: Drawn): Promise<boolean>;
};
type File = { deck: DeckText; scenes: SceneMetaListJson; pins: Pins };

export type SegmentPlace = { number: number; title: string; id: string };
export type TakeRef = { segment: SegmentPlace; name: string; id: string };
export type TakeRow = TakeRef & { made?: string; why?: string; used: boolean; pair?: string; partners: TakeRef[] };
type Written = { ok: true; text: string };
type Label = { name?: string; why?: string };

/** 명령마다 장면 선언이 있을 때도 없을 때도 같은 이름으로 부른다 */
const placeOf = (segment: SegmentJson, index: number): SegmentPlace =>
	({ number: index + 1, title: segmentTitle({ ...segment, scene: segment.scene.split('@')[0] ?? '' }, undefined), id: segment.id });

function refsOf(segments: readonly SegmentJson[]) {
	return segments.flatMap((segment, index) => (segment.takes ?? []).map((take) =>
		({ take, ref: { segment: placeOf(segment, index), name: take.name, id: take.id } })));
}

/** 구간을 적으면 그 구간만, 적지 않으면 버전이 있는 구간만 준다 */
export function listTakes({ id, text }: DeckText, wanted?: string): { ok: true; rows: { segment: SegmentPlace; takes: TakeRow[] }[] } | Refused {
	const opened = readDeckShape(text, { id });
	if (!opened.ok) return wrong(id, opened.errors[0]?.message);
	const { segments }: DeckJson = opened.deck;
	const all = refsOf(segments);
	const rows = segments.flatMap((segment, index) => {
		if (wanted === undefined ? !segment.takes : segment.id !== wanted) return [];
		const takes = (segment.takes ?? []).map(({ id, name, made, why, pair, use }): TakeRow => {
			const partners = partnersOf(segments, segment.id, id);
			return {
				segment: placeOf(segment, index), name, id, used: use === true,
				...(made !== undefined && { made }), ...(why !== undefined && { why }), ...(pair !== undefined && { pair }),
				partners: all.flatMap(({ ref }) => partners.some((row) => row.segment === ref.segment.id && row.take === ref.id) ? [ref] : [])
			};
		});
		return [{ segment: placeOf(segment, index), takes }];
	});
	return wanted !== undefined && !rows.length ? refused(`${id} 덱에 ${wanted} 구간이 없습니다. id를 확인하세요.`) : { ok: true, rows };
}

type Found = { ok: true; deck: DeckJson; segment: SegmentJson; place: SegmentPlace };

function open({ deck: { id, text }, scenes }: File): { ok: true; deck: DeckJson } | Refused {
	const opened = openDeckText({ id, text }, scenes);
	return opened.ok ? { ok: true, deck: opened.deck } : wrong(id, opened.errors[0]?.message);
}

function find(deck: DeckJson, id: string): Found | Refused {
	const index = deck.segments.findIndex((row) => row.id === id);
	const segment = deck.segments[index];
	return segment ? { ok: true, deck, segment, place: placeOf(segment, index) } : refused(`${deck.id} 덱에 ${id} 구간이 없습니다. id를 확인하세요.`);
}

function openAt(file: File, id: string): Found | Refused {
	const opened = open(file);
	return opened.ok ? find(opened.deck, id) : opened;
}

const spoken = ({ number, title }: SegmentPlace) => `${number}번 「${title}」 구간`;
const linked = (place: SegmentPlace) =>
	refused(`${spoken(place)}은 다른 구간과 장면 하나를 나눠 쓰므로(part) 버전을 둘 수 없습니다. 하나만 바꾸면 이어지는 자리에서 화면이 끊깁니다.`);

/** 버전을 id나 그 구간에서 하나뿐인 이름으로 찾는다. id가 먼저다 */
function pick({ deck, segment, place }: Found, wanted: string): { ok: true; take: TakeJson; ref: TakeRef } | Refused {
	const takes = segment.takes ?? [];
	if (!takes.length) return refused(`${spoken(place)}에는 버전이 없습니다.`);
	const exact = takes.find(({ id }) => id === wanted);
	const named = exact ? [exact] : takes.filter(({ name }) => name === wanted);
	const [take] = named;
	if (!take) return refused(`${spoken(place)}에 ${wanted} 버전이 없습니다. hub deck take ls ${deck.id} ${segment.id}로 확인하세요.`);
	if (named.length > 1) {
		return refused(`${spoken(place)}에 이름이 「${wanted}」인 버전이 ${named.length}개입니다. 이름 대신 id를 적으세요. ${named.map(({ id }) => id).join(', ')}`);
	}
	return { ok: true, take, ref: { segment: place, name: take.name, id: take.id } };
}

/** 고친 구간을 덱에 끼우고 저장할 수 있는 글로 만든다 */
const write = (file: File, deck: DeckJson, segments: readonly SegmentJson[]): Written | Refused =>
	writeAll(file, deck, deck.segments.map((row) => segments.find(({ id }) => id === row.id) ?? row));

/** 덱의 구간을 통째로 바꿔 저장할 수 있는 글로 만든다 */
function writeAll({ scenes }: File, deck: DeckJson, segments: SegmentJson[], settings = deck): Written | Refused {
	const done = rewritten(deck, { ...settings, segments });
	if (!done.ok) return done;
	const checked = openDeckText({ id: deck.id, text: done.text }, scenes);
	const [first] = checked.ok ? [] : checked.errors;
	return first ? refused(`고치면 ${deck.id} 덱에 잘못이 생겨 고치지 않았습니다. ${first.path} ${first.message}`) : done;
}

/** 물러나는 모습들에 적을 커밋. 모두 이미 커밋에 묶였으면 null이다 */
async function commitFor(looks: readonly LookJson[], code: SceneCode): Promise<{ ok: true; commit: string | null } | Refused> {
	let commit: string | null = null;
	for (const scene of new Set(looks.flatMap(({ scene }) => isPinned(scene) ? [] : [scene]))) {
		const found = await code.keptAt(scene);
		if ('problem' in found) return refused(found.problem);
		commit = found.commit;
	}
	return { ok: true, commit };
}

/** 세대가 그 커밋의 장면에 붙이는 이름. 커밋이 없으면 적힌 그대로다 */
const pinName = ({ scene, at }: Drawn) => at === undefined || isPinned(scene) ? scene : `${scene}@${at}`;

/**
 * 버전을 쓸 때 그릴 장면. 세대가 아는 이름은 파일을 견주지 않고 재생과 같은 답을 준다. 세대가 모르는 이름은 아직 저장하지 않은 버전의
 * 것이므로, 파일이 지금과 같을 때만 지금 장면으로 그린다
 */
async function sceneFor(
	look: Drawn & { sceneVersion: number }, { scenes: { scenes }, pins: { failedPins, samePins } }: File, code: SceneCode
): Promise<{ ok: true; scene: string } | Refused> {
	const name = pinName(look);
	const failed = failedPins.find((pin) => pin.name === name);
	if (failed) return refused(failed.message);
	const unbuilt = '이 버전의 장면을 아직 지어 보지 않았습니다. hub save를 먼저 실행하면 지어 본 뒤에 바꿀 수 있습니다.';
	if (name !== look.scene && !scenes.some(({ id }) => id === name)) {
		if (samePins.includes(name)) {
			// 세대는 저장한 커밋의 것이다. 그 뒤에 장면을 고쳤으면 같다는 답은 지금 코드의 것이 아니다
			const kept = await code.keptAt(look.scene);
			if ('problem' in kept) return refused(kept.problem);
		} else if (!await code.same(look, { scene: look.scene })) return refused(await code.missing(look) ?? unbuilt);
	}
	const drawn = code.drawnScene(look, { scenes: Object.fromEntries(scenes.map((scene) => [scene.id, scene])), failedPins });
	const scene = scenes.find(({ id }) => id === drawn);
	if (!scene) return refused(isPinned(look.scene) ? unbuilt : `${look.scene} 장면이 없습니다. 저장하지 않은 장면이면 hub save를 먼저 실행하세요.`);
	if (scene.version < look.sceneVersion) {
		return refused(`이 버전을 만든 장면 판(${look.sceneVersion})이 ${scene.id} 장면의 판(${scene.version})보다 새것입니다.`);
	}
	return { ok: true, scene: scene.id };
}

const lastOf = (segment: SegmentJson, place: SegmentPlace, id: string): TakeRef =>
	({ segment: place, name: segment.takes?.find((take) => take.id === id)?.name ?? '', id });

/** 여럿의 답을 모은다. 하나라도 할 수 없으면 그것마다의 까닭을 모두 적어 거절한다 */
function gathered<T extends object>(
	{ id }: DeckJson, what: '구간' | '버전', answers: readonly { of: string; done: T & { ok: true } | Refused }[]
): { ok: true; rows: T[] } | Refused {
	const rows: T[] = [];
	const each: string[] = [];
	let first: Refused | undefined;
	for (const { of, done } of answers) {
		if (done.ok) rows.push(done);
		else {
			first ??= done;
			each.push(`${of} · ${done.message}`);
		}
	}
	if (!first) return { ok: true, rows };
	if (answers.length === 1) return refused(first.message);
	return { ...refused(`${id} 덱의 ${what} ${answers.length}개 가운데 ${each.length}개를 할 수 없어 아무것도 쓰지 않았습니다.`), each };
}

async function together<T extends object>(
	deck: DeckJson, wanted: readonly string[], one: (segment: string) => Promise<T & { ok: true } | Refused>
): Promise<{ ok: true; rows: T[] } | Refused> {
	const answers: { of: string; done: T & { ok: true } | Refused }[] = [];
	for (const segment of wanted) answers.push({ of: segment, done: await one(segment) });
	return gathered(deck, '구간', answers);
}

/** 이름과 메모는 이어서 고칠 버전의 것이다. 구간을 여럿 적으면 모두 같은 이름과 메모를 받는다 */
export async function keepSegmentTakes(
	file: File, ids: readonly string[], label: Label, code: SceneCode, today: string, freshId: () => string
): Promise<Written & { rows: { kept: TakeRef; next: TakeRef }[] } | Refused> {
	const opened = open(file);
	if (!opened.ok) return opened;
	const { deck } = opened;
	const all = await together(deck, ids, async (id) => {
		const found = find(deck, id);
		if (!found.ok) return found;
		const { segment, place } = found;
		if (segment.part !== undefined) return linked(place);
		const at = await commitFor([segment], code);
		if (!at.ok) return at;
		const kept = freshId();
		const own = usedId(segment);
		const keeping = keepTake(segment, kept, today, at.commit);
		const next = keeping && labelTake(keeping, own, label);
		if (!next) return wrong(deck.id);
		return { ok: true, next, row: { kept: lastOf(next, place, kept), next: lastOf(next, place, own) } };
	});
	if (!all.ok) return all;
	const done = write(file, deck, all.rows.map(({ next }) => next));
	return done.ok ? { ...done, rows: all.rows.map(({ row }) => row) } : done;
}

/** 어느 커밋의 덱. commit은 그 커밋에서 닿는, 장면 코드를 마지막으로 바꾼 커밋이다 */
export type OldDeck = { text: string; short: string; made: string; commit: string };

/** 덱의 비율이 그때와 다르면 그 모습을 만든 비율을 적는다. 구간을 다른 덱으로 옮길 때와 같다 */
function reshaped(look: LookJson, then: DeckJson['canvas'], now: DeckJson['canvas']): LookJson {
	const { canvas = then, ...rest } = look;
	return canvas.h === now.h ? rest : { ...rest, canvas };
}

export type Adding = { added: TakeRef; first: TakeRef | null } | { same: TakeRef | SegmentPlace };

/** 그 커밋에서 구간이 쓰던 모습을 쓰지 않는 버전으로 더한다. source는 그때의 id다. 같은 모습이 이미 있는 구간은 그 버전을 주고, 더한 것이 없으면 글이 그대로다 */
export async function addSegmentTakes(
	file: File, wanted: readonly { id: string; source: string }[], old: OldDeck, label: Label, code: SceneCode, today: string, freshId: () => string
): Promise<Written & { rows: Adding[] } | Refused> {
	const opened = open(file);
	if (!opened.ok) return opened;
	const { deck } = opened;
	// 그때의 장면은 칸이 지금과 다를 수 있다. 덱의 꼴만 읽고, 더한 뒤에 버전의 규칙으로 검사한다.
	const before = readDeckShape(old.text, { id: deck.id });
	if (!before.ok) return refused(`${old.short} 커밋의 ${deck.id} 덱을 지금 형식으로 읽을 수 없습니다. ${before.errors[0]?.path} ${before.errors[0]?.message}`);
	const then: DeckJson = before.deck;
	const { failedPins, samePins } = file.pins;
	/** 세대가 지금 장면과 같다고 한 모습은 지금 코드로 본다. 저장하지 않은 장면 변경이 있으면 파일끼리만 견준다 */
	const settled = async (look: Drawn): Promise<Drawn> =>
		samePins.includes(pinName(look)) && 'commit' in await code.keptAt(look.scene) ? { scene: look.scene } : look;
	const all = await together(deck, wanted.map(({ id }) => id), async (id) => {
		const found = find(deck, id);
		if (!found.ok) return found;
		const { segment, place } = found;
		if (segment.part !== undefined) return linked(place);
		const from = wanted.find((row) => row.id === id)?.source;
		const source = then.segments.find((row) => row.id === from);
		if (!source) return refused(`${old.short} 커밋의 ${deck.id} 덱에 ${from} 구간이 없습니다. 그때의 id를 --segment로 적으세요.`);
		const look = reshaped(lookOf(source), then.canvas, deck.canvas);
		const drawn = isPinned(look.scene) ? { scene: look.scene } : { scene: look.scene, at: old.commit };
		const undrawable = failedPins.find(({ name }) => name === pinName(drawn))?.message ?? await code.missing(drawn);
		if (undrawable !== null) return refused(undrawable);

		const key = (row: LookJson) => canonical({ ...lookOf(row), scene: '' });
		for (const take of segment.takes ?? [null]) {
			const row = take && !take.use ? take : segment;
			const at = take && !take.use ? take.at : undefined;
			if (key(row) !== key(look) ||
				!await code.same(await settled(at === undefined ? { scene: row.scene } : { scene: row.scene, at }), await settled(drawn))) continue;
			return { ok: true, next: null, row: { same: take ? { segment: place, name: take.name, id: take.id } : place } };
		}

		const added = freshId();
		const adding = addTake(segment, look, { id: added, made: old.made, commit: old.commit }, today);
		const next = adding && labelTake(adding, added, label);
		if (!next) return wrong(deck.id);
		return { ok: true, next, row: { added: lastOf(next, place, added), first: segment.takes ? null : lastOf(next, place, usedId(segment)) } };
	});
	if (!all.ok) return all;
	const rows = all.rows.map(({ row }): Adding => row);
	const changed = all.rows.flatMap(({ next }) => next ?? []);
	if (!changed.length) return { ok: true, text: file.deck.text, rows };
	const done = write(file, deck, changed);
	return done.ok ? { ...done, rows } : done;
}

export type TakeSwap = { from: TakeRef; to: TakeRef; scene: string };

/** 짝까지 함께 바꾼다. 모두 이미 쓰고 있으면 swaps가 비고 글이 그대로다 */
export async function useSegmentTake(
	file: File, id: string, wanted: string, code: SceneCode
): Promise<Written & { swaps: TakeSwap[]; asked: TakeRef } | Refused> {
	const found = openAt(file, id);
	if (!found.ok) return found;
	const picked = pick(found, wanted);
	if (!picked.ok) return picked;
	const { deck: { segments }, deck } = found;
	const chosen = new Map([[id, picked.take.id], ...partnersOf(segments, id, picked.take.id).map((row): [string, string] => [row.segment, row.take])]);
	const changing = segments.flatMap((segment, index) => {
		const from = segment.takes?.find(({ use }) => use);
		const to = segment.takes?.find((take) => take.id === chosen.get(segment.id));
		return from && to && !to.use ? [{ segment, place: placeOf(segment, index), from, to }] : [];
	});
	if (!changing.length) return { ok: true, text: file.deck.text, swaps: [], asked: picked.ref };
	const at = await commitFor(changing.map(({ segment }) => segment), code);
	if (!at.ok) return at;
	const nameOf = ({ scene, at }: Drawn) => scene + '\n' + (at ?? '');
	const names = new Map<string, string>();
	const drawn = await together(deck, changing.map(({ segment }) => segment.id), async (id) => {
		const row = changing.find(({ segment }) => segment.id === id);
		if (!row) return wrong(deck.id);
		const { place, to: { name, scene, at, sceneVersion } } = row;
		const found = await sceneFor({ scene, sceneVersion, ...(at !== undefined && { at }) }, file, code);
		if (!found.ok) return refused(`${spoken(place)}의 「${name}」 버전을 쓸 수 없습니다. ${found.message}`);
		names.set(nameOf(at === undefined ? { scene } : { scene, at }), found.scene);
		return found;
	});
	if (!drawn.ok) return drawn;
	const next = useTakes(segments, id, picked.take.id, { sceneOf: (look) => names.get(nameOf(look)) ?? null, commit: at.commit });
	if ('refused' in next) return wrong(deck.id);
	const done = write(file, deck, next);
	return done.ok ? {
		...done, asked: picked.ref,
		swaps: changing.map(({ segment, place, from, to }) => ({
			from: { segment: place, name: from.name, id: from.id }, to: { segment: place, name: to.name, id: to.id },
			scene: next.find((row) => row.id === segment.id)?.scene ?? ''
		}))
	} : done;
}

export function labelSegmentTake(file: File, id: string, wanted: string, label: Label): Written & { before: TakeRef; after: TakeRef } | Refused {
	const found = openAt(file, id);
	if (!found.ok) return found;
	const picked = pick(found, wanted);
	if (!picked.ok) return picked;
	const next = labelTake(found.segment, picked.take.id, label);
	if (!next) return wrong(found.deck.id);
	const done = write(file, found.deck, [next]);
	return done.ok ? { ...done, before: picked.ref, after: lastOf(next, found.place, picked.take.id) } : done;
}

/** 앞에서는 짝이 있었는데 이제 혼자 짝 이름을 가진 버전 */
function lonely(before: readonly SegmentJson[], after: readonly SegmentJson[]): TakeRef[] {
	const count = (segments: readonly SegmentJson[], pair: string) => refsOf(segments).filter(({ take }) => take.pair === pair).length;
	return refsOf(after).flatMap(({ take: { pair }, ref }) =>
		pair !== undefined && count(after, pair) === 1 && count(before, pair) > 1 ? [ref] : []);
}

const paired = (segment: SegmentJson, id: string, pair: string | null): SegmentJson => ({
	...segment,
	takes: segment.takes?.map((take): TakeJson => take.id === id ? { ...take, pair: pair ?? undefined } : take)
});

/** moved는 다른 짝에서 옮긴 버전, lonely는 짝을 잃은 버전이다. uneven이면 쓰는 버전과 쓰지 않는 버전이 섞였다 */
export type Pairing = Written & { members: TakeRef[]; moved: TakeRef[]; lonely: TakeRef[]; uneven: boolean };

/** 버전들을 새 짝으로 묶거나, off면 짝에서 뺀다. 이미 그렇게 되어 있으면 글이 그대로다 */
export function pairSegmentTakes(
	file: File, wanted: readonly { segment: string; take: string }[], off: boolean, freshId: () => string
): Pairing | Refused {
	const opened = open(file);
	if (!opened.ok) return opened;
	const { deck } = opened;
	const chosen: { segment: SegmentJson; take: TakeJson; ref: TakeRef }[] = [];
	for (const { segment, take } of wanted) {
		const found = find(deck, segment);
		if (!found.ok) return found;
		const picked = pick(found, take);
		if (!picked.ok) return picked;
		if (chosen.some((row) => row.segment === found.segment)) {
			return refused(`${spoken(found.place)}을 두 번 적었습니다. 짝은 서로 다른 구간의 버전끼리 맺습니다.`);
		}
		chosen.push({ segment: found.segment, take: picked.take, ref: picked.ref });
	}
	const pairOf = chosen[0]?.take.pair;
	const members = chosen.map(({ ref }) => ref);
	const uneven = !off && new Set(chosen.map(({ take }) => take.use === true)).size > 1;
	// 짝의 일부만 적었으면 적은 것끼리 새 짝이 된다
	const mates = refsOf(deck.segments).filter(({ take }) => take.pair === pairOf).length;
	const already = chosen.every(({ take }) => take.pair === pairOf) && (off ? pairOf === undefined : pairOf !== undefined && mates === chosen.length);
	if (already) return { ok: true, text: file.deck.text, members, moved: [], lonely: [], uneven };
	let pair: string | null = null;
	// 다른 작업 사본에서 지은 이름과 합쳐져도 겹치지 않게 번호 대신 새 id로 짓는다.
	while (!off && (pair === null || refsOf(deck.segments).some(({ take }) => take.pair === pair))) pair = 'pair-' + freshId().slice(0, 8);
	const next = chosen.map(({ segment, take }) => paired(segment, take.id, pair));
	const done = write(file, deck, next);
	if (!done.ok) return done;
	const after = deck.segments.map((row) => next.find(({ id }) => id === row.id) ?? row);
	return {
		...done, members, uneven, lonely: lonely(deck.segments, after),
		moved: off ? [] : chosen.flatMap(({ take, ref }) => take.pair === undefined ? [] : [ref])
	};
}

/** 버전들을 한꺼번에 지운다. 쓰는 버전은 지우지 않는다. single은 하나만 남아 버전이 없는 구간으로 돌아간 자리다 */
export function removeSegmentTakes(
	file: File, wanted: readonly TakeAt[]
): Written & { removed: TakeRef[]; single: SegmentPlace[]; lonely: TakeRef[] } | Refused {
	const opened = open(file);
	if (!opened.ok) return opened;
	const { deck } = opened;
	const all = gathered(deck, '버전', wanted.map(({ segment, take }) => {
		const found = find(deck, segment);
		const picked = found.ok ? pick(found, take) : found;
		return { of: `${segment} ${take}`, done: picked.ok && picked.take.use
			? refused(`${spoken(picked.ref.segment)}이 쓰고 있는 「${picked.take.name}」 버전은 지울 수 없습니다. hub deck take use로 다른 버전을 먼저 쓰게 하세요.`) : picked };
	}));
	if (!all.ok) return all;
	// 같은 버전을 id와 이름으로 두 번 적었어도 한 번 지운다
	const removed = all.rows.map(({ ref }) => ref)
		.filter((ref, at, refs) => refs.findIndex(({ segment, id }) => segment.id === ref.segment.id && id === ref.id) === at);
	// 쓰는 버전이 그대로라 그릴 장면을 정할 일이 없다
	const next = removeTakes(deck.segments, removed.map(({ segment, id }) => ({ segment: segment.id, take: id })), [], { sceneOf: () => null, commit: null });
	if ('refused' in next) return wrong(deck.id);
	const done = write(file, deck, next);
	if (!done.ok) return done;
	const places = new Map(removed.map(({ segment }) => [segment.id, segment]));
	return { ...done, removed, lonely: lonely(deck.segments, next), single: [...places.values()].filter(({ id }) => !next.find((row) => row.id === id)?.takes) };
}

/** 구간들을 into 구간의 버전으로 합친다. into의 자리와 쓰는 모습은 그대로다. places는 합치기 앞의 번호이고 첫째가 into다 */
export async function mergeSegmentTakes(
	file: File, into: string, ids: readonly string[], code: SceneCode, today: string
): Promise<Written & { places: SegmentPlace[]; takes: TakeRef[] } | Refused> {
	const opened = open(file);
	if (!opened.ok) return opened;
	const { deck } = opened;
	const all = await together(deck, [into, ...ids], async (id) => {
		const found = find(deck, id);
		if (!found.ok) return found;
		if (found.segment.part !== undefined) return linked(found.place);
		const at = id === into ? null : await commitFor([found.segment], code);
		return at && !at.ok ? at : { ok: true, id, place: found.place, commit: at?.commit ?? null };
	});
	if (!all.ok) return all;
	const commits = new Map(all.rows.map(({ id, commit }) => [id, commit]));
	const next = mergeSegments(deck.segments, into, ids, today, ({ id }) => commits.get(id) ?? null);
	if ('refused' in next) return wrong(deck.id);
	const done = writeAll(file, deck, next, mergedRuns(deck, into, ids));
	return done.ok ? {
		...done, places: all.rows.map(({ place }) => place), takes: refsOf(next).flatMap(({ ref }) => ref.segment.id === into ? [ref] : [])
	} : done;
}

/** 쓰지 않는 버전 하나를 바로 뒤의 새 구간으로 꺼낸다. single이면 남은 것이 하나라 버전이 없는 구간으로 돌아갔고, lonely는 짝을 잃은 버전이다 */
export async function splitSegmentTake(
	file: File, id: string, wanted: string, code: SceneCode, freshId: () => string
): Promise<Written & { from: TakeRef; to: SegmentPlace; single: boolean; lonely: TakeRef[] } | Refused> {
	const found = openAt(file, id);
	if (!found.ok) return found;
	const picked = pick(found, wanted);
	if (!picked.ok) return picked;
	const { deck, place } = found;
	const { take, ref } = picked;
	if (take.use) return refused(`${spoken(place)}이 쓰고 있는 「${take.name}」 버전은 꺼낼 수 없습니다. hub deck take use로 다른 버전을 먼저 쓰게 하세요.`);
	const { scene, at, sceneVersion } = take;
	const drawn = await sceneFor({ scene, sceneVersion, ...(at !== undefined && { at }) }, file, code);
	if (!drawn.ok) return refused(`${spoken(place)}의 「${take.name}」 버전을 꺼낼 수 없습니다. ${drawn.message}`);
	const newId = splitId(deck.segments, take.id, freshId);
	const next = splitTake(deck.segments, id, take.id, newId, () => drawn.scene);
	if ('refused' in next) return wrong(deck.id);
	const done = writeAll(file, deck, next);
	const index = next.findIndex((row) => row.id === newId);
	return done.ok ? {
		...done, from: ref, to: placeOf(next[index], index), single: !next[index - 1].takes, lonely: lonely(deck.segments, next)
	} : done;
}
