/** 같은 기기의 관리 실험만 다룬다. 큐를 소유한 쓰기 서비스에서 호출하며 원격을 조회하지 않는다. */
import { randomBytes } from 'node:crypto';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { gitText } from '../../platform/git.server.ts';
import { writeInTurn } from '../../platform/write-queue.server.ts';
import { rememberLocation, sameLocation } from './record-location.server.ts';
import { bindCheckout, checkAnchor, readHead, type Checkout } from './checkout.server.ts';
import {
	archiveCandidate, capture, publishArchive, readDropArchive, releaseBranch, tip, verifyAttempt, verifyObjects, type DropArchive
} from './drop-archive.server.ts';
import {
	adminName, bindLive, checkNested, confirmMoved, idle, leftoverAdmin, movedSite, nestedFolder, originalTree, registration
} from './drop-checkout.server.ts';
import {
	changed, clearDrop, digest, dropPending, exists, expectDrop, loadDrop, locations, pendingNames, saveDrop, trashRef, type DropRecord
} from './drop-journal.server.ts';
import {
	confirmDropOwner, dropRegistration, type ExperimentOwner, type ManagedExperiment
} from './experiment-owner.server.ts';
import { difference, treeOf } from './objects.server.ts';
import { experimentName } from './sync-refs.server.ts';
import { ObjectName } from './write.values.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

export { dropPending, protectedDropRefs } from './drop-journal.server.ts';
export { nestedFolder, readDropArchive, type DropArchive };

type Boundary = 'recorded' | 'moved' | 'candidate' | 'published' | 'verified' | 'removed' | 'branch' | 'owner';
export type DropPorts = {
	byName: ExperimentOwner['byName'];
	pause(tree: ManagedExperiment): Promise<void>;
	track(tree: ManagedExperiment): Promise<void>;
	forget(name: string): Promise<void>;
	now?: () => number;
	progress?: (boundary: Boundary, moved: string, ref: string) => Promise<void>;
};
export type DropPreview = {
	name: string; owner: 'files' | 'hub'; commit: string; live: string; dirty: boolean;
	changes: string[]; unlanded: number; token: string;
};

/** byName은 자체 writeInTurn에서 허가를 확인한다. 관리 밖의 수동 작업 공간은 인수하지 않는다. */
async function managed(target: WriterCheckout, name: string, ports: DropPorts) {
	if (!experimentName(name) || target.branch !== 'main' || dropPending(target, name)) throw changed();
	const tree = await ports.byName(target, name);
	if (!tree || 'message' in tree || tree.name !== name || tree.branch !== name ||
		tree.root !== join(target.root + '.workspaces', name) || tree.commonDir !== target.commonDir) throw changed();
	return tree;
}

/** 확인한 경로뿐 아니라 내용·실행 비트·삭제·소유권·양쪽 HEAD까지 묶는다. */
async function inspect(target: WriterCheckout, tree: ManagedExperiment) {
	const live = await bindLive(target);
	const site = await bindCheckout(tree);
	const { name, owner } = tree;
	idle(site, tree.root);
	const raw = confirmDropOwner(live, site, tree);
	const commit = (await readHead(site)).text;
	const main = (await readHead(live)).text;
	const before = await originalTree(site, commit);
	const unlanded = Number(await gitText(live.root, ['rev-list', '--count', main + '..' + commit]));
	if (!Number.isSafeInteger(unlanded) || unlanded < 0) throw changed();
	await registration(live, name, tree.root, true);
	const disk = await capture(site, before);
	const changes = disk.changes.map(({ path }) => path);
	const summary = { name, owner, commit, live: main, dirty: !!changes.length, changes, unlanded };
	const token = digest(JSON.stringify([raw, summary, changes.map((path) => disk.tree.get(path))]));
	if ((await readHead(site)).text !== commit || (await readHead(live)).text !== main ||
		confirmDropOwner(live, site, tree) !== raw || dropPending(target, name)) throw changed();
	// 무시된 폴더는 변경 목록에 없으므로 버리기를 확인하기 전에 알린다.
	checkNested(tree.root);
	idle(site, tree.root);
	return { live, site, raw, preview: { ...summary, token } };
}

export async function inspectDrop(target: WriterCheckout, name: string, ports: DropPorts): Promise<DropPreview> {
	const tree = await managed(target, name, ports);
	return writeInTurn(async () => (await inspect(target, tree)).preview);
}

const worktree = (live: Checkout, ...args: string[]) =>
	gitText(live.root, ['-c', 'core.hooksPath=' + devNull, 'worktree', ...args]);

