/**
 * 지운 덱을 커밋 이력에서 찾는다. 지울 때 따로 적어 두는 기록은 없다. 덱마다 Git을 부르지 않고 이력을 한 번에 읽어, 덱과 커밋이 많아도 목록이
 * 바로 열린다.
 */
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { editorOf } from '../../platform/editor.server.ts';
import { validDeckId } from './command-experiment.wire.ts';
import { readPlace, textsOf, type Place } from './deck-history.server.ts';
import { deckFile, deckIdOf, renamedDeck } from './deck-names.server.ts';
import { withFailureLog } from './failure-log.server.ts';
import { validWorkspace } from './library.wire.ts';
import { unavailable, type ResourceAccess } from './resource-access.server.ts';
import { refused, responseHeaders } from './write-request.server.ts';

/** 커밋 하나에서 사라진 덱이다. 합치기는 그 덱을 가진 부모마다 하나씩이다. before는 그 앞의 원문이고, to는 이름을 바꿨을 때의 새 이름이다. */
type Loss = { commit: string; parents: string[]; at: number; by: string | null; id: string; before: string; to?: string };
/** except의 이력에 든 커밋은 보지 않는다. commits는 거슬러 읽을 커밋의 수, rows는 보일 덱의 수다. 주지 않으면 끝까지 읽는다. */
type Reach = { except?: string; commits?: number; rows?: number };

/** commit은 삭제 되돌리기가 받는 커밋이다. 그 규칙에 맞지 않는 삭제는 null이다. by는 누가 지웠는지 남지 않았으면 null이다. */
export type RemovedDeckJson = { id: string; title: string; at: number; by: string | null; commit: string | null };
/** 새로 지운 것부터다. since는 그때 이후의 삭제만 실었다는 뜻이고, 이력을 끝까지 읽어 모두 실었으면 null이다. */
export type RemovedDecksJson = { decks: RemovedDeckJson[]; since: number | null };

/** 커밋 20,000개를 끝까지 읽는 데 1초 가까이 걸린다. 저장마다 커밋이 하나씩 생기므로 목록은 여기까지만 거슬러 읽는다. */
const COMMITS = 10_000;
const ROWS = 50;

const lines = (names: readonly string[]) => names.map((name) => name + '\n').join('');

/** 이 이름(<커밋>:<경로>)들이 가리키는 파일이나 폴더의 해시를 한 번에 읽는다. 저장소에 없는 이름은 빠진다. */
async function objects(root: string, names: readonly string[]): Promise<Map<string, string>> {
	if (!names.length) return new Map();
	const rows = (await gitText(root, ['cat-file', '--batch-check=%(objectname)'], { input: lines(names) })).split('\n');
	return new Map(names.flatMap((name, i) => rows[i].endsWith(' missing') ? [] : [[name, rows[i]] as const]));
}

/** 준 차례의 커밋에서 사라진 덱을 읽는다. */
async function lossesIn(root: string, commits: readonly string[]): Promise<Loss[]> {
	const output = await gitBytes(root, [
		'log', '--no-walk=unsorted', '--stdin', '--diff-merges=separate', '-M', '--diff-filter=DR', '--raw', '--no-abbrev', '-z',
		'--format=%H%x00%P%x00%ct%x00%an', '--', 'decks'
	], { input: lines(commits) });
	// 저자는 허브 밖에서 온 글이라 UTF-8이 아닐 수 있다. 이름을 바꾼 파일에는 새 경로가 하나 더 붙는다.
	const rows = new TextDecoder().decode(output)
		.matchAll(/([0-9a-f]{40,64})\0([0-9a-f ]*)\0(\d+)\0([^\0]*)\0((?:[\0\n]*:[^\0]+\0[^\0]+\0(?:decks\/[^\0]+\0)?)+)/g);
	return [...rows].flatMap(([, commit, parents, time, author, files]) =>
		[...files.matchAll(/:\d+ \d+ ([0-9a-f]+) [0-9a-f]+ [DR]\d*\0([^\0]+)\0(decks\/[^\0]+)?/g)].flatMap(([, before, path, next]) => {
			const id = deckIdOf(path);
			if (id === undefined || !validDeckId(id)) return [];
			return [{ commit, parents: parents.split(' '), at: Number(time) * 1000, by: editorOf(author), id, before, to: next && deckIdOf(next) }];
		}));
}

