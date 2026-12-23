/** 저장·복구를 시작하기 전에 서버가 쓸 수 있는 실제 Git 워크트리를 한 곳으로 한정한다. */
import { lstatSync } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { bindCheckout, checkAnchor, type Checkout, type WriteTarget } from './checkout.server.ts';
import { writerGit as git, writerHookPath } from './writer-route.server.ts';
import { hasWriterFiles, inspectWriterHook, installWriterHook, type WriterCheckout } from './writer-hook.server.ts';

export type { WriterCheckout };

/** 허브 설정에서 링크를 푼 실제 경로를 받는다. 실험은 서버가 직접 만들거나 쓰는 주체를 인계받은 경우에만 지정한다. */
export type WriterRoots = { hubRoot: string; contentRoot: string; experiment?: { root: string; branch: string } };

/** 워크트리 최상위이면 실제 공용 경로와 짧은 브랜치 이름을 돌려주는 workspaces의 공개 함수를 배선에서 받는다. */
export type WriterPorts = {
	readCheckout: (folder: string) => Promise<{ commonDir: string; branch: string | null } | null>;
};

/** 확인에 실패한 위치와 원인을 알린다. 복구를 포함해 어떠한 쓰기도 시작할 수 없다. */
export type WriterReadOnly = { message: string };

/** Git·파일 검사를 통과한 핸들에만 검사 문맥을 붙인다. 경로나 직렬화 사본으로 권한을 넘기지 않는다. */
type Permission = { roots: WriterRoots; ports: WriterPorts; hub: string; anchors: Checkout[] };
const prepared = new WeakMap<WriteTarget | Checkout, Permission>();

const unavailable = Symbol('쓰기 허가가 바뀌었습니다.');
const denied = (message: string) => new Error(message, { cause: unavailable });

/** 호출자가 인프라 오류와 허가 거절을 구분할 때만 쓴다. */
export function writerRefusal(cause: unknown): string | null {
	return cause instanceof Error && cause.cause === unavailable ? cause.message : null;
}

/** 마지막 Git 조회를 기다리는 동안 바뀔 수 있는 폴더와 두 관리 파일을 동기적으로 확인한다. */
export function confirmWriter(site: Checkout): void {
	const permission = prepared.get(site);
	if (!permission) {
		if (hasWriterFiles(site)) throw denied('관리 워크트리의 쓰기 허가를 다시 확인해 주세요.');
		return;
	}
	permission.anchors.forEach(checkAnchor);
	checkAnchor(site);
	const branch = permission.roots.experiment?.branch ?? 'main';
	const problem = inspectWriterHook({ ...site, branch });
	if (problem) throw denied(problem);
}

/** 내용의 HEAD는 저장·복구 중 움직일 수 있다. 허브는 분리된 HEAD도 허용하되 실제 위치를 고정한다. */
function hubIdentity(...paths: string[]): string {
	return JSON.stringify(paths.map((path) => {
		const stat = lstatSync(path, { bigint: true });
		return [path, String(stat.dev), String(stat.ino)];
	}));
}

/** 서버는 prepareWriter가 준 원본을 넘긴다. 관리 파일 없는 독립 Git에서는 저수준 트랜잭션도 쓸 수 있다. */
export async function bindWriter(target: WriteTarget): Promise<Checkout> {
	const site = await bindCheckout(target);
	const permission = prepared.get(target);
	if (permission) prepared.set(site, permission);
	confirmWriter(site);
	return site;
}

/** 시작 때의 허브·라이브·실험을 그대로 다시 검사한다. 사라진 훅이나 쓰기 표시는 복구하지 않는다. */
export async function recheckWriter(site: Checkout): Promise<void> {
	const permission = prepared.get(site);
	if (!permission) return confirmWriter(site);
	const { roots, ports, anchors, hub } = permission;
	const current = await prepareWriter(roots, ports, 'inspect');
	if ('message' in current) throw denied(current.message);
	if (prepared.get(current)?.hub !== hub || current.root !== site.root || current.gitDir !== site.gitDir ||
		current.commonDir !== site.commonDir || 'refs/heads/' + current.branch !== site.ref) {
		throw denied('허브 또는 관리 워크트리가 바뀌었습니다. 쓰기 대상을 확인해 주세요.');
	}
	anchors.forEach(checkAnchor);
	checkAnchor(site);
}

