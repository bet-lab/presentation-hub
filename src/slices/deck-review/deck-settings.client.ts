/** 덱 설정은 비교의 답에 값이 없다. 달라진 덱만 두 판의 원문을 읽어 앞뒤를 적는다. */
import { deckValues, type ChangedValue, type EditorNames } from './changed-values.wire.ts';
import { readDeck, readThemes } from './changes.wire.ts';
import { workspacePath } from './deck-pictures.client.ts';

/** 원문을 읽지 못했으면 바뀐 설정의 이름만 준다. */
export async function loadDeckSettings({ base, workspace, deck, live, head, settings, names, request = fetch, signal }: {
	base: string; workspace: string; deck: string; live: string; head: string; settings: readonly string[]; names: EditorNames;
	request?: typeof fetch; signal: AbortSignal;
}): Promise<ChangedValue[]> {
	const read = async (path: string): Promise<unknown> => {
		try {
			const response = await request(base + '/api' + path, { signal });
			return response.ok ? await response.json() : null;
		} catch {
			return null;
		}
	};
	const trial = workspacePath('', workspace);
	const [now, next, listed] = await Promise.all([
		read('/decks/' + deck + '/history/' + live), read(trial + '/decks/' + deck + '/history/' + head),
		settings.includes('theme') ? read(trial + '/themes') : null
	]);
	const [before, after] = [readDeck(now), readDeck(next)];
	if (!before || !after) return settings.map((key) => ({ label: names.setting(key), before: null, after: null }));
	const themes = readThemes(listed);
	return deckValues(before, after, settings, names, (id) => themes.find((theme) => theme.id === id)?.name ?? id);
}
