/** 같은 쓰기 큐에서 보관 ref와 해당 기기의 매체를 한 번에 판정한다. */
import { devNull } from 'node:os';
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { bindCheckout, type Checkout } from './checkout.server.ts';
import { cleanWorktrees, readTips, type Tip } from './cleanup-refs-state.server.ts';
import { blobName, treeOf, type Tree } from './objects.server.ts';
import type { MediaFile } from './ports.ts';
import { experimentName } from './sync-refs.server.ts';
import { ObjectName } from './write.values.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

type Archive = { name: string; ref: string; commit: string; archivedAt: number };
type Review = { keep: string[]; finish(): Promise<() => void> };
type Entry = { category: 'media' | 'trash-ref'; name: string; deletedAt: string };
type Held = (reason?: string) => void;
type Timing = { now?: () => number; retentionMs?: number };

export type CleanupMediaPorts = {
	plan(files: readonly MediaFile[]): readonly { sha256: string }[];
	protectedDropRefs(live: WriterCheckout): Set<string>;
	readDropArchive(live: WriterCheckout, ref: string, commit: string): Promise<Archive>;
	cleanupDeviceMedia(live: WriterCheckout, before: number, review: (ready: () => void) => Promise<Review>, held?: Held): Promise<string[]>;
	/** 이번 회차를 미룬 까닭과 경로. 확인하지 못한 까닭이 분명하지 않으면 인자 없이 부른다. */
	held?: Held;
};

const archiveName = /^refs\/hub\/trash\/([a-z0-9-]+)\/(\d+)-[0-9a-f]{32}$/;
const uncertain = () => new Error('정리 조건을 확인할 수 없습니다.');

/** JSON에서 나중에 나온 같은 키에 가려진 값과 이스케이프된 참조까지 검사한다. */
function references(bytes: Uint8Array, found: Set<string>) {
	const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	JSON.parse(text);
	for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"/g)) {
		const value: string = JSON.parse(token);
		if (!value.startsWith('media:')) continue;
		if (!/^media:[a-f0-9]{64}$/.test(value)) throw uncertain();
		found.add(value.slice(6));
	}
}

/**
 * 흡수하기 전의 자료는 형식을 정하지 않은 자리라 JSON으로 읽히지 않는 글도 있다. 글에 적힌 해시만 찾고 멈추지 않는다.
 * 앞의 검사처럼 이스케이프를 풀고, UTF-16으로 저장한 글도 놓치지 않게 빈 바이트를 뺀다.
 */
function mentions(bytes: Buffer, found: Set<string>) {
	const text = bytes.toString('latin1').replaceAll('\0', '')
		.replace(/\\u([0-9a-f]{4})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)));
	for (const [, hash] of text.matchAll(/media:([a-f0-9]{64})/g)) found.add(hash);
}

/** 한 커밋의 본문을 묶어서 한 번에 읽는다. 순서·경계·해시가 하나라도 다르면 부분 결과를 쓰지 않는다. */
async function contents(site: Checkout, tree: Tree) {
	const entries = [...tree].filter(([path]) => /^media(\/(meta|derived)(\/|$)|$)/i.test(path) ||
		/^(decks|library|scenes|themes)\/.*\.json$/i.test(path));
	if (!entries.length) return [];
	const input = entries.map(([, entry]) => entry.oid + '\n').join('');
	const batch = await gitBytes(site.root, ['cat-file', '--batch'], { input });
	let offset = 0;
	const files = entries.map(([path, entry]) => {
		const end = batch.indexOf(10, offset);
		const [oid, type, length, ...extra] = batch.toString('utf8', offset, end).split(' ');
		if (end < 0 || extra.length || oid !== entry.oid || type !== 'blob' || !/^\d+$/.test(length)) throw uncertain();
		const bytes = batch.subarray(end + 1, end + 1 + Number(length));
		offset = end + 1 + bytes.length;
		if (bytes.length !== Number(length) || batch[offset++] !== 10 || blobName(site, bytes) !== oid) throw uncertain();
		return { path, mode: entry.mode, bytes };
	});
	if (offset !== batch.length) throw uncertain();
	return files;
}

/**
 * 동기화와 같은 판정으로 미사용 등록분과 모든 정책 판을 보호한다. 메타가 빠진 덱·항목도 고아로 세지 않는다.
 * 흡수하기 전의 자료가 가리키는 매체는 등록 기록이 없어도 남긴다.
 */
async function protectedMedia(site: Checkout, tree: Tree, plan: CleanupMediaPorts['plan']) {
	const files = [];
	const required = new Set<string>();
	const mentioned = new Set<string>();
	for (const file of await contents(site, tree)) {
		if (file.path.startsWith('library/inbox/')) mentions(file.bytes, mentioned);
		else if (!/^media(\/|$)/i.test(file.path)) references(file.bytes, required);
		else {
			files.push(file);
			const meta = /^media\/meta\/[0-9a-f]{2}\/([0-9a-f]{64})\.json$/.exec(file.path);
			if (meta) required.add(meta[1]);
		}
	}
	const hashes = new Set(plan(files).map(({ sha256 }) => sha256));
	for (const hash of required) if (!hashes.has(hash)) throw uncertain();
	return new Set([...hashes, ...mentioned]);
}