/** 이동하지 못한 폴더는 등록과 양방향 연결이 온전한 경우에만 감시로 돌려보낸다. */
async function cancelMove(live: Checkout, record: DropRecord) {
	const { original, moved, gitDir } = locations(live, record);
	const tree = {
		root: original, gitDir, commonDir: live.commonDir, branch: record.name, name: record.name, owner: record.owner
	};
	const site = await bindCheckout(tree);
	await registration(live, record.name, original, true);
	if (record.step !== 'move' || !sameLocation(site, record.identity) || exists(moved) ||
		confirmDropOwner(live, site, tree) !== record.registration) throw changed();
	clearDrop(live, record);
	return tree;
}

/** 확인을 기다리는 동안 자동 저장은 켜 둔다. 멈춘 뒤 같은 조건을 한 번 더 읽고 나서 이동한다. */
export async function dropExperiment(target: WriterCheckout, name: string, token: string, ports: DropPorts): Promise<DropArchive> {
	const tree = await managed(target, name, ports);
	return writeInTurn(async () => {
		const initial = await inspect(target, tree);
		if (initial.preview.token !== token) throw changed();
		let resume = true;
		try {
			await ports.pause(tree);
			const { live, site, raw, preview } = await inspect(target, tree);
			if (preview.token !== token) throw changed();
			const record: DropRecord = {
				version: 1, name, source: live.identity, identity: site.identity, admin: adminName(site),
				owner: tree.owner, registration: raw, head: preview.commit, id: randomBytes(16).toString('hex'),
				archivedAt: (ports.now ?? Date.now)(), step: 'move', attempts: []
			};
			const { original, moved } = locations(live, record);
			if (exists(moved)) throw changed();
			rememberLocation(live);
			rememberLocation(site);
			saveDrop(live, null, record);
			resume = false;
			await ports.progress?.('recorded', moved, trashRef(record));
			try {
				if ((await readHead(site)).text !== record.head || (await readHead(live)).text !== preview.live) throw changed();
				expectDrop(live, record);
				idle(site, original);
				if (exists(moved) || confirmDropOwner(live, site, tree) !== raw) throw changed();
				await worktree(live, 'move', original, moved);
			} catch (error) {
				await cancelMove(live, record);
				resume = true;
				throw error;
			}
			await ports.progress?.('moved', moved, trashRef(record));
			return await finish(live, record, ports);
		} finally {
			if (resume && !dropPending(target, name)) {
				checkAnchor(initial.site);
				if (confirmDropOwner(initial.live, initial.site, tree) === initial.raw) await ports.track(tree);
			}
		}
	});
}

/** 후보 기록 → ref 이동 → 대조의 각 경계에서 끊겨도 이미 만든 보관분을 잃거나 횟수를 초기화하지 않는다. */
async function archive(live: Checkout, initial: DropRecord, ports: DropPorts) {
	const site = await movedSite(live, initial);
	const ref = trashRef(initial);
	let record = initial;
	for (;;) {
		const before = await originalTree(site, record.head);
		confirmMoved(live, site, record);
		if (record.step === 'publish') {
			await publishArchive(live, record);
			await ports.progress?.('published', site.root, ref);
			record = saveDrop(live, record, { ...record, step: 'verify' });
		}
		if (record.step === 'verify' || record.step === 'remove') {
			const archived = await verifyAttempt(live, record);
			const commit = ObjectName.parse(archived.commit, live.format);
			if (!commit) throw changed();
			await ports.progress?.('verified', site.root, ref);
			await verifyObjects(live, archived.commit);
			const saved = await treeOf(site, commit);
			await registration(live, record.name, site.root, true);
			await originalTree(site, record.head);
			checkNested(site.root);
			const disk = await capture(site, before);
			if ((await readHead(site)).text !== record.head) throw changed();
			await verifyAttempt(live, record);
			confirmMoved(live, site, record);
			if (!difference(saved, disk.tree).length) {
				// 대조를 끝내기 전 경로를 잃은 경우와 Git이 지우다 중단한 경우를 구분한다.
				if (record.step !== 'remove') record = saveDrop(live, record, { ...record, step: 'remove' });
				await worktree(live, 'remove', '--force', site.root);
				await ports.progress?.('removed', site.root, ref);
				return record;
			}
			// Git이 일부 파일을 지우고 끝났다면 그 부재를 사용자가 의도한 삭제로 보관하지 않는다.
			if (record.step === 'remove' && [...saved.keys()].some((path) => !disk.tree.has(path))) throw changed();
			if (record.attempts.length === 3) {
				saveDrop(live, record, { ...record, step: 'stopped' });
				throw new Error('보관 중 세 번 연속으로 변경돼 폴더와 보관 커밋을 남겼습니다.');
			}
		}
		const next = await archiveCandidate(site, record, before);
		confirmMoved(live, site, record);
		record = saveDrop(live, record, { ...record, step: 'publish', attempts: [...record.attempts, next] });
		await ports.progress?.('candidate', site.root, ref);
	}
}

