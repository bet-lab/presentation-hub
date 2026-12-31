/** 쓰기 큐 안에서 허가와 앞선 쓰기의 복구를 마친 호출자가 실행하는 동기화·공유 연산. */
import type { SyncChecks } from './sync-checks.server.ts';
import { readHead } from './checkout.server.ts';
import { missingFinalThemes } from './theme-check.server.ts';
import { logFailure } from './failure-log.server.ts';
import { readExperiment } from './land-merge.server.ts';
import { landCommit, type LandPorts, type LandReport } from './land.server.ts';
import { readTransferFiles } from './committed-files.server.ts';
import type { MediaFile, RequestPorts } from './ports.ts';
import { introducedRequestIssues, issueLine } from './request-history.server.ts';
import { bindSync, experimentName, tracking, type SharedRef, type SyncSite, type SyncTarget } from './sync-refs.server.ts';
import { connect } from './sync-remote.server.ts';
import { ObjectName } from './write.values.ts';

export { listShared, type SharedRef, type SyncTarget } from './sync-refs.server.ts';

export type SyncObject = { sha256: string; size: number; type: string };
export type SyncMedia = {
	readRequests?: RequestPorts['read'];
	sameRequest?: RequestPorts['sameRequest'];
	/** carried는 커밋이 바이트까지 담은 매체의 해시와 크기다. 나를 목록에서 뺀다. */
	plan: (
		files: readonly MediaFile[], library: readonly MediaFile[], decks: readonly MediaFile[], themes: readonly MediaFile[],
		carried: ReadonlyMap<string, number>
	) => SyncObject[];
	download: (objects: readonly SyncObject[]) => Promise<void>;
	upload: (objects: readonly SyncObject[]) => Promise<void>;
	/** 이 기기가 가졌고 저장소가 받는 것만 올린다. 나머지는 실패로 보지 않고 건너뛴다. */
	offer: (objects: readonly SyncObject[]) => Promise<void>;
	/** 나르다 실패한 까닭이다. offline은 저장소에 닿지 못함, absent는 다른 허브가 아직 올리지 않음, oversize는 저장소가 받지 않는 크기다. */
	problem: (error: unknown) => MediaProblem;
	/** 서버 로그에 적을 까닭이다. 매체의 해시는 넣고, 기기 경로와 원격 주소는 넣지 않는다. */
	reason: (error: unknown) => string;
	/** 서버를 끌 때 부른다. 나르던 것을 멈추고, 그 뒤의 전송은 닿지 못한 것으로 끝난다. */
	stop?: () => void;
};
export type MediaProblem = 'offline' | 'absent' | 'oversize' | 'transfer';

/**
 * 어느 매체가 왜 막혔는지는 화면에 싣지 않고 서버 로그에만 적는다. 거기서 이름을 찾아 그 메타 파일을 넣은 커밋을 볼 수 있다. 저장소에 닿지
 * 못했으면 로그인이 풀렸는지, 연결이 없는지를 커밋을 나를 때와 같은 꼴의 줄로 적는다.
 */
export function logTransfer(media: SyncMedia, error: unknown): MediaProblem {
	const problem = media.problem(error);
	if (problem !== 'offline') console.error(media.reason(error));
	else if (error instanceof Error && error.cause) logFailure('sync', error.cause);
	return problem;
}

/**
 * interrupted는 일반 반영과 같은 복구 슬롯에 기록한다. conflict는 고정된 원격 커밋에서만 실험을 만든다.
 * silent면 원격이 방금 답하지 않았다. 다시 묻지 않고 가져오기 실패로 끝낸다.
 */
export type SyncPorts<C extends { commit: string }> = {
	silent?: boolean;
	/** 새 차례에서 확인한 두 커밋으로만 미리 검사한 답을 받는다. */
	prepared?: (head: string, remote: string) => Promise<LandReport>;
	media: SyncMedia;
	landing: LandPorts<C>;
	interrupted: (report: LandReport) => void;
	conflict: (commit: string) => Promise<string>;
};