/** 덱의 폴더다. 노트와 요청처럼 덱 파일 밖에만 있는 편집도 폴더의 해시에는 드러난다. */
const folderIn = (commit: string, id: string) => commit + ':decks/' + id;
const fileIn = (commit: string, id: string) => commit + ':' + deckFile(id);
const ownOf = (losses: readonly Loss[]) => losses.find(({ parents }) => parents.length === 1);
/** 마지막으로 지운 커밋보다 새것인 합치기다. */
function mergesOf(losses: readonly Loss[]): readonly Loss[] {
	const own = ownOf(losses);
	return own ? losses.slice(0, losses.indexOf(own)) : losses;
}

type Sides = { id: string; kept: string; gone: string };
/** 폴더의 해시(<커밋>:<경로>)와, 합친 두 쪽이 갈라지기 전의 커밋이다. */
type Read = { trees: Map<string, string>; bases: Map<string, string[]> };
const pairOf = ({ kept, gone }: Sides) => gone + ' ' + kept;

/** 합치며 버린 쪽 가운데 앞서 지운 것과 폴더가 다른 것이다. 같으면 새로 버린 편집이 없다. */
function unlike(losses: readonly Loss[], trees: Map<string, string>, merges = mergesOf(losses)): Sides[] {
	const own = ownOf(losses);
	const deleted = own && trees.get(folderIn(own.parents[0], own.id));
	return merges.flatMap(({ id, parents }) => {
		const gone = parents.filter((parent) => !trees.has(fileIn(parent, id)));
		return parents.filter((kept) => !gone.includes(kept) && trees.get(folderIn(kept, id)) !== deleted)
			.flatMap((kept) => gone.map((one) => ({ id, kept, gone: one })));
	});
}

/** 합치기를 가릴 때 견줄 것을 모두 읽는다. 덱마다 묻지 않고, 같은 두 쪽은 한 번만 묻는다. */
async function readMerges(root: string, groups: readonly Loss[][]): Promise<Read> {
	const trees = await objects(root, groups.flatMap((losses) => {
		const own = ownOf(losses);
		const names = mergesOf(losses).flatMap(({ id, parents }) => parents.flatMap((parent) => [folderIn(parent, id), fileIn(parent, id)]));
		return own && names.length ? [folderIn(own.parents[0], own.id), ...names] : names;
	}));
	const sides = groups.flatMap((losses) => unlike(losses, trees));
	const bases = new Map(await Promise.all([...new Map(sides.map((one) => [pairOf(one), one]))].map(async ([pair, { gone, kept }]) => {
		// 갈라지기 전이 없으면 git이 1로 끝난다.
		const found = await gitText(root, ['merge-base', '--all', gone, kept]).catch(() => '');
		return [pair, found.split('\n').filter(Boolean)] as const;
	})));
	const before = await objects(root, sides.flatMap((one) => (bases.get(pairOf(one)) ?? []).map((base) => folderIn(base, one.id))));
	return { trees: new Map([...trees, ...before]), bases };
}

/**
 * 이 합치기가 덱을 없앤 것인지. 한쪽이 이미 지운 것을 받아들였을 뿐이면 그쪽의 커밋이 지운 것이다. 지운 쪽이 보지 못한 편집을 버렸으면 이
 * 합치기에서 사라진 것이다. 갈라진 뒤로 바뀌지 않은 폴더는 지운 쪽도 본 것이다.
 */
function lostByMerge(loss: Loss, losses: readonly Loss[], { trees, bases }: Read): boolean {
	return loss.parents.every((parent) => trees.has(fileIn(parent, loss.id))) || unlike(losses, trees, [loss]).some((one) =>
		!bases.get(pairOf(one))?.some((base) => trees.get(folderIn(base, one.id)) === trees.get(folderIn(one.kept, one.id))));
}

/** 한 덱의 사라짐을 새것부터 받아 마지막 삭제를 고른다. 이름을 바꾼 덱이면 null이다. */
async function lastRemoval(place: Place, losses: readonly Loss[], read: Read): Promise<Loss | null> {
	const own = ownOf(losses);
	if (own?.to !== undefined) return null;
	const merge = mergesOf(losses).find((loss) => lostByMerge(loss, losses, read));
	if (!merge) return own ?? null;
	return own || await renamedDeck(place, merge.id) === null ? merge : null;
}

