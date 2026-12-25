/** 보관 커밋은 앞 시도의 커밋을 부모로 삼는다. 세 번 모두 달라도 보관 ref 하나로 세 번의 내용을 찾을 수 있다. */
import { createHash, randomBytes } from 'node:crypto';
import { devNull } from 'node:os';
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import { KEPT_TITLE } from './deck-history.wire.ts';
import { bindLive } from './drop-checkout.server.ts';
import { changed, dropPending, trashRef, type DropRecord } from './drop-journal.server.ts';
import { blob, blobName, candidate, difference, treeOf, type Tree } from './objects.server.ts';
import { experimentName } from './sync-refs.server.ts';
import { compareDisk } from './worktree.server.ts';
import { ObjectName } from './write.values.ts';
import type { FileChange } from './write.wire.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

export type DropArchive = { name: string; ref: string; commit: string; archivedAt: number };
const subject = (ref: string) => KEPT_TITLE + '\n\n' + ref;

/** ls-tree의 크기와 이름이 맞아도 실제 Git 객체의 본문이 손상됐을 수 있다. 현재 판만 한 번씩 읽는다. */
export async function verifyObjects(site: Checkout, commit: string) {
	const listing = await gitText(site.root, ['rev-list', '--no-walk', '--objects', '--no-object-names', commit]);
	const ids = listing.split('\n');
	if (ids[0] !== commit || ids.length < 2 || ids.some((id) => !ObjectName.parse(id, site.format))) throw changed();
	await checkBatch(site, ids);
	checkAnchor(site);
}

