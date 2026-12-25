/** 반영과 같은 격리 병합이 충돌했을 때만 별도 인덱스에서 충돌 항목과 자동 병합분을 얻는다. */
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitBytes, gitText, withTemporaryIndex } from '../../platform/git.server.ts';
import type { CatchupImage, Conflict } from './catchup.wire.ts';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import { crossedDecks } from './crossed-takes.server.ts';
import type { CrossedDeck } from './crossed-takes.wire.ts';
import { blobName, difference, treeOf, type Tree } from './objects.server.ts';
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
	return withTemporaryIndex(site.gitDir, async (index) => {
		const input = [...tree].map(([name, entry]) => entry.mode + ' ' + entry.oid + '\t' + name + '\0').join('');
		await gitBytes(site.root, ['update-index', '-z', '--index-info'], { index, input });
		const id = await gitText(site.root, ['write-tree'], { index });
		return gitText(site.root, ['commit-tree', id, '-p', ours, '-p', theirs, '-m', 'Merge live into experiment']);
	});
}

/** Git이 병합한 원문을 저장한다. 필터나 경로별 변환은 거치지 않는다. */
export async function storeBlob(site: Checkout, bytes: Uint8Array): Promise<string> {
	checkAnchor(site);
	const oid = await gitText(site.root, ['hash-object', '-w', '--stdin'], { input: bytes });
	if (oid !== blobName(site, bytes)) throw new Error('병합한 파일을 보존하지 못했습니다.');
	return oid;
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

/** 버전이 엇갈린 구간은 통째로, 나머지는 줄로 합친 덱이다. 충돌 표시의 꼴은 Git의 병합과 같다. */
async function wholeSegments(dir: string, { texts, whole }: CrossedDeck, theirs: string): Promise<Buffer> {
	const [ours, base, other] = await Promise.all([texts.ours, texts.base, texts.theirs].map(async (text, i) => {
		const file = join(dir, '.git', 'crossed-' + i);
		await writeFile(file, text);
		return file;
	}));
	try {
		await gitBytes(dir, ['merge-file', '--marker-size=7', '-L', 'HEAD', '-L', 'base', '-L', theirs, ours, base, other]);
	} catch (error) {
		// 충돌이 남으면 그 수로, 합치지 못하면 128이 넘는 값으로 끝난다.
		if (!(error instanceof Error && 'code' in error && typeof error.code === 'number' && error.code < 128)) throw error;
	}
	return Buffer.from(whole(await readFile(ours, 'utf8')));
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

/** 자동 병합분은 남기고, 표시가 없는 충돌은 모든 관련 경로에서 원래 실험 상태로 돌린다. crossed는 Git의 결과 대신 쓸 덱의 글이다. */
async function conflicts(
	site: Checkout, dir: string, base: Tree, ours: Tree, theirs: Tree, moves: [string, string][], crossed: Map<string, Buffer>
): Promise<{ changes: CatchupImage[]; items: Conflict[] }> {
	const { clean, unmerged } = await staged(site, dir, ours, theirs);
	for (const name of crossed.keys()) unmerged.add(name);
	if (!unmerged.size) throw new Error('격리한 병합에서 충돌 항목을 확인하지 못했습니다.');
	const items: Conflict[] = [];
	for (const name of unmerged) {
		const names = groupOf(name, moves);
		const files = names.map((path) => ({
			path, base: base.get(path) ?? null, ours: ours.get(path) ?? null, theirs: theirs.get(path) ?? null
		}));
		for (const { path, ours } of files) {
			unmerged.delete(path);
			if (ours) clean.set(path, ours);
			else clean.delete(path);
		}
		// Git이 임의 이름으로 옮긴 파일/폴더 충돌에는 이 경로로 쓰지 않는다.
		if (files.some((file) => !file.base && !file.ours && !file.theirs)) throw new Error('알 수 없는 충돌 경로입니다.');
		const path = names.find((key) => ours.has(key)) ?? names.find((key) => theirs.has(key));
		if (!path) throw new Error('충돌한 양쪽 파일을 확인할 수 없습니다.');
		let kind: Conflict['kind'] = 'rename';
		if (names.length === 1) {
			const first = ours.get(path);
			const second = theirs.get(path);
			if (!first || !second) kind = 'delete';
			else {
				const merged = regularFile(join(dir, path));
				if (!merged) throw new Error('충돌한 파일을 읽지 못했습니다.');
				const bytes = crossed.get(path) ?? merged.bytes;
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
 */
export async function planConflicts(site: Checkout, first: ObjectName, second: ObjectName, ours: Tree, theirs: Tree) {
	const dir = await mkdtemp(join(await realpath(tmpdir()), 'hub-catchup-'));
	try {
		await gitBytes(dir, ['init', '-q', '--template=', '--object-format=' + site.format]);
		const objects = join(site.commonDir, 'objects');
		await writeFile(join(dir, '.git/objects/info/alternates'), objects + '\n', { flag: 'wx' });
		await mkdir(join(dir, '.git/info'), { recursive: true });
		await writeFile(join(dir, '.git/info/attributes'), '* conflict-marker-size=7\n', { flag: 'wx' });
		const base = ObjectName.parse(await gitText(dir, ['merge-base', first.text, second.text]), site.format);
		if (!base) throw new Error('공통 조상을 확인할 수 없습니다.');
		const ancestor = await treeOf(site, base);
		if (!distinctPaths(new Set([...ours.keys(), ...theirs.keys()]))) throw new Error('병합 경로가 겹칩니다.');
		const read = async (args: string[]) => (await gitBytes(dir, args)).toString('utf8');
		const crossed = new Map<string, Buffer>();
		for (const [path, deck] of await crossedDecks(read, base.text, first.text, second.text)) {
			crossed.set(path, await wholeSegments(dir, deck, second.text));
		}
		await gitBytes(dir, ['checkout', '--quiet', '--detach', first.text]);
		try {
			await gitBytes(dir, ['merge', '--no-ff', '--no-commit', '--no-edit', second.text]);
			if (!crossed.size) throw new Error('격리한 두 병합의 결과가 다릅니다.');
		} catch (error) {
			if (!(error instanceof Error && 'code' in error && error.code === 1)) throw error;
		}
		const moves = [...await renames(dir, base.text, first.text), ...await renames(dir, base.text, second.text)];
		return await conflicts(site, dir, ancestor, ours, theirs, moves, crossed);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
