// 경계. 지운 덱의 목록(/api/removed-decks)을 읽는다. 짓는 쪽은 content-landing 이고, 서버의 답을 그대로 읽는지는
// tests/integration/removed-decks.test.ts 가 맞춰 본다.
import * as v from 'valibot';

export type RemovedDeck = {
	id: string;
	title: string;
	/** 지운 때(1970년부터의 ms) */
	at: number;
	/** 지운 사람. 누구인지 남지 않았으면 null 이다 */
	by: string | null;
	/** 되돌리기에 보낼 커밋. 화면에서 되돌릴 수 없는 삭제면 null 이다 */
	commit: string | null;
};

/** 새로 지운 것부터다. since 가 있으면 그때 이후의 삭제만 실었다 */
export type RemovedDecksJson = { decks: RemovedDeck[]; since: number | null };

const Time = v.pipe(v.number(), v.safeInteger());
const Shape = v.object({
	decks: v.array(v.object({
		id: v.string(), title: v.string(), at: Time, by: v.nullable(v.string()),
		commit: v.nullable(v.pipe(v.string(), v.regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)))
	})),
	since: v.nullable(Time)
});

/** 받은 목록을 읽는다. 꼴이 틀리면 null 이다. 모르는 칸은 버린다 */
export function readRemovedDecks(value: unknown): RemovedDecksJson | null {
	const parsed = v.safeParse(Shape, value);
	return parsed.success ? parsed.output : null;
}
