/** 버리기 동안 작업 폴더는 이름만 달라진다. 폴더·관리 디렉터리·브랜치와 소유 증거는 처음과 같아야 한다. */
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { previousDevice, restoredStamp, sameLocation } from './record-location.server.ts';
import { catchupActive } from './catchup-state.server.ts';
import { bindCheckout, checkAnchor, readHead, type Checkout } from './checkout.server.ts';
import { changed, exists, expectDrop, locations, type DropRecord } from './drop-journal.server.ts';
import { mediaPending } from './experiment-media-files.server.ts';
import { confirmDropOwner, dropRegistration, experimentRegistrations } from './experiment-owner.server.ts';
import { difference, readIndex, treeOf } from './objects.server.ts';
import { publishFile, regularFile } from './worktree.server.ts';
import { ObjectName } from './write.values.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

export async function bindLive(target: WriterCheckout) {
	if (target.branch !== 'main') throw changed();
	return bindCheckout(target);
}

/** 워크트리 등록은 경로와 브랜치 양쪽에서 유일해야 한다. 폴더 아래의 수동 작업 공간도 지키도록 한다. */
export async function registration(live: Checkout, name: string, root: string, present: boolean) {
	const rows = (await experimentRegistrations(live)).filter((row) =>
		row.branch === name || row.name === name || row.path === root || row.path.startsWith(root + '/'));
	if (present ? rows.length !== 1 || rows[0].path !== root || rows[0].branch !== name : rows.length !== 0) throw changed();
}

function text(file: string) {
	const found = regularFile(file);
	if (!found) throw changed();
	return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(found.bytes);
}

function identity(path: string) {
	const stat = lstatSync(path, { bigint: true });
	if (!stat.isDirectory() || realpathSync.native(path) !== path) throw changed();
	return stat.dev + ':' + stat.ino;
}

/** 이동 뒤에도 쓰기 표시는 원래 폴더에 묶여 있다. 이 단계에서 새 표시를 설치하지 않는다. */
export function idle(site: Checkout, original: string) {
	checkAnchor(site);
	const admin = site.gitDir;
	if (site.gitDir === site.commonDir || site.ref === 'refs/heads/main' ||
		!exists(join(admin, 'index')) || catchupActive(site) || mediaPending(site) ||
		['hub-write.json', 'index.lock', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-apply', 'rebase-merge',
			'BISECT_START', 'sequencer'].some((path) => exists(join(admin, path))) ||
		text(join(admin, 'presentation-hub-writer')) !== ['presentation-hub writer v1', admin, original, site.ref, ''].join('\n')) {
		throw changed();
	}
}

/** 자동 저장이 소유하지 않은 스테이징 내용을 통째로 잃지 않는다. */
export async function originalTree(site: Checkout, head: string) {
	const id = ObjectName.parse(head, site.format);
	if (!id) throw changed();
	const before = await treeOf(site, id);
	const index = await readIndex(site);
	if (!index || difference(index, before).length || (await readHead(site)).text !== head) throw changed();
	return before;
}

/** Git이 실험의 폴더를 옮긴 뒤 역방향 등록을 쓰기 직전에 끝난 경우다. 다른 워크트리를 일괄 수리하지 않는다. */
function repairMove(live: Checkout, record: DropRecord) {
	const { moved, original, gitDir, branch } = locations(live, record);
	expectDrop(live, record);
	const site = {
		root: moved, gitDir, commonDir: live.commonDir, ref: branch, identity: [moved, gitDir, live.commonDir].map(identity).join('/')
	};
	if (exists(original) || !sameLocation(site, record.identity, original) ||
		dropRegistration(live, record.name) !== record.registration ||
		text(join(gitDir, 'HEAD')) !== 'ref: ' + branch + '\n') throw changed();
	const file = join(gitDir, 'gitdir');
	const prior = text(file);
	const destination = join(moved, '.git');
	if (resolve(gitDir, prior.replace(/\n$/, '')) === destination) return;
	const forward = text(destination);
	if (record.step !== 'move' || !forward.startsWith('gitdir: ') ||
		resolve(moved, forward.slice(8).replace(/\n$/, '')) !== gitDir ||
		resolve(gitDir, prior.replace(/\n$/, '')) !== join(original, '.git')) throw changed();
	const path = prior.startsWith('/') ? destination : relative(gitDir, destination);
	if (!publishFile(live, file, Buffer.from(path + '\n'), 0o600, () => text(file) === prior && !exists(original))) throw changed();
}