/** 이력에 있었지만 지금은 없는 덱을 지운 때의 새것부터 준다. 덱마다 마지막 삭제 하나다. */
export async function removedDecks(place: Place, { except, commits: most, rows }: Reach = {}): Promise<{ removed: Loss[]; since: number | null }> {
	const { root, head } = place;
	const [walk, files] = await Promise.all([
		gitText(root, [
			'rev-list', '--date-order', '--timestamp', ...(most === undefined ? [] : ['-n', String(most + 1)]), head, ...(except ? ['^' + except] : [])
		]),
		gitText(root, ['ls-tree', '-r', '--name-only', '-z', head, '--', 'decks'])
	]);
	const seen = walk.split('\n').filter(Boolean).map((line) => line.split(' '));
	const read = seen.slice(0, most);
	const there = new Set(files.split('\0').map(deckIdOf));
	const losses = new Map<string, Loss[]>();
	for (const loss of read.length ? await lossesIn(root, read.map(([, commit]) => commit)) : []) {
		if (!there.has(loss.id)) losses.set(loss.id, [...losses.get(loss.id) ?? [], loss]);
	}
	const groups = [...losses.values()];
	const merged = await readMerges(root, groups);
	const found = (await Promise.all(groups.map((group) => lastRemoval(place, group, merged)))).filter((loss) => loss !== null)
		.sort((a, b) => b.at - a.at);
	const removed = found.slice(0, rows);
	const since = removed.length < found.length ? removed.at(-1)?.at : read.length < seen.length ? Number(read.at(-1)?.[0]) * 1000 : null;
	return { removed, since: since ?? null };
}

/** 삭제 되돌리기(folder-removal의 beforeRemoval)가 받는 커밋이다. 부모가 하나이고 이 덱 폴더만 통째로 지웠다. */
async function restorable(root: string, removed: readonly Loss[]): Promise<Set<string>> {
	const single = removed.filter(({ parents }) => parents.length === 1);
	if (!single.length) return new Set();
	// 저장소의 경로는 /로 시작하지 않는다. //가 붙은 칸은 커밋이고 나머지는 그 커밋이 바꾼 경로다.
	const [left, output] = await Promise.all([
		objects(root, single.map(({ commit, id }) => folderIn(commit, id))),
		gitBytes(root, ['log', '--no-walk=unsorted', '--stdin', '--no-renames', '--name-only', '-z', '--format=//%H'], {
			input: lines([...new Set(single.map(({ commit }) => commit))])
		})
	]);
	const paths = new Map<string, string[]>();
	let own: string[] = [];
	for (const name of new TextDecoder().decode(output).split('\0').map((part) => part.replace(/^\n/, '')).filter(Boolean)) {
		if (name.startsWith('//')) paths.set(name.slice(2), own = []);
		else own.push(name);
	}
	return new Set(single.filter(({ commit, id }) =>
		!left.has(folderIn(commit, id)) && paths.get(commit)?.every((path) => path.startsWith('decks/' + id + '/'))).map(({ commit }) => commit));
}

function titleOf(text: string | null | undefined, id: string): string {
	try {
		const deck: unknown = JSON.parse(text ?? '');
		return deck && typeof deck === 'object' && 'title' in deck && typeof deck.title === 'string' && deck.title.trim() ? deck.title : id;
	} catch {
		return id;
	}
}

async function listed(place: Place, except?: string): Promise<RemovedDecksJson> {
	const { root } = place;
	const { removed, since } = await removedDecks(place, { except, commits: COMMITS, rows: ROWS });
	const [texts, commits] = await Promise.all([textsOf(root, [...new Set(removed.map(({ before }) => before))]), restorable(root, removed)]);
	return {
		since, decks: removed.map(({ id, at, by, before, commit }) => ({
			id, title: titleOf(texts.get(before)?.text, id), at, by, commit: commits.has(commit) ? commit : null
		}))
	};
}

/** 실험의 목록에는 그 실험에서 지운 것만 싣는다. 라이브에서 지운 덱은 라이브의 목록에서 되찾는다. */
const liveHead = ({ root }: Place): Promise<string | undefined> =>
	gitText(root, ['rev-parse', '--verify', '--quiet', 'refs/heads/main^{commit}']).catch(() => undefined);

export function createRemovedDecks(access: ResourceAccess) {
	return async (request: Request, { name }: { name?: string }): Promise<Response> => {
		if (request.method !== 'GET' && request.method !== 'HEAD') return refused(405, '허용하지 않는 요청입니다.');
		if (!validWorkspace(name)) return refused(404, '작업 공간을 찾지 못했습니다.');
		const found = await readPlace(access, request, 'removed-decks', name);
		if (found instanceof Response) return found;
		const { place } = found;
		return withFailureLog('removed-decks', async () => {
			const list: RemovedDecksJson = place ? await listed(place, name === undefined ? undefined : await liveHead(place)) : { decks: [], since: null };
			return Response.json(list, { headers: responseHeaders() });
		}).catch(unavailable);
	};
}
