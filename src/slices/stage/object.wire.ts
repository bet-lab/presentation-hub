// 편집기가 「이 점에 무엇이 있는가」를 묻고 무대가 답한다. 지금 그린 그림을 가리키는 물음에만 답하고, 장면의 내용은 바꾸지 않는다.
import * as v from 'valibot';

/** 고칠 코드의 자리. file 은 내용 리포 안의 경로이고, hub/ 로 시작하면 허브 장면의 파일이다 */
export type CodePlace = { readonly file: string; readonly line: number };

/** 고른 물체. 둘레는 덱 캔버스의 왼쪽 위 기준 논리 px 다. 다른 비율로 만든 장면에서는 장면의 px 과 다르다 */
export type FoundObject = {
	/** 장면이 붙인 이름. 붙이지 않았으면 글·그림·사각형 같은 종류다 */
	readonly name: string;
	readonly id: string | null;
	readonly data: Readonly<Record<string, string>>;
	/** 이 물체의 값이 덱 파일에 있는 자리. 구간의 props 에서 시작하는 JSON 포인터다 */
	readonly from: string | null;
	/** 그린 코드. 한 줄이 여럿을 그렸으면 of 개 가운데 nth 번째다. by 는 그 줄을 부른 다른 자리를 안쪽부터 적은 것이다 */
	readonly code: (CodePlace & { readonly nth: number | null; readonly of: number | null; readonly by: readonly CodePlace[] }) | null;
	readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
	/** 장면이 이름을 붙였는가 */
	readonly named: boolean;
};

const positive = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const coordinate = v.pipe(v.number(), v.finite());
const query = v.strictObject({
	type: v.literal('object-find'),
	generation: v.pipe(v.string(), v.regex(/^[a-f0-9]{16}$/)),
	document: v.pipe(v.string(), v.regex(/^[a-f0-9]{32}$/)),
	segment: v.pipe(v.string(), v.nonEmpty()), seq: positive, serial: positive,
	/** 덱 캔버스의 왼쪽 위 기준 논리 px */
	x: coordinate, y: coordinate
});
export type ObjectQueryJson = v.InferOutput<typeof query>;
export type ObjectReplyJson = Omit<ObjectQueryJson, 'type' | 'x' | 'y'> & { type: 'object-found'; object: FoundObject | null };

export function readObjectQuery(data: unknown): ObjectQueryJson | null {
	if (!data || typeof data !== 'object' || !('type' in data) || data.type !== 'object-find') return null;
	const read = v.safeParse(query, data);
	return read.success ? read.output : null;
}

export function objectReply({ generation, document, segment, seq, serial }: ObjectQueryJson, object: FoundObject | null): ObjectReplyJson {
	return { type: 'object-found', generation, document, segment, seq, serial, object };
}
