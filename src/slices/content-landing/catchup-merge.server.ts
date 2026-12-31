/** 반영과 같은 격리 병합이 충돌했을 때만 별도 인덱스에서 충돌 항목과 자동 병합분을 얻는다. */
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitBytes, gitText, withTemporaryIndex } from '../../platform/git.server.ts';
import type { CatchupImage, Conflict } from './catchup.wire.ts';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import { apartFinals, type Apart } from './final-merge.server.ts';
import { bytesWithDeckId, deckIdOf } from './deck-names.server.ts';
import { changedDecks, leftFiles } from './merged-deck.server.ts';
import { RENAMED_FOLDERS } from './land-merge.server.ts';
import { segmentLines, strayDeck, type Sides } from './merged-deck.wire.ts';
import { blob, blobName, difference, treeOf, type Tree } from './objects.server.ts';
import { distinctPaths, regularFile } from './worktree.server.ts';
import { ObjectName, WritePath } from './write.values.ts';

/** 한쪽 삭제도 포함해 작업 사본과 기록 사이에서 같은 경로 순서를 쓴다. */
export function images(tree: Tree, names: string[]): CatchupImage[] {
	return names.map((path) => ({ path, entry: tree.get(path) ?? null }));
}

/** 기록에 있는 이름만 교체한다. */
export function overlay(tree: Tree, changes: CatchupImage[]): Tree {
	const result = new Map(tree);
	for (const { path, entry } of changes) {
		if (entry) result.set(path, entry);
		else result.delete(path);
	}
	return result;
}

/** 자동 병합분과 해결한 항목을 합한 정확한 트리로 두 부모 커밋을 만든다. 실제 인덱스는 그대로 둔다. */
export async function mergeResolution(site: Checkout, tree: Tree, ours: string, theirs: string): Promise<string> {
	checkAnchor(site);
	return commitTree(site.root, site.gitDir, tree, [ours, theirs]);
}

async function commitTree(root: string, gitDir: string, tree: Tree, parents: string[]) {
	return withTemporaryIndex(gitDir, async (index) => {
		const input = [...tree].map(([name, entry]) => entry.mode + ' ' + entry.oid + '\t' + name + '\0').join('');
		await gitBytes(root, ['update-index', '-z', '--index-info'], { index, input });
		const id = await gitText(root, ['write-tree'], { index });
		return gitText(root, ['commit-tree', id, ...parents.flatMap((oid) => ['-p', oid]), '-m', 'Merge live into experiment']);
	});
}

/** 삭제와 수정이 겹친 테마만 세 판에서 빼고 합친다. 다른 덱과 매체는 Git의 이름 변경 추정을 그대로 쓴다. */
async function apartThemes(dir: string, trees: Sides<Tree>, removed: string[]) {
	const folders = new Set(removed);
	const paths = new Set<string>();
	const commit = (tree: Tree, ...parents: string[]) => {
		const kept = new Map(tree);
		for (const path of tree.keys()) {
			if (!path.startsWith('themes/') || !folders.has(path.split('/')[1])) continue;
			kept.delete(path);
			if (trees.ours.has(path) || trees.theirs.has(path)) paths.add(path);
		}
		return commitTree(dir, join(dir, '.git'), kept, parents);
	};
	const base = await commit(trees.base);
	const [ours, theirs] = await Promise.all([commit(trees.ours, base), commit(trees.theirs, base)]);
	return { commits: { base, ours, theirs }, paths };
}

/** Git이 병합한 원문을 저장한다. 필터나 경로별 변환은 거치지 않는다. */
export async function storeBlob(site: Checkout, bytes: Uint8Array): Promise<string> {
	checkAnchor(site);
	const oid = await gitText(site.root, ['hash-object', '-w', '--stdin'], { input: bytes });
	if (oid !== blobName(site, bytes)) throw new Error('병합한 파일을 보존하지 못했습니다.');
	return oid;
}

type Files = Conflict['files'];
/** 덱 폴더의 파일이면 그 폴더와 폴더 안의 이름이다. */
const inDeck = (path: string) => /^(decks\/[^/]+\/)(.+)$/.exec(path);

/** 한쪽만 이름을 바꾼 덱의 파일이면 옛 자리와 새 자리(path)다. */
function movedFile(path: string, files: Files): { from: Files[number]; to: Files[number] } | null {
	const [from, to] = [files.find((file) => file.path !== path), files.find((file) => file.path === path)];
	if (files.length !== 2 || !from || !to || to.base || !inDeck(path) || inDeck(from.path)?.[2] !== inDeck(path)?.[2]) return null;
	const oneSided = [from, to].every(({ ours, theirs }) => !ours !== !theirs) && !from.ours !== !to.ours;
	return oneSided ? { from, to } : null;
}

