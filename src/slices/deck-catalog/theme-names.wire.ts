// 경계. 덱의 테마를 부를 이름을 테마 목록(/api/themes)에서 읽는다.
import * as v from 'valibot';

/** 상태는 새 덱에서 고를 수 있는지에만 쓴다. 모르는 상태도 이름은 보인다 */
const listing = v.object({ themes: v.array(v.object({ id: v.string(), name: v.string(), status: v.string() })) });

export type ListedTheme = { id: string; name: string; status: string };

/** 꼴이 틀리면 null 이다. 이름이 비면 id 로 부르고, 이름이 겹치는 테마에는 id 를 함께 적는다 */
export function readThemes(raw: unknown): ListedTheme[] | null {
	const read = v.safeParse(listing, raw);
	if (!read.success) return null;
	const themes = read.output.themes.map(({ id, name, status }) => ({ id, name: name.trim() || id, status }));
	return themes.map(({ id, name, status }) => ({
		id, status, name: themes.some((other) => other.id !== id && other.name === name) ? `${name} (${id})` : name
	}));
}