/** 커밋의 날짜로 기한을 짐작하지 않는다. 모르는 형식의 보관 ref는 영구 보존한다. */
async function expired(live: WriterCheckout, tip: Tip, ports: CleanupMediaPorts, before: number) {
	const match = archiveName.exec(tip.ref);
	if (!match || !experimentName(match[1])) return false;
	const record = await ports.readDropArchive(live, tip.ref, tip.commit);
	if (record.name !== match[1] || record.ref !== tip.ref || record.commit !== tip.commit ||
		!Number.isSafeInteger(record.archivedAt) || record.archivedAt < 0 || String(record.archivedAt) !== match[2]) {
		throw uncertain();
	}
	return record.archivedAt < before;
}

/** 이미 본 직접 참조를 모두 조건으로 건다. 원격 HEAD 같은 별칭은 그 대상의 원래 값으로 검사한다. */
async function expire(site: Checkout, tips: Map<string, Tip>, remove: Set<string>) {
	const commands = [];
	for (const { ref, commit, alias } of tips.values()) {
		if (!alias) commands.push((remove.has(ref) ? 'delete ' : 'verify ') + ref + ' ' + commit);
	}
	await gitBytes(site.root, ['-c', 'core.hooksPath=' + devNull, 'update-ref', '--no-deref', '--stdin'], {
		input: commands.join('\n') + '\n'
	});
}

/** 기기 포트가 writeInTurn 안에서 목록을 고정한 뒤 이 함수를 부르고, 바이트를 확인한 뒤 finish를 부른다. */
async function reviewRefs(
	live: WriterCheckout, ports: CleanupMediaPorts, before: number, ready: () => void, deleted: string[]
): Promise<Review> {
	const site = await bindCheckout(live);
	if (live.branch !== 'main' || await gitText(site.root, ['rev-parse', '--is-shallow-repository']) !== 'false') throw uncertain();
	function idle() {
		if (ports.protectedDropRefs(live).size !== 0) throw uncertain();
		ready();
	}
	idle();
	const { tips, check } = await readTips(site);
	const config = await gitText(site.root, ['config', '--local', '--name-only', '-z', '--list']);
	if (config.split('\0').some((key) => /^(extensions\.partialclone|remote\..+\.(promisor|partialclonefilter))$/i.test(key))) {
		throw uncertain();
	}
	const trees = new Map<string, Tree>();
	const media = new Map<string, Set<string>>();
	const keep = new Set<string>();
	const remove = new Set<string>();
	for (const tip of tips.values()) {
		let hashes = media.get(tip.commit);
		if (!hashes) {
			const id = ObjectName.parse(tip.commit, site.format);
			if (!id) throw uncertain();
			const tree = await treeOf(site, id);
			trees.set(tip.commit, tree);
			hashes = await protectedMedia(site, tree, ports.plan);
			media.set(tip.commit, hashes);
		}
		if (await expired(live, tip, ports, before)) remove.add(tip.ref);
		else for (const hash of hashes) keep.add(hash);
	}
	const clean = await cleanWorktrees(site, tips, trees, (reason) => ports.held?.(reason));
	return {
		keep: [...keep],
		async finish() {
			for (const tip of tips.values()) {
				if (remove.has(tip.ref) && !await expired(live, tip, ports, before)) throw uncertain();
			}
			idle();
			clean();
			check();
			if (remove.size) {
				await expire(site, tips, remove);
				deleted.push(...remove);
			}
			// 새로 생긴 브랜치는 앞선 트랜잭션의 verify 대상에 없다. 지운 것 외에 하나라도 다르면 멈춘다.
			const after = await readTips(site);
			if (after.tips.size !== tips.size - remove.size) throw uncertain();
			for (const { ref, commit, alias } of after.tips.values()) {
				const was = tips.get(ref);
				if (remove.has(ref) || !was || was.commit !== commit || was.alias !== alias) throw uncertain();
			}
			return () => {
				idle();
				clean();
				after.check();
			};
		}
	};
}

/** 승인된 라이브로만 호출한다. 일부 성공 뒤에 중단되어도 실제로 지운 이름만 돌려준다. */
export async function cleanupMediaAndRefs(
	live: WriterCheckout, ports: CleanupMediaPorts, { now = Date.now, retentionMs = 30 * 86_400_000 }: Timing = {}
): Promise<Entry[]> {
	const at = now();
	if (!Number.isSafeInteger(at) || at <= 0 || at > 8_640_000_000_000_000 ||
		!Number.isSafeInteger(retentionMs) || retentionMs <= 0 || at <= retentionMs) return [];
	const deletedAt = new Date(at).toISOString();
	const refs: string[] = [];
	const before = at - retentionMs;
	const files = await ports.cleanupDeviceMedia(live, before, (ready) => reviewRefs(live, ports, before, ready, refs), ports.held);
	const entries: Entry[] = [];
	for (const name of refs) entries.push({ category: 'trash-ref', name, deletedAt });
	for (const name of files) entries.push({ category: 'media', name, deletedAt });
	return entries;
}
