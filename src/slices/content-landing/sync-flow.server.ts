/** 쓰기 큐 안에서 허가와 앞선 쓰기의 복구를 마친 호출자가 실행하는 동기화·공유 연산. */
import { gitBytes } from '../../platform/git.server.ts';
import { checkAnchor, readHead } from './checkout.server.ts';
import { readExperiment } from './land-merge.server.ts';
import { landCommit, type LandPorts, type LandReport } from './land.server.ts';
import { blobName, treeOf } from './objects.server.ts';
import { bindSync, experimentName, tracking, type SharedRef, type SyncSite, type SyncTarget } from './sync-refs.server.ts';
import { connect } from './sync-remote.server.ts';
import { ObjectName } from './write.values.ts';

export { listShared, type SharedRef, type SyncTarget } from './sync-refs.server.ts';

export type SyncObject = { sha256: string; size: number; type: string };
type MediaFile = { path: string; bytes: Uint8Array; mode: string };
export type SyncMedia = {
	plan: (files: readonly MediaFile[]) => SyncObject[];
	download: (objects: readonly SyncObject[]) => Promise<void>;
	upload: (objects: readonly SyncObject[]) => Promise<void>;
	offline: (error: unknown) => boolean;
};

/** interrupted는 일반 반영과 같은 복구 슬롯에 기록한다. conflict는 고정된 원격 커밋에서만 실험을 만든다. */
export type SyncPorts<C extends { commit: string }> = {
	media: SyncMedia;
	landing: LandPorts<C>;
	interrupted: (report: LandReport) => void;
	conflict: (commit: string) => Promise<string>;
};

export type SyncReport = {
	state: 'disabled' | 'synced' | 'stopped' | 'unpublished';
	stage: 'disabled' | 'fetch' | 'download' | 'land' | 'conflict' | 'upload' | 'push' | 'share' | 'open' | 'delete' | 'done';
	problem: LandReport['problem'] | 'fetch' | 'metadata' | 'offline' | 'transfer' | 'experiment' | 'changed' | 'push' | 'unknown' | 'ahead';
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

/** 매체마다 프로세스를 만들지 않는다. 한 번에 읽은 blob들의 경계와 해시를 모두 확인하고 원문만 건넨다. */
async function mediaFiles(site: SyncSite, commit: string): Promise<MediaFile[]> {
	const id = ObjectName.parse(commit, site.format);
	if (!id) throw new Error('매체를 읽을 커밋을 확인하세요.');
	checkAnchor(site);
	const tree = await treeOf(site, id);
	const entries = [...tree].filter(([path]) => /^media\/(meta|derived)(\/|$)/.test(path));
	if (!entries.length) return [];
	const input = entries.map(([, entry]) => entry.oid + '\n').join('');
	const batch = await gitBytes(site.root, ['cat-file', '--batch'], { input });
	let offset = 0;
	const files: MediaFile[] = [];
	for (const [path, entry] of entries) {
		const end = batch.indexOf(10, offset);
		const [oid, type, size] = batch.toString('utf8', offset, end).split(' ');
		if (end < 0 || oid !== entry.oid || type !== 'blob' || !/^\d+$/.test(size)) throw new Error('매체 목록을 읽지 못했습니다.');
		const bytes = batch.subarray(end + 1, end + 1 + Number(size));
		offset = end + 1 + bytes.length;
		if (batch[offset++] !== 10 || bytes.length !== Number(size) || blobName(site, bytes) !== oid) {
			throw new Error('매체 메타 파일의 내용이 다릅니다.');
		}
		files.push({ path, bytes, mode: entry.mode });
	}
	if (offset !== batch.length) throw new Error('매체 목록의 길이가 다릅니다.');
	return files;
}

/** 등록된 원본과 모든 정책 판의 파생본을 같은 커밋에서 읽는다. 작업 트리나 예제 폴더로 대체하지 않는다. */
async function transfer(
	site: SyncSite, media: SyncMedia, direction: 'download' | 'upload', commit: string, at: Observed
): Promise<SyncReport | null> {
	const retry = direction === 'upload' && !at.experiment ? 'next' : 'manual';
	let objects;
	try {
		objects = media.plan(await mediaFiles(site, commit));
	} catch {
		return stop(at, direction, 'metadata', retry);
	}
	try {
		await media[direction](objects);
		return null;
	} catch (error) {
		if (media.offline(error)) return stop(at, direction, 'offline');
		return stop(at, direction, 'transfer', retry);
	}
}

/** 올리는 사이의 저장은 다음 회차 몫이다. push의 출발점은 매체를 읽기 전에 확정한 전체 OID다. */
async function upload(
	site: SyncSite, git: Connection, media: SyncMedia, at: Observed & { head: string }
): Promise<SyncReport> {
	const problem = await transfer(site, media, 'upload', at.head, at);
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

/** 앞당기기와 병합 모두 일반 반영의 후보 검사와 게시를 통과한 뒤에만 전송한다. */
async function synchronize<C extends { commit: string }>(
	site: SyncSite, git: Connection, ports: SyncPorts<C>
): Promise<SyncReport> {
	const at: Observed = { head: null, remote: null, experiment: null };
	try {
		at.head = (await readHead(site)).text;
		at.remote = await git.fetch();
	} catch {
		return stop(at, 'fetch', 'fetch');
	}
	const problem = await transfer(site, ports.media, 'download', at.remote, at);
	if (problem) return problem;
	let report: LandReport;
	try {
		if ((await readHead(site)).text !== at.head) return stop(at, 'land', 'changed');
		report = await landCommit({ root: site.root, source: at.remote }, ports.landing);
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
	if (report.problem) return stop(at, 'land', report.problem);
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
		// 준비 도중 중단된 작업은 같은 OID에서만 소유 기록을 재검사한다. 이미 인수한 이름은 소유자가 거절한다.
		const local = await readExperiment(site.root, name);
		const install = local === null ? create : local === commit ? resume : undefined;
		if (at.remote !== commit || !install) return stop(at, 'open', 'changed');
		const problem = await transfer(site, media, 'download', commit, at);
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
