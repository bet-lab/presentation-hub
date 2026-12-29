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
/** 누른 점은 후보를, 끌기는 그림 확인만 청한다. 생략하면 기존처럼 물체 하나를 묻는다. */
const choice = v.exactOptional(v.picklist(['area', 'point', 'touch']));
const query = v.strictObject({
	type: v.literal('object-find'),
	generation: v.pipe(v.string(), v.regex(/^[a-f0-9]{16}$/)),
	document: v.pipe(v.string(), v.regex(/^[a-f0-9]{32}$/)),
	segment: v.pipe(v.string(), v.nonEmpty()), seq: positive, serial: positive,
	/** 덱 캔버스의 왼쪽 위 기준 논리 px */
	x: coordinate, y: coordinate, choice
});
export type ObjectQueryJson = v.InferOutput<typeof query>;
export type ObjectReplyJson = Omit<ObjectQueryJson, 'type' | 'x' | 'y' | 'choice'> & {
	type: 'object-found'; object: FoundObject | null; candidates?: readonly FoundObject[];
};

export function readObjectQuery(data: unknown): ObjectQueryJson | null {
	if (!data || typeof data !== 'object' || !('type' in data) || data.type !== 'object-find') return null;
	const read = v.safeParse(query, data);
	return read.success ? read.output : null;
}

/** 후보가 여럿일 때만 맨 앞 물체를 포함한 목록을 덧붙인다. */
export function objectReply(
	{ generation, document, segment, seq, serial }: ObjectQueryJson, object: FoundObject | null, candidates: readonly FoundObject[] = []
): ObjectReplyJson {
	return { type: 'object-found', generation, document, segment, seq, serial, object, ...(candidates.length > 1 && { candidates }) };
}

/** 장면은 이름과 진행도를, 테마 캡처는 0부터 센 정지 자리를 보낸다. */
const picture = v.strictObject({
	type: v.literal('picture-find'), serial: positive, choice,
	scene: v.exactOptional(v.pipe(v.string(), v.nonEmpty())),
	progress: v.exactOptional(v.pipe(coordinate, v.minValue(0), v.maxValue(1))),
	stop: v.exactOptional(v.pipe(v.number(), v.safeInteger(), v.minValue(0))),
	x: coordinate, y: coordinate, w: positive, h: positive
});

/** 그림을 구분하지 못하거나 캔버스 밖을 가리키는 물음은 무시한다. */
export function readPictureQuery(data: unknown) {
	if (!data || typeof data !== 'object' || !('type' in data) || data.type !== 'picture-find') return null;
	const read = v.safeParse(picture, data);
	if (!read.success) return null;
	const { output: query } = read;
	if (query.stop === undefined && (query.scene === undefined || query.progress === undefined)) return null;
	if (query.x < 0 || query.x > query.w || query.y < 0 || query.y > query.h) return null;
	return query;
}

/** 답에는 요청에서 추측한 값 대신 실제로 그린 장면과 진행도를 적는다. */
export function pictureReply(
	serial: number, stop: number | null, scene: string, progress: number, object: FoundObject | null, candidates: readonly FoundObject[] = []
) {
	return { type: 'picture-found', serial, ...(stop !== null && { stop }), scene, progress, object, ...(candidates.length > 1 && { candidates }) };
}

/** 발표자 보기의 별도 카드가 같은 정지 자리와 진행도에서 그린 물체만 받는다. */
const line = v.strictObject({ file: v.string(), line: positive });
const found = v.strictObject({
	name: v.pipe(v.string(), v.nonEmpty()), id: v.nullable(v.string()), data: v.record(v.string(), v.string()),
	from: v.nullable(v.string()), named: v.boolean(),
	code: v.nullable(v.strictObject({ ...line.entries, nth: v.nullable(positive), of: v.nullable(positive), by: v.array(line) })),
	rect: v.strictObject({ x: coordinate, y: coordinate, w: coordinate, h: coordinate })
});
const answer = v.strictObject({
	type: v.literal('picture-found'), serial: positive, stop: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
	progress: coordinate, scene: v.pipe(v.string(), v.nonEmpty()), object: v.nullable(found), candidates: v.exactOptional(v.array(found))
});

export function readCardObjects(data: unknown, expected: { stop: number; progress: number; serial: number }): FoundObject[] | null {
	const read = v.safeParse(answer, data);
	if (!read.success) return null;
	const { stop, progress, serial, object, candidates } = read.output;
	if (serial !== expected.serial || stop !== expected.stop || progress !== expected.progress) return null;
	return candidates ?? (object ? [object] : []);
}
