/** Git이 워크트리 등록을 지워도 남도록 공용 Git 폴더에 기록한다. 모든 경로는 확인한 라이브에서 다시 만든다. */
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, realpathSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import * as v from 'valibot';
import { sameLocation } from './record-location.server.ts';
import { checkAnchor, checkoutIdentity, type Checkout } from './checkout.server.ts';
import { experimentName } from './sync-refs.server.ts';
import { publishFile, regularFile } from './worktree.server.ts';
import { ObjectName } from './write.values.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

const schema = v.strictObject({
	version: v.literal(1), name: v.string(), source: v.string(), identity: v.string(),
	admin: v.pipe(v.string(), v.regex(/^[a-z0-9-]+$/)), owner: v.picklist(['files', 'hub']),
	registration: v.string(), head: v.string(), id: v.pipe(v.string(), v.regex(/^[a-f0-9]{32}$/)),
	archivedAt: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
	step: v.picklist(['move', 'publish', 'verify', 'remove', 'branch', 'owner', 'done', 'stopped']),
	attempts: v.pipe(v.array(v.string()), v.maxLength(3))
});
export type DropRecord = v.InferOutput<typeof schema>;

type Home = Pick<Checkout, 'root' | 'commonDir'>;
export const changed = () => new Error('버리기 대상이나 보관 기록이 달라졌습니다. 실험과 보관 상태를 확인하세요.');
export const exists = (path: string) => !!lstatSync(path, { throwIfNoEntry: false });
export const digest = (text: string) => createHash('sha256').update(text).digest('hex');
export const trashRef = ({ name, archivedAt, id }: Pick<DropRecord, 'name' | 'archivedAt' | 'id'>) =>
	'refs/hub/trash/' + name + '/' + archivedAt + '-' + id;

export function locations(live: Home, record: DropRecord) {
	const parent = live.root + '.workspaces';
	return {
		original: join(parent, record.name), moved: join(parent, '.hub-drop-' + record.id),
		gitDir: join(live.commonDir, 'worktrees', record.admin), branch: 'refs/heads/' + record.name
	};
}

function directory(live: Home, create = false): string | null {
	const path = join(live.commonDir, 'presentation-hub-drops');
	if (!exists(path)) {
		if (!create) return null;
		mkdirSync(path, { mode: 0o700 });
	}
	if (!lstatSync(path).isDirectory() || realpathSync.native(path) !== path) throw changed();
	return path;
}

export function pendingNames(live: WriterCheckout): string[] {
	if (live.branch !== 'main') throw changed();
	const dir = directory(live);
	const names = dir ? readdirSync(dir).sort() : [];
	if (names.some((name) => !experimentName(name))) throw changed();
	return names;
}

/** 손상이나 링크도 감시와 새 저장을 막는다. */
export function dropPending(live: WriterCheckout, name: string): boolean {
	if (!experimentName(name)) return false;
	try {
		const dir = directory(live);
		return !!dir && exists(join(dir, name));
	} catch {
		return true;
	}
}

function encode(live: Home, record: DropRecord) {
	const data = JSON.stringify(record);
	return JSON.stringify({ check: digest(live.commonDir + '\0' + live.root + '\0' + data), record });
}

function raw(live: Home, name: string): string | null {
	if (!experimentName(name)) throw changed();
	const dir = directory(live);
	const file = dir && regularFile(join(dir, name));
	return file ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(file.bytes) : null;
}

/** 쓰다 만 파일이나 다른 기기·다른 실험에서 옮긴 기록을 복구에 쓰지 않는다. */
function decode(live: Home, name: string, text: string | null): DropRecord {
	if (!text) throw changed();
	const parsed: unknown = JSON.parse(text);
	if (!parsed || typeof parsed !== 'object' || !('record' in parsed)) throw changed();
	const record = v.parse(schema, parsed.record);
	const { head, attempts, step } = record;
	const format = head.length === 40 ? 'sha1' : 'sha256';
	if (name !== record.name || !experimentName(name) || !record.registration || encode(live, record) !== text ||
		![head, ...attempts].every((id) => ObjectName.parse(id, format)) ||
		(step === 'move') !== (attempts.length === 0) || (step === 'stopped' && attempts.length !== 3)) throw changed();
	return record;
}

/** 정리 쪽은 하나라도 읽을 수 없으면 정리 전체를 보류한다. ref 생성 전에도 보호 대상이다. */
export function protectedDropRefs(live: WriterCheckout): Set<string> {
	const moved = new Set<string>();
	const refs = new Set(pendingNames(live).map((name) => {
		const record = decode(live, name, raw(live, name));
		const site = { ...live, ref: 'refs/heads/main', identity: checkoutIdentity(live.root, live.gitDir, live.commonDir) };
		checkAnchor(site);
		if (!sameLocation(site, record.source)) throw changed();
		moved.add(locations(live, record).moved);
		return trashRef(record);
	}));
	// 이동한 폴더에 대응하는 기록 자체를 잃었으면 기한을 계산할 근거도 없다.
	const parent = live.root + '.workspaces';
	if (exists(parent) && (realpathSync.native(parent) !== parent || readdirSync(parent).some((name) =>
		/^\.hub-drop-[a-f0-9]{32}$/.test(name) && !moved.has(join(parent, name))))) throw changed();
	return refs;
}

export function loadDrop(live: Checkout, name: string): DropRecord {
	checkAnchor(live);
	const record = decode(live, name, raw(live, name));
	if (!sameLocation(live, record.source) || !ObjectName.parse(record.head, live.format)) throw changed();
	return record;
}

export function expectDrop(live: Checkout, record: DropRecord) {
	checkAnchor(live);
	if (raw(live, record.name) !== encode(live, record)) throw changed();
}

/** 후보 OID를 ref 이동보다 먼저, 삭제 의도를 해당 삭제보다 먼저 기록한다. */
export function saveDrop(live: Checkout, prior: DropRecord | null, next: DropRecord): DropRecord {
	checkAnchor(live);
	const text = encode(live, next);
	decode(live, next.name, text);
	const dir = directory(live, true);
	if (!dir || !publishFile(live, join(dir, next.name), Buffer.from(text), 0o600,
		() => raw(live, next.name) === (prior ? encode(live, prior) : null))) throw changed();
	return next;
}

export function clearDrop(live: Checkout, record: DropRecord) {
	expectDrop(live, record);
	const dir = directory(live);
	if (!dir) throw changed();
	unlinkSync(join(dir, record.name));
}
