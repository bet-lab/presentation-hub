/** 목록, 개별 판, 정지 자리와 갱신 알림은 같은 작업 공간에서만 받는다. */
import * as v from 'valibot';
import { DeckId, ThemeId } from './theme.values.ts';

const deckId = v.pipe(v.string(), v.check((id) => !!DeckId.parse(id)));
const themeId = v.pipe(v.string(), v.check((id) => !!ThemeId.parse(id)));
const names = v.pipe(v.array(v.string()), v.check((words) => new Set(words).size === words.length));
const issue = v.object({ file: v.string(), path: v.string(), rule: v.string(), message: v.string() });

export const listing = v.object({
	writable: v.boolean(), held: v.optional(v.boolean(), false), themes: v.array(v.looseObject({ id: themeId })),
	folderTags: v.optional(v.array(v.object({ id: v.string(), tag: v.pipe(v.string(), v.regex(/^"[0-9a-f]{64}"$/)) }))),
	reasons: v.object({ v: v.literal(1), like: names, dislike: names }),
	issues: v.array(issue), decks: v.array(v.object({ id: deckId, theme: themeId, language: v.exactOptional(v.picklist(['ko', 'en', 'mixed'])) }))
});

const deckList = v.object({
	decks: v.array(v.object({
		id: deckId,
		title: v.string(),
		segmentCount: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(0)))
	}))
});
const slideStopCount = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const position = v.object({
	balance: v.exactOptional(v.array(v.pipe(v.number(), v.safeInteger(), v.minValue(0)))),
	title: v.exactOptional(v.string()),
	stops: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
	/** 슬라이드별 실제 장면 수(기본 장면 포함). 응답에 없거나 잘못된 총합이면 총 장면 번호로 후퇴한다. */
	slideStops: v.exactOptional(v.nullable(v.array(slideStopCount))),
	generation: v.pipe(v.string(), v.nonEmpty()), input: v.pipe(v.string(), v.nonEmpty()),
	canvas: v.object({ w: v.literal(1280), h: v.picklist([720, 800]) }),
	/** 덱 전체 글자 설정이 있어 빼고 그린 덱 */
	withoutType: v.exactOptional(v.literal(true))
});

export type Positions = v.InferOutput<typeof position>;
export type DeckSummary = v.InferOutput<typeof deckList>['decks'][number];
export const readPositions = (raw: unknown) => v.parse(position, raw);
export const readDecks = (raw: unknown) => v.parse(deckList, raw).decks;
export const readListing = (raw: unknown) => v.parse(listing, raw);

const themed = v.looseObject({ id: deckId, title: v.string(), theme: v.string(), language: v.optional(v.picklist(['ko', 'en', 'mixed'])), segments: v.array(v.unknown()) });
/** 적용 대상과 장수, 테마를 확인할 원문. 그 밖의 칸은 그대로 되돌려 보낸다. */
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

const themeUndo = v.pipe(v.strictObject({
	workspace: v.nullable(v.pipe(deckId, v.maxLength(64), v.check((name) => name !== 'main'))),
	deck: deckId, from: themeId, to: themeId
}), v.check(({ from, to }) => from !== to));
export type ThemeUndo = v.InferOutput<typeof themeUndo>;
export const readThemeUndo = (text: string) => v.parse(themeUndo, JSON.parse(text));

const themeView = v.strictObject({ workspace: themeUndo.pipe[0].entries.workspace, deck: deckId, search: v.pipe(v.string(), v.maxLength(1000)) });
export type ThemeView = v.InferOutput<typeof themeView>;
export const readThemeView = (text: string) => v.parse(themeView, JSON.parse(text));
