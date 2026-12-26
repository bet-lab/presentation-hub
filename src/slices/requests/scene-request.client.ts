/** 장면 요청은 덱 아래에 저장한다. 덱 목록(/decks.json)에서 그 장면을 쓰는 덱을 먼저 고르게 한다. */
import * as v from 'valibot';

const list = v.object({
	decks: v.array(v.object({ id: v.pipe(v.string(), v.nonEmpty()), title: v.string(), scenes: v.array(v.string()) }))
});

type DeckOption = { id: string; name: string };
/** first는 처음에 고를 덱이다. 화면에서 이미 고른 덱(wanted)이 앞서고, 그다음은 장면을 쓰는 덱이다. 장면을 쓰는 덱이 없고 덱이 여럿이면 비워 두고 사람이 고른다. */
export type DeckOptions = { using: DeckOption[]; others: DeckOption[]; first: string };

/** 제목이 비었으면 id로, 다른 덱과 겹치면 id를 함께 적는다. 꼴이 틀리면 null이다. */
export function readDeckOptions(raw: unknown, scene: string, wanted?: string): DeckOptions | null {
	const parsed = v.safeParse(list, raw);
	if (!parsed.success) return null;
	const { decks } = parsed.output;
	const option = ({ id, title }: { id: string; title: string }): DeckOption => {
		const name = title.trim();
		const twice = decks.filter((other) => other.title.trim() === name).length > 1;
		return { id, name: !name ? id : twice ? `${name} (${id})` : name };
	};
	const using = decks.filter(({ scenes }) => scenes.includes(scene)).map(option);
	const others = decks.filter(({ scenes }) => !scenes.includes(scene)).map(option);
	const chosen = decks.find(({ id }) => id === wanted)?.id;
	return { using, others, first: chosen ?? using[0]?.id ?? (others.length === 1 ? others[0].id : '') };
}