/** 충돌 항목에서 한쪽을 통째로 고른 결과다. 한쪽만 이름을 바꾼 덱은 옛 이름을 쓰던 쪽을 골라도 내용만 가져와 새 폴더에 둔다. 덱이 두 폴더로 갈라지지 않는다. */
export async function chosenSide(
	site: Checkout, { path, files }: Pick<Conflict, 'path' | 'files'>, choice: 'ours' | 'theirs'
): Promise<CatchupImage[]> {
	const { from, to } = movedFile(path, files) ?? {};
	const entry = from?.[choice];
	if (!to || !entry) return files.map((file) => ({ path: file.path, entry: file[choice] }));
	const id = deckIdOf(to.path);
	const oid = id === undefined ? entry.oid : await storeBlob(site, bytesWithDeckId(await blob(site, entry), id));
	return files.map(({ path }) => ({ path, entry: path === to.path ? { mode: entry.mode, oid } : null }));
}

/** 이진 파일의 바이트열은 표시로 해석하지 않는다. 시작·중간·끝 중 하나만 남아도 확인을 받는다. */
export function hasMarkers(bytes: Uint8Array): boolean {
	return !bytes.includes(0) && /^(?:<{7,}|={7,}|>{7,}|\|{7,})(?:[ \t\r]|$)/m.test(Buffer.from(bytes).toString('utf8'));
}

/** Git 2.36에서도 실제 병합의 인덱스가 알려 주는 정확한 경로와 stage를 쓴다. */
async function staged(site: Checkout, dir: string, ours: Tree, theirs: Tree) {
	const clean: Tree = new Map();
	const unmerged = new Set<string>();
	const output = (await gitText(dir, ['ls-files', '--stage', '-z'])).split('\0');
	if (output.pop() !== '') throw new Error('병합 파일 목록이 잘렸습니다.');
	for (const row of output) {
		const tab = row.indexOf('\t');
		const [mode, oid, stage] = row.slice(0, tab).split(' ');
		const name = row.slice(tab + 1);
		if (tab < 0 || !WritePath.parse(name) || !ObjectName.parse(oid, site.format) ||
			(mode !== '100644' && mode !== '100755') || !/^[0123]$/.test(stage)) {
			throw new Error('병합할 수 없는 인덱스입니다.');
		}
		if (stage !== '0') {
			unmerged.add(name);
			continue;
		}
		// 부모에 없던 자동 병합 blob은 임시 저장소가 사라지기 전에 원문 그대로 옮긴다.
		if (ours.get(name)?.oid !== oid && theirs.get(name)?.oid !== oid) {
			const bytes = await gitBytes(dir, ['cat-file', 'blob', oid]);
			if (await storeBlob(site, bytes) !== oid) throw new Error('자동 병합 결과가 달라졌습니다.');
		}
		clean.set(name, { mode, oid });
	}
	return { clean, unmerged };
}

/** 세 글을 줄로 합친다. 충돌 표시의 꼴은 Git의 병합과 같다. */
async function mergeLines(dir: string, texts: Sides<string>, theirs: string): Promise<string> {
	const [ours, base, other] = await Promise.all([texts.ours, texts.base, texts.theirs].map(async (text, i) => {
		const file = join(dir, '.git', 'side-' + i);
		await writeFile(file, text);
		return file;
	}));
	try {
		await gitBytes(dir, ['merge-file', '--marker-size=7', '-L', 'HEAD', '-L', 'base', '-L', theirs, ours, base, other]);
	} catch (error) {
		// 충돌이 남으면 그 수로, 합치지 못하면 128이 넘는 값으로 끝난다.
		if (!(error instanceof Error && 'code' in error && typeof error.code === 'number' && error.code < 128)) throw error;
	}
	return readFile(ours, 'utf8');
}

/** 구간으로 나눠도 제대로 합칠 수 없는 덱이다. 파일 전체를 한 번 고르게 한다. */
function wholeFile({ ours, theirs }: Sides<string>, name: string): string {
	const [own, other] = [ours, theirs].map((text) => text.endsWith('\n') ? text : text + '\n');
	return '<<<<<<< HEAD\n' + own + '=======\n' + other + '>>>>>>> ' + name + '\n';
}

