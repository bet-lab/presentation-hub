/** 큐 안에서 고정한 두 커밋의 검사·반영과, 게시 전에 끊긴 작업의 복구를 잇는다. */
import { mergeCommits, readExperiment } from './land-merge.server.ts';
export { mergeCommits, type MergeReport } from './land-merge.server.ts';

/** 쓰기 트랜잭션의 응답 중 반영이 소비하는 필드다. */
type WriteResult = { head: string; paths: string[]; problem: null | 'external' | 'journal' | 'conflict' | 'invalid' };

/** A가 연 핸들의 세 동작만 쓴다. inspect는 읽기만 하고 복구와 적용은 쓰기 큐 안에서 한다. */
type Transaction = {
	recover(): Promise<WriteResult>;
	inspect(): Promise<WriteResult>;
	apply(input: { expected: string; commit: string }): Promise<WriteResult>;
};

/** 세대가 준비된 뒤 호출한다. 일부 파일만 맞췄을 수 있으면 읽기를 재개하지 않는다. */
type Apply = () => Promise<boolean | 'interrupted'>;

/** tx는 권한이 있는 라이브에 묶인다. 두 콜백은 인자를 보존하고, 성공할 때에만 한 번씩 호출해 끝까지 기다린다. */
export type LandPorts<C extends { commit: string }> = {
	tx: Transaction;
	withCandidate: (commit: string, use: (candidate: C) => Promise<void>, reportLibrary: (issue: string) => void) => Promise<boolean>;
	publish: (candidate: C, apply: Apply, expected?: string) => Promise<boolean>;
};

/** 서버 응답용 자료. recovery면 head는 마지막 관찰값일 뿐이다. 같은 라이브의 다음 쓰기 전에 이 자료로 복구한다. */
export type LandReport = {
	/** 라이브러리의 파일·칸 진단만 담는다. 빌더 오류와 파일 원문은 전달하지 않는다. */
	issues?: string[];
	expected: string;
	head: string;
	source: string | null;
	commit: string | null;
	paths: string[];
	problem: WriteResult['problem'] | 'branch' | 'unrelated' | 'merge' | 'validation' | 'prepare' | 'apply' | 'recovery';
};

/** 쓰기 큐에서 관리 실험의 저장과 라이브 쓰기 권한 확인을 마친 뒤 호출한다. root는 서버가 확인한 라이브 경로다. */
export async function landBranch<C extends { commit: string }>(
	{ root, branch, checkout, expected }: { root: string; branch: string; checkout?: { commit: string }; expected?: string },
	ports: LandPorts<C>
): Promise<LandReport> {
	const live = await ports.tx.recover();
	const start = { ...live, expected: live.head, source: null, commit: null };
	if (live.problem !== null) return start;
	if (expected !== undefined && expected !== live.head) return { ...start, problem: 'conflict' };
	const source = await readExperiment(root, branch);
	if (source === null) return { ...start, problem: 'branch' };
	if (checkout !== undefined && checkout.commit !== source) return { ...start, source, problem: 'conflict' };
	return land(root, live.head, source, ports);
}

/** 동기화가 확인한 전체 OID로만 부른다. 요청에서 받은 이름이나 경로로 대체하지 않는다. */
export async function landCommit<C extends { commit: string }>(
	{ root, source }: { root: string; source: string },
	ports: LandPorts<C>
): Promise<LandReport> {
	const live = await ports.tx.recover();
	if (live.problem !== null) return { ...live, expected: live.head, source: null, commit: null };
	return land(root, live.head, source, ports);
}

/** 두 OID를 고정한 뒤의 공통 경로. 이미 들어 있는 변경은 다시 검사하거나 알리지 않는다. */
async function land<C extends { commit: string }>(
	root: string, expected: string, source: string, ports: LandPorts<C>
): Promise<LandReport> {
	const merged = await mergeCommits({ root, ours: expected, theirs: source });
	const report = { expected, head: expected, source, paths: [], ...merged };
	const commit = merged.commit;
	if (commit === null || commit === expected) return report;
	return activate(report, commit, ports, async () => {
		let result: WriteResult;
		try {
			result = await ports.tx.apply({ expected, commit });
		} catch {
			return reconcile(report, ports.tx);
		}
		if (result.problem === null && result.head === commit) return { ...report, ...result };
		if (result.head === expected && (result.problem === 'invalid' || result.problem === 'external')) {
			return { ...report, ...result };
		}
		return reconcile({ ...report, ...result }, ports.tx);
	});
}

