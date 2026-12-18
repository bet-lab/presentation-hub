// 경계. 명령 팔레트가 받은 덱 목록(/decks.json)을 읽는다. 이 슬라이스가 아는 것은 덱의 id 와 제목뿐이다.
// 목록의 정본 꼴은 deck-catalog 의 DeckListJson 이다. 나머지 칸(캔버스, 테마, 경고, 읽지 못한 덱)은 읽지 않고 버린다.
import * as v from 'valibot';

/** 팔레트의 덱 한 줄 */
export type PaletteDeckJson = { id: string; title: string };

const DeckList = v.object({ decks: v.array(v.object({ id: v.string(), title: v.string() })) });

/** 팔레트가 보이는 덱의 이름. 제목에 공백 아닌 글자가 있으면 제목이고, 없으면 덱 id 다(덱 검사는 빈 제목을 거절하지만, 받은 목록에 빈 제목이 실려 와도 이름이 비지 않게 한다) */
export function paletteDeckName(deck: PaletteDeckJson): string {
	return deck.title.trim() === '' ? deck.id : deck.title;
}

/** 받은 덱 목록에서 덱의 id 와 제목을 읽는다. 꼴이 틀리면 null 이다 */
export function readPaletteDecks(raw: unknown): PaletteDeckJson[] | null {
	const parsed = v.safeParse(DeckList, raw);
	return parsed.success ? parsed.output.decks.map(({ id, title }) => ({ id, title })) : null;
}
