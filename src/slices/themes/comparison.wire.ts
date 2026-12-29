/** 목록, 개별 판, 정지 자리와 갱신 알림은 같은 작업 공간에서만 받는다. */
import * as v from 'valibot';
import { DeckId, ThemeId } from './theme.values.ts';

const deckId = v.pipe(v.string(), v.check((id) => !!DeckId.parse(id)));
const themeId = v.pipe(v.string(), v.check((id) => !!ThemeId.parse(id)));
const names = v.pipe(v.array(v.string()), v.check((words) => new Set(words).size === words.length));
const issue = v.object({ file: v.string(), path: v.string(), rule: v.string(), message: v.string() });

export const listing = v.object({
	writable: v.boolean(), held: v.optional(v.boolean(), false), themes: v.array(v.looseObject({ id: themeId })),
	reasons: v.object({ v: v.literal(1), like: names, dislike: names }),
	issues: v.array(issue), decks: v.array(v.object({ id: deckId, theme: themeId }))
});

const deckList = v.object({
	decks: v.array(v.object({
		id: deckId,
		title: v.string(),
		segmentCount: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(0)))
	}))
});
const slideList = v.object({
	decks: v.array(v.object({
		id: v.string(),
		title: v.optional(v.string(), ''),
		slides: v.array(v.object({
			id: v.string(),
			title: v.optional(v.string(), ''),
			stops: v.pipe(v.number(), v.safeInteger(), v.minValue(0))
		}))
	}))
});
const position = v.object({
	stops: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
	generation: v.pipe(v.string(), v.nonEmpty()), input: v.pipe(v.string(), v.nonEmpty()),
	canvas: v.object({ w: v.literal(1280), h: v.picklist([720, 800]) }),
	/** 덱 전체 글자 설정이 있어 빼고 그린 덱 */
	withoutType: v.exactOptional(v.literal(true))
});

export type Positions = v.InferOutput<typeof position>;
export type DeckSummary = v.InferOutput<typeof deckList>['decks'][number];
export type DeckSlides = v.InferOutput<typeof slideList>['decks'][number];
export const readPositions = (raw: unknown) => v.parse(position, raw);
export const readDecks = (raw: unknown) => v.parse(deckList, raw).decks;
export const readListing = (raw: unknown) => v.parse(listing, raw);
export function readDeckSlides(raw: unknown): DeckSlides[] | null {
	const parsed = v.safeParse(slideList, raw);
	return parsed.success ? parsed.output.decks : null;
}

const themed = v.looseObject({ theme: v.string() });
/** 테마만 갈아 끼울 덱 원문. 나머지 칸은 읽지 않고 그대로 되돌려 보낸다. */
export function readDeckFile(text: string) {
	try {
		const deck = v.safeParse(themed, JSON.parse(text));
		return deck.success ? deck.output : null;
	} catch {
		return null;
	}
}

const refusal = v.object({ message: v.string(), issues: v.optional(v.array(v.object({ message: v.string() })), []) });
/** 서버가 저장을 거절한 이유. 다른 꼴의 답이면 null 이다. */
export function readRefusal(raw: unknown) {
	const answer = v.safeParse(refusal, raw);
	return answer.success ? [answer.output.message, ...answer.output.issues.map((issue) => issue.message)].join(' ') : null;
}

export function built(text: string) {
	try {
		const data = v.safeParse(v.object({ ok: v.literal(true), generation: v.string() }), JSON.parse(text));
		return data.success ? data.output.generation : null;
	} catch {
		return null;
	}
}
