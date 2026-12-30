/** 관리 폴더의 준비 파일과 작업 사본의 이름을 연결하는 쪽은 CLI뿐이다. */
import { createHash } from 'node:crypto';
import { closeSync, fchmodSync, linkSync, lstatSync, openSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GIT_BUFFER_LIMIT } from '../../platform/git.server.ts';
import { previousDevice, rememberLocation, restoredStamp, sameLocation } from './record-location.server.ts';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import { readCollectRecord, type CollectRecord } from './collect.wire.ts';
import { collectionJournal, destination, mediaFileAtBase } from './experiment-media-files.server.ts';
import { readCollectPlan, type CollectPlan } from './experiment-media.wire.ts';
import { experimentRegistration } from './experiment-owner.server.ts';
import { blobName, type Tree } from './objects.server.ts';
import { distinctPaths, publishFile, regularFile } from './worktree.server.ts';

type Item = CollectPlan['files'][number];
type Entry = CollectRecord['entries'][number];
const stat = (path: string) => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const key = (info: NonNullable<ReturnType<typeof stat>>) => [info.dev, info.ino, info.birthtimeNs].join(':');
const stamp = (path: string) => {
	const info = stat(path);
	return info ? key(info) : null;
};
const changed = () => new Error('수집할 파일이나 작업 사본이 달라졌습니다. 변경과 중단 기록을 확인하세요.');
const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const prefix = (site: Checkout, token: string) => join(site.gitDir, 'hub-collect-' + token);
const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);

export const registrationId = (site: Checkout) => digest(experimentRegistration(site));

export function pendingCollection(site: Checkout) {
	checkAnchor(site);
	const file = regularFile(collectionJournal(site));
	if (!file) return null;
	const record = readCollectRecord(decode(file.bytes));
	if (!sameLocation(site, record.identity) || record.ref !== site.ref || record.registration !== registrationId(site)) throw changed();
	return record;
}

/** 확인할 원문은 그대로 보존한다. 파일을 대조할 때에만 그 회차의 번호를 현재 번호로 읽는다. */
function entriesOf(site: Checkout, record: CollectRecord) {
	if (record.identity === site.identity) return record.entries;
	const old = previousDevice(site.identity, record.identity);
	const restore = (stamp: string) => restoredStamp(stamp, old);
	return record.entries.map(({ prior, staged, parents, changed }) => ({
		prior: prior && restore(prior), staged: staged && restore(staged), parents: parents.map(restore), changed
	}));
}

export function expectCollection(site: Checkout, expected: CollectRecord | null) {
	if (JSON.stringify(pendingCollection(site)) !== JSON.stringify(expected)) throw changed();
}

/** 한 큐에서 앞 기록을 다시 확인한 서버만 기록을 교체한다. */
export function setCollection(site: Checkout, before: CollectRecord | null, after: CollectRecord | null) {
	const path = collectionJournal(site);
	if (!after) {
		expectCollection(site, before);
		unlinkSync(path);
	} else {
		rememberLocation(site);
		publishFile(site, path, Buffer.from(JSON.stringify(after)), 0o600, () => {
			expectCollection(site, before);
			return true;
		});
	}
}

export function proposal(site: Checkout, source: { token: string; digest: string }) {
	checkAnchor(site);
	const file = regularFile(prefix(site, source.token));
	if (!file || digest(file.bytes) !== source.digest) throw changed();
	return readCollectPlan(decode(file.bytes));
}

/** 새 관계와 메타 먼저, 항목은 맨 뒤에 놓는다. 복구 때에도 같은 차례로 파일을 찾는다. */
export function destinations(plan: CollectPlan): Item[] {
	return [...plan.media?.files ?? [], ...plan.files];
}

/** 승인·설치·복구가 같은 커밋의 메타 원문으로 파일을 대조한다. 요청과 승인 기록의 해시는 바꾸지 않는다. */
export function collectionAtBase(site: Checkout, before: Tree, plan: CollectPlan): Item[] {
	return destinations(plan).map((item) => mediaFileAtBase(site, before, item));
}

/** 고정 커밋과 별개로 같은 바이트의 교체나 편집 후 되돌린 흔적도 검사한다. */
export function snapshotId(site: Checkout, before: Tree) {
	checkAnchor(site);
	const hash = createHash('sha256').update(site.identity).update(registrationId(site));
	for (const path of before.keys()) {
		if (!path.startsWith('library/') && !path.startsWith('media/')) continue;
		const file = destination(site, path, false);
		const info = file ? stat(file) : undefined;
		if (!info?.isFile() || info.nlink !== 1n) throw changed();
		hash.update(JSON.stringify([path, key(info), String(info.ctimeNs), ancestors(site, path)]));
	}
	return hash.digest('hex');
}

