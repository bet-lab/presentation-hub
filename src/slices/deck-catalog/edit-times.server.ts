/** 덱을 마지막으로 고친 때와 지금 이름을 쓰기 시작한 커밋을 목록에 싣는다. 덱마다 Git을 부르지 않고, 바뀐 덱이 있을 때만 이력을 한 번 읽는다. */
import { createHash } from 'node:crypto';
import { lstat, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { gitText } from '../../platform/git.server.ts';
import type { DeckListJson } from './list.wire.ts';

/** 커밋 하나(by)가 덱 파일에 한 일. before와 after는 Git이 파일 내용에 붙인 이름이다. former는 이 커밋에서 이름을 바꾼 덱의 앞 이름과 내용이다. */
type Edit = { by: string; at: number; before: string; after: string; former?: { id: string; name: string } };
/** touched는 파일이 바뀐 때, at은 그 내용을 담은 커밋의 때, since는 이 이름의 덱이 생긴 커밋이다. */
type Known = { tag: string; touched: number; at: number; since?: string };
/** 덱마다 고친 때(1970년부터의 ms)와 이 이름의 덱이 생긴 커밋. 한 번도 커밋하지 않은 덱에는 since가 없다. */
export type DeckTimes = { edited: ReadonlyMap<string, number>; since: ReadonlyMap<string, string> };

/** 체크아웃마다 커밋에서 때를 찾은 덱이다. 파일이 그대로면 Git을 다시 부르지 않는다. 커밋 전의 덱은 넣지 않는다. */
const known = new Map<string, ReadonlyMap<string, Known>>();

const tagOf = (bytes: Buffer) => '"' + createHash('sha256').update(bytes).digest('hex') + '"';

/** Git이 이 내용에 붙이는 이름. 저장소가 SHA-256을 쓰면 이름이 64자다. */
const gitName = (bytes: Buffer, length: number) =>
	createHash(length === 64 ? 'sha256' : 'sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/** 덱마다 새 커밋이 앞이다. 두 갈래를 합치며 내용이 달라진 커밋도 든다. */
async function readHistory(root: string, head = 'HEAD'): Promise<Map<string, Edit[]>> {
	const history = new Map<string, Edit[]>();
	const log = await gitText(root, ['log', '--format=%at %H', '--raw', '-c', '--no-abbrev', '-M', head, '--', 'decks']);
	let [at, by] = [0, ''];
	for (const line of log.split('\n')) {
		const commit = /^(\d+) ([0-9a-f]+)$/.exec(line);
		if (commit) [at, by] = [Number(commit[1]) * 1000, commit[2] ?? ''];
		const change = /^:+(?:\d{6} )+([0-9a-f ]+) [A-Z]+\d*\t(?:decks\/([a-z0-9-]+)\/deck\.json\t)?decks\/([a-z0-9-]+)\/deck\.json$/.exec(line);
		if (!change) continue;
		const [, names = '', from, id = ''] = change;
		const [before, after] = [names.slice(0, names.indexOf(' ')), names.slice(names.lastIndexOf(' ') + 1)];
		const add = (deck: string, edit: Edit) => history.set(deck, [...history.get(deck) ?? [], edit]);
		if (from === undefined) add(id, { by, at, before, after });
		else {
			const none = '0'.repeat(after.length);
			add(from, { by, at, before, after: none });
			add(id, { by, at, before: none, after, former: { id: from, name: before } });
		}
	}
	return history;
}

/** 이 이름의 덱이 생긴 커밋이다. 이름을 바꾼 덱의 id를 다른 덱이 이어 쓰면 달라진다. 지금 없는 덱이면 undefined다. */
const bornBy = (edits: readonly Edit[]) =>
	/^0+$/.test(edits[0]?.after ?? '') ? undefined : edits.find((edit) => /^0+$/.test(edit.before))?.by;
/**
 * 목록에서 since로 본 덱이 이 판에서도 그 덱인지. 그 뒤로 이 이름의 덱이 생기거나 없어진 적이 없으면 맞다. 갈래를 합쳐 그런 커밋이 섞였으면
 * 목록과 같은 셈으로 다시 본다.
 */
export async function bornIn(root: string, { id, since, head }: { id: string; since: string; head: string }): Promise<boolean> {
	// 이전 커밋으로 돌아갔으면 since가 이 판의 이력에 없고, 그 뒤의 커밋도 비어 보인다.
	const changed = await gitText(root, ['merge-base', '--is-ancestor', since, head]).then(() => gitText(root, [
		'log', '-1', '--full-history', '--no-renames', '--diff-filter=AD', '--format=%H', since + '..' + head, '--', 'decks/' + id + '/deck.json'
	])).catch(() => 'unknown');
	return !changed.trim() || bornBy((await readHistory(root, head)).get(id) ?? []) === since;
}

/** 이 내용을 담은 커밋. 지운 덱을 그대로 되돌린 커밋은 고친 것이 아니라서, 지우기 전의 것을 찾는다. */
function committed(edits: readonly Edit[], name: string): Edit | undefined {
	let found: Edit | undefined;
	for (const [i, edit] of edits.entries()) {
		if (edit.after !== name) continue;
		found = edit;
		const older = edits[i + 1];
		if (!older || older.before !== name || !/^0+$/.test(older.after)) break;
	}
	return found;
}

/** 덱의 이름 말고는 같은 내용이다. 읽을 수 없으면 다른 것으로 본다. */
async function renamedOnly(root: string, before: string, after: string): Promise<boolean> {
	try {
		const [old, now] = await Promise.all([before, after].map(async (name): Promise<unknown> => JSON.parse(await gitText(root, ['cat-file', 'blob', name]))));
		return isDeepStrictEqual({ ...Object(old), id: null }, { ...Object(now), id: null });
	} catch {
		return false;
	}
}

/** 지금 내용을 담은 커밋의 때. 이름만 바꾼 커밋도 고친 것이 아니라서, 앞 이름으로 고친 때를 찾는다. */
async function committedAt(root: string, history: ReadonlyMap<string, readonly Edit[]>, id: string, bytes: Buffer): Promise<number | undefined> {
	const edits = history.get(id) ?? [];
	const seen = new Set<Edit>();
	let edit = committed(edits, gitName(bytes, edits[0]?.after.length ?? 40));
	while (edit?.former && !seen.has(edit) && await renamedOnly(root, edit.former.name, edit.after)) {
		seen.add(edit);
		const { former, at }: Edit = edit;
		// 이름을 바꾼 뒤에 앞 이름으로 새로 만든 덱은 보지 않는다.
		edit = former && committed((history.get(former.id) ?? []).filter((one) => one.at <= at), former.name) || edit;
	}
	return edit?.at;
}

/**
 * 읽은 덱마다 고친 때와 이 이름의 덱이 생긴 커밋. 커밋하지 않은 덱과 Git 밖의 덱은 파일이 바뀐 때이고, 그것도 모르면 싣지 않는다.
 * checkout 은 이력을 읽을 체크아웃이다. 충돌을 푸는 동안에는 덱을 Git 밖에 꺼낸 사본에서 읽으므로 따로 받는다.
 */
export async function editTimes(root: string, decks: readonly { id: string; tag?: string }[], checkout = root): Promise<DeckTimes> {
	const fileOf = (id: string) => join(root, 'decks', id, 'deck.json');
	const before = known.get(checkout);
	const after = new Map<string, Known>();
	const times = new Map<string, number>();
	const since = new Map<string, string>();
	const pending: { id: string; tag: string; touched: number }[] = [];
	await Promise.all(decks.map(async ({ id, tag }) => {
		const file = await stat(fileOf(id)).catch(() => null);
		// 그사이 지워진 덱이다. 목록을 다시 받으면 빠진다.
		if (!file || tag === undefined) return;
		const same = before?.get(id);
		times.set(id, Math.round(file.mtimeMs));
		// 다른 내용으로 바뀌었다가 돌아온 덱은 태그가 같아도 파일이 바뀐 때가 다르다.
		if (same?.tag !== tag || same.touched !== file.mtimeMs) pending.push({ id, tag, touched: file.mtimeMs });
		else {
			after.set(id, same);
			times.set(id, same.at);
			if (same.since !== undefined) since.set(id, same.since);
		}
	}));
	if (pending.length > 0) {
		// 하위 폴더를 내용으로 쓰는 사본과 커밋이 없는 저장소는 파일의 때로 답한다.
		const history = await lstat(join(checkout, '.git')).then(() => readHistory(checkout)).catch(() => undefined);
		await Promise.all(pending.map(async ({ id, tag, touched }) => {
			const edits = history?.get(id);
			// 고치고 아직 커밋하지 않았어도 어느 덱인지는 안다.
			const born = edits && bornBy(edits);
			if (born !== undefined) since.set(id, born);
			const bytes = edits && await readFile(fileOf(id)).catch(() => undefined);
			// 목록을 읽은 뒤 다시 저장됐으면 그 내용의 때를 지금 목록에 붙이지 않는다.
			const at = history && edits && bytes && tagOf(bytes) === tag ? await committedAt(checkout, history, id, bytes) : undefined;
			if (at === undefined) return;
			after.set(id, { tag, touched, at, ...(born !== undefined && { since: born }) });
			times.set(id, at);
		}));
	}
	known.set(checkout, after);
	return { edited: times, since };
}

/** 덱 목록에 고친 때를 더한다. 모르는 덱에는 싣지 않는다 */
export async function withEditTimes(root: string, list: DeckListJson, checkout = root): Promise<DeckListJson> {
	const { edited: times } = await editTimes(root, list.decks, checkout);
	return {
		...list,
		decks: list.decks.map((deck) => {
			const edited = times.get(deck.id);
			return edited === undefined ? deck : { ...deck, edited };
		})
	};
}
