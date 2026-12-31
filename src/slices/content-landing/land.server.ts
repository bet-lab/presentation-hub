/** 고정한 두 커밋의 사전 검사와 큐 안에서의 반영, 게시 전에 끊긴 작업의 복구를 잇는다. */
import { digest } from './drop-journal.server.ts';
import { changesOf } from './experiment-compare.server.ts';
import { logFailure } from './failure-log.server.ts';
import { finalsMessage, heldFinals } from './final-guard.server.ts';
import { mergeCommits, readExperiment } from './land-merge.server.ts';
import { drawnLooks, withFormerLooks, withoutLooks, type FormerLooks } from './land-takes.server.ts';
import type { StrayFile } from './merged-deck.server.ts';
import type { KeepLooks, KeptLooks, ThemeRefusal } from './ports.ts';
import { validDeckId } from './command-experiment.wire.ts';
import { describeChecks, type DeckFailure, type SyncChecks } from './sync-checks.server.ts';
import { landingRefusals } from './theme-language.server.ts';
import { writerRefusal } from './writer-guard.server.ts';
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
type Apply = () => Promise<boolean | 'interrupted' | 'unmoved'>;

/** 검사를 통과한 후보다. failedPins는 커밋에 묶었지만 지금 짓지 못한 장면과 까닭이다. */
type Candidate = {
	commit: string;
	failedPins?: readonly { name: string; message: string }[];
	newMissing?(live: string, source: string): Promise<{
		slides: { deck: string; segment: string; number: number; scene: string }[]; incomplete: boolean
	}>;
};

/** 실험 반영에만 있고, 확인값은 양쪽 커밋과 경고가 모두 같은 때만 유효하다. */
type Review = { branch: string; root: string; confirmMissing?: string };

/** tx는 권한이 있는 라이브에 묶인다. 두 콜백은 인자를 보존하고, 성공할 때에만 한 번씩 호출해 끝까지 기다린다. */
export type LandPorts<C extends Candidate> = {
	tx: Transaction;
	/** report의 deck은 문제를 찾은 덱이다. 덱을 읽다가 걸렸는데 어느 덱인지 모르면 null이고, 덱의 버전과 무관한 실패에는 없다. */
	withCandidate: (
		commit: string, use: (candidate: C) => Promise<void>, reportLibrary: (issue: string) => void,
		report?: (issue: string, deck?: string | null, failure?: DeckFailure) => void, remote?: string, interrupted?: (message: string) => void, base?: string
	) => Promise<boolean>;
	/** external은 커밋·파일·인덱스를 맞춘 직후 다른 저장이 들어와 게시를 새 빌드에 넘긴 경우다. */
	publish: (candidate: C, apply: Apply, expected?: string) => Promise<boolean | 'external'>;
	/** 실험을 합칠 때 그림이 달라진 구간의 앞 모습을 고른다. 없으면 남기지 않는다. 동기화에서는 부르지 않는다. */
	keepLooks?: KeepLooks;
	/** 실험을 합칠 때 덱에 새로 적용한 테마가 덱의 언어와 맞는지 묻는다. 동기화에서는 부르지 않는다. */
	themeRefusal?: ThemeRefusal;
};

/** 서버 응답용 자료. recovery면 head는 마지막 관찰값일 뿐이다. 같은 라이브의 다음 쓰기 전에 이 자료로 복구한다. */
export type LandReport = {
	/** 동기화에는 라이브러리의 파일·칸 진단만, 실험을 합칠 때는 덱과 장면의 진단도 담는다. 빌더가 낸 글과 파일 원문은 전달하지 않는다. */
	issues?: string[];
	checks?: SyncChecks;
	/** 적용 전에 검사 자체를 끝내지 못한 경우에만 있다. */
	interruption?: string;
	expected: string;
	head: string;
	source: string | null;
	commit: string | null;
	paths: string[];
	/** 합칠 수 없는 파일이다. strays는 그 가운데 Git이 충돌로 보지 않는 덱이다. */
	conflicts?: { paths: string[]; strays: StrayFile[] };
	warning?: { token: string; message: string };
	problem: WriteResult['problem'] | 'warning' | 'branch' | 'unrelated' | 'merge' | 'validation' | 'prepare' | 'apply' | 'recovery';
} & Partial<KeptLooks>;

