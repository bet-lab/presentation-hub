import type { Catalog } from './browser.client.ts';

export type UsageTarget = { item: string } | { set: string };

/** 묶음은 구성원들의 합집합이 아니라 그 묶음에서 지은 테마만 센다. */
export function usageFor({ links, items }: Pick<Catalog, 'links' | 'items'>, target: UsageTarget) {
	if (!links) return null;
	const paths = new Map<string, { direct: boolean; via: Set<string> }>();
	const decks = new Set<string>();
	if ('set' in target) {
		for (const theme of links.themes) {
			if (theme.set === target.set) paths.set(theme.id, { direct: false, via: new Set() });
		}
	} else {
		for (const entry of links.usage) {
			if (entry.item !== target.item) continue;
			for (const id of entry.decks) decks.add(id);
			for (const { id, direct, via } of entry.themes) {
				const path = paths.get(id) ?? { direct: false, via: new Set<string>() };
				path.direct ||= direct;
				for (const item of via) path.via.add(item);
				paths.set(id, path);
			}
		}
	}

	const titles = new Map(items.map(({ id, title }) => [id, title]));
	const themes = new Map(links.themes.map((theme) => [theme.id, theme]));
	const rows = new Map<string, { id: string; name: string; status: string; routes: string[]; took: string[]; decks: string[] }>();
	for (const [id, { direct, via }] of paths) {
		const theme = themes.get(id);
		if (!theme) return null;
		const status = { candidate: '후보', adopted: '채택', retired: '사용 안 함' }[theme.status];
		// 바로 쓴 테마에는 덧붙일 말이 없다. 거쳐서만 쓴 테마에 그 길을 적는다.
		const routes = direct ? [] : [...via].map((item) => (titles.get(item) ?? item) + ' 경유');
		// 여러 조각에서 가져온 것도 한 줄씩 적는다. 다른 항목을 거친 것은 그 항목에서 본다.
		const took = theme.sources.flatMap((source) => 'item' in target && source.item === target.item ? [source.took] : []);
		rows.set(id, { id, name: theme.name, status, routes, took, decks: [] });
	}
	const counted = new Set<string>();
	for (const { id, theme } of links.decks) {
		const row = rows.get(theme);
		if (!row || counted.has(id) || ('item' in target && !decks.has(id))) continue;
		row.decks.push(id);
		counted.add(id);
	}
	return { rows: [...rows.values()], deckCount: counted.size, issues: links.themeIssues };
}
