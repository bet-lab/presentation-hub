/** 저장·복구를 시작하기 전에 서버가 쓸 수 있는 실제 Git 워크트리를 한 곳으로 한정한다. */
import { execFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { installWriterHook, type WriterCheckout } from './writer-hook.server.ts';

export type { WriterCheckout };

/** 허브 설정에서 링크를 푼 실제 경로를 받는다. 실험은 서버가 직접 만들거나 쓰는 주체를 인계받은 경우에만 지정한다. */
export type WriterRoots = { hubRoot: string; contentRoot: string; experiment?: { root: string; branch: string } };

/** 워크트리 최상위이면 실제 공용 경로와 짧은 브랜치 이름을 돌려주는 workspaces의 공개 함수를 배선에서 받는다. */
export type WriterPorts = {
	readCheckout: (folder: string) => Promise<{ commonDir: string; branch: string | null } | null>;
};

/** 확인에 실패한 위치와 원인을 알린다. 복구를 포함해 어떠한 쓰기도 시작할 수 없다. */
export type WriterReadOnly = { message: string };

const run = promisify(execFile);

/** 상속한 Git 경로·설정은 제외하고 실제 워크트리에 적용되는 설정은 읽는다. 설정이나 경로의 판독 실패는 호출자가 거절로 바꾼다. */
async function git(root: string, ...args: string[]): Promise<string> {
	const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
	const { stdout } = await run('git', ['-C', root, ...args], {
		env: { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' },
		encoding: 'buffer',
		timeout: 10_000
	});
	return new TextDecoder('utf-8', { fatal: true }).decode(stdout);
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

/** 쓰려는 브랜치의 유일한 작업 폴더와 유효한 훅 경로를 확인한다. 설정값이나 Git 오류 원문을 응답에 싣지 않는다. */
async function checkTarget(live: WriterCheckout, target: WriterCheckout): Promise<WriterReadOnly | null> {
	const { root } = target;
	const config = (await git(root, 'config', '--name-only', '--null', '--list')).split('\0');
	if (config.includes('core.hookspath')) {
		return { message: '기존 core.hooksPath 설정을 보존하기 위해 서버 쓰기를 껐습니다.' };
	}
	if (config.some((key) => /^hook\..*\.event$/.test(key))) {
		const events = await git(root, 'config', '--null', '--get-regexp', '^hook\\..*\\.event$');
		if (events.split('\0').some((row) => row.endsWith('\npre-commit'))) {
			return { message: 'Git 설정에 등록된 pre-commit 훅이 있어 서버 쓰기를 껐습니다.' };
		}
	}
	if (!(await stillCurrent(target))) {
		return { message: 'Git 브랜치나 관리 경로가 바뀌었거나 훅이 기본 pre-commit 경로 밖에 있습니다.' };
	}
	const list = await git(root, 'worktree', 'list', '--porcelain', '-z');
	if (!(await registered(list, live)) || (target !== live && !(await registered(list, target)))) {
		return { message: '브랜치의 커밋과 이 브랜치를 쓰는 워크트리 한 곳을 확인하지 못했습니다.' };
	}
	return null;
}

/** 훅 설치 전후에 워크트리·기본 훅 경로·브랜치를 한 번에 대조한다. */
async function stillCurrent(tree: WriterCheckout): Promise<boolean> {
	const { root, commonDir, gitDir, branch } = tree;
	const now = await git(
		root, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir',
		'--absolute-git-dir', '--git-path', 'hooks/pre-commit', '--symbolic-full-name', 'HEAD'
	);
	return now === [root, commonDir, gitDir, join(commonDir, 'hooks/pre-commit'), 'refs/heads/' + branch, ''].join('\n');
}

/**
 * 서버 큐에서 시작·쓰기 직전에 호출한다. 라이브는 설정에 든 main이다. 실험은 서버가 직접 만든 뒤 또는 인계를
 * 확인한 뒤에만 받으며, 작업 공간 목록에 있다는 이유로 지정하지 않는다. 실패하면 읽기 전용 사유를 돌려준다.
 */
export async function prepareWriter(
	roots: WriterRoots, ports: WriterPorts, mode: 'install' | 'inspect' = 'install'
): Promise<WriterCheckout | WriterReadOnly> {
	let checking = '허브의 Git 최상위와 공용 디렉터리';
	try {
		const hubRoot = await realpath(roots.hubRoot);
		if (hubRoot !== resolve(roots.hubRoot)) return { message: '설정한 허브 경로가 링크로 바뀌었습니다.' };
		const hub = await ports.readCheckout(hubRoot);
		if (!hub || !(await gitDirectory(hubRoot, hub.commonDir))) {
			return { message: '허브의 Git 최상위와 공용 디렉터리를 확인하지 못했습니다.' };
		}
		checking = '내용 폴더의 Git 최상위와 관리 경로';
		const example = await defaultExample(hubRoot);
		const content = await realpath(roots.contentRoot);
		if (content === example) return { message: '허브의 기본 예제는 읽기 전용입니다.' };
		if (content !== resolve(roots.contentRoot)) return { message: '설정한 내용 경로가 링크로 바뀌었습니다.' };
		const live = await checkout(content, 'main', hub.commonDir, ports);
		if ('message' in live) return live;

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
			target = trial;
		}

		checking = '워크트리의 커밋과 Git 훅 설정';
		const refused = await checkTarget(live, target);
		if (refused) return refused;
		checking = 'pre-commit 훅과 워크트리의 쓰기 표시';
		const problem = await installWriterHook(target, mode);
		if (problem) return { message: problem };
		if (!(await stillCurrent(target))) return { message: '훅을 확인하는 동안 Git 경로나 브랜치가 바뀌었습니다.' };
		return target;
	} catch (error) {
		const detail = error instanceof Error && 'code' in error ? ' (' + String(error.code) + ')' : '';
		return { message: checking + ' 확인에 실패했습니다' + detail + '.' };
	}
}