/** 쓰기 큐에서 관리 실험의 저장과 라이브 쓰기 권한 확인을 마친 뒤 호출한다. root는 서버가 확인한 라이브 경로다. */
export type LandInput = { root: string; expected: string; source: string; review?: Review };
export type PreparedLand = { expected: string; source: string; apply(tx: Transaction): Promise<LandReport> };

export async function branchInput(
	{ root, branch, checkout, expected, confirmMissing }: Review & { checkout?: { commit: string }; expected?: string },
	tx: Transaction
): Promise<LandInput | LandReport> {
	const live = await tx.recover();
	const start = { ...live, expected: live.head, source: null, commit: null };
	if (live.problem !== null) return start;
	if (expected !== undefined && expected !== live.head) return { ...start, problem: 'conflict' };
	const source = await readExperiment(root, branch);
	if (source === null) return { ...start, problem: 'branch' };
	if (checkout !== undefined && checkout.commit !== source) return { ...start, source, problem: 'conflict' };
	return { root, source, expected: live.head, review: { root, branch, confirmMissing } };
}

export async function landBranch<C extends Candidate>(
	input: Parameters<typeof branchInput>[0], ports: LandPorts<C>
): Promise<LandReport> {
	const fixed = await branchInput(input, ports.tx);
	return 'problem' in fixed ? fixed : withPreparedLand(fixed, ports, (plan) => plan.apply(ports.tx));
}

/** 동기화가 확인한 전체 OID로만 부른다. 요청에서 받은 이름이나 경로로 대체하지 않는다. */
export async function landCommit<C extends Candidate>(
	{ root, source }: { root: string; source: string },
	ports: LandPorts<C>
): Promise<LandReport> {
	const live = await ports.tx.recover();
	if (live.problem !== null) return { ...live, expected: live.head, source: null, commit: null };
	return withPreparedLand({ root, expected: live.head, source }, ports, (plan) => plan.apply(ports.tx));
}

/**
 * 두 OID를 고정한 뒤의 공통 경로. 이미 들어 있는 변경은 다시 검사하거나 알리지 않는다. review가 있으면 실험이라, 라이브의 최종본을 바꾸는
 * 결과는 합치지 않는다. 동기화는 다른 기기의 라이브이므로 그대로 받는다.
 */
export async function withPreparedLand<C extends Candidate, T>(
	{ root, expected, source, review }: LandInput, ports: Omit<LandPorts<C>, 'tx'>, use: (plan: PreparedLand) => Promise<T>
): Promise<T> {
	// 충돌과 검사 거절도 같은 두 커밋에 대해서만 유효하다.
	const finish = (report: LandReport) => use({ expected, source, apply: async () => report });
	const merged = await mergeCommits({ root, ours: expected, theirs: source, decks: 'checked' }).catch((cause: unknown) => {
		if (review) throw cause;
		logFailure('sync', cause);
		return null;
	});
	if (!merged) return finish({ expected, head: expected, source, commit: null, paths: [], problem: 'invalid' });
	const { commit: plain, problem } = merged;
	const report: LandReport = { expected, head: expected, source, commit: plain, paths: [], problem };
	if (merged.problem === 'merge') return finish({ ...report, conflicts: { paths: merged.paths, strays: merged.strays } });
	if (plain === null || plain === expected) return finish(report);
	const finals = review ? await heldFinals(root, { live: expected, head: source }, (await changesOf(root, expected, plain)).keys()) : [];
	if (finals.length) return finish({ ...report, problem: 'validation', issues: [finalsMessage('files', finals)] });
	const unfit = review && ports.themeRefusal ? await landingRefusals(ports.themeRefusal, root, { live: expected, merged: plain }) : [];
	if (unfit.length) return finish({ ...report, problem: 'validation', issues: unfit });
	const landing = { root, live: expected, merged: plain, source };
	let looks: FormerLooks | undefined = review && ports.keepLooks ? await withFormerLooks(landing, ports.keepLooks) : undefined;
	for (let again = false; ; again = true) {
		const commit = looks?.commit ?? plain;
		const failed = new Set<string | null>();
		const checked = await check({ ...report, commit }, commit, ports, async (candidate) => {
			const kept = looks && drawnLooks(looks, candidate.failedPins ?? []);
			let active = true;
			try {
				return await use({ expected, source, apply: async (tx) => {
					if (!active || candidate.commit !== commit) return { ...report, problem: 'prepare' };
					active = false;
					return enter({ ...report, ...kept, commit }, commit, { ...ports, tx }, candidate, review);
				} });
			} finally {
				active = false;
			}
		}, review, failed, root);
		if ('value' in checked) return checked.value;
		// 앞 모습 때문에 반영이 막히지 않게 걸린 덱에서만 빼고 다시 본다.
		if (!looks) return finish(checked);
		const blamed = checked.problem === 'validation' ? looks.decks.filter(({ deck }) => failed.has(null) || failed.has(deck)) : [];
		if (!blamed.length) return finish({ ...checked, ...drawnLooks(looks, []) });
		looks = await withoutLooks(landing, looks, again ? looks.decks : blamed);
	}
}

