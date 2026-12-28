/** 커밋·인덱스의 파일 이름, 객체 이름과 모드만 비교한다. 본문은 변환 필터를 거치지 않는다. */
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { readBlobs, sizedBlobs } from '../../platform/git-blobs.server.ts';
import { GIT_BUFFER_LIMIT, gitBytes, gitText, withTemporaryIndex } from '../../platform/git.server.ts';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import { keepBody, keepTree, recallBody, recallTree } from './committed-memory.server.ts';
import { ObjectName, WritePath } from './write.values.ts';
import type { CommittedFile, FileChange, FileMode } from './write.wire.ts';

/** 같은 본문이라도 실행 비트가 다르면 다른 파일이다. */
export type Entry = { mode: FileMode; oid: string };
/** 경로가 없으면 해당 트리에서 그 파일이 없다는 뜻이다. */
export type Tree = Map<string, Entry>;
/** 여러 조회가 함께 보는 트리는 고치지 않는다. */
export type ReadonlyTree = ReadonlyMap<string, Entry>;
/** 본문을 나눠 읽을 때는 객체의 바이트 수도 안다. */
export type SizedEntry = Entry & { size: number };

/** 잘린 목록과 손실 있는 UTF-8 변환을 허용하지 않는다. */
async function records(site: Checkout, args: string[], index?: string): Promise<string[]> {
	const output = await gitBytes(site.root, args, { index });
	const lines = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(output).split('\0');
	if (lines.pop() !== '') throw new Error('Git 경로 목록이 잘렸습니다.');
	return lines;
}

/** 실제 인덱스가 파일을 숨기지 못하도록 비어 있는 인덱스로 무시되지 않은 파일을 모두 얻는다. */
export function visibleFiles(site: Checkout): Promise<string[]> {
	return records(site, ['ls-files', '--others', '--exclude-standard', '-z'], join(site.gitDir, 'hub-empty-' + randomUUID()));
}