/**
 * 어긋난 구간만 구간째 견줘 다시 합친 덱이다. 한쪽만 고친 구간은 표시 없이 합쳐지고, 둘 다 고친 구간은 양쪽 것이 통째로 든 표시가 남는다.
 * 새로 어긋난 구간이 없을 때까지 되풀이한다. Git이 충돌로 낸 덱은 세 쪽을 같은 꼴로 적어 먼저 합친다. 내용이 같아도 들여쓰기가 다르면
 * 줄로는 파일 전체가 부딪치기 때문이다. Git의 글을 그대로 쓰면 null이다.
 */
async function mergedAgain(
	dir: string, texts: Sides<string>, merged: { text: string; conflicted: boolean }, theirs: string
): Promise<string | null> {
	const ids = new Set<string>();
	const bySegment = async () => {
		const lined = segmentLines(texts, ids);
		return lined && lined.whole(await mergeLines(dir, lined.texts, theirs));
	};
	let text = merged.conflicted ? await bySegment() : null;
	for (let stray = strayDeck(texts, text ?? merged.text); stray; stray = strayDeck(texts, text)) {
		const known = ids.size;
		for (const id of stray.segments) ids.add(id);
		text = ids.size > known ? await bySegment() : null;
		if (text === null) return wholeFile(texts, theirs);
	}
	return text;
}

/** rename/rename과 rename/delete의 흩어진 인덱스 항목을 하나의 선택으로 묶는다. */
async function renames(dir: string, base: string, side: string): Promise<[string, string][]> {
	const rows = (await gitText(dir, [
		'diff-tree', '--no-commit-id', '-r', '-M', '--diff-filter=R', '--name-status', '-z', base, side
	])).split('\0');
	if (rows.pop() !== '' || rows.length % 3) throw new Error('이름 변경 목록이 잘렸습니다.');
	const moves: [string, string][] = [];
	for (let i = 0; i < rows.length; i += 3) moves.push([rows[i + 1], rows[i + 2]]);
	return moves;
}

/**
 * 이름을 바꾼 덱의 다른 파일은 내용이 많이 달라졌거나 두 쪽이 저마다 새로 만들었어도 덱을 따라 옮긴 것이다. Git은 이름이 바뀐 파일로 보지 않는다.
 */
function withDeckFiles(moves: readonly [string, string][], side: Tree, others: readonly Tree[]): [string, string][] {
	const folders = moves.flatMap(([from, to]) => deckIdOf(from) && deckIdOf(to) ? [[from, to].map((path) => inDeck(path)?.[1] ?? '')] : []);
	return [...moves, ...folders.flatMap(([from, to]) => [...new Set(others.flatMap((tree) => [...tree.keys()]))].filter((path) => path.startsWith(from))
		.map((path): [string, string] => [path, to + path.slice(from.length)]).filter(([path, next]) => !side.has(path) && side.has(next)))];
}

/** 두 쪽에서 하나라도 이름이 이어지면 그 충돌의 모든 원래 경로와 목적지를 함께 고른다. */
function groupOf(name: string, moves: [string, string][]): string[] {
	const names = new Set([name]);
	for (const path of names) {
		for (const [from, to] of moves) {
			if (path === from) names.add(to);
			if (path === to) names.add(from);
		}
	}
	return [...names].sort();
}

/** 충돌한 파일이 작업 트리에 남긴 글과 모드를 읽는다. 표시에는 합칠 때 쓴 커밋 merged 대신 name을 적는다. */
const markedFiles = (dir: string, merged: string, name: string) => (path: string) => {
	const file = regularFile(join(dir, path));
	if (!file) throw new Error('충돌한 파일을 읽지 못했습니다.');
	const text = Buffer.from(file.bytes).toString('latin1').replaceAll('>>>>>>> ' + merged, '>>>>>>> ' + name);
	return { ...file, bytes: Buffer.from(text, 'latin1') };
};

/** 임시 저장소에서 끝낸 병합이다. moves는 이름이 바뀐 파일이고, name은 충돌 표시에 적는 상대 커밋이다. */
type Merging = {
	dir: string; name: string; deleted?: Set<string>; moves: [string, string][]; apart: Apart | null; markedFile: ReturnType<typeof markedFiles>;
};

