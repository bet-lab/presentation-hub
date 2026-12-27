/**
 * 덱 폴더의 이름을 바꾼 커밋을 찾아 이름의 앞뒤를 잇는다. 커밋 제목이 아니라 Git의 이름 변경 판정을 본다. 작업 사본에서 폴더를 옮기고 저장한
 * 것도 같은 덱으로 이어진다.
 */
import { gitText } from '../../platform/git.server.ts';

/** 한 커밋이 덱 폴더의 이름을 바꿨다. */
type DeckRename = { from: string; to: string; commit: string; parent: string };
/**
 * 이 덱이 쓰던 이름이다. start는 이 이름을 쓰기 시작한 커밋이고, 처음부터 이 이름이었으면 null이다. from은 앞 이름이고, 이름을 바꿔 떠난 다른 덱의
 * 이름으로 새로 만든 덱이면 null이다.
 */
export type DeckName = { id: string; start: { commit: string; parent: string; from: string | null } | null };
type Place = { root: string; head: string };

export const deckFile = (id: string) => 'decks/' + id + '/deck.json';
export const deckIdOf = (path: string) => /^decks\/([^/]+)\/deck\.json$/.exec(path)?.[1];

/** 두 판 사이에서 이름이 바뀐 덱이다. 이름을 바꾸면서 내용도 고쳤을 수 있다. 반 넘게 같으면 Git이 같은 파일로 본다. */
export async function renamesBetween(git: (args: string[]) => Promise<string>, from: string, to: string) {
	const rows = (await git([
		'diff-tree', '-r', '-M', '--diff-filter=R', '--name-status', '-z', from, to, '--', 'decks'
	])).split('\0');
	const found: { from: string; to: string }[] = [];
	for (let i = 0; i + 2 < rows.length; i += 3) {
		const [old, next] = [deckIdOf(rows[i + 1]), deckIdOf(rows[i + 2])];
		if (old !== undefined && next !== undefined) found.push({ from: old, to: next });
	}
	return found;
}

/** 덱 파일이 생기거나(to) 사라진(from) 커밋을 walk의 차례대로 주고, 이름을 바꾼 것인지 함께 알린다. 합치기는 어느 한쪽의 커밋이 이미 바꾼 것이라 보지 않는다. */
async function* deckEnds(root: string, id: string, side: 'from' | 'to', walk: readonly string[]) {
	const rows = await gitText(root, [
		'log', '--no-merges', '--no-renames', '--diff-filter=' + (side === 'to' ? 'A' : 'D'), '--format=%H %P', ...walk, '--', deckFile(id)
	]);
	for (const row of rows.split('\n')) {
		const [commit, parent] = row.split(' ');
		if (!commit || !parent) continue;
		const rename = (await renamesBetween((args) => gitText(root, args), parent, commit)).find((rename) => rename[side] === id);
		yield { commit, parent, rename };
	}
}

/** 이름을 바꿔 이 이름을 버린 첫 커밋이다. */
async function firstRename(root: string, id: string, walk: readonly string[]): Promise<DeckRename | null> {
	for await (const { rename, ...at } of deckEnds(root, id, 'from', walk)) if (rename) return { ...rename, ...at };
	return null;
}

/** 이 이름의 덱이 마지막에 사라진 까닭이 이름을 바꾼 것이면 그 커밋이다. 지운 덱이면 null이다. */
const leftBy = (root: string, id: string, head: string) => firstRename(root, id, ['--max-count=1', head]);
/** 이 이름을 버리고 다른 이름을 쓴 덱이 있었는지 본다. */
export const everRenamed = async ({ root, head }: Place, id: string) => await firstRename(root, id, [head]) !== null;

/** from까지의 이력에서 이 덱이 이 이름을 쓰기 시작한 커밋이다. 지웠다가 되돌린 덱은 처음 만든 때부터 한 덱이다. */
async function startOf(root: string, id: string, from: string): Promise<DeckName['start']> {
	for await (const { commit, parent, rename } of deckEnds(root, id, 'to', [from])) {
		if (rename || await leftBy(root, id, parent)) return { commit, parent, from: rename?.from ?? null };
	}
	return null;
}