export type SyncReport = {
	checks?: SyncChecks;
	finalTheme?: { id: string; theme: string };
	state: 'disabled' | 'synced' | 'stopped' | 'unpublished';
	stage: 'disabled' | 'fetch' | 'download' | 'land' | 'conflict' | 'upload' | 'push' | 'share' | 'open' | 'delete' | 'done';
	problem: Exclude<LandReport['problem'], 'warning'> | 'fetch' | 'metadata' | 'requests' | MediaProblem | 'experiment' | 'changed' | 'push' | 'unknown' | 'ahead';
	retry: 'none' | 'next' | 'manual' | 'land' | 'recover';
	head: string | null;
	remote: string | null;
	experiment: string | null;
};

const disabled: SyncReport = {
	state: 'disabled', stage: 'disabled', problem: null, retry: 'none', head: null, remote: null, experiment: null
};

type Observed = Pick<SyncReport, 'head' | 'remote' | 'experiment'>;
type Connection = Awaited<ReturnType<typeof connect>>;

function stop(
	at: Observed, stage: SyncReport['stage'], problem: NonNullable<SyncReport['problem']>, retry: SyncReport['retry'] = 'manual'
): SyncReport {
	return { ...at, state: stage === 'upload' || stage === 'push' ? 'unpublished' : 'stopped', stage, problem, retry };
}

function done(at: Observed): SyncReport {
	return { ...at, state: 'synced', stage: 'done', problem: null, retry: 'none' };
}

const liveHead = async (site: SyncSite) => (await readHead(site)).text;

/** base는 이 커밋을 받을 쪽이 이미 가진 판이다. 요청을 읽을 줄 모르는 조립에서는 요청이 있는 커밋을 옮기지 않는다. */
async function blockedRequests(
	site: SyncSite, { readRequests, sameRequest }: SyncMedia, files: Awaited<ReturnType<typeof readTransferFiles>>, commit: string, base: string | null
) {
	if (!files.requests.length) return [];
	if (!readRequests) return files.requests.map(({ path }) => path);
	const rows = await readRequests(null, files);
	const issues = await introducedRequestIssues(files.requests, rows, readRequests, async () => ({ site, commit, base }), sameRequest);
	return issues.map(issueLine);
}

/** 등록된 원본과 모든 정책 판의 파생본을 같은 커밋에서 읽는다. 작업 트리나 예제 폴더로 대체하지 않는다. */
async function transfer(
	site: SyncSite, media: SyncMedia, direction: 'download' | 'upload', commit: string, at: Observed, base: string | null
): Promise<SyncReport | null> {
	const retry = direction === 'upload' && !at.experiment ? 'next' : 'manual';
	let objects;
	try {
		const files = await readTransferFiles(site, commit);
		const blocked = await blockedRequests(site, media, files, commit, base);
		if (blocked.length) {
			// 보고서에는 정한 코드만 싣는다. 어느 요청이 왜 막혔는지는 서버 로그로 확인한다.
			console.error('대상을 확인하지 못한 요청이 있어 동기화를 멈췄습니다.', blocked.join(', '));
			return stop(at, direction, 'requests', retry);
		}
		objects = media.plan(files.media, files.library, files.decks, files.themes, files.carried);
	} catch {
		return stop(at, direction, 'metadata', retry);
	}
	try {
		await media[direction](objects);
		return null;
	} catch (error) {
		const problem = logTransfer(media, error);
		// 저장소에 닿지 못했거나 올라올 매체를 기다리는 라이브 회차는 스스로 다시 시도한다. 실험의 공유와 열기는 요청한 사람이 다시 시도한다.
		const waits = problem === 'offline' || problem === 'absent';
		return stop(at, direction, problem, waits && !at.experiment ? 'next' : retry);
	}
}