/** Git이 어긋나게 합쳤거나 충돌로 낸 덱을 다시 합친다. 표시가 남지 않은 덱은 자동 병합분이 되고, 나머지는 충돌로 옮겨 그 글을 돌려준다. */
async function repairDecks(
	site: Checkout, { dir, name, moves, markedFile }: Merging, trees: Sides<Tree>, clean: Tree, unmerged: Set<string>
): Promise<Map<string, Buffer>> {
	const marked = new Map<string, Buffer>();
	const { both, lost } = changedDecks({ ...trees, merged: clean }, unmerged, moves);
	for (const { path, ...at } of both) {
		const read = async (tree: Tree, from = path) => {
			const entry = tree.get(from);
			if (!entry) throw new Error('합칠 덱을 읽지 못했습니다.');
			return (await blob(site, entry)).toString('utf8');
		};
		const [base, ours, theirs] = [await read(trees.base, at.base), await read(trees.ours, at.ours), await read(trees.theirs, at.theirs)];
		const conflicted = unmerged.has(path);
		const merged = conflicted ? markedFile(path).bytes.toString('utf8') : await read(clean);
		const text = await mergedAgain(dir, { base, ours, theirs }, { text: merged, conflicted }, name);
		if (text === null) continue;
		const bytes = Buffer.from(text);
		if (hasMarkers(bytes)) {
			marked.set(path, bytes);
			unmerged.add(path);
		} else {
			clean.set(path, { mode: clean.get(path)?.mode ?? markedFile(path).mode, oid: await storeBlob(site, bytes) });
			unmerged.delete(path);
		}
	}
	for (const path of lost) unmerged.add(path);
	return marked;
}

const fileOf = (path: string, { base, ours, theirs }: Sides<Tree>) =>
	({ path, base: base.get(path) ?? null, ours: ours.get(path) ?? null, theirs: theirs.get(path) ?? null });

/**
 * Git이 finals를 빼고 합친 결과에 최종본을 폴더째 넣는다. 두 쪽이 다르게 바꾼 최종본은 폴더 하나가 항목 하나이고, 고를 때까지 실험의 것을
 * 둔다.
 */
function placeFinals({ settled, crossed }: Apart, trees: Sides<Tree>, clean: Tree): Conflict[] {
	const inside = (tree: Tree, place: string) => [...tree].filter(([path]) => path.startsWith(place + '/') || path === place);
	for (const [place, side] of settled) for (const [path, entry] of inside(trees[side], place)) clean.set(path, entry);
	return crossed.map((place) => {
		const [own, other] = [trees.ours, trees.theirs].map((tree) => inside(tree, place));
		for (const [path, entry] of own) clean.set(path, entry);
		const names = [...new Set([...own, ...other].map(([path]) => path))].sort();
		return {
			path: names.find((path) => path === place + '/final.json') ?? names[0],
			kind: own.length && other.length ? 'rename' : 'delete', files: names.map((path) => fileOf(path, trees)), resolved: null
		};
	});
}

/** 자동 병합분은 남기고, 표시가 없는 충돌은 모든 관련 경로에서 원래 실험 상태로 돌린다. */
async function conflicts(
	site: Checkout, merging: Merging, { base, ours, theirs }: Sides<Tree>
): Promise<{ changes: CatchupImage[]; items: Conflict[] }> {
	const { dir, moves, apart, markedFile } = merging;
	const { clean, unmerged } = await staged(site, dir, ours, theirs);
	// 삭제 쪽을 고르기 전에는 실험의 원본과 메타·글꼴을 모두 남긴다.
	for (const path of merging.deleted ?? []) unmerged.add(path);
	const repaired = await repairDecks(site, merging, { base, ours, theirs }, clean, unmerged);
	for (const [from, to] of leftFiles({ base, ours, theirs, merged: clean }, unmerged, moves)) {
		const entry = clean.get(from);
		if (entry) clean.set(to, entry);
		clean.delete(from);
	}
	const items: Conflict[] = apart ? placeFinals(apart, { base, ours, theirs }, clean) : [];
	for (const name of unmerged) {
		const names = groupOf(name, moves);
		const files = names.map((path) => fileOf(path, { base, ours, theirs }));
		// 한쪽만 이름을 바꾼 덱의 파일이다. 표시가 남은 글은 새 폴더의 파일에 있다. Git이 따로 본 파일은 실험의 것을 새 폴더에 둔다.
		const renamed = names.find((path) => moves.some(([, to]) => to === path) && movedFile(path, files));
		const own = renamed && !unmerged.has(renamed) ? await chosenSide(site, { path: renamed, files }, 'ours') : null;
		for (const { path, ours } of files) {
			unmerged.delete(path);
			if (ours) clean.set(path, ours);
			else clean.delete(path);
		}
		// Git이 임의 이름으로 옮긴 파일/폴더 충돌에는 이 경로로 쓰지 않는다.
		if (files.some((file) => !file.base && !file.ours && !file.theirs)) throw new Error('알 수 없는 충돌 경로입니다.');
		const path = renamed ?? names.find((key) => ours.has(key)) ?? names.find((key) => theirs.has(key));
		if (!path) throw new Error('충돌한 양쪽 파일을 확인할 수 없습니다.');
		let kind: Conflict['kind'] = 'rename';
		if (renamed) {
			for (const path of names) clean.delete(path);
			clean.set(path, own?.find((file) => file.path === path)?.entry ?? { mode: markedFile(path).mode, oid: await storeBlob(site, repaired.get(path) ?? markedFile(path).bytes) });
		} else if (names.length === 1) {
			const first = ours.get(path);
			const second = theirs.get(path);
			if (!first || !second) kind = 'delete';
			else {
				const merged = markedFile(path);
				const bytes = repaired.get(path) ?? merged.bytes;
				const marked = hasMarkers(bytes);
				kind = marked || first.oid === second.oid ? 'text' : 'binary';
				if (marked) clean.set(path, { mode: merged.mode, oid: await storeBlob(site, bytes) });
			}
		}
		items.push({ path, kind, files, resolved: null });
	}
	items.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
	return { changes: images(clean, difference(ours, clean)), items };
}