/** 이동이 불분명하면 게시 잠금 안에서 양 끝만 복구한다. 모르는 HEAD나 복구 실패는 읽기 중단을 유지한다. */
async function reconcile(report: LandReport, tx: Transaction): Promise<LandReport> {
	const current = await tx.inspect().catch(() => null);
	if (!current) return { ...report, problem: 'recovery' };
	const { head, paths, problem } = current;
	// 다른 쓰기가 이겼어도 기록을 남긴 채 끊긴 경우가 있다. 기록 없이 확인한 경합만 단순 거절이다.
	if (report.problem === 'conflict' && head === report.head && head !== report.commit &&
		(problem === null || problem === 'external')) return report;
	const pending: LandReport = { ...report, head, paths, problem: 'recovery' };
	if (head !== report.commit && head !== report.expected) return pending;
	const fixed = await tx.recover().catch(() => null);
	if (!fixed) return pending;
	if (fixed.problem !== null || fixed.head !== head) return { ...pending, head: fixed.head, paths: fixed.paths };
	return { ...report, ...fixed, problem: head === report.commit ? null : 'apply' };
}

/**
 * 같은 프로세스의 미확정 결과만 큐에서 재개한다. 원 요청과 이름을 다시 쓰지 않는다.
 * 재시작 때는 서버가 최초 빌드·읽기 전에 트랜잭션을 복구하므로 이 경로를 통하지 않는다.
 */
export async function resumeLand<C extends { commit: string }>(pending: LandReport, ports: LandPorts<C>): Promise<LandReport> {
	if (pending.problem !== 'recovery' || pending.commit === null) throw new Error('복구할 반영이 없다.');
	const current = await ports.tx.inspect().catch(() => null);
	if (current === null) return pending;
	const observed = { ...pending, head: current.head, paths: current.paths };
	if (current.head !== pending.commit && current.head !== pending.expected) return observed;
	const result = await activate(observed, current.head, ports, async () => {
		const fixed = await ports.tx.recover();
		if (fixed.problem === null && fixed.head === current.head) return { ...pending, ...fixed };
		return { ...pending, head: fixed.head, paths: fixed.paths };
	});
	return result.problem === null && result.head === pending.expected ? { ...result, problem: 'apply' } : result;
}

/** 검사와 세대 준비에 성공해야 apply를 연다. 적용과 게시 사이의 오류를 검사 거절로 덮지 않는다. */
async function activate<C extends { commit: string }>(
	report: LandReport, commit: string, ports: LandPorts<C>, apply: () => Promise<LandReport>
): Promise<LandReport> {
	const resuming = report.problem === 'recovery';
	let outcome: LandReport = resuming ? report : { ...report, problem: 'validation' };
	let checking = true;
	let published = false;
	/** 사용 권한은 검사와 게시 준비 각각의 호출 안에서 한 번만 유효하다. */
	const use = async (candidate: C) => {
		if (!checking) return;
		checking = false;
		if (candidate.commit !== commit) return;
		if (!resuming) outcome = { ...report, problem: 'prepare' };
		let preparing = true;
		try {
			published = await ports.publish(candidate, async () => {
				if (!preparing || candidate.commit !== commit) return false;
				preparing = false;
				outcome = { ...report, problem: 'recovery' };
				try {
					outcome = await apply();
				} catch {
					// 적용을 시작한 뒤에는 확인 전까지 읽기를 막는다.
					return 'interrupted';
				}
				return outcome.problem === 'recovery' ? 'interrupted' : outcome.problem === null;
			}, report.expected);
		} finally {
			preparing = false;
		}
	};
	try {
		const issues: string[] = [];
		await ports.withCandidate(commit, use, (issue) => issues.push(issue));
		if (checking && !resuming && issues.length) outcome.issues = issues;
	} catch {
		// 마지막으로 끝난 단계에 따라 검사 거절, 게시 준비 실패, 적용 뒤 복구를 구분한다.
	} finally {
		checking = false;
	}
	return outcome.problem === null && !published ? { ...outcome, problem: 'recovery' } : outcome;
}