/** 쓰기 차례에서 검사한 커밋으로 옮겨 게시한다. */
async function enter<C extends Candidate>(
	report: LandReport, commit: string, ports: LandPorts<C>, candidate: C, review?: Review
): Promise<LandReport> {
	const { expected } = report;
	let refusal: unknown;
	const outcome = await publish(report, commit, ports, candidate, async () => {
		// 직접 만든 실험 브랜치는 세대 준비 중에도 움직일 수 있다. 확인한 판을 떠났으면 쓰지 않는다.
		if (review?.confirmMissing && await readExperiment(review.root, review.branch).catch(() => null) !== report.source) {
			return { ...report, problem: 'conflict' };
		}
		let result: WriteResult;
		try {
			// 후보 검사와 세대 준비가 끝난 이 자리에서 원래 트랜잭션이 쓰기 자격을 대조한다.
			result = await ports.tx.apply({ expected, commit });
		} catch (cause) {
			if (!writerRefusal(cause)) return reconcile(report, ports.tx);
			// 권한을 잃은 뒤에는 복구도 시도하지 않는다. 이동·기록이 없다고 확인한 경우만 기존 세대를 연다.
			const current = await ports.tx.inspect().catch(() => null);
			if (current?.head !== expected || (current.problem !== null && current.problem !== 'external')) {
				return { ...report, head: current?.head ?? expected, paths: current?.paths ?? [], problem: 'recovery' };
			}
			refusal = cause;
			return { ...report, problem: 'apply' };
		}
		if (result.problem === null && result.head === commit) return { ...report, ...result };
		if (result.head === expected && (result.problem === 'invalid' || result.problem === 'external')) {
			return { ...report, ...result };
		}
		return reconcile({ ...report, ...result }, ports.tx);
	});
	// 게시 콜백이 false로 닫힌 뒤에만 호출자가 권한 거절을 응답할 수 있다.
	if (refusal) throw refusal;
	return outcome;
}

/** 이동이 불분명하면 게시 잠금 안에서 양 끝만 복구한다. 모르는 HEAD나 복구 실패는 읽기 중단을 유지한다. */
async function reconcile(report: LandReport, tx: Transaction): Promise<LandReport> {
	const current = await tx.inspect().catch(() => null);
	if (!current) return { ...report, problem: 'recovery' };
	const { head, paths, problem } = current;
	// 다른 쓰기가 이겼어도 기록을 남긴 채 끊긴 경우가 있다. 기록 없이 확인한 경합만 단순 거절이다.
	if (report.problem === 'conflict' && head === report.head && head !== report.commit &&
		(problem === null || problem === 'external')) {
		// 트랜잭션이 자기 기록을 회수한 뒤에도 끼어든 외부 저장은 검토 대상으로 남는다.
		return head === report.expected && problem === 'external' ? { ...report, paths, problem } : report;
	}
	const pending: LandReport = { ...report, head, paths, problem: 'recovery' };
	if (head !== report.commit && head !== report.expected) return pending;
	const fixed = await tx.recover().catch(() => null);
	if (!fixed) return pending;
	const settled = afterRecovery(pending, fixed);
	return settled.problem === null && head === report.expected ? { ...settled, problem: 'apply' } : settled;
}

