/** 덱 설정은 비교의 답에 값이 없다. 달라진 덱만 두 판의 원문을 읽어 앞뒤를 적는다. */
import { deckValues, type ChangedValue, type EditorNames } from './changed-values.wire.ts';
import { readDeck, readThemes } from './changes.wire.ts';
import { deckVersion, workspacePath } from './deck-version.client.ts';

/** 원문을 읽지 못했으면 바뀐 설정의 이름만 준다. */
export async function loadDeckSettings({ base, workspace, deck, settings, names, request = fetch, signal }: {
	base: string; workspace: string; deck: string; settings: readonly string[]; names: EditorNames;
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
	const saved = async (from: string | null) => {
		const version = await deckVersion({ base, workspace: from, deck, request, signal }).catch(() => null);
		return version && read(workspacePath('', from) + '/decks/' + deck + '/history/' + version);
	};
	const [now, next, listed] = await Promise.all([
		saved(null), saved(workspace), settings.includes('theme') ? read(workspacePath('', workspace) + '/themes') : null
	]);
	const [before, after] = [readDeck(now), readDeck(next)];
	if (!before || !after) return settings.map((key) => ({ label: names.setting(key), before: null, after: null }));
	const themes = readThemes(listed);
	return deckValues(before, after, settings, names, (id) => themes.find((theme) => theme.id === id)?.name ?? id);
}
