// 덱 목록(/decks.json)에서 구간을 받을 덱을 고르는 데 쓰는 것만 읽는다. 읽지 못한 덱은 목록의 다른 칸에 오므로 들지 않는다.
import * as v from 'valibot';

const choices = v.object({
	decks: v.array(v.object({
		id: v.string(), title: v.string(), theme: v.string(),
		canvas: v.object({ w: v.literal(1280), h: v.picklist([720, 800]) }),
		segmentCount: v.pipe(v.number(), v.safeInteger(), v.minValue(0))
	}))
});

/** 받을 수 있는 덱 하나 */
export type DeckChoice = v.InferOutput<typeof choices>['decks'][number];

export function readChoices(value: unknown): DeckChoice[] | null {
	const parsed = v.safeParse(choices, value);
	return parsed.success ? parsed.output.decks.map((deck) => ({ ...deck, title: deck.title.trim() || deck.id })) : null;
}
