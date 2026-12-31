/** 쓰는 버전에서 고친 내용을 그림이 다른 버전에도 적는다. 버전을 바꿔도 고친 글이 이어지게 한다. */
import { canonical } from './edit.values.ts';
import type { JsonObject, JsonValue, SegmentJson, TakeJson } from './format.wire.ts';
import { pathOf, type Path } from './overlay.values.ts';
import { lookOf, written, type TakeCode } from './takes.client.ts';
import { isJsonObject } from './props.values.ts';

/** 고친 내용이 따라갈 버전의 id와, 지금 세대에서 그 버전을 그릴 장면 이름 */
export type Followers = Readonly<Record<string, string>>;

/**
 * 쓰는 버전과 그림이 다른 버전. 그림이 같은 버전은 글을 달리해 보려고 남긴 것이라 뺀다. 지금 그릴 수 없는 버전은 칸을 확인할 수 없어 뺀다.
 */
export function followersOf(segment: SegmentJson, sceneOf: TakeCode['sceneOf']): Followers {
	return Object.fromEntries((segment.takes ?? []).flatMap((take) => {
		const scene = take.use ? null : sceneOf(take);
		return scene === null || scene === segment.scene ? [] : [[take.id, scene]];
	}));
}

const same = (a: JsonValue, b: JsonValue) => canonical(a) === canonical(b);

/**
 * 고치기 전과 같은 값을 갖고 있던 칸만 고친 값으로 바꾼다. 없는 칸을 만들지 않고, 그 버전만의 글은 둔다.
 * shifted는 항목을 끼우거나 빼거나 옮긴 목록의 자리다. 그 목록에서는 같은 번호가 같은 항목이 아니어서, 고치기 전과 똑같지 않으면 통째로 둔다
 */
export function carried(theirs: JsonValue, before: JsonValue, after: JsonValue, shifted?: Path): JsonValue {
	if (same(before, after)) return theirs;
	if (same(theirs, before)) return after;
	if (shifted && !shifted.length) return theirs;
	if (Array.isArray(theirs) && Array.isArray(before) && Array.isArray(after)) {
		return theirs.length === before.length && before.length === after.length
			? theirs.map((value, at) => carried(value, before[at], after[at], inside(shifted, at))) : theirs;
	}
	if (isJsonObject(theirs) && isJsonObject(before) && isJsonObject(after)) return carriedProps(theirs, before, after, shifted);
	return theirs;
}

const inside = (path: Path | undefined, step: string | number) => (path?.[0] === String(step) ? path.slice(1) : undefined);

function carriedProps(theirs: JsonObject, before: JsonObject, after: JsonObject, shifted?: Path): JsonObject {
	return Object.fromEntries(Object.entries(theirs).map(([key, value]) =>
		[key, Object.hasOwn(before, key) && Object.hasOwn(after, key) ? carried(value, before[key], after[key], inside(shifted, key)) : value]));
}

/** carried가 그 버전의 목록에도 같은 변경을 하는지. 같은 글이 되풀이되는 목록은 옮긴 앞뒤의 글이 같을 수 있어, 바뀐 결과로는 알 수 없다 */
function shifts(theirs: JsonValue, before: JsonValue, path: Path): boolean {
	if (same(theirs, before)) return true;
	const [step, ...rest] = path;
	if (step === undefined) return false;
	if (Array.isArray(theirs) && Array.isArray(before)) {
		const at = Number(step);
		return theirs.length === before.length && at < before.length && shifts(theirs[at], before[at], rest);
	}
	return isJsonObject(theirs) && isJsonObject(before) && Object.hasOwn(theirs, step) && Object.hasOwn(before, step) &&
		shifts(theirs[step], before[step], rest);
}

/** 버전 하나를 구간처럼 고친다. list는 그 버전의 목록에서도 항목이 옮겨 갔을 때만 준다. 그 장면이 받지 않는 값이면 null이다 */
type Rewrite<List> = (segment: SegmentJson, props: JsonObject, list: List | undefined) => SegmentJson | null;

/** 고친 구간의 버전들에 같은 내용을 적는다. 적을 수 없는 버전은 그대로 둔다 */
export function followed<List extends { at: string }>(
	segment: SegmentJson, { before, followers, list }: { before: JsonObject; followers: Followers; list?: List }, rewrite: Rewrite<List>
): SegmentJson {
	if (!segment.takes) return segment;
	const shifted = (list && pathOf(list.at)) ?? undefined;
	return {
		...segment,
		takes: segment.takes.map((take): TakeJson => {
			if (take.use || !Object.hasOwn(followers, take.id)) return take;
			const props = carriedProps(take.props, before, segment.props, shifted);
			const moved = shifted && shifts(take.props, before, shifted);
			if (!moved && same(props, take.props)) return take;
			const next = rewrite({ id: segment.id, ...lookOf(take), scene: followers[take.id] }, props, moved ? list : undefined);
			if (!next) return take;
			// 덧씌운 값과 강조, 링크의 자리도 그 버전의 항목을 따라 옮겨졌다.
			const { props: made, adjust, links, marks } = next;
			return written({ ...take, props: made, adjust, links, marks });
		})
	};
}
