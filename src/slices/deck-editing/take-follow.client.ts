/** 쓰는 버전에서 고친 내용을 그림이 다른 버전에도 적는다. 버전을 바꿔도 고친 글이 이어지게 한다. */
import { canonical } from './edit.values.ts';
import type { JsonObject, JsonValue, SegmentJson, TakeJson } from './format.wire.ts';
import { lookOf, type TakeCode } from './takes.client.ts';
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

/** 고치기 전과 같은 값을 갖고 있던 칸만 고친 값으로 바꾼다. 없는 칸을 만들지 않고, 그 버전만의 글은 둔다 */
export function carried(theirs: JsonValue, before: JsonValue, after: JsonValue): JsonValue {
	if (same(before, after)) return theirs;
	if (same(theirs, before)) return after;
	if (Array.isArray(theirs) && Array.isArray(before) && Array.isArray(after)) {
		return theirs.length === before.length && before.length === after.length
			? theirs.map((value, at) => carried(value, before[at], after[at])) : theirs;
	}
	if (isJsonObject(theirs) && isJsonObject(before) && isJsonObject(after)) return carriedProps(theirs, before, after);
	return theirs;
}

function carriedProps(theirs: JsonObject, before: JsonObject, after: JsonObject): JsonObject {
	return Object.fromEntries(Object.entries(theirs).map(([key, value]) =>
		[key, Object.hasOwn(before, key) && Object.hasOwn(after, key) ? carried(value, before[key], after[key]) : value]));
}

/** 버전 하나를 구간처럼 고친다. 그 장면이 받지 않는 값이면 null이다 */
type Rewrite = (segment: SegmentJson, props: JsonObject) => SegmentJson | null;

/** 고친 구간의 버전들에 같은 내용을 적는다. 적을 수 없는 버전은 그대로 둔다 */
export function followed(segment: SegmentJson, before: JsonObject, followers: Followers, rewrite: Rewrite): SegmentJson {
	if (!segment.takes) return segment;
	return {
		...segment,
		takes: segment.takes.map((take): TakeJson => {
			if (take.use || !Object.hasOwn(followers, take.id)) return take;
			const props = carriedProps(take.props, before, segment.props);
			if (same(props, take.props)) return take;
			const next = rewrite({ id: segment.id, ...lookOf(take), scene: followers[take.id] }, props);
			if (!next) return take;
			const written: TakeJson = { ...take, props: next.props };
			if (next.adjust) written.adjust = next.adjust;
			else delete written.adjust;
			return written;
		})
	};
}
