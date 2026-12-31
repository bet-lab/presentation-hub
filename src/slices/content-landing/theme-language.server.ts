/** 테마를 새로 적용할 때만 덱의 언어와 견준다. 이미 맞지 않는 테마를 쓰는 덱의 다른 편집과, 두 기기의 변경을 합치는 동기화는 막지 않는다. */
import { gitText } from '../../platform/git.server.ts';
import { deckSaves, textsOf } from './deck-history.server.ts';
import { changesOf, deckTexts } from './experiment-compare.server.ts';
import type { ThemeRefusal } from './ports.ts';

const deckFile = /^decks\/([^/]+)\/deck\.json$/;

type Chosen = { theme: string; from?: string; language?: 'ko' | 'en' | 'mixed' };

/** 형식 검사를 마친 덱에서 규칙이 쓰는 칸만 꺼낸다. 읽지 못한 원문은 다른 검사가 거절한다. */
function chosen(text: string | null | undefined): Chosen | null {
	if (!text) return null;
	try {
		const deck: unknown = JSON.parse(text);
		if (!deck || typeof deck !== 'object' || !('theme' in deck) || typeof deck.theme !== 'string') return null;
		const language = 'language' in deck ? deck.language : undefined;
		return {
			theme: deck.theme, ...('derivedFrom' in deck && typeof deck.derivedFrom === 'string' && { from: deck.derivedFrom }),
			...((language === 'ko' || language === 'en' || language === 'mixed') && { language })
		};
	} catch {
		return null;
	}
}

/** 그 커밋의 테마 정보. 글꼴과 스타일은 읽지 않는다. */
async function themeTexts(root: string, commit: string) {
	const list = (await gitText(root, ['ls-tree', '-r', '-z', '--full-tree', commit, '--', 'themes'])).split('\0');
	const files = list.flatMap((line) => {
		const [, mode, oid, path] = /^(\d+) blob ([0-9a-f]+)\t(themes\/[^/]+\/theme\.json)$/.exec(line) ?? [];
		return path ? [{ path, mode, oid }] : [];
	});
	const textOf = await deckTexts(root, files);
	return files.flatMap((file) => {
		const text = textOf(file);
		return text === null ? [] : [{ path: file.path, text }];
	});
}

/** 이 덱이 그 테마로 저장된 적이 있는지 이력에서 본다. 이름을 바꾸기 전의 판도 든다. */
async function wore(root: string, head: string, { id, theme }: { id: string; theme: string }): Promise<boolean> {
	const saves = await deckSaves({ root, head }, id);
	const texts = await textsOf(root, [...new Set(saves.flatMap(({ after }) => after ?? []))]);
	return [...texts.values()].some(({ text }) => chosen(text)?.theme === theme);
}

/**
 * 덱 하나를 저장할 때. 앞 원문의 테마 그대로면 묻지 않는다. returning은 앞 모습으로 돌아간다고 적은 저장이다. 그 말은 화면이 적은 것이라
 * 그대로 믿지 않고, 이 덱이 정말 쓰던 테마일 때만 받는다.
 */
export async function saveRefusal(
	refusal: ThemeRefusal, root: string, commit: string, { id, before, after, returning }: { id: string; before?: string; after: string; returning: boolean }
): Promise<string> {
	const next = chosen(after);
	if (!next?.language || chosen(before)?.theme === next.theme) return '';
	const reason = refusal(await themeTexts(root, commit), next);
	return reason && returning && await wore(root, commit, { id, theme: next.theme }) ? '' : reason;
}

/** 실험을 합칠 때. 라이브의 그 덱이나, 새 덱이면 복제한 원본과 테마가 다른 덱만 본다. */
export async function landingRefusals(
	refusal: ThemeRefusal, root: string, { live, merged }: { live: string; merged: string }
): Promise<string[]> {
	const changes = [...await changesOf(root, live, merged)].flatMap(([path, change]) => {
		const id = deckFile.exec(path)?.[1];
		return id && change.after ? [{ id, ...change }] : [];
	});
	if (!changes.length) return [];
	const textOf = await deckTexts(root, changes.flatMap(({ before, after }) => [before, after]));
	const applied = [];
	for (const { id, before, after } of changes) {
		const next = chosen(textOf(after));
		if (!next?.language) continue;
		const previous = before ? chosen(textOf(before)) : next.from ? chosen(await savedDeck(root, live, next.from)) : null;
		if (previous?.theme !== next.theme) applied.push({ id, ...next });
	}
	if (!applied.length) return [];
	const themes = await themeTexts(root, merged);
	return applied.flatMap((deck) => {
		const reason = refusal(themes, deck);
		return reason ? [`덱 ${deck.id} · ${reason}`] : [];
	});
}

async function savedDeck(root: string, commit: string, id: string) {
	const [entry] = (await gitText(root, ['ls-tree', '-z', '--full-tree', commit, '--', `decks/${id}/deck.json`])).split('\0');
	const [, mode, oid] = /^(\d+) blob ([0-9a-f]+)\t/.exec(entry) ?? [];
	if (!oid) return null;
	const file = { mode, oid };
	return (await deckTexts(root, [file]))(file);
}
