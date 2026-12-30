/** 라이브의 마지막 회차만 기기에 보존한다. 워크트리나 원격 브랜치에 상태 파일을 넣지 않는다. */
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import * as v from 'valibot';
import { bindCheckout, checkAnchor, readHead, type Checkout } from './checkout.server.ts';
import { readTransferCommandResponse } from './command-transfer.wire.ts';
import { advances } from './objects.server.ts';
import { locationRecord, rememberLocation, sameLocation } from './record-location.server.ts';
import type { SyncReport } from './sync-flow.server.ts';
import { publishFile, regularFile } from './worktree.server.ts';
import { ObjectName } from './write.values.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

type Snapshot = { report: SyncReport | null; lastSyncedAt: string | null };
export type SyncHistory = {
	initial: Snapshot;
	current(): boolean;
	record(report: SyncReport): void;
	now(): number;
};

const schema = v.strictObject({
	version: v.literal(1), identity: v.string(), report: v.unknown(),
	lastSyncedAt: v.nullable(v.pipe(v.string(), v.isoTimestamp(), v.endsWith('Z'), v.check((value) => Number.isFinite(Date.parse(value)))))
});

/** 손상된 기록 때문에 로컬 편집을 막지 않는다. 기록을 임의로 덮어쓰거나 자동 전송하지 않는다. */
export const unsafeHistory: SyncReport = {
	state: 'stopped', stage: 'land', problem: 'journal', retry: 'manual', head: null, remote: null, experiment: null
};

/** 다른 기기·판의 기록, 중복 키, 허용하지 않는 응답과 임의의 경로는 복원하지 않는다. */
async function restore(site: Checkout, raw: string | null): Promise<Snapshot> {
	if (raw === null) return { report: null, lastSyncedAt: null };
	const value = v.parse(schema, JSON.parse(raw));
	const parsed = readTransferCommandResponse({ state: 'sync', report: value.report });
	if (!sameLocation(site, value.identity) || JSON.stringify(value) !== raw || parsed?.state !== 'sync') {
		throw new Error('동기화 기록을 확인하세요.');
	}
	const { report } = parsed;
	const head = await readHead(site);
	const lastSyncedAt = value.lastSyncedAt;
	// 반영 뒤 다음 회차 전에 끝났어도 이미 라이브에 들어온 충돌 커밋은 또 반영할 필요가 없다.
	if (report.retry === 'land') {
		const incoming = ObjectName.parse(report.remote, site.format);
		if (!incoming) throw new Error('충돌 실험의 시작 커밋을 확인하세요.');
		if (incoming.text === head.text || await advances(site, incoming, head)) return { report: null, lastSyncedAt };
	}
	if (report.state === 'synced' && report.head !== head.text) return { report: null, lastSyncedAt };
	return { report, lastSyncedAt };
}

/** 시작 복구가 끝난 큐 안에서 연다. 다른 프로세스나 사람이 바꾼 기록은 원래 값과 대조해 보존한다. */
export async function openSyncHistory(live: WriterCheckout, remote: string, now = Date.now): Promise<SyncHistory> {
	const site = await bindCheckout(live);
	const slot = createHash('sha256').update(remote).digest('hex');
	const path = join(site.gitDir, 'hub-sync-' + slot + '.json');
	const read = () => {
		checkAnchor(site);
		const file = regularFile(path);
		return file ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(file.bytes) : null;
	};
	let raw = read();
	if (raw === null && locationRecord(site) !== undefined) rememberLocation(site);
	let position = locationRecord(site);
	const initial = await restore(site, raw);
	// 다른 쓰기가 먼저 위치를 기록해도 v1 진단에 쓰인 번호를 잃지 않는다.
	if (raw !== null) {
		const previous = v.parse(schema, JSON.parse(raw));
		if (read() !== raw) throw new Error('동기화 기록이 바뀌었습니다.');
		rememberLocation(site, previous.identity);
		position ??= locationRecord(site);
		// 복구로 옛 판을 다시 띄우거나 설치 점검을 먼저 해도 마지막 성공 시각과 같은 판정을 읽는다.
		if (previous.identity !== site.identity) {
			const next = JSON.stringify({ ...previous, identity: site.identity });
			if (!publishFile(site, path, Buffer.from(next), 0o600, current)) throw new Error('동기화 기록이 바뀌었습니다.');
			raw = next;
		}
	}
	let lastSyncedAt = initial.lastSyncedAt;

	/** 원격을 열기 전과 결과를 기록하기 직전에 같은 기록인지 다시 확인한다. */
	function current() {
		try {
			return read() === raw && (position === undefined || locationRecord(site) === position) && sameLocation(site, site.identity);
		} catch {
			return false;
		}
	}

	/** 생성·교체는 기존 쓰기 큐 안에서만 한다. 성공 시각은 기기 기록과 화면에 같은 값을 사용한다. */
	function record(report: SyncReport) {
		if (!current()) throw new Error('동기화 기록이 바뀌었습니다.');
		rememberLocation(site);
		position ??= locationRecord(site);
		const stamp = report.state === 'synced' ? new Date(now()).toISOString() : lastSyncedAt;
		const next = JSON.stringify({ version: 1, identity: site.identity, report, lastSyncedAt: stamp });
		if (!publishFile(site, path, Buffer.from(next), 0o600, current)) throw new Error('동기화 기록이 바뀌었습니다.');
		raw = next;
		lastSyncedAt = stamp;
	}
	return { initial, current, record, now: () => lastSyncedAt ? Date.parse(lastSyncedAt) : now() };
}
