/**
 * 구운 데이터에서 발표자 노트를 뺀다. 노트는 구간과 비트의 notes, 발표자 보기가 읽는 정지 자리의 notes·beatNotes 에만 있다. 장면이 화면에
 * 그리는 칸(props)은 이름이 notes 여도 그대로 둔다.
 */
import * as v from 'valibot';

const beat = v.looseObject({});
const look = v.looseObject({ beats: v.optional(v.array(beat)) });
const segment = v.looseObject({ beats: v.array(beat), takes: v.optional(v.array(look)) });
const stop = v.looseObject({ segment: v.number(), beat: v.number(), notes: v.nullable(v.string()), beatNotes: v.nullable(v.string()) });
const baked = v.looseObject({
	deck: v.looseObject({ segments: v.array(segment) }), presenter: v.looseObject({ stops: v.array(stop) })
});
type Look = v.InferInput<typeof look>;

const silent = (row: object) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'notes'));
const silentLook = (row: Look) => ({ ...silent(row), ...(row.beats && { beats: row.beats.map(silent) }) });

/** 캡처 문서에는 대본을 찍을 때도 노트를 싣지 않는다. */
export function silentSegments(value: unknown) {
	return v.parse(v.array(segment), value).map(row => ({ ...silentLook(row), ...(row.takes && { takes: row.takes.map(silentLook) }) }));
}

/** 구운 데이터의 꼴이 아니면 null 이다. 노트가 남았을지 모르는 데이터를 돌려주지 않는다 */
export function withoutNotes(data: unknown): object | null {
	if (!v.is(baked, data)) return null;
	const { deck, presenter } = data;
	return {
		...data,
		deck: {
			...deck, segments: silentSegments(deck.segments)
		},
		presenter: { ...presenter, stops: presenter.stops.map((row) => ({ ...row, notes: null, beatNotes: null })) }
	};
}
