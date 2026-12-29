/** 중단 기록은 서버가 Git 관리 폴더에 둔다. 작업 사본의 일반 파일은 CLI만 추가한다. */
import { createHash } from 'node:crypto';
import {
	closeSync, fchmodSync, linkSync, lstatSync, mkdirSync, openSync, realpathSync, unlinkSync, writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import * as v from 'valibot';
import { catchupActive } from './catchup-state.server.ts';
import { checkAnchor, readHead, type Checkout } from './checkout.server.ts';
import { readMediaRecord, type MediaRecord, type PreparedMedia } from './experiment-media.wire.ts';
import { confirmExperiment } from './experiment-owner.server.ts';
import { blobName, type ReadonlyTree } from './objects.server.ts';
import { fieldCount } from './write-request.wire.ts';
import { recheckWriter } from './writer-guard.server.ts';
import { publishFile, regularFile } from './worktree.server.ts';

type Admin = { gitDir: string };
const journal = (tree: Admin) => join(tree.gitDir, 'hub-media-add.json');
const changed = () => new Error('매체를 넣던 작업 사본이나 기록이 달라졌습니다.');
const MEDIA_UNFINISHED = '매체 추가가 끝나지 않았습니다. 같은 파일로 hub media add를 다시 실행하세요.';
const COLLECTION_UNFINISHED = '참고 수집이 끝나지 않았습니다. 작업 사본에서 hub status로 이어 갈 명령을 확인하세요.';

/** 깨진 기록과 링크도 감시 재개·인수 등을 가로막는다. */
export function mediaPending(tree: Admin): boolean {
	try {
		return !!lstatSync(journal(tree), { throwIfNoEntry: false }) || collectionPending(tree);
	} catch {
		return true;
	}
}

export const collectionJournal = (tree: Admin) => join(tree.gitDir, 'hub-collect.json');

export function collectionPending(tree: Admin): boolean {
	return !!lstatSync(collectionJournal(tree), { throwIfNoEntry: false });
}

/** mediaPending인 사본에서 무엇을 마쳐야 하는지 알린다. */
export function unfinished(tree: Admin): string {
	try {
		return collectionPending(tree) ? COLLECTION_UNFINISHED : MEDIA_UNFINISHED;
	} catch {
		return MEDIA_UNFINISHED;
	}
}

export function pendingAt(site: Checkout): MediaRecord | null {
	checkAnchor(site);
	const file = regularFile(journal(site));
	if (!file) return null;
	const value = readMediaRecord(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(file.bytes));
	if (!value || value.identity !== site.identity || value.ref !== site.ref) throw changed();
	return value;
}

export function expectRecord(site: Checkout, expected: MediaRecord | null): void {
	if (JSON.stringify(pendingAt(site)) !== JSON.stringify(expected)) throw changed();
}

/** 마지막 Git 조회나 임시 파일 작성 중에도 주체가 바뀌면 기존 기록을 보존한다. */
function permitted(site: Checkout, before: MediaRecord | null): boolean {
	confirmExperiment(site);
	if (catchupActive(site)) throw changed();
	expectRecord(site, before);
	return true;
}

/** 감시 중단·매체 검증을 기다린 뒤 검사한다. 확정한 목록을 그대로 다시 쓸 때에도 필요하다. */
export async function checkMediaRecord(site: Checkout, expected: string, before: MediaRecord | null): Promise<void> {
	await recheckWriter(site);
	if ((await readHead(site)).text !== expected) throw changed();
	permitted(site, before);
}

export async function setRecord(
	site: Checkout, expected: string, before: MediaRecord | null, after: MediaRecord | null
): Promise<void> {
	await checkMediaRecord(site, expected, before);
	if (after) {
		publishFile(site, journal(site), Buffer.from(JSON.stringify(after)), 0o600, () => permitted(site, before));
	} else {
		permitted(site, before);
		unlinkSync(journal(site));
	}
}

/** 미리 대조할 때에는 폴더도 만들지 않는다. 링크나 중첩 저장소 너머로 나가지 않는다. */
export function destination(site: Checkout, path: string, create: boolean): string | null {
	checkAnchor(site);
	const parts = path.split('/');
	const leaf = parts.pop();
	if (!leaf) throw changed();
	let dir = site.root;
	for (const part of parts) {
		dir = join(dir, part);
		if (!lstatSync(dir, { throwIfNoEntry: false })) {
			if (!create) return null;
			mkdirSync(dir);
		}
		if (!lstatSync(dir).isDirectory() || realpathSync.native(dir) !== dir ||
			lstatSync(join(dir, '.git'), { throwIfNoEntry: false })) throw changed();
	}
	return join(dir, leaf);
}

type Item = PreparedMedia['files'][number];

const visualFields = {
	sha256: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)), size: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
	type: v.pipe(v.string(), v.regex(/^(image|video)\//)),
	source: v.exactOptional(v.pipe(v.string(), v.check((text) => !!text.trim())))
};
const savedVisual = v.looseObject(visualFields);
const measuredVisual = v.strictObject(visualFields);

/** 기기에서 잰 그림·영상과 기존 메타의 필수값을 대조한다. 추가 칸은 읽기만 하고 중복 키나 다른 출처는 거절한다. */
export function matchesMediaMeta(stored: string, measured: string): boolean {
	try {
		const prior: unknown = JSON.parse(stored);
		const next: unknown = JSON.parse(measured);
		return v.is(savedVisual, prior) && v.is(measuredVisual, next) &&
			fieldCount(stored) === fieldCount(JSON.stringify(prior)) && fieldCount(measured) === Object.keys(next).length &&
			prior.sha256 === next.sha256 && prior.size === next.size && prior.type === next.type &&
			(next.source === undefined || next.source === prior.source);
	} catch {
		return false;
	}
}

/**
 * 명령과 중단 기록에는 바이트에서 얻은 표준 메타만 쓴다. 실제 파일을 대조할 때만 시작 커밋의 원문을 맞춰 쓴다.
 * 추가 칸이 있는 미추적 파일이나 사용자가 고친 메타를 기존 등록으로 간주하지 않는다.
 */
export function mediaFileAtBase(site: Checkout, before: ReadonlyTree, item: Item): Item {
	const entry = before.get(item.path);
	if (!entry || !item.path.startsWith('media/meta/') || entry.oid === blobName(site, Buffer.from(item.text))) return item;
	const file = destination(site, item.path, false);
	const prior = file && regularFile(file);
	if (entry.mode !== '100644' || !prior || prior.mode !== entry.mode || blobName(site, prior.bytes) !== entry.oid) {
		throw new Error('저장된 매체 메타와 작업 사본이 다릅니다. ' + item.path);
	}
	const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(prior.bytes);
	if (!matchesMediaMeta(text, item.text)) throw new Error('기존 매체 메타의 해시·크기·형식과 출처를 확인하세요. ' + item.path);
	return { path: item.path, text };
}

/** 같은 파일에 한해서만 건너뛴다. 원문이 같아도 실행 파일은 받지 않는다. */
function existing(file: string, item: Item): boolean {
	const prior = regularFile(file);
	if (!prior) return false;
	if (prior.mode !== '100644' || !Buffer.from(prior.bytes).equals(Buffer.from(item.text))) {
		throw new Error('있던 매체 파일을 그대로 두었습니다. ' + item.path);
	}
	return true;
}

/** 준비 도중 실패해도 먼저 놓은 파일이 없도록 모든 자리를 먼저 본다. */
export function checkDestinations(site: Checkout, before: ReadonlyTree, plan: PreparedMedia): void {
	for (const file of plan.files) {
		const item = mediaFileAtBase(site, before, file);
		const path = destination(site, item.path, false);
		if (path) existing(path, item);
	}
}

/** CLI가 link와 unlink 사이에 끝났을 때, 자신이 남긴 같은 inode의 임시 이름만 뗀다. */
function stagedFile(site: Checkout, token: string, item: Item): string {
	const key = createHash('sha256').update(item.path).update('\0').update(item.text).digest('hex');
	return join(site.gitDir, 'hub-media-file-' + token + '-' + key);
}

/** 재시도 시 같은 임시 파일의 링크뿐인지 확인한다. 다른 하드 링크는 그대로 둔다. */
export function releaseStaging(site: Checkout, record: MediaRecord, plan: PreparedMedia): void {
	expectRecord(site, record);
	for (const item of plan.files) {
		const temporary = stagedFile(site, record.token, item);
		const stage = lstatSync(temporary, { throwIfNoEntry: false, bigint: true });
		if (!stage) continue;
		expectRecord(site, record);
		const path = destination(site, item.path, false);
		const current = path && lstatSync(path, { throwIfNoEntry: false, bigint: true });
		if (!stage.isFile() || (stage.nlink !== 1n &&
			(stage.nlink !== 2n || !current || current.dev !== stage.dev || current.ino !== stage.ino))) throw changed();
		unlinkSync(temporary);
	}
}

/** 임시 바이트를 작업 트리 밖에서 완성하고, 빈 이름에만 건다. EEXIST 때도 덮어쓰지 않는다. */
function placeMediaFile(site: Checkout, token: string, item: Item, confirm: () => void): void {
	confirm();
	const file = destination(site, item.path, true);
	if (!file) throw changed();
	if (existing(file, item)) return;
	const temporary = stagedFile(site, token, item);
	const fd = openSync(temporary, 'wx', 0o600);
	try {
		writeFileSync(fd, item.text, { flush: true });
		fchmodSync(fd, 0o644);
		confirm();
		if (destination(site, item.path, false) !== file) throw changed();
		linkSync(temporary, file);
	} finally {
		closeSync(fd);
		unlinkSync(temporary);
	}
}

/** 시작 커밋에 없는 파일만 놓는다. 기존 메타는 승인 뒤 사라져도 표준 원문으로 다시 만들지 않는다. */
export function placeMediaFiles(site: Checkout, before: ReadonlyTree, record: MediaRecord): void {
	if (!record.plan) throw changed();
	const stamp = lstatSync(journal(site), { bigint: true });
	expectRecord(site, record);
	const confirm = () => {
		checkAnchor(site);
		const now = lstatSync(journal(site), { bigint: true });
		if (now.dev !== stamp.dev || now.ino !== stamp.ino || now.ctimeNs !== stamp.ctimeNs) throw changed();
	};
	for (const file of record.plan.files) {
		if (!before.has(file.path)) placeMediaFile(site, record.token, file, confirm);
	}
}