/** 지금 이름부터 옛 이름까지 차례로 준다. */
export async function deckNames({ root, head }: Place, id: string): Promise<DeckName[]> {
	const names: DeckName[] = [];
	let next: { id: string; from: string } | null = { id, from: head };
	while (next) {
		const start: DeckName['start'] = await startOf(root, next.id, next.from);
		names.push({ id: next.id, start });
		next = start?.from ? { id: start.from, from: start.parent } : null;
	}
	return names;
}

/**
 * 이 커밋에서 이 덱이 쓰던 이름이다. 이 덱을 아직 만들지 않았으면 null이다. 이름을 바꾼 커밋의 뒤에 나온 것만 새 이름을 쓴다. 다른 줄기는 합칠
 * 때까지 옛 이름을 쓴다.
 */
export async function nameAt(root: string, names: readonly DeckName[], commit: string): Promise<string | null> {
	for (const { id, start } of names) {
		if (!start || await gitText(root, ['merge-base', '--is-ancestor', start.commit, commit]).then(() => true, () => false)) return id;
	}
	return null;
}

/** nameAt을 이력의 모든 커밋에 한 번에 묻는다. names에서의 차례를 주고, 없으면 -1이다. */
export async function namesAt({ root, head }: Place, names: readonly DeckName[]): Promise<(commit: string) => number> {
	const since = await Promise.all(names.map(async ({ start }) => start &&
		new Set([start.commit, ...(await gitText(root, ['rev-list', '--ancestry-path', start.commit + '..' + head])).split('\n')])));
	return (commit) => since.findIndex((made) => !made || made.has(commit));
}

/**
 * 이제 없는 이름의 덱이 지금 쓰는 이름이다. 바꾼 적이 없거나 그 뒤에 지웠으면 null이다. 옛 이름으로 다른 덱을 만들 수 있으므로, 이름을 바꾼
 * 커밋의 뒤에 나온 커밋만 따라간다.
 */
export async function renamedDeck({ root, head }: Place, id: string): Promise<string | null> {
	let renamed = await leftBy(root, id, head);
	let name = id;
	while (renamed) {
		name = renamed.to;
		renamed = await firstRename(root, name, ['--reverse', '--ancestry-path', renamed.commit + '..' + head]);
	}
	return name !== id && await gitText(root, ['ls-tree', '--name-only', head, '--', deckFile(name)]) ? name : null;
}

const TEXT = /"[^"\\]*(?:\\.[^"\\]*)*"(\s*:)?/y;

/** 맨 바깥 id의 값이 든 자리다. JSON으로 읽히는 글만 받는다. */
function idPlace(text: string): [start: number, end: number] | null {
	let depth = 0;
	let found = false;
	for (let at = 0; at < text.length; at++) {
		const char = text[at];
		if (char === '"') {
			TEXT.lastIndex = at;
			const [word = '', colon = ''] = TEXT.exec(text) ?? [];
			if (!word) return null;
			if (found) return [at, at + word.length];
			found = depth === 1 && colon !== '' && JSON.parse(word.slice(0, -colon.length)) === 'id';
			at += word.length - 1;
		} else if (char === '{' || char === '[') depth++;
		else if (char === '}' || char === ']') depth--;
	}
	return null;
}

/** 덱 파일의 바이트에서 이름만 바꾼다. UTF-8이 아닌 파일도 나머지는 그대로다. */
export const bytesWithDeckId = (bytes: Buffer, id: string) => Buffer.from(withDeckId(bytes.toString('latin1'), id), 'latin1');

/**
 * 덱의 글에서 맨 바깥 id의 값만 바꾼다. 들여쓰기와 칸의 차례를 그대로 두어야 Git이 이름만 바꾼 파일로 알아본다. 이미 이 이름이거나 덱의 꼴이
 * 아니면 받은 그대로다.
 */
export function withDeckId(text: string, id: string): string {
	try {
		const deck: unknown = JSON.parse(text);
		if (!deck || typeof deck !== 'object' || Array.isArray(deck) || !('id' in deck) || typeof deck.id !== 'string' || deck.id === id) return text;
		const place = idPlace(text);
		return place ? text.slice(0, place[0]) + JSON.stringify(id) + text.slice(place[1]) : text;
	} catch {
		return text;
	}
}
