/** 경계. 덱 목록(/decks.json)에서 화면에 보일 이름만 읽는다. */
import * as v from 'valibot';

const list = v.object({ decks: v.array(v.object({ id: v.pipe(v.string(), v.nonEmpty()), title: v.string() })) });

/** 덱 id 를 보일 이름에 잇는다. 이름은 제목이고, 비었으면 id, 다른 덱과 겹치면 id 를 함께 적는다. 덱 목록이 아니면 null 이다. */
export function readDeckTitles(raw: unknown): ReadonlyMap<string, string> | null {
	const parsed = v.safeParse(list, raw);
	if (!parsed.success) return null;
	const seen = new Map<string, number>();
	for (const { title } of parsed.output.decks) seen.set(title.trim(), (seen.get(title.trim()) ?? 0) + 1);
	return new Map(parsed.output.decks.map(({ id, title }) => {
		const name = title.trim();
		return [id, !name ? id : (seen.get(name) ?? 0) > 1 ? `${name} (${id})` : name];
	}));
}
