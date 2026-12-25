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
	/** 앞 모습을 더한 덱의 글과, 더한 구간의 id */
	decks: { id: string; text: string; segments: string[] }[];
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

/** 앞 모습을 남길 구간과, 합치기 전의 그 구간. 이미 버전으로 있으면 뺀다 */
function toKeep(before: DeckJson, after: DeckJson, { live, merged }: LandedDecksJson, sameCode: SameCode) {
	const old = new Map(before.segments.map((segment) => [segment.id, segment]));
	return new Map(after.segments.flatMap((now): [string, SegmentJson][] => {
		const was = old.get(now.id);
		if (!was || was.part !== undefined || now.part !== undefined) return [];
		const former = { look: was, commit: live };
		const known = [{ look: now, commit: merged }, ...(now.takes ?? []).flatMap((take) =>
			(take.use ? [] : [{ look: take, commit: take.at ?? merged }]))];
		return known.some((drawn) => samePicture(former, drawn, sameCode)) ? [] : [[now.id, was]];
	}));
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

/** 남길 것이 있는 덱만 새 글로 돌려준다. 견줄 장면 코드를 덱마다 묻지 않고 먼저 모아 한 번에 묻는다 */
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

	const nameOf = ({ scene, a, b }: ScenePairJson) => [scene, a, b].join(' ');
	const asked = new Map<string, ScenePairJson>();
	for (const { before, after } of opened) {
		// 모두 다르다고 답하면 물을 수 있는 것을 빠짐없이 지나간다
		toKeep(before, after, landed, (pair) => { asked.set(nameOf(pair), pair); return false; });
	}
	const pairs = [...asked.values()];
	const answers = pairs.length ? await codes.same(pairs) : [];
	const same = new Set(pairs.filter((_, index) => answers[index]).map(nameOf));

	let commit: string | null | undefined;
	for (const { id, before, after } of opened) {
		const kept = toKeep(before, after, landed, (pair) => same.has(nameOf(pair)));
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
			id, text: formatDeck({ ...after, segments: relinked(before, segments, kept, freshId) }), segments: [...kept.keys()]
		});
	}
	return result;
}
