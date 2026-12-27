import { execFile } from 'node:child_process';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { copyExampleContent } from './build.ts';

// 작업 공간 시험의 내용 리포. 예제 내용을 리포 밖 임시 폴더로 복사해 git 리포로 만들고, 워크트리는 그 리포 옆에 만든다.
// 만든 것은 모두 한 임시 폴더 안에 있어 cleanup 하나로 지운다. 이 허브 리포의 워크트리 목록은 건드리지 않는다.

const run = promisify(execFile);

// 기기의 git 설정(서명, 훅, 기본 브랜치)에 기대지 않는다. 커밋한 사람은 시험용 값이다
const GIT_CONFIG = ['-c', 'user.name=hub-test', '-c', 'user.email=hub-test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];

/** 바깥에서 물려받은 GIT_DIR 같은 값이 시험의 리포를 다른 리포로 돌리지 않게 뺀 환경 */
const gitEnv = (): NodeJS.ProcessEnv =>
	Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));

/** 그 폴더에서 git 을 부르는 함수. 기기의 git 설정과 바깥의 GIT_ 환경에 기대지 않는다. 커밋한 때를 정할 때만 env 를 준다 */
export const gitIn =
	(dir: string, env: Record<string, string> = {}) =>
	async (...args: string[]): Promise<string> =>
		(await run('git', [...GIT_CONFIG, '-C', dir, ...args], { env: { ...gitEnv(), ...env } })).stdout;

export type ContentRepo = {
	/** 주 워크트리(main). 허브의 내용 뿌리로 쓴다 */
	root: string;
	/**
	 * 리포 옆에 워크트리를 하나 더 만들고 그 경로를 돌려준다. folder 는 리포의 부모 폴더 기준의 상대 경로다(하위 폴더도 된다).
	 * branch 가 null 이면 분리된 HEAD 로 만든다. 아니면 main 에서 그 이름의 브랜치를 새로 딴다
	 */
	addWorktree(folder: string, branch: string | null): Promise<string>;
	/** 리포에서 git 을 부른다 */
	git(...args: string[]): Promise<string>;
	cleanup(): Promise<void>;
};

/** 참고를 새로 꾸릴 때는 예제 묶음과 항목을 가리키는 테마도 같은 임시 폴더 안으로 옮긴다. */
export async function setAsideExampleLibrary({ root }: ContentRepo) {
	for (const name of ['library', 'themes']) {
		await rename(join(root, name), join(dirname(root), 'saved-' + name));
	}
}

/** copy 는 리포 밖에 내용 사본을 만드는 함수다. 주지 않으면 예제 내용을 쓴다 */
export async function contentRepo(copy: () => Promise<{ root: string; cleanup(): Promise<void> }> = copyExampleContent): Promise<ContentRepo> {
	const content = await copy();
	const git = gitIn(content.root);
	try {
		// 빌더가 내용 뿌리에 설치하는 의존성은 커밋하지 않는다
		await writeFile(join(content.root, '.gitignore'), 'node_modules/\n');
		await git('init', '--quiet', '-b', 'main');
		await git('add', '--all');
		await git('commit', '--quiet', '-m', 'content');
	} catch (error) {
		await content.cleanup();
		throw error;
	}
	return {
		root: content.root,
		git,
		addWorktree: async (folder, branch) => {
			const path = join(dirname(content.root), folder);
			await mkdir(dirname(path), { recursive: true });
			const how = branch === null ? ['--detach'] : ['-b', branch];
			await git('worktree', 'add', '--quiet', ...how, path, 'main');
			return path;
		},
		cleanup: content.cleanup
	};
}
