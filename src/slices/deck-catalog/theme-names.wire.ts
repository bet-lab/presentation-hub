// 경계. 덱의 테마를 부를 이름을 테마 목록(/api/themes)에서 읽는다.
import * as v from 'valibot';

/** 상태는 새 덱에서 고를 수 있는지에만 쓴다. 모르는 상태도 이름은 보인다 */
const listing = v.object({ themes: v.array(v.object({ id: v.string(), name: v.string(), status: v.string() })) });

export type ListedTheme = { id: string; name: string; status: string };

/** 새 덱에서 고를 테마. 후보는 뒤에 두고, 은퇴한 테마는 빼되 지금 고른 것은 남긴다. */
export function themeOptions(themes: readonly ListedTheme[], chosen: string): { id: string; name: string }[] {
	const usable = (['adopted', 'candidate'] as const).flatMap((status) => themes.filter((theme) => theme.status === status)
		.map(({ id, name }) => ({ id, name: status === 'candidate' ? name + ' · 후보' : name })));
	return usable.some(({ id }) => id === chosen) ? usable : [{ id: chosen, name: themes.find(({ id }) => id === chosen)?.name ?? chosen }, ...usable];
}

/** 꼴이 틀리면 null 이다. 이름이 비면 id 로 부르고, 이름이 겹치는 테마에는 id 를 함께 적는다 */
export function readThemes(raw: unknown): ListedTheme[] | null {
	const read = v.safeParse(listing, raw);
	if (!read.success) return null;
	const themes = read.output.themes.map(({ id, name, status }) => ({ id, name: name.trim() || id, status }));
	return themes.map(({ id, name, status }) => ({
		id, status, name: themes.some((other) => other.id !== id && other.name === name) ? `${name} (${id})` : name
	}));
}

/** 허브가 갖고 모든 세대에 실리는 기본 테마 */
export const DEFAULT_THEME = 'default';

/** 새 덱에 먼저 골라 둘 테마. 가장 최근에 고친 덱의 것이고, 그 테마가 은퇴했거나 없어졌으면 기본 테마다. */
export function startingTheme(recent: string | undefined, themes: readonly ListedTheme[]): string {
	const listed = themes.find(({ id }) => id === recent);
	return recent === undefined || listed?.status === 'retired' || (!listed && themes.length > 0) ? DEFAULT_THEME : recent;
}
