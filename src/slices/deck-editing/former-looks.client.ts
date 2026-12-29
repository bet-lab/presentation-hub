// 실험을 라이브에 합칠 때 그때까지 쓰던 모습을 버전으로 남긴다. 합치기 전과 뒤의 덱을 구간 id 로 견주는 순수 함수이고, 장면 코드가 같은
// 그림을 그리는지는 부르는 쪽이 답한다.
import { readDeckShape } from './deck.wire.ts';
import { canonical } from './edit.values.ts';
import { formatDeck, type DeckJson, type LookJson, type SegmentJson, type TakeJson } from './format.wire.ts';
import { kept, labelOf, lookOf, usedId, withTakes, written } from './takes.client.ts';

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
const COMMIT = '이 저장소의 커밋 이름은 버전에 적을 수 없어 앞 모습의 컴포넌트를 가리키지 못합니다. 앞 모습은 덱의 이력에서 볼 수 있습니다.';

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
/** had 는 앞 모습과 같은, 쓰지 않는 버전이다. 없으면 앞 모습을 더한다 */
type Changed = Row & { had: TakeJson[] };

/** 합치기 전과 뒤에 쓰는 모습이 다른 구간 */
function changedRows(before: DeckJson, after: DeckJson, { live, merged }: LandedDecksJson, sameCode: SameCode): Row[] {
	const old = new Map(before.segments.map((segment) => [segment.id, segment]));
	return after.segments.flatMap((now) => {
		const was = old.get(now.id);
		if (!was || was.part !== undefined || now.part !== undefined) return [];
		return samePicture({ look: was, commit: live }, { look: now, commit: merged }, sameCode) ? [] : [{ was, now }];
	});
}

