import { Direct, Via, type Theme, type Usage } from './theme.model.ts';
import type { DeckId, ItemId, ThemeId } from './theme.values.ts';

/** 같은 항목이 여러 조각으로 나오거나 직접·간접으로 모두 쓰여도 길만 늘고 테마 수는 늘지 않는다. */
export function usage(
	themes: readonly Theme[], items: readonly { id: ItemId; from?: ItemId }[], decks: readonly { id: DeckId; theme: ThemeId }[]
): Usage[] {
	const references = new Map(items.map((item) => [item.id.text, item]));
	const index = new Map<string, Map<string, { id: ThemeId; paths: (Direct | Via)[] }>>();
	function add(item: ItemId, id: ThemeId, path: Direct | Via) {
		const uses = index.get(item.text) ?? new Map<string, { id: ThemeId; paths: (Direct | Via)[] }>();
		const entry = uses.get(id.text) ?? { id, paths: [] };
		if (!entry.paths.some((p) => p instanceof Direct ? path instanceof Direct : path instanceof Via && p.item.text === path.item.text)) {
			entry.paths.push(path);
		}
		uses.set(id.text, entry);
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
	const result: Usage[] = [];
	for (const { id } of references.values()) {
		const uses = index.get(id.text);
		if (!uses) continue;
		const linked = new Map<string, DeckId>();
		for (const deck of decks) {
			if (uses.has(deck.theme.text)) linked.set(deck.id.text, deck.id);
		}
		result.push({ item: id, themes: [...uses.values()], decks: [...linked.values()] });
	}
	return result;
}
