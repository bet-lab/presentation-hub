/** 편집기·장면·테마에서 실제로 그린 그림에 물체를 묻는다. 짝은 stage/object.wire.ts다. */
import * as v from 'valibot';

const positive = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const finite = v.pipe(v.number(), v.finite());
const codeLine = v.object({ file: v.string(), line: positive });
const found = v.object({
	name: v.pipe(v.string(), v.nonEmpty()), id: v.nullable(v.string()), data: v.record(v.string(), v.string()), from: v.nullable(v.string()),
	code: v.nullable(v.object({ ...codeLine.entries, nth: v.nullable(positive), of: v.nullable(positive), by: v.array(codeLine) })),
	rect: v.object({ x: finite, y: finite, w: finite, h: finite })
});
const result = { serial: positive, object: v.nullable(found), candidates: v.exactOptional(v.array(found)) };
const reply = v.variant('type', [
	v.object({
		type: v.literal('object-found'), generation: v.string(), document: v.string(), segment: v.string(), seq: positive, ...result
	}),
	v.object({
		type: v.literal('picture-found'), scene: v.pipe(v.string(), v.nonEmpty()),
		progress: v.pipe(finite, v.minValue(0), v.maxValue(1)),
		stop: v.exactOptional(v.pipe(v.number(), v.safeInteger(), v.minValue(0))), ...result
	})
]);

/** 이름 없는 물체에도 글·도형 같은 종류가 있다. */
export type FoundObjectJson = v.InferOutput<typeof found>;
/** 편집기가 그린 덱의 한 장을 구분하는 값이다. */
export type PreviewPicture = { generation: string; document: string; segment: string; seq: number };
/** 장면은 진행도로, 테마의 캡처는 0부터 센 정지 자리로 구분한다. */
export type ScenePicture = { scene: string; progress: number } | { stop: number; scene?: string; progress?: number };

/** 그림과 물음을 가르는 값만 싣는다. 배치와 나머지 편집 정보는 보내지 않는다. */
export function objectQuery({ generation, document, segment, seq }: PreviewPicture, serial: number, { x, y }: { x: number; y: number }) {
	return { type: 'object-find', generation, document, segment, seq, serial, x, y };
}

/** 좌표와 그림의 논리 크기가 무대와 일치해야 한다. */
export function pictureQuery(picture: ScenePicture, serial: number, { x, y }: { x: number; y: number }, { w, h }: { w: number; h: number }) {
	const { scene, progress } = picture;
	return {
		type: 'picture-find', serial, x, y, w, h,
		...('stop' in picture && { stop: picture.stop }),
		...(scene !== undefined && { scene }), ...(progress !== undefined && { progress })
	};
}

/** 잘못된 답과 다른 메시지는 이 물음에 대한 답으로 세지 않는다. */
export function readObjectReply(data: unknown) {
	const read = v.safeParse(reply, data);
	return read.success ? read.output : null;
}