/** 예제 폴더가 별도 리포이거나 링크여도 기본 설정으로 그 리포를 관리하지 않는다. 예제가 없는 설치는 허용한다. */
async function defaultExample(hub: string): Promise<string | null> {
	try {
		return await realpath(join(hub, 'examples/content'));
	} catch (error) {
		if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
		throw error;
	}
}

/** 워크트리 최상위·공용 경로를 다시 대조한다. .git을 다른 곳에 연결한 일반 폴더와 줄바꿈으로 모호한 경로는 제외한다. */
async function gitDirectory(root: string, commonDir: string): Promise<string | null> {
	const paths = await git(root, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir', '--absolute-git-dir');
	const [top, common, gitDir, end, extra] = paths.split('\n');
	if (top !== root || common !== commonDir || !gitDir || end !== '' || extra !== undefined) return null;
	if (await realpath(commonDir) !== commonDir || await realpath(gitDir) !== gitDir) return null;
	const dotGit = join(root, '.git');
	const entry = await lstat(dotGit);
	const primary = entry.isDirectory() && gitDir === dotGit && commonDir === gitDir;
	const linked = entry.isFile() && dirname(gitDir) === join(commonDir, 'worktrees');
	return primary || linked ? gitDir : null;
}

/** 허브와 다른 내용 리포에서 기대한 브랜치가 확인된 경우에만 관리 경로를 넘긴다. */
async function checkout(root: string, branch: string, hubCommon: string, ports: WriterPorts): Promise<WriterCheckout | WriterReadOnly> {
	const found = await ports.readCheckout(root);
	if (!found) return { message: '내용 폴더가 Git 워크트리의 최상위가 아닙니다.' };
	const { commonDir } = found;
	if (commonDir === hubCommon) return { message: '허브와 같은 Git 리포지토리에는 쓸 수 없습니다.' };
	if (found.branch !== branch) {
		return { message: branch === 'main' ? '라이브가 main 브랜치를 쓰지 않습니다.' : '실험의 브랜치가 다릅니다.' };
	}
	const gitDir = await gitDirectory(root, commonDir);
	if (!gitDir) return { message: 'Git 워크트리의 관리 디렉터리 연결을 확인하지 못했습니다.' };
	return { root, branch, commonDir, gitDir };
}

/** .git 파일만 복사한 폴더, 브랜치가 바뀌거나 두 번 체크아웃된 경우를 제외한다. HEAD 값이 가리키는 객체도 읽어 본다. */
async function registered(list: string, tree: WriterCheckout): Promise<boolean> {
	const branch = 'branch refs/heads/' + tree.branch;
	const folder = 'worktree ' + tree.root;
	const matches = list.split('\0\0')
		.map((record) => record.split('\0'))
		.filter((rows) => rows[0] === folder || rows.includes(branch));
	if (matches.length !== 1 || matches[0][0] !== folder || !matches[0].includes(branch)) return false;
	const head = await git(tree.root, 'rev-parse', '--verify', 'HEAD^{commit}');
	return matches[0][1] === 'HEAD ' + head.trimEnd();
}

/** 라이브와 실험을 같은 목록에서 확인한다. 서로 다른 때의 목록을 섞으면 그 사이에 바뀐 등록을 놓친다. */
async function allRegistered(trees: WriterCheckout[]): Promise<boolean> {
	const list = await git(trees[0].root, 'worktree', 'list', '--porcelain', '-z');
	for (const tree of trees) if (!(await registered(list, tree))) return false;
	return true;
}

/** 실험을 준비할 때 라이브에만 적용되는 설정이나 등록 변경도 놓치지 않는다. */
async function checkTarget(trees: WriterCheckout[]): Promise<WriterReadOnly | null> {
	// 목록과 HEAD를 읽는 사이에 허브 밖의 커밋이 끼면 둘이 어긋난다. 등록이 달라진 것과 가르려고 새 목록으로 한 번 더 본다.
	if (!(await allRegistered(trees)) && !(await allRegistered(trees))) {
		return { message: '브랜치의 커밋과 이 브랜치를 쓰는 워크트리 한 곳을 확인하지 못했습니다.' };
	}
	for (const tree of trees) {
		const path = await writerHookPath(tree.root, tree.commonDir);
		if (typeof path !== 'string') return path;
		if (!(await stillCurrent(tree, path))) {
			return { message: 'Git 브랜치나 관리 경로가 바뀌었거나 pre-commit 훅이 확인한 경로 밖에 있습니다.' };
		}
	}
	return null;
}

/** Git이 실제로 찾는 파일은 기본 경로 또는 관리자가 전달을 입증한 전역 훅이어야 한다. */
async function stillCurrent(tree: WriterCheckout, path: string): Promise<boolean> {
	const { root, commonDir, gitDir, branch } = tree;
	const now = await git(
		root, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir',
		'--absolute-git-dir', '--git-path', 'hooks/pre-commit', '--symbolic-full-name', 'HEAD'
	);
	return now === [root, commonDir, gitDir, path, 'refs/heads/' + branch, ''].join('\n');
}

/**
 * 서버 큐에서 시작·쓰기 직전에 호출한다. 라이브는 설정에 든 main이다. 실험은 서버가 직접 만든 뒤 또는 인계를
 * 확인한 뒤에만 받으며, 작업 공간 목록에 있다는 이유로 지정하지 않는다. 실패하면 읽기 전용 사유를 돌려준다.
 */
export async function prepareWriter(
	roots: WriterRoots, ports: WriterPorts, mode: 'install' | 'inspect' | { confirmExperiment: () => void } = 'install'
): Promise<WriterCheckout | WriterReadOnly> {
	let checking = '허브의 Git 최상위와 공용 디렉터리';
	try {
		const hubRoot = await realpath(roots.hubRoot);
		if (hubRoot !== resolve(roots.hubRoot)) return { message: '설정한 허브 경로가 링크로 바뀌었습니다.' };
		const hub = await ports.readCheckout(hubRoot);
		const hubDir = hub && await gitDirectory(hubRoot, hub.commonDir);
		if (!hub || !hubDir) {
			return { message: '허브의 Git 최상위와 공용 디렉터리를 확인하지 못했습니다.' };
		}
		const identity = hubIdentity(hubRoot, hubDir, hub.commonDir);
		checking = '내용 폴더의 Git 최상위와 관리 경로';
		const example = await defaultExample(hubRoot);
		const content = await realpath(roots.contentRoot);
		if (content === example) return { message: '허브의 기본 예제는 읽기 전용입니다.' };
		if (content !== resolve(roots.contentRoot)) return { message: '설정한 내용 경로가 링크로 바뀌었습니다.' };
		const live = await checkout(content, 'main', hub.commonDir, ports);
		if ('message' in live) return live;

		checking = '라이브 워크트리의 등록과 커밋';
		const anchors = [await bindCheckout(live)];
		const trees = [live];
		let target = live;
		if (roots.experiment) {
			checking = '실험 워크트리의 Git 관리 경로';
			const { branch } = roots.experiment;
			const root = await realpath(roots.experiment.root);
			if (root !== resolve(roots.experiment.root)) return { message: '실험 경로가 링크로 바뀌었습니다.' };
			if (root === example || root === live.root || branch === 'main') {
				return { message: '실험은 라이브와 별도인 내용 워크트리여야 합니다.' };
			}
			const trial = await checkout(root, branch, hub.commonDir, ports);
			if ('message' in trial) return trial;
			if (trial.commonDir !== live.commonDir || trial.gitDir === live.gitDir) {
				return { message: '실험이 라이브와 같은 내용 리포지토리의 다른 워크트리가 아닙니다.' };
			}
			anchors.push(await bindCheckout(trial));
			trees.push(trial);
			target = trial;
		}

		checking = '워크트리의 커밋과 Git 훅 설정';
		const refused = await checkTarget(trees);
		if (refused) return refused;
		checking = 'pre-commit 훅과 워크트리의 쓰기 표시';
		// 새 실험은 라이브의 기존 권한을 전제로 자기 표시만 설치한다. 마지막 Git 조회 뒤에도 인계를 확인한다.
		if (typeof mode === 'object' && target === live) return { message: '표시할 실험 워크트리가 없습니다.' };
		const verify = () => {
			anchors.forEach(checkAnchor);
			if (typeof mode === 'object') mode.confirmExperiment();
		};
		verify();
		const problem = await installWriterHook(target, verify, async () => (await checkTarget(trees))?.message ?? null,
			typeof mode === 'object' ? 'mark' : mode);
		if (problem) return { message: problem };
		const experiment = target === live ? undefined : { root: target.root, branch: target.branch };
		prepared.set(target, { roots: { hubRoot, contentRoot: content, experiment }, ports, hub: identity, anchors });
		return target;
	} catch (error) {
		const detail = error instanceof Error && 'code' in error ? ' (' + String(error.code) + ')' : '';
		return { message: checking + ' 확인에 실패했습니다' + detail + '.' };
	}
}
