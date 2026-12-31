/** 이름을 따라가지 않고 원격이 알린 커밋을 가져오고, 전송 응답을 잃으면 해당 ref를 다시 읽는다. */
import { gitText } from '../../platform/git.server.ts';
import { openGitRemote } from '../../platform/git-remote.server.ts';
import { checkAnchor, readHead, type Checkout } from './checkout.server.ts';
import { withFailureLog } from './failure-log.server.ts';
import { bindSync, experimentName, tracking, updateTracking, type SyncSite, type SyncTarget, type Tips } from './sync-refs.server.ts';
import type { RemoteAnswer, ScheduledReport } from './sync-schedule.server.ts';
import { ObjectName } from './write.values.ts';
import { recheckWriter } from './writer-guard.server.ts';

type Remote = Awaited<ReturnType<typeof openGitRemote>>;
export type Delivery = { remote: string | null; problem: null | 'unknown' | 'push' | 'ahead' };

/** 이 저장소의 전체 OID만 허용한다. 임의의 ref 이름을 후속 Git 명령에 넘기지 않는다. */
async function advertised(site: SyncSite, git: Remote, signal?: AbortSignal): Promise<Tips> {
	checkAnchor(site);
	const tips: Tips = new Map();
	const lines = (await git.heads(signal)).split('\n');
	if (lines.pop() !== '') throw new Error('원격 목록이 잘렸습니다.');
	for (const line of lines) {
		const [oid, ref, ...other] = line.split('\t');
		if (other.length || !ref?.startsWith('refs/heads/') || !ObjectName.parse(oid, site.format)) {
			throw new Error('원격 브랜치를 확인하지 못했습니다.');
		}
		const name = ref.slice('refs/heads/'.length);
		if (name !== 'main' && !experimentName(name)) continue;
		if (tips.has(name)) throw new Error('원격에 같은 이름이 여럿입니다.');
		tips.set(name, oid);
	}
	return tips;
}

/** 화면은 가져오거나 올리지 못했다고만 답한다. 로그인이 풀렸는지, 닿지 않는지는 서버 로그에 남긴다. */
const logged = <T>(job: () => Promise<T>) => withFailureLog('sync', job);

/** 최초 허가 이후 원격 설정이 변경되어도 같은 회차에서 서로 다른 저장소를 읽고 쓰지 않는다. */
export async function connect(site: SyncSite) {
	const git = await logged(() => openGitRemote(site.root, site.remote));
	const observe = (name: string) => logged(async () => (await advertised(site, git)).get(name) ?? null);

	/** 커밋의 객체만 받고 추적 목록은 그대로 둔다. 이미 가진 커밋이면 원격에 묻지 않는다. */
	async function take(oid: string): Promise<void> {
		checkAnchor(site);
		if (await gitText(site.root, ['cat-file', '-t', oid]).catch(() => '') !== 'commit') await logged(() => git.fetch([oid]));
	}

	/** 가리키는 객체를 모두 확인한 뒤에만 앞서 본 추적 목록을 교체한다. */
	async function fetch(): Promise<string> {
		const before = await tracking(site);
		const tips = await advertised(site, git);
		const main = tips.get('main');
		if (!main) throw Object.assign(new Error('원격 main이 없습니다.'), { code: 'REMOTE_NO_MAIN' });
		const ids = [...new Set(tips.values())];
		checkAnchor(site);
		await git.fetch(ids);
		const types = await gitText(site.root, ['cat-file', '--batch-check=%(objecttype)'], { input: ids.join('\n') + '\n' });
		if (types !== ids.map(() => 'commit').join('\n')) throw new Error('원격 커밋을 확인하지 못했습니다.');
		await updateTracking(site, before, tips);
		return main;
	}

	/** 명시한 ref 한 개만 바꾼다. 삭제는 확인받은 커밋이 여전히 기댓값일 때만 허용한다. */
	async function deliver(name: string, previous: string | null, next: string | null): Promise<Delivery> {
		if ((name !== 'main' && !experimentName(name)) || !ObjectName.parse(next ?? previous, site.format)) {
			throw new Error('보낼 브랜치와 커밋을 확인하세요.');
		}
		const before = await tracking(site);
		if (next === null && before.get(name) !== previous) return { remote: previous, problem: 'ahead' };
		const ref = 'refs/heads/' + name;
		checkAnchor(site);
		try {
			if (next) await logged(() => git.push(ref, next));
			else if (previous && experimentName(name)) await logged(() => git.delete(ref, previous));
			else return { remote: previous, problem: 'push' };
		} catch {
			let current;
			try {
				current = await observe(name);
			} catch {
				return { remote: null, problem: 'unknown' };
			}
			if (current !== next) return { remote: current, problem: current === previous ? 'push' : 'ahead' };
		}
		const after = new Map(before);
		if (next) after.set(name, next);
		else after.delete(name);
		await updateTracking(site, before, after);
		return { remote: next, problem: null };
	}

	return { fetch: () => logged(fetch), observe, tips: () => logged(() => advertised(site, git)), take, deliver };
}

/** 다시 물어도 같은 답이 오고 사람이 고쳐야 풀리는 까닭이다. 이름을 모르는 까닭은 연결이 돌아오면 풀리는 것으로 본다. */
const refusals: readonly unknown[] = ['REMOTE_LOGIN', 'REMOTE_MISSING', 'REMOTE_HOST_KEY'];

/**
 * 원격이 답하는지만 묻는다. 라이브와 추적 목록을 옮기지 않으므로 쓰기 차례 밖에서 부른다. 끊긴 동안 되풀이하므로 로그에도 남기지 않는다.
 * 까닭은 앞서 실패한 회차가 남겼다. 추적 목록을 읽지 못하면 회차처럼 묻지 않는다. 서버를 켤 때 허가받은 site가 그대로일 때만 묻는다. 허가는
 * 주소를 읽은 뒤에 확인해야 한다. 읽는 사이에 폴더나 훅 설정이 바뀌었으면 그 주소는 허가하지 않은 곳일 수 있다.
 */
export async function askRemote(target: SyncTarget, site: Checkout, signal: AbortSignal): Promise<RemoteAnswer> {
	let git: Remote;
	try {
		const bound = await bindSync(target);
		await tracking(bound);
		git = await openGitRemote(bound.root, bound.remote);
		await recheckWriter(site);
	} catch {
		return 'held';
	}
	try {
		await git.heads(signal);
		return 'answers';
	} catch (error) {
		return error instanceof Error && 'code' in error && refusals.includes(error.code) ? 'refused' : 'silent';
	}
}

/** 대기 중에는 객체나 추적 ref를 가져오지 않는다. 검사 거절은 원격이 고쳐졌을 때, 중단은 어느 한쪽이 달라져도 다시 본다. */
export async function changedTips(target: SyncTarget, site: Checkout, last: ScheduledReport, signal: AbortSignal) {
	const bound = await bindSync(target);
	const git = await openGitRemote(bound.root, bound.remote);
	await recheckWriter(site);
	if (signal.aborted) return false;
	if (last.problem === 'prepare' && (await readHead(site)).text !== last.head) return true;
	const remote = (await advertised(bound, git, signal)).get('main');
	return !!remote && remote !== last.remote;
}