/** 이미 쓰지 않는 버전으로 있는 앞 모습 */
const formerTakes = ({ was, now }: Row, { live, merged }: LandedDecksJson, sameCode: SameCode): TakeJson[] =>
	(now.takes ?? []).filter((take) =>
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

/**
 * 앞 모습의 이름. 언제 반영하기 전에 쓰던 것인지 적는다. 같은 날 또 남기면 번호를 붙이고, 그 구간에 있는 번호를 다시 쓰지 않는다.
 * 쓰는 버전의 이름은 지금 쓰는 모습을 가리키므로 앞 모습에 넘기지 않는다
 */
function formerName(takes: readonly TakeJson[], made: string): string {
	const [, month, day] = made.split('-').map(Number);
	const name = `${month}/${day} 반영 전`;
	const last = takes.reduce((most, take) => {
		const found = take.name.startsWith(name) && /^(?: \((\d+)\))?$/.exec(take.name.slice(name.length));
		const number = found ? BigInt(found[1] ?? 1) : 0n;
		return number > most ? number : most;
	}, 0n);
	return last ? `${name} (${last + 1n})` : name;
}

type Former = { made: string; commit: string; pair: string | undefined };

/**
 * 새 구간에서 쓰는 버전의 바로 앞에 앞 모습을 더한다. 이름표와 id 는 이어서 고칠 새 모습이 그대로 갖고, 모습이 오늘 바뀌었으므로 만든 날만
 * 새로 적는다. 실험에서 새로 지은 버전이면 만든 날도 그대로다. 앞 모습은 새 id 와 이름을 받고, 그 모습을 적은 메모와 만든 날을 가져간다
 */
function withFormer(was: SegmentJson, now: SegmentJson, freshId: () => string, { made, commit, pair }: Former): SegmentJson {
	const own = usedId(now);
	// 실험이 버전을 하나만 남기면 목록과 함께 이름도 사라진다. 라이브의 목록에 있던 버전이면 그 이름표를 되찾는다
	const label = was.takes?.find(({ id }) => id === own);
	const takes = now.takes ?? [{ ...(label ? { ...labelOf(label), pair: undefined } : { id: own, name: '버전 1' }), made, use: true }];
	const taken = new Set([now.id, ...takes.map(({ id }) => id)]);
	let id = freshId();
	while (taken.has(id)) id = freshId();
	const before = usedTake(was);
	const former = kept(written({ id, name: formerName(takes, made), made: before?.made ?? made, why: before?.why, pair }), lookOf(was), commit);
	return withTakes(now, takes.flatMap((take): TakeJson[] => (
		take.use ? [former, written(own === usedId(was) ? { ...take, made } : take)] : [take]
	)));
}

/** 구간의 버전에 새로 적을 짝의 이름. added 는 더할 앞 모습, had 는 실험에 이미 있던 앞 모습, used 는 쓰는 버전의 것이다 */
type Pairs = { added?: string; had?: { take: TakeJson; pair: string }; used?: { pair: string | undefined } };

/**
 * 함께 바뀌던 구간의 짝을 다시 잇는다. 반영하기 전의 모습끼리 한 짝, 새 모습끼리 한 짝이 되어 어느 구간에서 골라도 함께 돌아가고 함께
 * 돌아온다. 실험이 스스로 남긴 버전은 짝의 이름을 가져갔고(keepTake), 하나만 남긴 목록은 이름표를 잃었다. 저절로 남긴 것과 똑같이
 * 되도록 앞 모습에는 새 이름을 주고 쓰는 버전에는 쓰던 이름을 돌려준다. 실험이 따로 적은 다른 짝은 그대로 둔다
 */
function pairsOf(changed: readonly Changed[], after: DeckJson, fresh: () => string): Map<string, Pairs> {
	const pairs = new Map<string, Pairs>(changed.map(({ now }) => [now.id, {}]));
	const write = (id: string, more: Pairs) => pairs.set(id, { ...pairs.get(id), ...more });
	for (const [pair, rows] of Map.groupBy(changed, ({ was }) => usedTake(was)?.pair)) {
		if (pair === undefined || rows.every(({ had }) => had.length)) continue;
		const before = rows.flatMap(({ now, had }) => {
			const take = had.find((one) => one.pair === pair) ?? had.find((one) => one.pair === undefined);
			return had.length && !take ? [] : [{ id: now.id, take }];
		});
		if (before.length > 1) {
			const name = fresh();
			for (const { id, take } of before) write(id, take ? { had: { take, pair: name } } : { added: name });
		}

		const moved = new Set(before.map(({ take }) => take));
		const holds = (take: TakeJson) => take.pair === pair && !moved.has(take);
		const isLost = ({ was, now }: Row) => usedTake(now)?.pair === undefined &&
			(now.takes ? now.takes.some((take) => !take.use && take.pair === pair) : usedId(now) === usedId(was));
		const lost = rows.filter(isLost);
		const using = after.segments.filter((segment) => usedTake(segment)?.pair === pair);
		// 앞 모습도 아닌 옛 버전이 그 이름을 갖고 있으면 쓰는 버전이 옛 버전과 짝이 된다. 그때만 쓰는 버전끼리 새 이름으로 잇는다
		if (after.segments.some(({ takes }) => takes?.some((take) => !take.use && holds(take)))) {
			const together = [...rows.filter(({ now }) => using.includes(now)), ...lost];
			const name = together.length > 1 ? fresh() : undefined;
			for (const { now } of together) write(now.id, { used: { pair: name } });
		} else if (using.length + lost.length > 1) {
			for (const { now } of lost) write(now.id, { used: { pair } });
		}
	}
	return pairs;
}

/** 덱에 없고 앞서 주지도 않은 짝의 이름을 준다 */
function freshPair({ segments }: DeckJson, freshId: () => string): () => string {
	const taken = new Set(segments.flatMap(({ takes }) => takes?.map(({ pair }) => pair) ?? []));
	return () => {
		let name = freshId();
		while (taken.has(name)) name = freshId();
		taken.add(name);
		return name;
	};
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
	const looked = await ask((sameCode) => changed.map(({ rows, ...deck }) => (
		{ ...deck, rows: rows.map((row): Changed => ({ ...row, had: formerTakes(row, landed, sameCode) })) }
	)));

	let commit: string | null | undefined;
	for (const { id, after, rows } of looked) {
		const former = new Map(rows.flatMap(({ was, now, had }): [string, SegmentJson][] => (had.length ? [] : [[now.id, was]])));
		if (!former.size) continue;
		commit = commit === undefined ? await codes.commitOf(landed.live) : commit;
		if (commit === null) {
			result.unkept.push({ deck: id, message: COMMIT });
			continue;
		}
		const at = commit;
		const pairs = pairsOf(rows, after, freshPair(after, freshId));
		const segments = after.segments.map((now) => {
			const [was, { added, had, used } = {}] = [former.get(now.id), pairs.get(now.id)];
			const next = was ? withFormer(was, now, freshId, { made: landed.made, commit: at, pair: added }) : now;
			if (!had && !used) return next;
			return { ...next, takes: next.takes?.map((take): TakeJson => {
				if (take.use) return used ? written({ ...take, ...used }) : take;
				return take === had?.take ? { ...take, pair: had.pair } : take;
			}) };
		});
		result.decks.push({
			id, text: formatDeck({ ...after, segments }),
			segments: [...former].map(([id, { scene }]) => ({ id, scene: scene.includes('@') ? scene : scene + '@' + at }))
		});
	}
	return result;
}
