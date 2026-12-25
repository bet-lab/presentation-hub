// 실험을 라이브에 합칠 때 그때까지 쓰던 모습을 버전으로 남긴다. 합치기 전과 뒤의 덱을 구간 id 로 견주는 순수 함수이고, 장면 코드가 같은
// 그림을 그리는지는 부르는 쪽이 답한다.
import { readDeckShape } from './deck.wire.ts';
import { canonical } from './edit.values.ts';
import { formatDeck, type DeckJson, type LookJson, type SegmentJson, type TakeJson } from './format.wire.ts';
import { keepTake, lookOf } from './takes.client.ts';

/** 한 장면을 견줄 두 커밋 */
export type ScenePairJson = { scene: string; a: string; b: string };
export type SceneCodes = {
	/** 그 커밋에서 닿는, scenes/ 를 마지막으로 바꾼 커밋. 버전에 적을 수 없는 이름이면 null 이다 */
	commitOf(head: string): Promise<string | null>;
	/** 두 커밋의 장면 코드가 같은 그림을 그리는지. 가리지 못한 것은 false 로 답한다 */
	same(pairs: readonly ScenePairJson[]): Promise<boolean[]>;
};
/** live 와 merged 는 합치기 전과 뒤의 커밋이다. 덱의 글을 읽지 못했으면 null 이다 */
export type LandedDecksJson = {
	live: string; merged: string; made: string;
	decks: readonly { id: string; before: string | null; after: string | null }[];
};
export type FormerLooksJson = {
	/** 앞 모습을 더한 덱의 글과, 더한 구간. scene 은 그 앞 모습을 그릴, 커밋에 묶은 장면의 이름이다 */
	decks: { id: string; text: string; segments: { id: string; scene: string }[] }[];
	/** 남기지 못한 덱과 까닭 */
	unkept: { deck: string; message: string }[];
};

const UNREADABLE = '합치기 전이나 뒤의 덱을 읽을 수 없어 앞 모습을 견주지 못했습니다.';
const CANVAS = '덱의 화면 비율이 바뀌어 앞 모습을 그대로 다시 그릴 수 없습니다. 앞 모습은 덱의 이력에서 볼 수 있습니다.';
const COMMIT = '이 저장소의 커밋 이름은 버전에 적을 수 없어 앞 장면 코드를 가리키지 못합니다. 앞 모습은 덱의 이력에서 볼 수 있습니다.';

/** 모습과 그것을 그릴 코드가 있는 커밋 */
type Drawn = { look: LookJson; commit: string };
type SameCode = (pair: ScenePairJson) => boolean;

/** 화면에 보이는 값. 노트와 전환은 뺀다. 장면은 코드와 함께 따로 견준다 */
const picture = (look: LookJson): string => canonical({
	...lookOf(look), scene: undefined, notes: undefined, enter: undefined, beats: look.beats.map((beat) => ({ ...beat, notes: undefined }))
});

function samePicture(a: Drawn, b: Drawn, sameCode: SameCode): boolean {
	if (picture(a.look) !== picture(b.look)) return false;
	const [[scene, first = a.commit], [other, second = b.commit]] = [a, b].map(({ look }) => look.scene.split('@'));
	return scene === other && (first === second || sameCode({ scene, a: first, b: second }));
}

const usedTake = ({ takes }: SegmentJson): TakeJson | undefined => takes?.find((take) => take.use);

/** 구간 하나의 합치기 전과 뒤 */
type Row = { was: SegmentJson; now: SegmentJson };

/** 합치기 전과 뒤에 쓰는 모습이 다른 구간 */
function changedRows(before: DeckJson, after: DeckJson, { live, merged }: LandedDecksJson, sameCode: SameCode): Row[] {
	const old = new Map(before.segments.map((segment) => [segment.id, segment]));
	return after.segments.flatMap((now) => {
		const was = old.get(now.id);
		if (!was || was.part !== undefined || now.part !== undefined) return [];
		return samePicture({ look: was, commit: live }, { look: now, commit: merged }, sameCode) ? [] : [{ was, now }];
	});
}

/** 앞 모습이 이미 쓰지 않는 버전으로 있다 */
const hasFormer = ({ was, now }: Row, { live, merged }: LandedDecksJson, sameCode: SameCode): boolean =>
	(now.takes ?? []).some((take) =>
		!take.use && samePicture({ look: was, commit: live }, { look: take, commit: take.at ?? merged }, sameCode));

/** 같은 짝을 두 번 묻지 않는다 */
function askOnce(codes: SceneCodes) {
	const nameOf = ({ scene, a, b }: ScenePairJson) => [scene, a, b].join(' ');
	const answers = new Map<string, boolean>();
	/** decide 가 물을 짝을 모아 한 번에 묻고, 그 답으로 정한다. 답을 모르는 짝을 다르다고 하면 물을 수 있는 것을 빠짐없이 지나간다 */
	return async <T>(decide: (sameCode: SameCode) => T): Promise<T> => {
		const asked = new Map<string, ScenePairJson>();
		const first = decide((pair) => {
			const name = nameOf(pair);
			const known = answers.get(name);
			if (known === undefined) asked.set(name, pair);
			return known === true;
		});
		if (!asked.size) return first;
		const found = await codes.same([...asked.values()]);
		[...asked.keys()].forEach((name, index) => answers.set(name, found[index] === true));
		return decide((pair) => answers.get(nameOf(pair)) === true);
	};
}