/**
 * 연결 워크트리를 등록하지 않는다. 임시 저장소에서 부모 객체만 빌리고, 원래 저장소의 설정·훅·인덱스를 사용하지 않는다.
 * merge-tree가 없는 Git에서도 같은 방식으로 충돌 표시와 stage 0의 자동 병합 결과를 얻는다.
 * from은 충돌을 알린 병합이 기준으로 삼은 공통 조상이다. 어긋난 덱을 다시 합쳐 충돌이 모두 풀렸으면 items가 비어 있다.
 */
export async function planConflicts(
	site: Checkout, from: string, first: ObjectName, second: ObjectName, ours: Tree, theirs: Tree, removedThemes: string[] = []
) {
	const dir = await mkdtemp(join(await realpath(tmpdir()), 'hub-catchup-'));
	try {
		await gitBytes(dir, ['init', '-q', '--template=', '--object-format=' + site.format]);
		const objects = join(site.commonDir, 'objects');
		await writeFile(join(dir, '.git/objects/info/alternates'), objects + '\n', { flag: 'wx' });
		await mkdir(join(dir, '.git/info'), { recursive: true });
		await writeFile(join(dir, '.git/info/attributes'), '* conflict-marker-size=7\n', { flag: 'wx' });
		const base = ObjectName.parse(from, site.format);
		if (!base) throw new Error('공통 조상을 확인할 수 없습니다.');
		const ancestor = await treeOf(site, base);
		if (!distinctPaths(new Set([...ours.keys(), ...theirs.keys()]))) throw new Error('병합 경로가 겹칩니다.');
		const trees = { base: ancestor, ours, theirs };
		const themes = removedThemes.length ? await apartThemes(dir, trees, removedThemes) : null;
		const whole = themes?.commits ?? { base: base.text, ours: first.text, theirs: second.text };
		const apart = await apartFinals(async (args, input) =>
			(await gitBytes(dir, args, { input: Buffer.from(input ?? '', 'latin1') })).toString('latin1').replace(/\n$/, ''), whole);
		const sides = apart?.commits ?? whole;
		await gitBytes(dir, ['checkout', '--quiet', '--detach', sides.ours]);
		try {
			await gitBytes(dir, ['-c', RENAMED_FOLDERS, 'merge', '--no-ff', '--no-commit', '--no-edit', sides.theirs]);
		} catch (error) {
			if (!(error instanceof Error && 'code' in error && error.code === 1)) throw error;
		}
		const moves = [
			...withDeckFiles(await renames(dir, sides.base, sides.ours), ours, [ancestor, theirs]),
			...withDeckFiles(await renames(dir, sides.base, sides.theirs), theirs, [ancestor, ours])
		];
		const markedFile = markedFiles(dir, sides.theirs, second.text);
		return await conflicts(site, { dir, name: second.text, moves, apart, markedFile, deleted: themes?.paths }, trees);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