/** 올리는 사이의 저장은 다음 회차 몫이다. push의 출발점은 매체를 읽기 전에 확정한 전체 OID다. */
async function upload(
	site: SyncSite, git: Connection, media: SyncMedia, at: Observed & { head: string }
): Promise<SyncReport> {
	// 공유한 실험을 나중에 받을 쪽은 라이브다. main은 원격이 이미 가진 판과 견준다.
	const problem = await transfer(site, media, 'upload', at.head, at, at.experiment ? await liveHead(site) : at.remote);
	if (problem) return problem;
	const name = at.experiment ?? 'main';
	const retry = at.experiment ? 'manual' : 'next';
	try {
		const sent = await git.deliver(name, at.remote, at.head);
		const observed = { ...at, remote: sent.remote };
		const current = at.experiment ? await readExperiment(site.root, name) : (await readHead(site)).text;
		if (sent.problem && sent.problem !== 'ahead') return stop(observed, 'push', sent.problem, retry);
		if (current !== at.head) return stop(observed, 'push', 'changed', retry);
		if (sent.problem) return stop(observed, 'push', sent.problem, retry);
		return done(observed);
	} catch {
		return stop(at, 'push', 'unknown', retry);
	}
}

/** 원격 목록까지 같으면 움직일 참조가 없다. 요청과 매체는 평소처럼 확인한다. */
export async function unchangedSync(target: SyncTarget, media: SyncMedia, head: string): Promise<SyncReport> {
	const site = await bindSync(target);
	const at = { head, remote: head, experiment: null };
	return await transfer(site, media, 'download', head, at, head) ??
		await transfer(site, media, 'upload', head, at, head) ?? done(at);
}

/** 앞당기기와 병합 모두 일반 반영의 후보 검사와 게시를 통과한 뒤에만 전송한다. */
async function synchronize<C extends { commit: string }>(
	site: SyncSite, git: Connection, ports: SyncPorts<C>
): Promise<SyncReport> {
	const at: Observed = { head: null, remote: null, experiment: null };
	try {
		at.head = (await readHead(site)).text;
		if (ports.silent) return stop(at, 'fetch', 'fetch', 'next');
		at.remote = await git.fetch();
	} catch {
		return stop(at, 'fetch', 'fetch', 'next');
	}
	const problem = await transfer(site, ports.media, 'download', at.remote, at, at.head);
	if (problem) return problem;
	let report: LandReport;
	try {
		if ((await readHead(site)).text !== at.head) return stop(at, 'land', 'changed');
		report = ports.prepared ? await ports.prepared(at.head, at.remote)
			: await landCommit({ root: site.root, source: at.remote }, ports.landing);
	} catch {
		return stop(at, 'land', 'invalid');
	}
	at.head = report.head;
	if (report.problem === 'recovery') {
		ports.interrupted(report);
		return stop(at, 'land', 'recovery', 'recover');
	}
	if (report.problem === 'merge') {
		try {
			const name = await ports.conflict(at.remote);
			if (experimentName(name)) return stop({ ...at, experiment: name }, 'conflict', 'merge', 'land');
		} catch {
			// 준비하지 못한 작업 공간은 이름을 노출하지 않는다.
		}
		return stop(at, 'conflict', 'experiment');
	}
	// 적용 전 검사를 끝내지 못했다. 게시 준비 실패나 내용 거절에는 이 신호가 없다.
	if (report.problem === 'prepare' && report.interruption) return stop(at, 'land', 'prepare', 'next');
	// 검사에서 거절된 커밋의 식별자만 다시 읽는다. 진단을 만들 수 없어도 검사를 통과한 것으로 보지 않는다.
	if (report.problem === 'validation' && report.commit) {
		if (report.checks) return { ...stop(at, 'land', 'validation'), checks: report.checks };
		const [missing] = await missingFinalThemes({ site, commit: report.commit, base: report.expected }, { remote: at.remote }).catch(() => []);
		if (missing?.theme && /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(missing.theme)) {
			return { ...stop(at, 'land', 'validation'), finalTheme: { id: missing.id, theme: missing.theme } };
		}
	}
	// 동기화는 실험 확인을 요청하지 않는다. 알 수 없는 응답으로는 올리지 않는다.
	if (report.problem) return stop(at, 'land', report.problem === 'warning' ? 'unknown' : report.problem);
	return upload(site, git, ports.media, { ...at, head: report.head });
}

