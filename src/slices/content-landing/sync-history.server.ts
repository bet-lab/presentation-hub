/** 라이브의 마지막 회차만 기기에 보존한다. 워크트리나 원격 브랜치에 상태 파일을 넣지 않는다. */
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import * as v from 'valibot';
import { bindCheckout, checkAnchor, readHead, statNamed, type Checkout } from './checkout.server.ts';
import { readTransferCommandResponse } from './command-transfer.wire.ts';
import { advances } from './objects.server.ts';
import { freshSync, locationRecord, rememberLocation, sameLocation } from './record-location.server.ts';
import { syncChecks } from './sync-checks.server.ts';
import { bindSync, remoteName, tracking } from './sync-refs.server.ts';
import { afterCheck, checkInterrupted, checkRejected, retryingFetch, type CheckBackoff, type ScheduledReport } from './sync-schedule.server.ts';
import type { SyncReport } from './sync-flow.server.ts';
import { publishFile, regularFile, replacedFile } from './worktree.server.ts';
import { ObjectName } from './write.values.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

declare const __HUB_BUILD__: { revision: string | null };
const revisionOfBuild = typeof __HUB_BUILD__ === 'undefined' ? null : __HUB_BUILD__.revision;
type Snapshot = { sent?: string | null; report: SyncReport | null; lastSyncedAt: string | null; recheck?: true; backoff?: CheckBackoff };
export type SyncHistory = {
	initial: Snapshot;
	current(): boolean;
	pending(): Promise<boolean>;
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
	if (JSON.stringify(value) !== raw || parsed?.state !== 'sync') throw new Error('동기화 기록을 확인하세요.');
	if (!sameLocation(site, value.identity)) {
		if (parsed.report.state === 'synced' && freshSync(site, value.identity)) return { report: null, lastSyncedAt: null };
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
	if (report.state === 'synced') return { sent: report.head, report: report.head === head.text ? report : null, lastSyncedAt };
	return { report, lastSyncedAt };
}

// 이전 판이 읽는 엄격한 회차 형식은 바꾸지 않는다. 회차 원문과 대조할 수 있는 대기 조건과 덱 진단만 보충한다.
const checkSchema = v.strictObject({
	checks: v.fallback(v.optional(syncChecks), undefined),
	revision: v.nullable(v.pipe(v.string(), v.regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/))),
	result: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)), periods: v.picklist([1, 2, 4, 8])
});
/** 다시 검사할 때만 정하는 보조 기록이다. 정전으로 비거나 깨졌으면 없는 것으로 보고, 다음 검사 결과가 덮어쓴다. */
function priorCheck(receipt: string | null) {
	try {
		return receipt === null ? null : v.parse(checkSchema, JSON.parse(receipt));
	} catch {
		return null;
	}
}

/** 회차를 만들 때와 명령 응답으로 검증할 때 필드의 삽입 순서가 다르다. */
function resultKey({ state, stage, problem, retry, head, remote, experiment }: ScheduledReport, at: string | null) {
	return createHash('sha256').update(JSON.stringify([state, stage, problem, retry, head, remote, experiment, at])).digest('hex');
}

