/** 두 덱을 함께 바꾸는 요청의 본문. 덱의 내용은 덱을 저장할 때와 같은 판독기가 검사한다. */
import * as v from 'valibot';

const deck = v.nonOptional(v.unknown());
const move = v.strictObject({
	to: v.strictObject({ id: v.string(), etag: v.pipe(v.string(), v.regex(/^"[0-9a-f]{64}"$/)) }),
	count: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
	undo: v.boolean(),
	/** 주소의 덱과 받는 덱이 새로 가질 내용이다. */
	from: deck, deck
});

export type DeckMoveJson = v.InferOutput<typeof move>;

export function readDeckMove(raw: unknown): DeckMoveJson | null {
	const parsed = v.safeParse(move, raw);
	return parsed.success ? parsed.output : null;
}