/** 원격 선행이면 가져오기부터 한 번 더 한다. 반복 경합은 큐를 붙들지 않고 다음 회차로 넘긴다. */
export async function syncMain<C extends { commit: string }>(target: SyncTarget, ports: SyncPorts<C>): Promise<SyncReport> {
	if (!target.remote) return { ...disabled };
	try {
		const site = await bindSync(target);
		const git = await connect(site);
		const result = await synchronize(site, git, ports);
		return result.problem === 'ahead' ? await synchronize(site, git, ports) : result;
	} catch {
		// 원격의 이름이나 주소 설정이 맞지 않는다. 연결하기 전에 멈췄으므로 설정을 고친 사람이 다시 시도한다.
		return stop({ head: null, remote: null, experiment: null }, 'fetch', 'fetch');
	}
}

/** 호출자는 관리 주체와 충돌 상태를 확인하고 저장을 끝냈다. 다른 브랜치나 보관 ref를 고를 수 없다. */
export async function shareExperiment(
	target: SyncTarget, { name, commit }: SharedRef, media: SyncMedia
): Promise<SyncReport> {
	if (!target.remote) return { ...disabled };
	const at: Observed = { head: null, remote: null, experiment: null };
	try {
		const site = await bindSync(target);
		if (!experimentName(name) || !ObjectName.parse(commit, site.format)) return stop(at, 'share', 'invalid');
		at.experiment = name;
		if (await readExperiment(site.root, name) !== commit) return stop(at, 'share', 'changed');
		at.head = commit;
		const git = await connect(site);
		at.remote = await git.observe(name);
		return await upload(site, git, media, { ...at, head: commit });
	} catch {
		return stop(at, 'share', 'fetch');
	}
}

/** 동기화 목록에서 고른 추적 커밋의 매체를 먼저 확보한다. 기존 실험을 덮어쓰지 않는다. */
export async function openShared(
	target: SyncTarget, { name, commit }: SharedRef, media: SyncMedia, create: (experiment: SharedRef) => Promise<void>,
	resume?: (experiment: SharedRef) => Promise<void>
): Promise<SyncReport> {
	if (!target.remote) return { ...disabled };
	const at: Observed = { head: null, remote: null, experiment: null };
	try {
		const site = await bindSync(target);
		if (!experimentName(name) || !ObjectName.parse(commit, site.format)) return stop(at, 'open', 'invalid');
		at.experiment = name;
		at.remote = (await tracking(site)).get(name) ?? null;
		// resume은 준비 도중 중단된 작업에만 온다. 그사이 공유 커밋이 바뀌었어도 이어 갈지는 소유자가 기록과 대조해 정한다.
		const local = await readExperiment(site.root, name);
		const install = local === null ? create : resume;
		if (at.remote !== commit || !install) return stop(at, 'open', 'changed');
		const problem = await transfer(site, media, 'download', commit, at, await liveHead(site));
		if (problem) return problem;
		if ((await tracking(site)).get(name) !== commit || await readExperiment(site.root, name) !== local) {
			return stop(at, 'open', 'changed');
		}
		await install({ name, commit });
		return done({ ...at, head: commit });
	} catch {
		return stop(at, 'open', 'experiment');
	}
}

/** 버리기의 별도 확인을 받은 경우만 호출한다. 추적 ref와 원격의 현재값, 실제 삭제 순간을 모두 대조한다. */
export async function deleteShared(target: SyncTarget, { name, commit }: SharedRef): Promise<SyncReport> {
	if (!target.remote) return { ...disabled };
	const at: Observed = { head: null, remote: null, experiment: null };
	try {
		const site = await bindSync(target);
		if (!experimentName(name) || !ObjectName.parse(commit, site.format)) return stop(at, 'delete', 'invalid');
		at.experiment = name;
		at.head = commit;
		if ((await tracking(site)).get(name) !== commit) return stop(at, 'delete', 'changed');
		const git = await connect(site);
		at.remote = await git.observe(name);
		if (at.remote !== commit) return stop(at, 'delete', 'changed');
		const sent = await git.deliver(name, commit, null);
		at.remote = sent.remote;
		return sent.problem ? stop(at, 'delete', sent.problem) : done(at);
	} catch {
		return stop(at, 'delete', 'unknown');
	}
}
