/**
 * 명령이 덱 파일의 글에서 구간의 버전을 다룬다. 화면과 같은 순수 함수를 쓰고, 고친 덱을 다시 검사해 잘못이 생기면 글을 주지 않는다.
 * 어느 커밋의 장면 코드인지는 작업 사본을 읽는 쪽(SceneCode)에 묻는다.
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
import { addTake, isPinned, keepTake, labelTake, lookOf, partnersOf, removeTake, useTakes } from './takes.client.ts';

/** 장면 이름과, 묶이지 않은 이름의 코드가 있던 커밋. at 이 없으면 작업 사본의 지금 코드다 */
type Drawn = { scene: string; at?: string };
/** 작업 사본의 장면 코드를 커밋과 견준 답. problem 은 정할 수 없는 까닭이다 */
export type SceneCode = {
	/** 지금 코드가 그대로 담긴 커밋 */
	keptAt(scene: string): Promise<{ commit: string } | { problem: string }>;
	/** 그 모습을 그릴 장면 이름 */
	drawn(look: Drawn): Promise<{ scene: string } | { problem: string }>;
	same(a: Drawn, b: Drawn): Promise<boolean>;
};
type File = { deck: DeckText; scenes: SceneMetaListJson };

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

/** 고친 구간을 덱에 끼우고 저장할 수 있는 글로 만든다. 새로 묶은 장면은 아직 세대에 없으므로 칸은 hub deck check가 본다 */
function write({ scenes }: File, deck: DeckJson, segments: readonly SegmentJson[]): Written | Refused {
	const done = rewritten(deck, { ...deck, segments: deck.segments.map((row) => segments.find(({ id }) => id === row.id) ?? row) });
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

const lastOf = (segment: SegmentJson, place: SegmentPlace, id: string): TakeRef =>
	({ segment: place, name: segment.takes?.find((take) => take.id === id)?.name ?? '', id });

/** 구간마다의 답을 모은다. 하나라도 할 수 없으면 구간마다의 까닭을 모두 적어 거절한다 */
async function together<T extends { next: SegmentJson | null }>(
	{ id }: DeckJson, wanted: readonly string[], one: (segment: string) => Promise<T & { ok: true } | Refused>
): Promise<{ ok: true; rows: T[] } | Refused> {
	const rows: T[] = [];
	const reasons: { segment: string; message: string }[] = [];
	for (const segment of wanted) {
		const done = await one(segment);
		if (done.ok) rows.push(done);
		else reasons.push({ segment, message: done.message });
	}
	const [first] = reasons;
	if (!first) return { ok: true, rows };
	if (wanted.length === 1) return refused(first.message);
	return {
		...refused(`${id} 덱의 구간 ${wanted.length}개 가운데 ${reasons.length}개를 할 수 없어 아무것도 쓰지 않았습니다.`),
		each: reasons.map(({ segment, message }) => `${segment} · ${message}`)
	};
}

/** 이름과 메모는 이어서 고칠 새 버전의 것이다. 구간을 여럿 적으면 모두 같은 이름과 메모를 받는다 */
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
		const fresh = { kept: freshId(), next: freshId() };
		const keeping = keepTake(segment, fresh, today, at.commit);
		const next = keeping && labelTake(keeping, fresh.next, label);
		if (!next) return wrong(deck.id);
		const kept = segment.takes?.find(({ use }) => use)?.id ?? fresh.kept;
		return { ok: true, next, row: { kept: lastOf(next, place, kept), next: lastOf(next, place, fresh.next) } };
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
		const usable = await code.drawn(drawn);
		if ('problem' in usable) return refused(usable.problem);

		const key = (row: LookJson) => canonical({ ...lookOf(row), scene: '' });
		for (const take of segment.takes ?? [null]) {
			const row = take && !take.use ? take : segment;
			const at = take && !take.use ? take.at : undefined;
			if (key(row) !== key(look) || !await code.same(at === undefined ? { scene: row.scene } : { scene: row.scene, at }, drawn)) continue;
			return { ok: true, next: null, row: { same: take ? { segment: place, name: take.name, id: take.id } : place } };
		}

		const fresh = { first: freshId(), added: freshId() };
		const adding = addTake(segment, look, { id: fresh.added, made: old.made, commit: old.commit }, { id: fresh.first, made: today });
		const next = adding && labelTake(adding, fresh.added, label);
		if (!next) return wrong(deck.id);
		return { ok: true, next, row: { added: lastOf(next, place, fresh.added), first: segment.takes ? null : lastOf(next, place, fresh.first) } };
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
	for (const { to, place } of changing) {
		const look: Drawn = to.at === undefined ? { scene: to.scene } : { scene: to.scene, at: to.at };
		const drawn = await code.drawn(look);
		if ('problem' in drawn) return refused(`${spoken(place)}의 「${to.name}」 버전을 쓸 수 없습니다. ${drawn.problem}`);
		names.set(nameOf(look), drawn.scene);
	}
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
	const names = new Set(chosen.map(({ take }) => take.pair));
	const members = chosen.map(({ ref }) => ref);
	const uneven = !off && new Set(chosen.map(({ take }) => take.use === true)).size > 1;
	const already = names.size === 1 && (off ? names.has(undefined) : !names.has(undefined));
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

/** last면 남은 것이 하나라 버전이 없는 구간으로 돌아갔다 */
export function removeSegmentTake(
	file: File, id: string, wanted: string
): Written & { removed: TakeRef; last: boolean; lonely: TakeRef[] } | Refused {
	const found = openAt(file, id);
	if (!found.ok) return found;
	const picked = pick(found, wanted);
	if (!picked.ok) return picked;
	const { deck, segment, place } = found;
	if (picked.take.use) return refused(`${spoken(place)}이 쓰고 있는 「${picked.take.name}」 버전은 지울 수 없습니다. hub deck take use로 다른 버전을 먼저 쓰게 하세요.`);
	const next = removeTake(segment, picked.take.id);
	if (!next) return wrong(deck.id);
	const done = write(file, deck, [next]);
	return done.ok ? {
		...done, removed: picked.ref, last: !next.takes, lonely: lonely(deck.segments, deck.segments.map((row) => row.id === id ? next : row))
	} : done;
}
