import { Direct, Via, type Theme, type Usage } from './theme.model.ts';
import type { DeckId, ItemId, ThemeId } from './theme.values.ts';

/** 항목, 테마, 출처 항목을 차례로 키로 쓴다. 조각이나 직접·간접 경로가 겹쳐도 테마 수는 늘지 않는다. */
export function usage(
	themes: readonly Theme[], items: readonly { id: ItemId; from?: ItemId }[], decks: readonly { id: DeckId; theme: ThemeId }[]
): Usage[] {
	const references = new Map(items.map((item) => [item.id.text, item]));
	type Use = { id: ThemeId; paths: Map<string, Direct | Via> };
	const index = new Map<string, Map<string, Use>>();
	function add(item: ItemId, id: ThemeId, path: Direct | Via) {
		const uses = index.get(item.text) ?? new Map<string, Use>();
		const use = uses.get(id.text) ?? { id, paths: new Map<string, Direct | Via>() };
		use.paths.set(path instanceof Direct ? item.text : path.item.text, path);
		uses.set(id.text, use);
		index.set(item.text, uses);
	}

	for (const theme of themes) {
		for (const source of theme.origin.sources) {
			const item = references.get(source.text);
			if (!item) continue;
			add(item.id, theme.id, new Direct());
			if (item.id.derived() && item.from && !item.from.derived() && references.has(item.from.text)) {
				add(item.from, theme.id, new Via(item.id));
			}
		}
	}
	const byTheme = new Map<string, DeckId[]>();
	for (const deck of decks) {
		const linked = byTheme.get(deck.theme.text) ?? [];
		linked.push(deck.id);
		byTheme.set(deck.theme.text, linked);
	}
	const result: Usage[] = [];
	for (const { id } of references.values()) {
		const uses = index.get(id.text);
		if (!uses) continue;
		const linked = new Map<string, DeckId>();
		const matches: Usage['themes'] = [];
		for (const { id: theme, paths } of uses.values()) {
			matches.push({ id: theme, paths: [...paths.values()] });
			for (const deck of byTheme.get(theme.text) ?? []) linked.set(deck.text, deck);
		}
		result.push({ item: id, themes: matches, decks: [...linked.values()] });
	}
	return result;
}