/** 관찰한 HEAD가 복구 중에도 유지되어야 한다. 브랜치가 그대로면 외부 저장·남은 기록은 쓰기만 막는다. */
function afterRecovery(pending: LandReport, fixed: WriteResult): LandReport {
	if (fixed.head === pending.head && (fixed.problem === null ||
		(fixed.head === pending.expected && (fixed.problem === 'external' || fixed.problem === 'journal')))) {
		return { ...pending, ...fixed };
	}
	return { ...pending, head: fixed.head, paths: fixed.paths };
}

/**
 * 같은 프로세스의 미확정 결과만 큐에서 재개한다. 원 요청과 이름을 다시 쓰지 않는다.
 * 재시작 때는 서버가 최초 빌드·읽기 전에 트랜잭션을 복구하므로 이 경로를 통하지 않는다.
 */
export async function resumeLand<C extends Candidate>(pending: LandReport, ports: LandPorts<C>): Promise<LandReport> {
	if (pending.problem !== 'recovery' || pending.commit === null) throw new Error('복구할 반영이 없다.');
	const current = await ports.tx.inspect().catch(() => null);
	if (current === null) return pending;
	const observed = { ...pending, head: current.head, paths: current.paths };
	if (current.head !== pending.commit && current.head !== pending.expected) return observed;
	const checked = await check(observed, current.head, ports, (candidate) => publish(observed, current.head, ports, candidate, async () => {
		// 재검사 중 자격이 사라지면 recover가 거절한다. publish는 기록과 읽기 차단을 유지한다.
		return afterRecovery(observed, await ports.tx.recover());
	}));
	const result = 'value' in checked ? checked.value : checked;
	return result.problem === null && result.head === pending.expected ? { ...result, problem: 'apply' } : result;
}

/** 응답 한 번에 싣는 줄 수의 한도. */
const DETAIL_LINES = 20;

/** 라이브러리의 진단은 파일과 칸까지만 전한다. 원문이 든 글로 한 번 더 온 같은 진단은 뺀다. */
function withDetails(library: string[], details: string[]): string[] {
	const others = details.filter((line) => !library.some((issue) => line.startsWith(issue)));
	if (!others.length) return library;
	const lines = [...library, ...others];
	const more = lines.length - DETAIL_LINES;
	return more > 0 ? [...lines.slice(0, DETAIL_LINES), `외 ${more}줄이 더 있습니다. 실험에서 hub check로 보세요.`] : lines;
}

/** 확인 화면을 기다리는 동안 큐와 사본을 잡지 않는다. 다시 요청하면 후보를 다시 짓고 새 경고까지 대조한다. */
async function beforeLanding(report: LandReport, candidate: Candidate, review: Review): Promise<LandReport | null> {
	const { expected, source } = report;
	if (!source) return { ...report, problem: 'conflict' };
	const missing = await candidate.newMissing?.(expected, source);
	if (missing?.slides.length) {
		const token = digest(JSON.stringify([review.branch, expected, source, missing]));
		if (review.confirmMissing !== token) {
			const message = [
				missing.incomplete ? '일부 입력과 대조하지 못했습니다. 합치면 다음 장에 컴포넌트가 없습니다.'
					: '합치면 다음 장에 컴포넌트가 없어 발표와 PDF에 안내 상자가 나옵니다.',
				...missing.slides.map(({ deck, number, scene }) => `덱 ${deck} · ${number}번 · ${scene}`),
				'취소한 뒤 삭제한 탭의 ‘최근 삭제’에서 컴포넌트를 복원하거나 실험에서 장을 고쳐 다시 합치세요.'
			].join('\n');
			return { ...report, problem: 'warning', warning: { token, message } };
		}
	} else if (review.confirmMissing) return { ...report, problem: 'conflict' };
	return null;
}

