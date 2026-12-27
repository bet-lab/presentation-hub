/**
 * 덱 폴더의 이름을 바꾼 커밋을 찾아 이름의 앞뒤를 잇는다. 커밋 제목이 아니라 Git의 이름 변경 판정을 본다. 작업 사본에서 폴더를 옮기고 저장한
 * 것도 같은 덱으로 이어진다.
 */
import { gitText } from '../../platform/git.server.ts';

/** 한 커밋이 덱 폴더의 이름을 바꿨다. before는 옛 이름으로 있던 덱 파일의 원문 이름이다. */
export type DeckRename = { from: string; to: string; commit: string; parent: string; before: string };
/** head까지의 이력에서 이 덱이 쓰던 이름이다. renamed는 이 이름을 얻은 커밋이고, 처음부터 이 이름이었으면 null이다. */
export type DeckName = { id: string; head: string; renamed: DeckRename | null };
type Place = { root: string; head: string };

export const deckFile = (id: string) => 'decks/' + id + '/deck.json';
const deckOf = (path: string) => /^decks\/([^/]+)\/deck\.json$/.exec(path)?.[1];

/** 두 판 사이에서 이름이 바뀐 덱이다. 이름을 바꾸면서 내용도 고쳤을 수 있다. 반 넘게 같으면 Git이 같은 파일로 본다. */
export async function renamesBetween(git: (args: string[]) => Promise<string>, from: string, to: string) {
	const rows = (await git([
		'diff-tree', '-r', '-M', '--diff-filter=R', '--raw', '--no-abbrev', '-z', from, to, '--', 'decks'
	])).split('\0');
	const found: { from: string; to: string; before: string }[] = [];
	for (let i = 0; i + 2 < rows.length; i += 3) {
		const [old, next] = [deckOf(rows[i + 1]), deckOf(rows[i + 2])];
		const [, , before] = rows[i].split(' ');
		if (old !== undefined && next !== undefined && before) found.push({ from: old, to: next, before });
	}
	return found;
}

/** 이 덱 파일이 생기거나(to) 사라진(from) 커밋 가운데 이름을 바꾼 가장 새것이다. 합치기는 어느 한쪽의 커밋이 이미 바꾼 것이라 보지 않는다. */
async function lastRename({ root, head }: Place, id: string, side: 'from' | 'to'): Promise<DeckRename | null> {
	const rows = await gitText(root, [
		'log', '--no-merges', '--no-renames', '--diff-filter=' + (side === 'to' ? 'A' : 'D'), '--format=%H %P', head, '--', deckFile(id)
	]);
	for (const row of rows.split('\n')) {
		const [commit, parent] = row.split(' ');
		if (!commit || !parent) continue;
		const found = (await renamesBetween((args) => gitText(root, args), parent, commit)).find((rename) => rename[side] === id);
		if (found) return { ...found, commit, parent };
	}
	return null;
}

/** 지금 이름부터 옛 이름까지 차례로 준다. 옛 이름의 이력은 이름을 바꾸기 바로 앞에서 끝난다. */
export async function deckNames({ root, head }: Place, id: string): Promise<DeckName[]> {
	const names: DeckName[] = [];
	let next: { id: string; head: string } | null = { id, head };
	while (next) {
		const renamed: DeckRename | null = await lastRename({ root, head: next.head }, next.id, 'to');
		names.push({ ...next, renamed });
		next = renamed && { id: renamed.from, head: renamed.parent };
	}
	return names;
}

/** 이제 없는 이름의 덱이 지금 쓰는 이름이다. 바꾼 적이 없거나 그 뒤에 지웠으면 null이다. */
export async function renamedDeck(place: Place, id: string): Promise<string | null> {
	const seen = new Set<string>();
	let name = id;
	while (!seen.has(name)) {
		seen.add(name);
		const renamed = await lastRename(place, name, 'from');
		if (!renamed) return null;
		name = renamed.to;
		if (await gitText(place.root, ['ls-tree', '--name-only', place.head, '--', deckFile(name)])) return name;
	}
	return null;
}

/** 옛 이름이 적힌 덱을 이 이름으로 읽게 한다. 이미 이 이름이거나 JSON 객체가 아니면 받은 그대로다. */
export function withDeckId(text: string, id: string): string {
	try {
		const deck: unknown = JSON.parse(text);
		if (!deck || typeof deck !== 'object' || Array.isArray(deck) || !('id' in deck) || deck.id === id) return text;
		return JSON.stringify({ ...deck, id }, null, 2) + '\n';
	} catch {
		return text;
	}
}