/** 큰 내용 저장소는 Git 출력 한도 안에 들어가도록 나눠 읽는다. 객체 헤더와 본문을 함께 해시한다. */
async function checkBatch(site: Checkout, ids: string[]): Promise<void> {
	let data: Buffer;
	try {
		data = await gitBytes(site.root, ['cat-file', '--batch'], { input: ids.join('\n') + '\n' });
	} catch (error) {
		if (!(error instanceof Error && 'code' in error && error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') ||
			ids.length === 1) throw error;
		const half = Math.floor(ids.length / 2);
		await checkBatch(site, ids.slice(0, half));
		await checkBatch(site, ids.slice(half));
		return;
	}
	let offset = 0;
	for (const id of ids) {
		const newline = data.indexOf(10, offset);
		if (newline < 0) throw changed();
		const [oid, type, size] = data.toString('ascii', offset, newline).split(' ');
		if (oid !== id || !['commit', 'tree', 'blob'].includes(type) || !/^\d+$/.test(size)) throw changed();
		const end = newline + 1 + Number(size);
		const hash = createHash(site.format).update(type + ' ' + size + '\0').update(data.subarray(newline + 1, end));
		if (data[end] !== 10 || hash.digest('hex') !== id) throw changed();
		offset = end + 1;
	}
	if (offset !== data.length) throw changed();
}

/** 삭제를 포함한다. 매번 원래 HEAD를 기준으로 무시된 파일과 추적하는 파일을 구별한다. */
export async function capture(site: Checkout, before: Tree) {
	const disk = await compareDisk(site, before);
	if (!disk || disk.changes.length !== disk.different.length) throw changed();
	const tree = new Map(before);
	for (const { path, bytes, mode } of disk.changes) {
		if (bytes === null) tree.delete(path);
		else if (mode) tree.set(path, { mode, oid: blobName(site, bytes) });
		else throw changed();
	}
	return { tree, changes: disk.changes };
}

export async function archiveCandidate(site: Checkout, record: DropRecord, before: Tree) {
	const { tree, changes } = await capture(site, before);
	const parent = ObjectName.parse(record.attempts.at(-1) ?? record.head, site.format);
	if (!parent) throw changed();
	const previous = record.attempts.length ? await treeOf(site, parent) : before;
	// 새 판이 처음 상태로 되돌아간 경우에도 직전 보관분과의 차이를 커밋한다.
	const byPath = new Map(changes.map((file) => [file.path, file]));
	const delta: FileChange[] = [];
	for (const path of difference(previous, tree)) {
		const file = byPath.get(path);
		const entry = tree.get(path);
		if (file) delta.push(file);
		else if (!entry) delta.push({ path, bytes: null });
		else delta.push({ path, bytes: await blob(site, entry), mode: entry.mode });
	}
	const commit = await candidate(site, parent, previous, delta, subject(trashRef(record)));
	if (difference(tree, await treeOf(site, commit)).length) throw changed();
	return commit.text;
}

/** 예외를 부재로 바꾸지 않으며 별칭·다른 종류·하위 ref를 허용하지 않는다. */
export async function tip(live: Checkout, ref: string): Promise<string | null> {
	const listing = await gitText(live.root, [
		'for-each-ref', '--format=%(refname)%00%(symref)%00%(objecttype)%00%(objectname)', ref
	]);
	checkAnchor(live);
	if (!listing) return null;
	const [name, alias, type, oid] = listing.split('\0');
	if (name !== ref || alias !== '' || type !== 'commit' || !ObjectName.parse(oid, live.format)) throw changed();
	return oid;
}

async function transaction(live: Checkout, input: string) {
	checkAnchor(live);
	await gitBytes(live.root, ['-c', 'core.hooksPath=' + devNull, 'update-ref', '--no-deref', '--stdin'], { input });
}

/** 중단 뒤에는 앞 값과 후보 중 정확히 하나만 인정한다. 실험 HEAD가 바뀌었으면 ref도 옮기지 않는다. */
export async function publishArchive(live: Checkout, record: DropRecord) {
	const ref = trashRef(record);
	const commit = record.attempts.at(-1);
	const prior = record.attempts.at(-2) ?? null;
	const current = await tip(live, ref);
	if (!commit || (current !== prior && current !== commit)) throw changed();
	if (current !== commit) {
		const update = prior ? 'update ' + ref + ' ' + commit + ' ' + prior : 'create ' + ref + ' ' + commit;
		await transaction(live, 'verify refs/heads/' + record.name + ' ' + record.head + '\n' + update + '\n');
	}
}

/**
 * 따라잡기를 그만두며 되돌릴 파일의 편집을 버리기와 같은 보관 참조에 둔다. 목록과 보존 기한도 함께 따른다.
 * 충돌 표시가 남은 덱을 원래 경로에 두면 매체 정리가 그 커밋을 읽지 못해 멈추므로 별도 폴더에 넣는다.
 */
export async function keepEdits(site: Checkout, name: string, head: ObjectName, before: Tree, changes: FileChange[]) {
	const ref = trashRef({ name, archivedAt: Date.now(), id: randomBytes(16).toString('hex') });
	const files = changes.map((file) => ({ ...file, path: 'catchup-abort/' + file.path }));
	const commit = (await candidate(site, head, before, files, subject(ref))).text;
	await transaction(site, 'verify ' + site.ref + ' ' + head.text + '\ncreate ' + ref + ' ' + commit + '\n');
	return { ref, commit, paths: changes.map(({ path }) => path) };
}

/** 브랜치를 지우는 바로 그 트랜잭션에서도 보관 ref와 원래 브랜치를 함께 대조한다. */
export async function releaseBranch(live: Checkout, record: DropRecord, commit: string) {
	await transaction(live, 'verify ' + trashRef(record) + ' ' + commit + '\ndelete refs/heads/' + record.name + ' ' + record.head + '\n');
}

/** ref 안의 보관 시각은 커밋 본문에도 고정돼 있다. 임의로 붙인 이름·낡은 OID는 정리나 복원에 쓰지 않는다. */
async function verified(live: Checkout, ref: string, commit: string): Promise<DropArchive> {
	const match = /^refs\/hub\/trash\/([a-z0-9-]+)\/(0|[1-9][0-9]*)-([a-f0-9]{32})$/.exec(ref);
	if (!match || !experimentName(match[1]) || !Number.isSafeInteger(Number(match[2])) || !ObjectName.parse(commit, live.format) ||
		await tip(live, ref) !== commit) throw changed();
	const raw = await gitText(live.root, ['cat-file', 'commit', commit]);
	if (raw.slice(raw.indexOf('\n\n') + 2) !== subject(ref)) throw changed();
	checkAnchor(live);
	return { name: match[1], ref, commit, archivedAt: Number(match[2]) };
}

/** 8E 정리와 복원이 함께 쓰는 읽기 포트. 정리의 writeInTurn 안에서도 호출한다. */
export async function readDropArchive(target: WriterCheckout, ref: string, commit: string) {
	const archive = await verified(await bindLive(target), ref, commit);
	if (dropPending(target, archive.name)) throw changed();
	return archive;
}

export async function verifyAttempt(live: Checkout, record: DropRecord) {
	const commit = record.attempts.at(-1);
	if (!commit) throw changed();
	return verified(live, trashRef(record), commit);
}