/** 검사 사본은 이 콜백 안에서만 유효하다. 적용 중 난 예외를 검사 실패로 바꾸지 않는다. */
async function check<C extends Candidate, T>(
	report: LandReport, commit: string, ports: Pick<LandPorts<C>, 'withCandidate'>, accept: (candidate: C) => Promise<T>,
	review?: Review, failed?: Set<string | null>, root?: string
): Promise<LandReport | { value: T }> {
	const resuming = report.problem === 'recovery';
	let outcome: LandReport = resuming ? report : { ...report, problem: 'validation' };
	let checking = true;
	let accepted: Promise<T> | undefined;
	const use = async (candidate: C) => {
		if (!checking) return;
		checking = false;
		if (candidate.commit !== commit) return;
		if (review) {
			const pause = await beforeLanding(report, candidate, review);
			if (pause) {
				outcome = pause;
				return;
			}
		}
		accepted = accept(candidate);
		await accepted;
	};
	try {
		const library: string[] = [];
		const details: string[] = [];
		const failures = new Map<string, DeckFailure>();
		await ports.withCandidate(commit, use, (issue) => library.push(issue), (issue, deck, failure) => {
			if (review) {
				details.push(issue);
				if (deck !== undefined && failure?.rule !== 'theme-missing') failed?.add(deck);
			} else if (deck && validDeckId(deck) && !failures.has(deck)) {
				failures.set(deck, failure ?? { rule: 'unknown', slide: null });
			}
		},
			review || resuming ? undefined : report.source ?? undefined, (interruption) => {
				if (checking && !resuming) outcome = { ...report, problem: 'prepare', interruption };
			}, resuming ? commit : report.expected);
		if (checking && !resuming && root && failures.size && outcome.problem === 'validation') {
			outcome.checks = await describeChecks(root, commit, failures);
		}
		const issues = withDetails(library, details);
		if (checking && !resuming && issues.length) outcome.issues = issues;
	} catch {
		// 콜백 전의 예외만 검사 거절이다. 콜백의 결과와 예외는 아래에서 그대로 돌려준다.
	} finally {
		checking = false;
	}
	return accepted ? { value: await accepted } : outcome;
}

async function publish<C extends Candidate>(
	report: LandReport, commit: string, ports: LandPorts<C>, candidate: C, apply: () => Promise<LandReport>
): Promise<LandReport> {
	const resuming = report.problem === 'recovery';
	let outcome = report;
	let published = false;
	if (!resuming) outcome = { ...report, problem: 'prepare' };
	let preparing = true;
	try {
		const status = await ports.publish(candidate, async () => {
			if (!preparing || candidate.commit !== commit) return false;
			preparing = false;
			outcome = { ...report, problem: 'recovery' };
			try {
				outcome = await apply();
			} catch {
				// 적용을 시작한 뒤에는 확인 전까지 읽기를 막는다.
				return 'interrupted';
			}
			if (outcome.problem === 'recovery') return 'interrupted';
			// false는 진입 전 차단을 보존한다. 앞선 중단이 미이동으로 확인된 경우에만 그 차단도 푼다.
			if (resuming && outcome.head === report.expected &&
				(outcome.problem === 'external' || outcome.problem === 'journal')) return 'unmoved';
			return outcome.problem === null;
		}, report.expected);
		published = status === true;
		if (status === 'external' && outcome.problem === null) outcome = { ...outcome, problem: 'external' };
	} catch {
		// 이동 뒤 게시에 실패하면 복구가 끝날 때까지 읽기를 막는다.
	} finally {
		preparing = false;
	}
	return outcome.problem === null && !published ? { ...outcome, problem: 'recovery' } : outcome;
}
