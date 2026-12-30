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
	/** 지운 커밋 */
	commit: string;
	/** 화면에서 되돌릴 수 없는 까닭. 다른 변경을 합치면서 사라졌거나, 다른 변경과 한 번에 지웠거나, 덱 폴더에 파일이 남았거나, 이력의 일부만 있어 마지막 삭제인지 모른다 */
	why: 'merge' | 'mixed' | 'left' | 'unsure' | null;
};

/** 새로 지운 것부터다. since 가 있으면 그때 이후의 삭제만 실었다. shallow 면 저장소에 이력의 일부만 있다 */
export type RemovedDecksJson = { decks: RemovedDeck[]; since: number | null; shallow: boolean };

const Time = v.pipe(v.number(), v.safeInteger());
const Shape = v.object({
	decks: v.array(v.object({
		id: v.string(), title: v.string(), at: Time, by: v.nullable(v.string()),
		commit: v.pipe(v.string(), v.regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)), why: v.nullable(v.picklist(['merge', 'mixed', 'left', 'unsure']))
	})),
	since: v.nullable(Time), shallow: v.boolean()
});

/** 받은 목록을 읽는다. 꼴이 틀리면 null 이다. 모르는 칸은 버린다 */
export function readRemovedDecks(value: unknown): RemovedDecksJson | null {
	const parsed = v.safeParse(Shape, value);
	return parsed.success ? parsed.output : null;
}