/** 폴더가 사라진 뒤에는 이동 기록에 고정한 ref, 브랜치, 소유 등록 순서로 확인하고 남은 작업만 잇는다. */
async function finish(live: Checkout, initial: DropRecord, ports: DropPorts) {
	let record = initial;
	const { original, moved, branch, gitDir } = locations(live, record);
	const ref = trashRef(record);
	if (record.step === 'stopped' || exists(original)) throw changed();
	if (record.step === 'move' || record.step === 'publish' || record.step === 'verify' ||
		(record.step === 'remove' && exists(moved))) record = await archive(live, record, ports);
	const archived = await verifyAttempt(live, record);
	if (record.step === 'remove') {
		if (await leftoverAdmin(live, record)) await worktree(live, 'remove', '--force', moved);
		if (await tip(live, branch) !== record.head || exists(gitDir) || exists(moved)) throw changed();
		record = saveDrop(live, record, { ...record, step: 'branch' });
	}
	const absent = () => {
		expectDrop(live, record);
		if (exists(original) || exists(moved) || exists(gitDir)) throw changed();
	};
	await registration(live, record.name, moved, false);
	if (record.step === 'branch') {
		const current = await tip(live, branch);
		absent();
		if (dropRegistration(live, record.name) !== record.registration) throw changed();
		if (current !== null) {
			if (current !== record.head) throw changed();
			await releaseBranch(live, record, archived.commit);
		}
		await ports.progress?.('branch', moved, ref);
		record = saveDrop(live, record, { ...record, step: 'owner' });
	}
	if (await tip(live, branch) !== null) throw changed();
	await verifyAttempt(live, record);
	absent();
	if (record.step === 'owner') {
		if (dropRegistration(live, record.name) !== null) dropRegistration(live, record.name, record.registration);
		await ports.progress?.('owner', moved, ref);
		record = saveDrop(live, record, { ...record, step: 'done' });
	}
	if (record.step !== 'done' || dropRegistration(live, record.name) !== null) throw changed();
	await ports.forget(record.name);
	await verifyAttempt(live, record);
	absent();
	clearDrop(live, record);
	return archived;
}

/** 이동한 폴더에서 사용자가 옮겨야 할 폴더를 찾는다. 다른 까닭으로 멈췄으면 null이다. */
export async function pendingReason(target: WriterCheckout, name: string): Promise<string | null> {
	const live = await bindLive(target);
	const { moved } = locations(live, loadDrop(live, name));
	try {
		if (exists(moved)) checkNested(moved);
		return null;
	} catch (error) {
		const folder = nestedFolder(error);
		if (folder === null) throw error;
		return '실험을 삭제하기 전에 다른 Git 저장소이거나 읽을 수 없는 폴더를 찾아 멈췄습니다. ' +
			JSON.stringify(join(moved, folder)) + ' 폴더를 작업 사본 밖으로 옮긴 뒤 허브 서버를 다시 시작하면 보관을 마칩니다.';
	}
}

/** 서버 시작 시 관리 실험의 감시와 자동 저장을 시작하기 전에 호출한다. 한 기록의 실패가 다른 복구를 막지 않는다. */
export function recoverDrops(target: WriterCheckout, ports: DropPorts) {
	return writeInTurn(async () => {
		const live = await bindLive(target);
		const pending: string[] = [];
		const archived: DropArchive[] = [];
		for (const name of pendingNames(target)) {
			try {
				const record = loadDrop(live, name);
				if (record.step === 'move' && exists(locations(live, record).original)) {
					await ports.track(await cancelMove(live, record));
				} else {
					archived.push(await finish(live, record, ports));
				}
			} catch {
				pending.push(name);
				const reason = await pendingReason(target, name).catch(() => null);
				if (reason) console.error(reason);
			}
		}
		return { pending, archived };
	});
}

/** 고정한 전체 OID에서만 새 실험을 연다. 같은 이름의 폴더·브랜치를 인수하지 않고 보관 ref도 유지한다. */
export async function restoreDrop(
	target: WriterCheckout, ref: string, commit: string, ports: Pick<DropPorts, 'track'> & Pick<ExperimentOwner, 'createShared'>
): Promise<ManagedExperiment> {
	const { name } = await writeInTurn(async () => {
		const archive = await readDropArchive(target, ref, commit);
		await verifyObjects(await bindLive(target), commit);
		return archive;
	});
	const tree = await ports.createShared(target, name, commit);
	return writeInTurn(async () => {
		const live = await bindLive(target);
		const site = await bindCheckout(tree);
		if (tree.name !== name || tree.branch !== name || tree.owner !== 'hub' || tree.commonDir !== live.commonDir ||
			tree.root !== join(live.root + '.workspaces', name) || (await readHead(site)).text !== commit) throw changed();
		await readDropArchive(target, ref, commit);
		checkAnchor(site);
		confirmDropOwner(live, site, tree);
		await ports.track(tree);
		return tree;
	});
}