/** 새 구간에 앞 모습을 더한다. 이름표는 앞에 쓰던 쪽이 갖는다. 실험에서 새로 지은 이름표는 새 모습의 것이므로 그대로 두고 앞 모습이 번호를 받는다 */
function withFormer(was: SegmentJson, now: SegmentJson, freshId: () => string, made: string, commit: string): SegmentJson {
	const taken = new Set(now.takes?.map(({ id }) => id));
	const ids: string[] = [];
	while (ids.length < 2) {
		const id = freshId();
		if (!taken.has(id)) ids.push(id);
		taken.add(id);
	}
	const [kept = '', next = ''] = ids;
	const takes = keepTake({ ...was, takes: now.takes }, { kept, next }, made, commit)?.takes;
	const added = takes?.find(({ id }) => id === next);
	const own = usedTake(now);
	if (!takes || !added) return now;
	if (!own || own.id === usedTake(was)?.id) return { ...now, takes };
	return {
		...now,
		takes: takes.map((take): TakeJson => {
			if (take === added) return own;
			return take.id === own.id && !take.use ? { ...take, id: next, name: added.name, made, why: undefined, pair: undefined } : take;
		})
	};
}

/** 짝이던 구간이 모두 남았으면 새로 쓰는 버전끼리도 짝으로 잇는다. 하나라도 이미 다른 짝이 있으면 그 짝을 덮지 않게 그대로 둔다 */
function relinked(before: DeckJson, segments: SegmentJson[], kept: ReadonlyMap<string, SegmentJson>, freshId: () => string): SegmentJson[] {
	const names = new Map<string, string>();
	const pairs = Map.groupBy(before.segments, (segment) => usedTake(segment)?.pair);
	for (const [pair, rows] of pairs) {
		if (pair === undefined || rows.length < 2) continue;
		const whole = rows.every(({ id }) => {
			const now = segments.find((segment) => segment.id === id);
			return kept.has(id) && now?.takes?.some((take) => !take.use && take.pair === pair) && usedTake(now)?.pair === undefined;
		});
		if (!whole) continue;
		const name = freshId();
		for (const { id } of rows) names.set(id, name);
	}
	return segments.map((segment) => {
		const pair = names.get(segment.id);
		return pair === undefined ? segment : { ...segment, takes: segment.takes?.map((take) => (take.use ? { ...take, pair } : take)) };
	});
}

const read = (text: string | null, id: string): DeckJson | null => {
	const found = text === null ? null : readDeckShape(text, { id });
	return found?.ok ? found.deck : null;
};

/**
 * 남길 것이 있는 덱만 새 글로 돌려준다. 장면 코드는 덱마다 묻지 않고 모아서 묻는다. 쓰는 모습의 앞뒤부터 묻고, 그림이 달라진 구간만 나머지
 * 버전과 견준다. 버전이 쌓인 덱에서 달라지지도 않은 구간의 버전까지 묶어 보다가 시간을 다 쓰지 않게 한다
 */
export async function keepFormerLooks(
	landed: LandedDecksJson, codes: SceneCodes, freshId: () => string = () => crypto.randomUUID().slice(0, 8)
): Promise<FormerLooksJson> {
	const result: FormerLooksJson = { decks: [], unkept: [] };
	const opened: { id: string; before: DeckJson; after: DeckJson }[] = [];
	for (const { id, ...texts } of landed.decks) {
		const [before, after] = [read(texts.before, id), read(texts.after, id)];
		const ratio = before?.canvas.w === after?.canvas.w && before?.canvas.h === after?.canvas.h;
		if (before && after && ratio) opened.push({ id, before, after });
		else result.unkept.push({ deck: id, message: before && after ? CANVAS : UNREADABLE });
	}

	const ask = askOnce(codes);
	const changed = await ask((sameCode) => opened.map((deck) => ({ ...deck, rows: changedRows(deck.before, deck.after, landed, sameCode) })));
	const lost = await ask((sameCode) => changed.map(({ rows, ...deck }) => (
		{ ...deck, kept: new Map(rows.flatMap((row): [string, SegmentJson][] => (hasFormer(row, landed, sameCode) ? [] : [[row.now.id, row.was]]))) }
	)));

	let commit: string | null | undefined;
	for (const { id, before, after, kept } of lost) {
		if (!kept.size) continue;
		commit = commit === undefined ? await codes.commitOf(landed.live) : commit;
		if (commit === null) {
			result.unkept.push({ deck: id, message: COMMIT });
			continue;
		}
		const at = commit;
		const segments = after.segments.map((now) => {
			const was = kept.get(now.id);
			return was ? withFormer(was, now, freshId, landed.made, at) : now;
		});
		result.decks.push({
			id, text: formatDeck({ ...after, segments: relinked(before, segments, kept, freshId) }),
			segments: [...kept].map(([id, { scene }]) => ({ id, scene: scene.includes('@') ? scene : scene + '@' + at }))
		});
	}
	return result;
}