// destination에서 링크와 중첩 저장소를 먼저 거절한다.
function ancestors(site: Checkout, path: string) {
	const parents: string[] = [];
	let dir = site.root;
	for (const part of path.split('/').slice(0, -1)) {
		dir = join(dir, part);
		const id = stamp(dir);
		if (!id) break;
		parents.push(id);
	}
	return parents;
}

/** 기존 매체는 같은 원문만 재사용한다. 갱신은 고정 판에 있던 항목·묶음·캔버스에 명시한 경우뿐이다. */
function changes(site: Checkout, before: Tree, item: Item): boolean {
	const prior = before.get(item.path);
	const oid = blobName(site, Buffer.from(item.text));
	if (prior && prior.mode !== '100644') throw changed();
	if (item.path.startsWith('media/')) {
		if (prior && prior.oid !== oid) throw changed();
	} else if (!!prior !== !!item.replace) throw changed();
	return prior?.oid !== oid;
}

function matches(site: Checkout, path: string, id: string, oid: string) {
	const file = regularFile(path);
	return file?.mode === '100644' && stamp(path) === id && blobName(site, file.bytes) === oid;
}

/** CLI의 임시 파일은 승인되지 않으면 작업 사본 밖에서 지운다. 미완 요청의 성공 여부를 모르면 남긴다. */
export function stageCollection(site: Checkout, token: string, plan: CollectPlan, before: Tree) {
	const raw = JSON.stringify(plan);
	if (Buffer.byteLength(raw) > GIT_BUFFER_LIMIT) throw new Error('수집 계획은 64 MiB 이하여야 합니다.');
	const items = collectionAtBase(site, before, readCollectPlan(raw));
	const base = prefix(site, token);
	const created = new Map<string, string | null>();
	const stage = (file: string, text: string, mode = 0o600) => {
		checkAnchor(site);
		const fd = openSync(file, 'wx', 0o600);
		try {
			created.set(file, stamp(file));
			writeFileSync(fd, text, { flush: true });
			fchmodSync(fd, mode);
		} finally {
			closeSync(fd);
		}
	};
	const discard = () => {
		checkAnchor(site);
		for (const [file, id] of created) if (id && stamp(file) === id) unlinkSync(file);
	};
	try {
		stage(base, raw);
		for (const [i, item] of items.entries()) {
			if (!changes(site, before, item)) continue;
			const file = base + '-' + i;
			const current = destination(site, item.path, false);
			stage(file, item.text, current && stat(current) ? lstatSync(current).mode & 0o666 : 0o644);
		}
		return { digest: digest(raw), discard };
	} catch (error) {
		discard();
		throw error;
	}
}

/** 서버가 승인 전에 작업 사본과 대기 파일을 모두 대조한다. 경로는 검증한 계획에서만 가져온다. */
export function inspectStaging(site: Checkout, token: string, plan: CollectPlan, before: Tree): Entry[] {
	const items = collectionAtBase(site, before, plan);
	if (!distinctPaths(new Set([...before.keys(), ...items.map((item) => item.path)]))) throw changed();
	return items.map((item, i) => {
		const file = destination(site, item.path, false);
		const info = file ? stat(file) : undefined;
		const prior = info ? key(info) : null;
		const old = before.get(item.path);
		if (old ? !file || !prior || !matches(site, file, prior, old.oid) : prior !== null) throw changed();
		const temp = prefix(site, token) + '-' + i;
		const staged = stamp(temp);
		if (stamp(temp + '-old') || changes(site, before, item) !== !!staged ||
			(staged && !matches(site, temp, staged, blobName(site, Buffer.from(item.text))))) throw changed();
		return { prior, changed: info ? String(info.ctimeNs) : null, staged, parents: ancestors(site, item.path) };
	});
}

/** link 직후 중단된 경우에도 두 이름 모두 기록에 든 같은 파일일 때만 임시 이름을 뗀다. */
function move(site: Checkout, from: string, to: string, id: string, oid: string, confirm: () => void) {
	confirm();
	const source = stat(from);
	if (!source) {
		if (!matches(site, to, id, oid)) throw changed();
		return;
	}
	if (key(source) !== id || !source.isFile()) throw changed();
	if (!stat(to)) {
		if (!matches(site, from, id, oid)) throw changed();
		confirm();
		linkSync(from, to);
	}
	confirm();
	if (stamp(from) !== id || stamp(to) !== id || stat(from)?.nlink !== 2n) throw changed();
	unlinkSync(from);
	if (!matches(site, to, id, oid)) throw changed();
}

function checkParents(site: Checkout, path: string, entry: Entry) {
	const file = destination(site, path, false);
	const actual = ancestors(site, path);
	if (entry.parents.some((id, i) => actual[i] !== id)) throw changed();
	return file;
}

