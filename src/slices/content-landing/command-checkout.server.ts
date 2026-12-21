import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { promisify } from 'node:util';
import { readLandCommand, type LandCommandJson } from './command.wire.ts';

const run = promisify(execFile);
const HEADS = 'refs/heads/';

export function commandRepositoryId(realCommonDir: string): string {
	return createHash('sha256').update(realCommonDir, 'utf8').digest('hex');
}

/** 현재 폴더가 속한 실제 연결 워크트리의 등록 정보만 읽는다. */
export async function commandCheckout(cwd: string, env: NodeJS.ProcessEnv) {
	const gitEnv = Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('GIT_')));
	const git = async (...args: string[]) =>
		(await run('git', args, { cwd, env: gitEnv, encoding: 'utf8', timeout: 5_000, maxBuffer: 16 * 1024 * 1024 })).stdout;
	const readPath = async (flag: string) => realpath((await git('rev-parse', '--path-format=absolute', flag)).replace(/\r?\n$/, ''));
	const [root, common, admin] = await Promise.all([
		readPath('--show-toplevel'),
		readPath('--git-common-dir'),
		readPath('--git-dir')
	]);
	if (common === admin) return null;

	const entries = (await git('worktree', 'list', '--porcelain', '-z')).split('\0\0');
	const entry = entries.find((block) => block.startsWith(`worktree ${root}\0`));
	if (entry === undefined) return null;
	const lines = entry.split('\0');
	const branch = lines.find((line) => line.startsWith(`branch ${HEADS}`))?.slice(`branch ${HEADS}`.length);
	const commit = lines.find((line) => line.startsWith('HEAD '))?.slice('HEAD '.length);
	if (commit === undefined || /^0+$/.test(commit)) return null;
	const command = readLandCommand({ branch, checkout: { repository: commandRepositoryId(common), commit } });
	if (!command?.checkout) return null;
	if (entries.filter((block) => block.split('\0').includes('branch ' + HEADS + branch)).length !== 1) return null;
	return { root, commonDir: common, gitDir: admin, branch: command.branch, checkout: command.checkout };
}

export type CommandCheckout = NonNullable<Awaited<ReturnType<typeof commandCheckout>>>;

export async function landCommandFromCheckout(cwd: string, env: NodeJS.ProcessEnv): Promise<LandCommandJson | null> {
	const found = await commandCheckout(cwd, env);
	return found && { branch: found.branch, checkout: found.checkout };
}
