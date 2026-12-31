// 여러 구간을 한 구간의 버전으로 합치고, 버전 하나를 다시 구간으로 꺼낸다. 비슷한 슬라이드가 버전이 아니라 따로따로 남은 덱을 사람이
// 고른 대로 묶는 데 쓴다. 모두 순수 함수이고 받은 값을 바꾸지 않는다. 화면과 명령이 함께 쓴다.
import type { DeckJson, SegmentJson, TakeJson } from './format.wire.ts';
import { kept, labelOf, lookOf, takesOf, withTakes, written, type TakeCode } from './takes.client.ts';

/** gone은 그 구간이 없다는, linked는 이어진 구간(part)이라 버전을 둘 수 없다는, few는 합칠 구간이 둘보다 적다는 뜻이다 */
export type MergeRefusal = { refused: 'gone' | 'linked' | 'few'; segment: string };
/** in-use는 쓰고 있는 버전, undrawable은 지금 그릴 수 없는 버전, repeated는 그 id의 구간이 이미 있다는 뜻이다 */
export type SplitRefusal = { refused: 'gone' | 'in-use' | 'undrawable' | 'repeated'; segment: string };

/** 합친 슬라이드는 남은 장을 가리킨다. 그 장이 이미 있으면 원래 자리를 지킨다. */
export function mergedRuns(deck: DeckJson, into: string, ids: readonly string[]): DeckJson {
	if (!deck.runs) return deck;
	const merged = new Set(ids);
	const runs = deck.runs.map(run => {
		let included = run.segments.includes(into);
		const segments = run.segments.flatMap(id => {
			if (id === into || !merged.has(id)) return [id];
			if (included) return [];
			included = true;
			return [into];
		});
		return { ...run, segments };
	});
	return { ...deck, runs };
}

type Row = { home: string; take: TakeJson };

/** 허브가 붙인 이름으로 보는 꼴. 「버전 2026」이나 「버전 01」은 사람이 지은 것이라 다시 매기지 않는다 */
const GIVEN = /^버전 [1-9]\d?$/;

/** 버전 id를 한 구간 안에서 겹치지 않게 한다. 남는 구간의 버전은 갈라진 실험과 합칠 때 id로 찾으므로 그대로 둔다 */
function apart(rows: readonly Row[], into: string): Row[] {
	const taken = new Set(rows.flatMap(({ home, take }) => home === into ? [take.id] : []));
	return rows.map(({ home, take }) => {
		if (home === into) return { home, take };
		let id = take.id;
		for (let count = 1; taken.has(id); count++) id = `${home}-${take.id}` + (count > 1 ? `-${count}` : '');
		taken.add(id);
		return { home, take: { ...take, id } };
	});
}

/**
 * 짝은 서로 다른 구간의 버전끼리 맺는다. 합친 구간에 같은 짝이 둘이면 남는 구간의 것 하나만 두고, 합친 구간 밖에 상대가 없는 짝은 푼다
 */
function repaired(rows: readonly Row[], into: string, others: readonly SegmentJson[]): Row[] {
	const outside = new Set(others.flatMap(({ takes = [] }) => takes.flatMap(({ pair }) => pair ?? [])));
	const holders = new Map<string, Row>();
	for (const row of [...rows].sort((a, b) => Number(b.home === into) - Number(a.home === into))) {
		const { pair } = row.take;
		if (pair !== undefined && outside.has(pair) && !holders.has(pair)) holders.set(pair, row);
	}
	return rows.map((row) => {
		const { pair } = row.take;
		return pair === undefined || holders.get(pair) === row ? row : { ...row, take: written({ ...row.take, pair: undefined }) };
	});
}

/**
 * ids의 구간을 into 구간의 버전으로 합친다. into의 자리와 쓰는 모습은 그대로이고, 나머지 구간은 쓰던 모습과 갖고 있던 버전이 모두 덱 차례의
 * 버전이 된 뒤 목록에서 빠진다. 붙여 준 이름(버전 N)만 화면의 차례로 다시 매기고 사람이 지은 이름은 둔다. made는 버전이 없던 구간의 모습이
 * 버전이 된 날이고, commitOf는 그 구간의 장면 코드가 있는 커밋이다. 하나라도 합칠 수 없으면 아무것도 바꾸지 않고 까닭을 준다
 */
export function mergeSegments(
	segments: readonly SegmentJson[], into: string, ids: readonly string[], made: string, commitOf: (segment: SegmentJson) => string | null
): SegmentJson[] | MergeRefusal {
	const wanted = new Set([into, ...ids]);
	const lost = [...wanted].find((id) => !segments.some((row) => row.id === id));
	if (lost !== undefined) return { refused: 'gone', segment: lost };
	if (wanted.size < 2) return { refused: 'few', segment: into };
	const chosen = segments.filter(({ id }) => wanted.has(id));
	const linked = chosen.find(({ part }) => part !== undefined);
	if (linked) return { refused: 'linked', segment: linked.id };
	const others = segments.filter(({ id }) => !wanted.has(id));
	const rows = chosen.flatMap((segment) => takesOf(segment, made).map((take): Row => ({
		home: segment.id, take: take.use && segment.id !== into ? kept(labelOf(take), lookOf(segment), commitOf(segment)) : take
	})));
	const takes = repaired(apart(rows, into), into, others)
		.map(({ take }, at): TakeJson => GIVEN.test(take.name) ? { ...take, name: `버전 ${at + 1}` } : take);
	return segments.flatMap((segment) => segment.id === into ? [withTakes(segment, takes)] : wanted.has(segment.id) ? [] : [segment]);
}

/**
 * 쓰지 않는 버전 하나를 바로 뒤의 새 구간으로 꺼낸다. 합치기를 거꾸로 하는 일이라 이름표와 짝은 버리고 버전의 id는 지킨다.
 * 원래 구간에 하나만 남으면 버전이 없는 구간으로 돌아간다
 */
export function splitTake(
	segments: readonly SegmentJson[], id: string, take: string, newId: string, sceneOf: TakeCode['sceneOf']
): SegmentJson[] | SplitRefusal {
	const at = segments.findIndex((row) => row.id === id);
	const home = segments[at];
	const wanted = home?.takes?.find((row) => row.id === take);
	if (!home?.takes || !wanted) return { refused: 'gone', segment: id };
	if (wanted.use) return { refused: 'in-use', segment: id };
	if (segments.some((row) => row.id === newId)) return { refused: 'repeated', segment: newId };
	const scene = sceneOf(wanted.at === undefined ? { scene: wanted.scene } : { scene: wanted.scene, at: wanted.at });
	if (scene === null) return { refused: 'undrawable', segment: id };
	const alone = written({ id: newId, section: home.section, skip: home.skip, ...lookOf(wanted), scene, take: take === newId ? undefined : take });
	return [...segments.slice(0, at), withTakes(home, home.takes.filter((row) => row !== wanted)), alone, ...segments.slice(at + 1)];
}

/** 꺼낼 구간의 id. 합치기 앞의 구간을 가리키던 주소와 요청이 다시 맞도록, 그 id의 구간이 없으면 버전의 id를 쓴다 */
export const splitId = (segments: readonly SegmentJson[], take: string, freshId: () => string): string =>
	segments.some((row) => row.id === take) ? freshId() : take;