export function confirmMoved(live: Checkout, site: Checkout, record: DropRecord) {
	const { original, moved, gitDir, branch } = locations(live, record);
	expectDrop(live, record);
	idle(site, original);
	if (site.root !== moved || !sameLocation(site, record.identity, original) || site.gitDir !== gitDir || site.ref !== branch ||
		exists(original) || exists(join(dirname(moved), '.git')) ||
		confirmDropOwner(live, site, record, original) !== record.registration) throw changed();
}

export async function movedSite(live: Checkout, record: DropRecord) {
	const { moved, gitDir } = locations(live, record);
	repairMove(live, record);
	const site = await bindCheckout({ root: moved, commonDir: live.commonDir, branch: record.name, gitDir });
	await registration(live, record.name, moved, true);
	confirmMoved(live, site, record);
	return site;
}

/** 사용자가 옮겨야 지울 수 있는 폴더다. 어느 폴더인지 알려야 하므로 다른 거절과 구분한다. */
function nested(root: string, dir: string) {
	const nestedFolder = relative(root, dir) || '.';
	return Object.assign(new Error('다른 Git 저장소이거나 읽을 수 없는 폴더가 있습니다: ' + JSON.stringify(nestedFolder)), { nestedFolder });
}

export const nestedFolder = (error: unknown): string | null =>
	error instanceof Error && 'nestedFolder' in error && typeof error.nestedFolder === 'string' ? error.nestedFolder : null;

/**
 * 무시된 디렉터리 안의 별도 저장소도 worktree remove --force로 지우면 안 된다. 링크는 따라가지 않는다.
 * bare 저장소는 이름으로 알 수 없고 HEAD를 잃으면 Git도 저장소로 보지 않으므로 객체 폴더의 모양으로 찾는다.
 * 대소문자를 구분하지 않는 디스크에서는 Objects도 같은 저장소라 접어서 견준다.
 */
export function checkNested(root: string) {
	const pending = [root];
	for (const dir of pending) {
		if (realpathSync.native(dir).normalize('NFC') !== dir.normalize('NFC')) throw changed();
		let entries;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch (error) {
			if (error instanceof Error && 'code' in error && (error.code === 'EACCES' || error.code === 'EPERM')) {
				throw nested(root, dir);
			}
			throw error;
		}
		const names = new Set(entries.map(({ name }) => name.toLowerCase()));
		if (names.has('objects') && (names.has('head') || names.has('refs'))) throw nested(root, dir);
		for (const entry of entries) {
			if (entry.name.toLowerCase() === '.git') {
				if (dir !== root || entry.name !== '.git' || !entry.isFile()) throw nested(root, dir);
			} else if (entry.isDirectory()) pending.push(join(dir, entry.name));
		}
	}
}

/** Git이 폴더는 지웠으나 worktrees 아래 등록을 지우기 전에 중단한 경우에만 그 등록을 마저 지운다. */
export async function leftoverAdmin(live: Checkout, record: DropRecord) {
	const { original, moved, gitDir, branch } = locations(live, record);
	if (!exists(gitDir)) return false;
	await registration(live, record.name, moved, true);
	expectDrop(live, record);
	if (exists(original) || exists(moved) || identity(gitDir) !== restoredStamp(record.identity.split('/')[1], previousDevice(live.identity, record.source)) ||
		resolve(gitDir, text(join(gitDir, 'gitdir')).replace(/\n$/, '')) !== join(moved, '.git') ||
		text(join(gitDir, 'HEAD')) !== 'ref: ' + branch + '\n' ||
		text(join(gitDir, 'presentation-hub-writer')) !== ['presentation-hub writer v1', gitDir, original, branch, ''].join('\n') ||
		dropRegistration(live, record.name) !== record.registration) throw changed();
	return true;
}

export function adminName(site: Checkout) {
	if (dirname(site.gitDir) !== join(site.commonDir, 'worktrees')) throw changed();
	return basename(site.gitDir);
}