/** 무시 규칙을 바꿀 때만 반대쪽 목록도 같은 빈 인덱스로 확인한다. */
export function ignoredFiles(site: Checkout): Promise<string[]> {
	return records(site, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z'], join(site.gitDir, 'hub-empty-' + randomUUID()));
}

/** 첫 탭 뒤의 탭과 개행, 콜론은 파일 이름이다. 크기는 같은 커밋의 객체 목록에서 한 번만 읽는다. */
async function readTree<T>(
	site: Checkout, commit: ObjectName, only: WritePath | undefined, entry: (mode: FileMode, oid: string, size: number) => T
): Promise<Map<string, T>> {
	const tree = new Map<string, T>();
	const args = only ? [commit.text, '--', only.text] : ['-r', commit.text];
	for (const line of await records(site, ['ls-tree', '--full-tree', '--long', '-z', ...args])) {
		const tab = line.indexOf('\t');
		const [mode, object, oid, size] = line.slice(0, tab).split(/ +/);
		const name = line.slice(tab + 1);
		// --long은 누락된 객체의 크기를 숫자로 내지 않는다. ref 이동 전에 잡는다.
		if (tab < 0 || (only && only.text !== name) || object !== 'blob' || (mode !== '100644' && mode !== '100755') ||
			!/^\d+$/.test(size) || Number(size) > GIT_BUFFER_LIMIT ||
			!ObjectName.parse(oid, site.format) || !WritePath.parse(name) || tree.has(name)) {
			throw new Error('커밋에 지원하지 않는 파일이 있습니다.');
		}
		tree.set(name, entry(mode, oid, Number(size)));
	}
	return tree;
}

/** 따라잡기 기록에도 쓰는 항목에는 모드와 객체 이름만 둔다. */
export function treeOf(site: Checkout, commit: ObjectName, only?: WritePath): Promise<Tree> {
	return readTree(site, commit, only, (mode, oid) => ({ mode, oid }));
}

/** 요청 하나가 커밋마다 트리를 읽는 창구. */
export type ReadTree = (commit: ObjectName) => Promise<Tree>;

/**
 * 요청 하나가 같은 커밋의 트리를 한 번만 읽는다. 처음 읽을 때 빠진 객체를 찾는다. 브랜치를 옮긴 뒤 파일을 바꾸는 쪽과 다음 요청은
 * 새로 읽어 객체가 그대로 있는지 다시 본다. 읽은 트리는 기억해 두어, 다음 요청이 새로 읽는 동안 대조를 먼저 시작하게 한다. 돌려준 트리는
 * 고치지 않는다.
 */
export function treesOf(site: Checkout): ReadTree {
	const trees = new Map<string, Promise<Tree>>();
	return (commit) => {
		const known = trees.get(commit.text) ?? freshTree(site, commit);
		trees.set(commit.text, known);
		return known;
	};
}

/** 기억이 있어도 Git에서 새로 읽고, 읽은 것으로 기억을 바꾼다. */
async function freshTree(site: Checkout, commit: ObjectName): Promise<Map<string, SizedEntry>> {
	const tree = await sizedTreeOf(site, commit);
	keepTree(site, commit, tree);
	return tree;
}

/** 묶음별 Git 출력 길이를 계산할 때만 객체의 바이트 수가 필요하다. */
export function sizedTreeOf(site: Checkout, commit: ObjectName): Promise<Map<string, SizedEntry>> {
	return readTree(site, commit, undefined, (mode, oid, size) => ({ mode, oid, size }));
}

/** 조회만 하는 쪽이 쓴다. 최근에 읽은 커밋이면 Git에 다시 묻지 않는다. */
export async function knownTree(site: Checkout, commit: ObjectName): Promise<ReadonlyMap<string, SizedEntry>> {
	return recallTree(site, commit) ?? freshTree(site, commit);
}

/** 병합 중인 항목이 없는 일반 파일(stage 0)만 온전한 인덱스로 본다. */
export async function readIndex(site: Checkout): Promise<Tree | null> {
	const tree: Tree = new Map();
	for (const line of await records(site, ['ls-files', '--stage', '-z'])) {
		const tab = line.indexOf('\t');
		const [mode, oid, stage] = line.slice(0, tab).split(' ');
		const name = line.slice(tab + 1);
		if (tab < 0 || stage !== '0' || (mode !== '100644' && mode !== '100755') || tree.has(name)) return null;
		tree.set(name, { mode, oid });
	}
	return tree;
}

/** Git의 blob 헤더와 원문을 함께 해시한다. 파일 길이는 문자 수가 아닌 바이트 수다. */
export function blobName(site: Checkout, bytes: Uint8Array): string {
	return createHash(site.format).update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
}

/** 파일 추가·삭제도 두 트리의 차이다. 이름 변경은 삭제와 추가로 다룬다. */
export function difference(left: ReadonlyTree, right: ReadonlyTree): string[] {
	return [...new Set([...left.keys(), ...right.keys()])].filter((path) => {
		const a = left.get(path);
		const b = right.get(path);
		return a?.oid !== b?.oid || a?.mode !== b?.mode;
	}).sort();
}

/** 실제 blob의 형식과 내용을 확인하고 호출자에게 돌려준다. */
export async function blob(site: Checkout, entry: Entry): Promise<Buffer> {
	const bytes = await gitBytes(site.root, ['cat-file', 'blob', entry.oid]);
	if (blobName(site, bytes) !== entry.oid) throw new Error('Git 파일의 내용이 일치하지 않습니다.');
	return bytes;
}

/**
 * 그 경로들의 원문이 Git에 온전히 있다. 작업 폴더의 파일을 덮거나 지우면 Git의 원문이 하나뿐이므로, 목록에 든 이름과 크기만 믿지 않고
 * 본문까지 읽어 대조한다. 트리에 없는 경로는 보지 않는다.
 */
export async function intact(site: Checkout, tree: ReadonlyTree, paths: readonly string[]): Promise<boolean> {
	const names = new Set(paths.flatMap((path) => tree.get(path)?.oid ?? []));
	try {
		let read = 0;
		for await (const batch of readBlobs(site.root, await sizedBlobs(site.root, [...names]))) read += batch.length;
		return read === names.size;
	} catch {
		return false;
	}
}

/** 경로를 리비전 식으로 해석하지 않는다. 폴더나 링크는 없는 파일로도 취급하지 않는다. */
export async function readCommitted(site: Checkout, head: ObjectName, name: string): Promise<CommittedFile> {
	const path = WritePath.parse(name);
	// 기억한 트리에 없는 이름은 폴더인지 없는 파일인지 가리지 못하므로 Git에 묻는다.
	const known = path && recallTree(site, head)?.get(name);
	if (known) {
		let bytes = recallBody(known.oid);
		if (!bytes) keepBody(known.oid, bytes = await blob(site, known));
		return { head: head.text, bytes, mode: known.mode };
	}
	if (!path || await gitText(site.root, ['cat-file', '-t', head.text]) !== 'commit') {
		throw new Error('커밋 파일을 읽을 수 없습니다.');
	}
	const tree = await treeOf(site, head, path);
	const entry = tree.get(name);
	if (entry) return { head: head.text, bytes: await blob(site, entry), mode: entry.mode };
	return { head: head.text, bytes: null, mode: null };
}

/** 같은 줄기의 전진만 허용한다. 건너뛴 커밋 수와 병합 부모 수에는 기대지 않는다. */
export async function advances(site: Pick<Checkout, 'root'>, from: ObjectName, to: ObjectName): Promise<boolean> {
	if (from.text === to.text || await gitText(site.root, ['cat-file', '-t', to.text]) !== 'commit' ||
		await gitText(site.root, ['cat-file', '-t', from.text]) !== 'commit') return false;
	try {
		await gitBytes(site.root, ['merge-base', '--is-ancestor', from.text, to.text]);
		return true;
	} catch (error) {
		if (error instanceof Error && 'code' in error && error.code === 1) return false;
		throw error;
	}
}

/** 주소로 받은 커밋이 지금 커밋이거나 그 조상인지 본다. 저장소에 없는 이름은 이력에도 없다. */
export async function inHistory(site: Pick<Checkout, 'root'>, commit: ObjectName, head: ObjectName): Promise<boolean> {
	try {
		return commit.text === head.text || await advances(site, commit, head);
	} catch (error) {
		// Git은 저장소에 없는 객체의 종류를 물으면 128로 끝난다.
		if (error instanceof Error && 'code' in error && error.code === 128) return false;
		throw error;
	}
}

/** 부모가 하나인 커밋의 그 부모다. 첫 커밋과 합친 커밋은 null이다. */
export async function onlyParent(site: Checkout, commit: ObjectName): Promise<ObjectName | null> {
	const [, parent, extra] = (await gitText(site.root, ['rev-list', '--parents', '-n', '1', commit.text])).split(' ');
	return extra ? null : ObjectName.parse(parent, site.format);
}

/**
 * 이 경로들을 마지막으로 바꾼 커밋이다. after를 주면 그 뒤의 커밋에서만 찾고, 합치면서 버린 줄기의 변경까지 센다. 합친 커밋 자체는 세지
 * 않는다. 없으면 null이다.
 */
export async function lastChange(
	site: Checkout, head: ObjectName, paths: readonly string[], after?: ObjectName
): Promise<ObjectName | null> {
	const range = after ? ['--full-history', after.text + '..' + head.text] : [head.text];
	const found = await gitText(site.root, ['rev-list', '--no-merges', '-n', '1', ...range, '--', ...paths]);
	return ObjectName.parse(found, site.format);
}

/** 제한된 변경만 반영한 커밋을 만든다. 실 인덱스와 브랜치는 그대로다. */
export async function candidate(
	site: Checkout, parent: ObjectName, before: Tree, changes: readonly FileChange[], message: string
): Promise<ObjectName> {
	checkAnchor(site);
	return withTemporaryIndex(site.gitDir, async (index) => {
		await gitBytes(site.root, ['read-tree', parent.text], { index });
		const lines: string[] = [];
		for (const { path, bytes, mode } of changes) {
			const oid = bytes === null ? '0'.repeat(parent.text.length) :
				await gitText(site.root, ['hash-object', '-w', '--stdin'], { input: bytes });
			const nextMode = bytes === null ? '0' : mode ?? before.get(path)?.mode ?? '100644';
			lines.push(nextMode + ' ' + oid + '\t' + path + '\0');
		}
		await gitBytes(site.root, ['update-index', '-z', '--index-info'], { index, input: lines.join('') });
		const tree = await gitText(site.root, ['write-tree'], { index });
		const result = await gitText(site.root, ['commit-tree', tree, '-p', parent.text], { input: message + '\n' });
		const commit = ObjectName.parse(result, site.format);
		if (!commit) throw new Error('후보 커밋을 만들지 못했습니다.');
		return commit;
	});
}