/** 시작 복구가 끝난 큐 안에서 연다. 다른 프로세스나 사람이 바꾼 기록은 원래 값과 대조해 보존한다. */
export async function openSyncHistory(live: WriterCheckout, remote: string, now = Date.now, revision = revisionOfBuild): Promise<SyncHistory> {
	const site = await bindCheckout(live);
	/** 이름이 틀린 원격에는 추적 브랜치가 없다. 기록은 그대로 열어, 받기에 실패한 까닭을 남기고 보낼 변경도 센다. */
	const tracked = async () => remoteName(remote) ? (await tracking(await bindSync({ live, remote }))).get('main') : undefined;
	const slot = createHash('sha256').update(remote).digest('hex');
	const path = join(site.gitDir, 'hub-sync-' + slot + '.json');
	const check = join(site.gitDir, 'hub-check-' + slot + '.json');
	const read = (source = path) => {
		checkAnchor(site);
		const file = regularFile(source);
		return file ? new TextDecoder('utf-8', { fatal: source === path, ignoreBOM: true }).decode(file.bytes) : null;
	};
	let raw = read();
	let receipt = read(check);
	const prior = priorCheck(receipt);
	if (raw === null && locationRecord(site) !== undefined) rememberLocation(site);
	const initial = await restore(site, raw);
	let position = locationRecord(site);
	const last = initial.report;
	// 첫 회차 전이나 실패 뒤에는 마지막으로 확인한 원격에 이미 들어 있는 라이브를 보내려는 변경으로 세지 않는다.
	let sent = initial.sent;
	if (!sent) {
		const tip = ObjectName.parse(await tracked().catch(() => null), site.format);
		const head = await readHead(site);
		sent = tip && tip.text !== head.text && !await advances(site, head, tip) ? tip.text : head.text;
	}
	if (last && checkRejected(last) && prior?.checks && prior.result === resultKey(last, initial.lastSyncedAt)) {
		last.checks = prior.checks;
	}
	if (last && checkRejected(last) && (!prior || prior.revision !== revision || prior.result !== resultKey(last, initial.lastSyncedAt))) {
		initial.recheck = true;
	}
	// 가져오기에 실패한 회차는 검사 기록을 건드리지 않는다. 같은 판에서 다시 두 커밋을 확인한 뒤에만 배수를 잇는다.
	if (last && prior && prior.revision === revision && (retryingFetch(last) ||
		(checkInterrupted(last) && prior.result === resultKey(last, initial.lastSyncedAt)))) {
		initial.backoff = { periods: prior.periods, matches: (result) => prior.result === resultKey(result, initial.lastSyncedAt) };
	}
	let backoff = initial.backoff ?? (last ? afterCheck(last) : undefined);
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
			return read() === raw && read(check) === receipt && (position === undefined || locationRecord(site) === position) && sameLocation(site, site.identity);
		} catch {
			return false;
		}
	}

	/** 회차는 예약기에서 하나씩 실행한다. 성공 시각은 기기 기록과 화면에 같은 값을 사용한다. */
	function record(report: SyncReport) {
		if (!current()) throw new Error('동기화 기록이 바뀌었습니다.');
		rememberLocation(site);
		position ??= locationRecord(site);
		const stamp = report.state === 'synced' ? new Date(now()).toISOString() : lastSyncedAt;
		// 최종본과 테마의 진단은 이번 회차에만 보인다. 이전 허브도 읽는 1판의 칸만 기록한다.
		const { state, stage, problem, retry, head, remote, experiment } = report;
		const saved = { state, stage, problem, retry, head, remote, experiment };
		const next = JSON.stringify({ version: 1, identity: site.identity, report: saved, lastSyncedAt: stamp });
		if (!publishFile(site, path, Buffer.from(next), 0o600, current)) throw new Error('동기화 기록이 바뀌었습니다.');
		raw = next;
		backoff = afterCheck(report, backoff);
		lastSyncedAt = stamp;
		if (state === 'synced') sent = head;
		if (checkRejected(report) || checkInterrupted(report)) {
			const proof = JSON.stringify({ revision, result: resultKey(report, stamp), periods: backoff?.periods ?? 1, checks: report.checks });
			if (!publishFile(site, check, Buffer.from(proof), 0o600, current)) throw new Error('검사 기록이 바뀌었습니다.');
			receipt = proof;
		}
	}
	// 최근의 쓰기 허가만으로 성공을 추측하지 않는다. Git이 따로 둔 ref 두 개를 직접 읽어 같은 비교만 나눠 쓴다.
	function loose(ref: string) {
		const file = join(site.commonDir, ref);
		if ((statNamed(file)?.size ?? 0n) > 128n) return null;
		const data = replacedFile(file);
		return data && ObjectName.parse(new TextDecoder().decode(data.bytes).trimEnd(), site.format)?.text;
	}
	async function compare() {
		const head = await readHead(site);
		if (head.text === sent) return false;
		const tip = ObjectName.parse(await tracked(), site.format);
		return !tip || (tip.text !== head.text && !await advances(site, head, tip));
	}
	let lastRead: { key: string; result: Promise<boolean> } | undefined;
	async function pending(): Promise<boolean> {
		// 틀린 이름은 다른 ref의 자리를 가리킬 수 있어 경로로 쓰지 않는다.
		const known = () => remoteName(remote) ? loose('refs/remotes/' + remote + '/main') : null;
		for (let attempt = 0; attempt < 3; attempt++) {
			checkAnchor(site);
			const head = loose(site.ref);
			if (head && head === sent) return false;
			const tip = known();
			const key = [head, tip, sent].join('/');
			if (lastRead?.key !== key) lastRead = { key, result: compare() };
			const read = lastRead;
			let value: boolean;
			try {
				value = await read.result;
			} catch (error) {
				if (lastRead === read) lastRead = undefined;
				throw error;
			}
			// 묶인 ref는 진행 중인 조회만 공유한다. Git을 기다리는 동안 저장이나 받기가 끝났으면 새 판을 확인한다.
			if ((!head || !tip) && lastRead === read) lastRead = undefined;
			checkAnchor(site);
			if (key === [loose(site.ref), known(), sent].join('/')) return value;
		}
		throw new Error('라이브 커밋이 다시 바뀌었습니다.');
	}
	return { initial, current, pending, record, now: () => lastSyncedAt ? Date.parse(lastSyncedAt) : now() };
}