/** CLI만 호출한다. 기존 것은 관리 폴더에 보존하고, 새 이름에는 덮어쓰기가 없는 link를 쓴다. */
export function placeCollection(site: Checkout, record: CollectRecord, plan: CollectPlan, before: Tree) {
	const journal = collectionJournal(site);
	const marker = stat(journal);
	expectCollection(site, record);
	const items = destinations(plan);
	const entries = entriesOf(site, record);
	if (record.entries.length !== items.length || !marker) throw changed();
	const order = [...items.entries()];
	if (record.rollback) order.reverse();
	const place = (i: number, item: Item) => {
		const entry = entries[i];
		if (changes(site, before, item) !== !!entry.staged || !!before.get(item.path) !== !!entry.prior) throw changed();
		const confirm = () => {
			const now = stat(journal);
			if (!now || key(now) !== key(marker) || now.ctimeNs !== marker.ctimeNs ||
				registrationId(site) !== record.registration) throw changed();
			checkParents(site, item.path, entry);
		};
		confirm();
		const file = destination(site, item.path, !record.rollback);
		const temp = prefix(site, record.token) + '-' + i;
		const backup = temp + '-old';
		const old = before.get(item.path);
		const oid = blobName(site, Buffer.from(item.text));
		if (!entry.staged) {
			if (!file || !entry.prior || !matches(site, file, entry.prior, oid) ||
				String(stat(file)?.ctimeNs) !== entry.changed) throw changed();
			return;
		}
		if (!file) {
			if (!record.rollback || old || !matches(site, temp, entry.staged, oid)) throw changed();
			return;
		}
		if (record.rollback) {
			if (stamp(file) !== entry.prior || !entry.prior) move(site, file, temp, entry.staged, oid, confirm);
			if (entry.prior && old) move(site, backup, file, entry.prior, old.oid, confirm);
		} else {
			if (entry.prior && old) {
				if (!stamp(backup) && String(stat(file)?.ctimeNs) !== entry.changed) throw changed();
				if (stamp(file) === entry.staged) {
					if (!matches(site, backup, entry.prior, old.oid)) throw changed();
				} else move(site, file, backup, entry.prior, old.oid, confirm);
			}
			move(site, temp, file, entry.staged, oid, confirm);
		}
	};
	// 되돌릴 때 한 항목에 충돌이 있어도 나머지 항목은 각각의 원래 자리로 돌린다.
	let conflict = false;
	for (const [i, item] of order) {
		try {
			place(i, mediaFileAtBase(site, before, item));
		} catch (error) {
			if (!record.rollback) throw error;
			conflict = true;
		}
	}
	if (conflict) throw changed();
}

/** 마지막 비교에서도 이름이 바뀐 파일이나 다른 작업자가 놓은 같은 내용은 채택하지 않는다. */
export function checkInstalled(site: Checkout, record: CollectRecord, plan: CollectPlan, before: Tree) {
	const items = collectionAtBase(site, before, plan);
	const entries = entriesOf(site, record);
	if (items.length !== record.entries.length) throw changed();
	for (const [i, item] of items.entries()) {
		const entry = entries[i];
		const file = checkParents(site, item.path, entry);
		const old = before.get(item.path);
		const id = record.rollback ? entry.prior : entry.staged ?? entry.prior;
		const oid = record.rollback ? old?.oid : blobName(site, Buffer.from(item.text));
		if (!!entry.staged !== changes(site, before, item) || !!entry.prior !== !!old ||
			(id ? !file || !oid || !matches(site, file, id, oid) : file && stat(file))) throw changed();
		const temp = prefix(site, record.token) + '-' + i;
		if (entry.staged && record.rollback && !matches(site, temp, entry.staged, blobName(site, Buffer.from(item.text)))) throw changed();
		if (entry.staged && entry.prior && old && !record.rollback && !matches(site, temp + '-old', entry.prior, old.oid)) throw changed();
	}
}

/** 완료한 기록의 대기 파일과 원본만 정리한다. 사용자가 바꾼 파일은 지우지 않는다. */
export function clearCollection(site: Checkout, record: CollectRecord, plan: CollectPlan, before: Tree) {
	expectCollection(site, record);
	checkInstalled(site, record, plan, before);
	const base = prefix(site, record.token);
	const items = collectionAtBase(site, before, plan);
	const source = stamp(base);
	proposal(site, record);
	setCollection(site, record, null);
	for (const [i, entry] of entriesOf(site, record).entries()) {
		if (!entry.staged) continue;
		const temp = base + '-' + i + (record.rollback ? '' : '-old');
		const id = record.rollback ? entry.staged : entry.prior;
		const oid = record.rollback ? blobName(site, Buffer.from(items[i].text)) : before.get(items[i].path)?.oid;
		if (id && oid && matches(site, temp, id, oid)) unlinkSync(temp);
	}
	if (source && stamp(base) === source) unlinkSync(base);
}
