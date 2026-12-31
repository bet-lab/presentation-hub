// 테마 화면이 크게 본 그림의 여백과 글자를 묻고 무대가 답한다. 자리와 길이는 모두 덱 캔버스의 왼쪽 위에서 잰 논리 px 다.
import * as v from 'valibot';

type BoxJson = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

const positive = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const index = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const coordinate = v.pipe(v.number(), v.finite());
const query = v.strictObject({
	type: v.literal('picture-inspect'), serial: positive, stop: index, w: positive, h: positive,
	/** 누른 점, 앞 답의 목록에서의 차례, 또는 고른 것 없음 */
	pick: v.nullable(v.union([v.strictObject({ x: coordinate, y: coordinate }), v.strictObject({ at: index })]))
});
export type InspectQueryJson = v.InferOutput<typeof query>;

/**
 * 값이 어디서 왔는지. theme 과 deck 의 tokens 는 그 값을 실제로 움직인 테마의 이름이고, exact 가 아니면 그 이름으로 셈한 값이다.
 * scene 은 장면의 코드가 적은 값, element 는 덱에서 그 요소에만 적은 값, browser 는 아무도 정하지 않은 값이다
 */
export type ValueSourceJson =
	| { readonly kind: 'theme' | 'deck'; readonly tokens: readonly string[]; readonly exact: boolean }
	| { readonly kind: 'element' | 'scene' | 'browser' | 'unknown' };
export type TracedJson<T> = { readonly value: T; readonly source: ValueSourceJson };

/** 그려진 길이와, 견줄 테마의 이름과 길이. 길이로 읽지 못한 테마 값은 null 이다 */
export type GuideJson = { readonly drawn: number; readonly token: string; readonly theme: number | null };

export type GuidesJson = {
	/** 보이는 글과 그림까지의 거리. 화면을 다 덮는 그림은 바탕으로 보고 뺀다. 보이는 것이 없으면 null 이다 */
	readonly margins: { readonly top: GuideJson; readonly right: GuideJson; readonly bottom: GuideJson; readonly left: GuideJson } | null;
	/** 제목 글의 줄마다의 기준선(y) */
	readonly title: { readonly box: BoxJson; readonly baselines: readonly number[] } | null;
	/** 두 단이 넘는 격자 가운데 가장 바깥 것 */
	readonly columns: { readonly box: BoxJson; readonly tracks: readonly { readonly x: number; readonly w: number }[]; readonly gap: GuideJson } | null;
};

export type InspectElementJson = { readonly name: string; readonly text: string; readonly box: BoxJson };

export type InspectLettersJson = {
	/** 화면에 그려진 크기. 도형 안의 글처럼 줄이거나 키워 그린 글이면 요소에 적힌 크기와 다르다 */
	readonly size: TracedJson<number>;
	readonly written: number;
	readonly weight: TracedJson<number>;
	/** 줄 높이와 자간. 브라우저에 맡긴 값(normal)이면 null 이다 */
	readonly leading: TracedJson<number | null>;
	readonly tracking: TracedJson<number | null>;
	/** CSS 의 후보 차례다. 어느 글꼴로 그렸는지는 문서 안에서 알 수 없다. own 이면 이 테마가 싣는 글꼴이고 이름에서 테마의 id 를 뺐다 */
	readonly families: TracedJson<readonly { readonly name: string; readonly own: boolean }[]>;
};

export type InspectedElementJson = InspectElementJson & {
	readonly at: number;
	readonly place: ValueSourceJson;
	readonly width: ValueSourceJson;
	/** 글이 없거나 그림이면 null 이다 */
	readonly letters: InspectLettersJson | null;
};

export type InspectionJson = {
	readonly guides: GuidesJson;
	readonly elements: readonly InspectElementJson[];
	/** 물은 자리에 잴 수 있는 것이 없으면 그 까닭이다. page-frame 은 무대가 그리는 쪽 번호와 출처 줄이다 */
	readonly picked: InspectedElementJson | { readonly missed: 'empty' | 'page-frame' } | null;
};
export type InspectReplyJson = { readonly type: 'picture-inspected'; readonly serial: number; readonly stop: number } & InspectionJson;

export function readInspectQuery(data: unknown): InspectQueryJson | null {
	if (!data || typeof data !== 'object' || !('type' in data) || data.type !== 'picture-inspect') return null;
	const read = v.safeParse(query, data);
	return read.success ? read.output : null;
}

export const inspectReply = ({ serial, stop }: InspectQueryJson, inspection: InspectionJson): InspectReplyJson =>
	({ type: 'picture-inspected', serial, stop, ...inspection });
