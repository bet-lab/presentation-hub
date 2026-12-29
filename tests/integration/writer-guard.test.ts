/** 허브와 내용 모두 예제의 임시 사본으로 만든다. 직접 커밋할 때는 훅을 끄는 시험용 gitIn을 쓰지 않는다. */
import { execFile, type ChildProcess } from 'node:child_process';
import { tracingChannel } from 'node:diagnostics_channel';
import { chmod, lstat, mkdir, readdir, readFile, readlink, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createWriteService, prepareWriter, type WriterRoots } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, type ContentRepo } from '../helpers/content-repo.ts';

const run = promisify(execFile);
const cleanups: (() => Promise<void>)[] = [];
const ports = { readCheckout };
let hub: ContentRepo;
let content: ContentRepo;
let roots: WriterRoots;
let admin: string;
let hook: string;
let marker: string;

beforeEach(async () => {
	const home = await tempDir('ph-writer-');
	cleanups.push(home.cleanup);
	vi.stubEnv('HOME', home.dir);
	vi.stubEnv('XDG_CONFIG_HOME', home.dir);
	vi.stubEnv('HUB_WRITER_HOOK_PROOF', undefined);
	// 첫 커밋의 자동 maintenance가 파일 목록을 읽는 사이에 잠금 파일을 만들거나 지우지 않게 한다.
	await writeFile(join(home.dir, '.gitconfig'), '[maintenance]\n\tauto = false\n');
	hub = await contentRepo();
	cleanups.push(hub.cleanup);
	content = await contentRepo();
	cleanups.push(content.cleanup);
	roots = { hubRoot: hub.root, contentRoot: content.root };
	admin = join(content.root, '.git');
	hook = join(admin, 'hooks/pre-commit');
	marker = join(admin, 'presentation-hub-writer');
});

afterEach(async () => {
	vi.unstubAllEnvs();
	await cleanAll(cleanups.splice(0).toReversed());
});

/** 임시 리포에서 기기의 서명과 상속된 Git 경로만 빼고 실제 훅과 설정대로 실행한다. */
async function git(root: string, ...args: string[]): Promise<string> {
	const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
	const identity = ['-c', 'user.name=hub-test', '-c', 'user.email=hub-test@example.invalid', '-c', 'commit.gpgsign=false'];
	return (await run('git', ['-C', root, ...identity, ...args], { env })).stdout.trimEnd();
}

/** 다른 실패를 훅의 거절로 오인하지 않도록 메시지와 HEAD를 함께 확인한다. */
async function blocked(root: string): Promise<void> {
	const head = await git(root, 'rev-parse', 'HEAD');
	await expect(git(root, 'commit', '--allow-empty', '-m', 'direct')).rejects.toMatchObject({
		stderr: expect.stringContaining('허브 서버')
	});
	expect(await git(root, 'rev-parse', 'HEAD')).toBe(head);
}

/** 실제 커밋 뒤 새 HEAD의 메시지를 확인한다. */
async function committed(root: string): Promise<void> {
	const head = await git(root, 'rev-parse', 'HEAD');
	await git(root, 'commit', '--allow-empty', '-m', 'worker');
	expect(await git(root, 'rev-parse', 'HEAD')).not.toBe(head);
	expect(await git(root, 'log', '-1', '--format=%s')).toBe('worker');
}

/** 예상하지 못한 위치의 쓰기도 찾도록 작업 파일, 설정, 훅, 링크와 워크트리별 Git 파일을 모두 견준다. */
async function snapshot(...folders: string[]) {
	const files = new Map<string, unknown>();
	for (const folder of folders) {
		for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
			const path = join(entry.parentPath, entry.name);
			const { ino, mode, mtimeMs } = await lstat(path);
			const bytes = entry.isFile() ? await readFile(path) : entry.isSymbolicLink() ? await readlink(path) : null;
			files.set(path, { ino, mode, mtimeMs, bytes });
		}
	}
	return files;
}

/** 거절하는 동안 허브, 내용과 같은 기기의 연결 워크트리 어느 쪽에도 쓰지 않아야 한다. */
async function refused(target: WriterRoots, message: RegExp, example?: true): Promise<void> {
	const folders = [dirname(hub.root), dirname(content.root)];
	const before = await snapshot(...folders);
	expect(await prepareWriter(target, ports)).toEqual({ message: expect.stringMatching(message), ...(example && { example }) });
	expect(await snapshot(...folders)).toEqual(before);
}

it('기본 예제, 허브와 그 연결 워크트리, 양쪽의 하위 폴더는 쓰지 않는다', async () => {
	const example = join(hub.root, 'examples/content');
	await mkdir(example, { recursive: true });
	const other = await hub.addWorktree('hub-other', 'other');
	await refused({ ...roots, contentRoot: example }, /예제/, true);
	await refused({ ...roots, contentRoot: hub.root }, /허브/);
	await refused({ ...roots, contentRoot: other }, /허브/);
	await refused({ ...roots, contentRoot: join(content.root, 'decks') }, /최상위/);
	await refused({ ...roots, hubRoot: join(hub.root, 'decks') }, /허브/);
	// 예제 자리에 별도 저장소가 있어도 기본값으로 이를 관리하지 않는다.
	await git(example, 'init', '-b', 'main');
	await git(example, 'commit', '--allow-empty', '-m', 'initial');
	await refused({ ...roots, contentRoot: example }, /예제/, true);
});

it('허브가 연결 워크트리이면 주 워크트리의 main도 같은 리포로 보아 거절한다', async () => {
	const hubRoot = await hub.addWorktree('build', 'build');
	await refused({ hubRoot, contentRoot: hub.root }, /허브/);
});

it('최상위와 공용 경로, 브랜치를 확인하지 못하면 표시와 훅을 만들지 않는다', async () => {
	const before = await snapshot(admin);
	for (const folder of [hub.root, content.root]) {
		for (const missing of [async () => null, async () => { throw new Error('Git 실패'); }, async () => ({ commonDir: admin, branch: 'other' })]) {
			const result = await prepareWriter(roots, { readCheckout: (root) => root === folder ? missing() : readCheckout(root) });
			expect(result).toEqual({ message: expect.any(String) });
		}
	}
	expect(await snapshot(admin)).toEqual(before);
});

it('분리된 HEAD, 커밋 없는 main과 여러 작업 폴더에 중복된 main을 건드리지 않는다', async () => {
	const detached = await content.addWorktree('detached', null);
	await refused({ ...roots, contentRoot: detached }, /main/);
	const fresh = join(dirname(content.root), 'fresh');
	await git(content.root, 'init', '-b', 'main', fresh);
	await refused({ ...roots, contentRoot: fresh }, /Git|커밋/);
	await git(content.root, 'worktree', 'add', '--force', join(dirname(content.root), 'duplicate'), 'main');
	await refused(roots, /워크트리/);
});

it('브랜치 이름과 ref 값이 있어도 실제 커밋을 읽을 수 없으면 설치하지 않는다', async () => {
	const head = await git(content.root, 'rev-parse', 'HEAD');
	const object = join(admin, 'objects', head.slice(0, 2), head.slice(2));
	await rename(object, object + '.missing');
	await refused(roots, /커밋/);
});

it('허브 공용 경로에 대한 응답이 실제 Git 정보와 다르면 내용에 손대지 않는다', async () => {
	const before = await snapshot(admin);
	const result = await prepareWriter(roots, {
		readCheckout: (root) => root === hub.root ? Promise.resolve({ commonDir: hub.root, branch: 'main' }) : readCheckout(root)
	});
	expect(result).toEqual({ message: expect.stringMatching(/허브/) });
	expect(await snapshot(admin)).toEqual(before);
});

it('라이브의 일반 커밋을 거절하고 별도 인덱스 없는 commit-tree와 기대값을 준 ref 이동은 허용한다', async () => {
	const other = await content.addWorktree('worker', 'worker');
	const before = await snapshot(join(hub.root, '.git'));
	vi.stubEnv('GIT_DIR', join(hub.root, '.git'));
	vi.stubEnv('GIT_WORK_TREE', hub.root);
	vi.stubEnv('GIT_COMMON_DIR', join(hub.root, '.git'));
	vi.stubEnv('GIT_INDEX_FILE', join(hub.root, '.git/index'));
	vi.stubEnv('GIT_CONFIG_COUNT', '1');
	vi.stubEnv('GIT_CONFIG_KEY_0', 'core.hooksPath');
	vi.stubEnv('GIT_CONFIG_VALUE_0', join(hub.root, '.git/hooks'));
	expect(await prepareWriter(roots, ports)).toEqual({ root: content.root, gitDir: admin, commonDir: admin, branch: 'main' });
	await blocked(join(content.root, 'decks'));
	await committed(other);
	const old = await git(content.root, 'rev-parse', 'HEAD');
	const next = await git(content.root, 'commit-tree', 'HEAD^{tree}', '-p', old, '-m', 'save');
	await git(content.root, 'update-ref', 'refs/heads/main', next, old);
	expect(await git(content.root, 'rev-parse', 'HEAD')).toBe(next);
	await blocked(content.root);
	expect(await snapshot(join(hub.root, '.git'))).toEqual(before);
});

it('라이브 main이 연결 워크트리이면 그 관리 폴더만 표시하고 주 워크트리의 직접 커밋은 허용한다', async () => {
	await git(content.root, 'switch', '-c', 'mine');
	const live = join(dirname(content.root), 'live copy');
	await git(content.root, 'worktree', 'add', live, 'main');
	const gitDir = await git(live, 'rev-parse', '--absolute-git-dir');
	const target = { ...roots, contentRoot: live };
	expect(await prepareWriter(target, ports)).toEqual({ root: live, branch: 'main', commonDir: admin, gitDir });
	await blocked(live);
	await committed(content.root);
	await refused(roots, /main/);
});

it('실험은 같은 리포의 명시한 워크트리와 기대 브랜치에만 걸고 인계 후에도 커밋을 막는다', async () => {
	const root = await content.addWorktree('content.workspaces/my draft', 'topic/test');
	const mine = await content.addWorktree('content.workspaces/personal', 'topic/personal');
	const experiment = { root, branch: 'topic/test' };
	const target = { ...roots, experiment };
	await refused({ ...roots, contentRoot: mine }, /main/);
	await refused({ ...roots, experiment: { ...experiment, root: mine } }, /브랜치/);
	await refused({ ...roots, experiment: { root: content.root, branch: 'main' } }, /실험/);
	await refused({ ...roots, experiment: { root: await hub.addWorktree('h', 'topic/test'), branch: 'topic/test' } }, /허브|리포/);
	const foreign = join(dirname(content.root), 'foreign');
	await git(content.root, 'init', '-b', experiment.branch, foreign);
	await git(foreign, 'commit', '--allow-empty', '-m', 'initial');
	await refused({ ...roots, experiment: { ...experiment, root: foreign } }, /리포/);
	await committed(mine);
	await committed(root);
	const gitDir = await git(root, 'rev-parse', '--absolute-git-dir');
	const managed = { root, branch: experiment.branch, commonDir: admin, gitDir };
	expect(await prepareWriter(target, ports)).toEqual(managed);
	await writeFile(join(root, 'editing'), 'work in progress');
	expect(await prepareWriter(target, ports)).toEqual(managed);
	await blocked(root);
	await committed(mine);
	await git(root, 'switch', '-c', 'personal');
	await refused(target, /브랜치/);
	await refused({ ...roots, experiment: { root, branch: 'personal' } }, /표시/);
	await committed(root);
	await git(root, 'switch', experiment.branch);
	await blocked(root);
	expect(await readFile(join(root, 'editing'), 'utf8')).toBe('work in progress');
});

it('같은 워크트리에서 임의의 다른 브랜치로 옮기면 이전 표시 때문에 커밋이 막히지 않는다', async () => {
	expect(await prepareWriter(roots, ports)).toHaveProperty('gitDir', admin);
	let seed = 20261222;
	for (let i = 0; i < 5; i++) {
		seed = (1664525 * seed + 1013904223) >>> 0;
		const branch = "worker/main-'$" + seed.toString(36);
		await git(content.root, 'switch', '-c', branch);
		await refused(roots, /main/);
		await committed(content.root);
	}
	await git(content.root, 'switch', 'main');
	await blocked(content.root);
});

it('전체 Git 경로가 같지 않은 복사한 표시는 직접 만든 워크트리를 관리 대상으로 바꾸지 않는다', async () => {
	const other = await content.addWorktree('mine', 'mine');
	expect(await prepareWriter(roots, ports)).toHaveProperty('gitDir', admin);
	const gitDir = await git(other, 'rev-parse', '--absolute-git-dir');
	const copied = join(gitDir, 'presentation-hub-writer');
	await writeFile(copied, (await readFile(marker, 'utf8')).replace('refs/heads/main', 'refs/heads/mine'));
	await committed(other);
	await refused({ ...roots, experiment: { root: other, branch: 'mine' } }, /표시/);
});

it('기존 훅과 다른 프로그램의 표시 파일을 보존하며 동일한 훅의 실행 권한도 임의로 바꾸지 않는다', async () => {
	await mkdir(dirname(hook), { recursive: true });
	await writeFile(hook, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
	await refused(roots, /pre-commit/);
	await committed(content.root);
	await rename(hook, hook + '.user');
	await writeFile(marker, 'other');
	await refused(roots, /표시/);
	await rename(marker, marker + '.user');
	expect(await prepareWriter(roots, ports)).toHaveProperty('root');
	await chmod(hook, 0o600);
	await refused(roots, /pre-commit/);
});

it('공유 core.hooksPath와 워크트리별 설정을 바꾸거나 이 경로에 훅을 설치하지 않는다', async () => {
	const shared = join(hub.root, 'team');
	await mkdir(shared);
	await git(content.root, 'config', 'core.hooksPath', shared);
	await refused(roots, /core.hooksPath/);
	await git(content.root, 'config', '--unset', 'core.hooksPath');
	await git(content.root, 'config', 'extensions.worktreeConfig', 'true');
	const root = await content.addWorktree('trial', 'trial');
	await git(root, 'config', '--worktree', 'core.hooksPath', 'team');
	await refused({ ...roots, experiment: { root, branch: 'trial' } }, /core.hooksPath/);
});

it('Git 설정으로 등록된 pre-commit도 보존하고 이름이 다른 이벤트에는 간섭하지 않는다', async () => {
	await git(content.root, 'config', 'hook.local.event', 'pre-commit');
	await git(content.root, 'config', 'hook.local.command', 'exit 0');
	await refused(roots, /pre-commit/);
	await git(content.root, 'config', 'hook.local.event', 'post-commit');
	expect(await prepareWriter(roots, ports)).toHaveProperty('root', content.root);
	await blocked(content.root);
});

it('훅 폴더, 훅 파일과 표시 자리의 링크를 따라가지 않으며 끊긴 링크도 교체하지 않는다', async () => {
	await mkdir(dirname(hook), { recursive: true });
	const other = join(hub.root, 'team');
	await mkdir(other);
	await rename(dirname(hook), dirname(hook) + '.original');
	await symlink(other, dirname(hook));
	await refused(roots, /훅|hooks/);
	await rename(dirname(hook), dirname(hook) + '.link');
	await rename(dirname(hook) + '.original', dirname(hook));
	await symlink(join(other, 'absent'), hook);
	await refused(roots, /pre-commit|훅/);
	await rename(hook, hook + '.link');
	await symlink(join(hub.root, 'package.json'), marker);
	await refused(roots, /표시/);
});

it('다른 리포로 가는 .git 링크와 등록된 워크트리의 .git 파일 사본은 쓰기 권한을 주지 않는다', async () => {
	const fake = join(dirname(content.root), 'fake');
	await mkdir(fake);
	const pointer = join(fake, '.git');
	await symlink(admin, pointer);
	await refused({ ...roots, contentRoot: fake }, /Git|워크트리/);
	await rename(pointer, pointer + '.link');
	const root = await content.addWorktree('trial', 'trial');
	await writeFile(pointer, await readFile(join(root, '.git')));
	await refused({ ...roots, experiment: { root: fake, branch: 'trial' } }, /Git|워크트리/);
});

it('설정한 경로가 나중에 다른 유효한 작업 폴더로 가는 링크로 바뀌어도 소유권을 넘기지 않는다', async () => {
	const path = join(dirname(content.root), 'live');
	await symlink(content.root, path);
	await refused({ ...roots, contentRoot: path }, /링크/);
	const worker = await content.addWorktree('worker', 'topic');
	const trial = join(dirname(content.root), 'trial');
	await symlink(worker, trial);
	await refused({ ...roots, experiment: { root: trial, branch: 'topic' } }, /링크/);
	await committed(worker);
});

it('같은 작업을 동시에 준비하거나 다시 시작해도 설치본을 교체하지 않고, 사라진 훅은 복원한다', async () => {
	const expected = { root: content.root, branch: 'main', commonDir: admin, gitDir: admin };
	const results = await Promise.all(Array.from({ length: 6 }, () => prepareWriter(roots, ports)));
	expect(results).toEqual(Array(6).fill(expected));
	await blocked(content.root);
	const before = await snapshot(admin);
	expect(await prepareWriter(roots, ports)).toEqual(expected);
	expect(await snapshot(admin)).toEqual(before);
	await rename(hook, hook + '.saved');
	expect(await prepareWriter(roots, ports)).toEqual(expected);
	await blocked(content.root);
});

it('확인 도중 브랜치를 옮기면 이전 응답으로 훅이나 표시를 만들지 않는다', async () => {
	const result = await prepareWriter(roots, {
		readCheckout: async (root) => {
			const found = await readCheckout(root);
			if (root === content.root && found?.branch === 'main') await git(root, 'switch', '-c', 'worker');
			return found;
		}
	});
	expect(result).toMatchObject({ message: expect.any(String) });
	await expect(lstat(hook)).rejects.toMatchObject({ code: 'ENOENT' });
	await expect(lstat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
	await committed(content.root);
});

it('허브·라이브·실험을 함께 읽고, 여러 곳이 틀려도 하나씩 읽을 때의 앞 사유를 알린다', async () => {
	const root = await content.addWorktree('trial', 'trial');
	const target = { ...roots, experiment: { root, branch: 'trial' } };
	// 세 곳의 조회가 모두 시작돼야 첫 답이 나온다. 하나씩 기다리면 이 시험은 끝나지 않는다.
	const started = new Set<string>();
	const all = Promise.withResolvers<void>();
	expect(await prepareWriter(target, {
		readCheckout: async (folder) => {
			started.add(folder);
			if (started.size === 3) all.resolve();
			await all.promise;
			return readCheckout(folder);
		}
	})).toMatchObject({ root, branch: 'trial' });

	const failing = (...folders: string[]) => ({
		readCheckout: async (folder: string) => {
			if (folders.includes(folder)) throw new Error('Git 실패');
			return readCheckout(folder);
		}
	});
	for (const [folders, message] of [
		[[hub.root, content.root, root], /^허브의 Git 최상위/], [[content.root, root], /^내용 폴더의/], [[root], /^실험 워크트리의/]
	] as const) {
		expect(await prepareWriter(target, failing(...folders), 'inspect')).toEqual({ message: expect.stringMatching(message) });
	}
});

/** 인자에 적은 글이 든 Git은 그 옆의 script를 먼저 거치게 한다. 시험이 직접 부르는 Git에도 적용된다. */
async function shimGit(...cases: [text: string, script: string][]) {
	const real = (await run('/usr/bin/which', ['git'])).stdout.trim();
	const bin = join(process.env.HOME!, 'bin');
	await mkdir(bin, { recursive: true });
	const arms = cases.map(([text, script]) => '*"' + text + '"*) ' + script + ';;\n').join('');
	const shim = '#!/bin/sh\nreal=\'' + real + '\'\ncase "$*" in\n' + arms + 'esac\nexec "$real" "$@"\n';
	await writeFile(join(bin, 'git'), shim, { mode: 0o755 });
	vi.stubEnv('PATH', bin + delimiter + process.env.PATH);
}

/** 이 프로세스가 띄운 Git 가운데 아직 끝나지 않은 수를 센다. */
function countGit(): () => number {
	const running = new Set<ChildProcess>();
	const spawns = tracingChannel<{ process: ChildProcess }>('child_process.spawn');
	const seen = { start: ({ process: child }: { process: ChildProcess }) => {
		running.add(child);
		child.once('exit', () => running.delete(child));
	} };
	spawns.subscribe(seen);
	cleanups.push(async () => { spawns.unsubscribe(seen); });
	return () => running.size;
}

type Folders = { hub: string; live: string; trial: string };
it.each<[place: string, slow: string, message: string, text: (at: Folders) => string]>([
	['허브', '실험의 위치', '허브의 Git 최상위', ({ trial }) => trial + ' '],
	['허브', '라이브의 위치', '허브의 Git 최상위', ({ live }) => live + ' '],
	['허브', '허브의 관리 경로', '허브의 Git 최상위', ({ hub }) => hub + ' rev-parse --path-format=absolute --show-toplevel --git-common-dir --absolute-git-dir'],
	['허브의 링크', '허브의 위치', '허브 경로가 링크', ({ hub }) => hub + ' '],
	['라이브', '실험의 위치', '라이브가 main', ({ trial }) => trial + ' '],
	['라이브의 훅 설정', '실험의 설정', '훅 경로', ({ trial }) => trial + ' config '],
	['라이브의 훅 설정', '훅 경로', '훅 경로', () => 'rev-parse --git-path'],
	['라이브의 훅 설정', 'Git의 판', '훅 경로', () => '--version']
])('%s에서 거절할 때 %s 조회가 늦어도 함께 시작한 Git이 모두 끝난 뒤에 답한다', async (place, _slow, message, text) => {
	const root = await content.addWorktree('trial', 'trial');
	const target = { ...roots, experiment: { root, branch: 'trial' } };
	expect(await prepareWriter(target, ports)).toMatchObject({ root, branch: 'trial' });
	if (place === '허브') await rename(join(hub.root, '.git'), join(hub.root, '.git.saved'));
	else if (place === '허브의 링크') await symlink(hub.root, target.hubRoot = join(dirname(hub.root), 'hub-link'));
	else if (place === '라이브') await git(content.root, 'switch', '-qc', 'other');
	else await git(content.root, 'config', 'core.hooksPath', join(content.root, 'elsewhere'));
	const running = countGit();
	await shimGit([text({ hub: target.hubRoot, live: content.root, trial: root }), 'sleep 0.5']);
	expect(await prepareWriter(target, ports, 'inspect')).toEqual({ message: expect.stringContaining(message) });
	expect(running()).toBe(0);
});

it.each([
	['라이브', '실험', 'core.hooksPath', '/elsewhere', 'Git 브랜치나 관리 경로가 바뀌었거나'],
	['라이브', '실험', 'hook.other.event', 'pre-commit', '훅이 따로 등록되었거나'],
	['실험', '라이브', 'core.hooksPath', '/elsewhere', 'Git 브랜치나 관리 경로가 바뀌었거나'],
	['실험', '라이브', 'hook.other.event', 'pre-commit', '훅이 따로 등록되었거나']
])('%s의 훅 설정을 기다리는 동안 %s에 %s 설정이 생기면 거절한다', async (slow, _moved, key, value, message) => {
	const root = await content.addWorktree('trial', 'trial');
	const target = { ...roots, experiment: { root, branch: 'trial' } };
	expect(await prepareWriter(target, ports)).toMatchObject({ root, branch: 'trial' });
	await git(content.root, 'config', 'extensions.worktreeConfig', 'true');
	const [late, moved] = slow === '라이브' ? [content.root, root] : [root, content.root];
	const running = countGit();
	// 늦는 쪽은 다른 쪽의 설정을 다 읽은 뒤에 그 설정을 바꾸고 나서 자기 것을 읽는다. 마지막 조회가 다시 봐야 알 수 있다.
	await shimGit(
		[moved + ' config --name-only', '"$real" "$@"; code=$?; : > "$HOME/read"; exit $code'],
		[late + ' config --name-only', 'n=0; while [ ! -e "$HOME/read" ] && [ $n -lt 100 ]; do n=$((n + 1)); sleep 0.05; done; ' +
			'"$real" -C \'' + moved + '\' config --worktree ' + key + ' ' + value],
		['--git-path hooks/pre-commit --symbolic-full-name', 'sleep 0.5']
	);
	expect(await prepareWriter(target, ports, 'inspect')).toEqual({ message: expect.stringContaining(message) });
	expect(running()).toBe(0);
});

it('등록을 확인하는 사이에 허브 밖에서 커밋해도 쓰기 권한이 사라진 것으로 보지 않는다', async () => {
	const writer = await prepareWriter(roots, ports);
	expect(writer).toMatchObject({ root: content.root });
	const before = await git(content.root, 'rev-parse', 'HEAD');
	// 워크트리 목록을 읽은 바로 다음, HEAD를 읽기 전에 커밋이 한 번 끼어든다.
	const bin = join(process.env.HOME!, 'bin');
	await mkdir(bin);
	await writeFile(join(bin, 'git'), `#!/bin/sh
set -eu
export PATH="\${PATH#*:}"
case " $* " in *" worktree list "*)
	git "$@"
	if mkdir "$HOME/moved" 2>/dev/null; then
		next=$(git -C '${content.root}' -c user.name=hub-test -c user.email=hub-test@example.invalid commit-tree 'HEAD^{tree}' -p HEAD -m outside)
		git -C '${content.root}' update-ref refs/heads/main "$next"
	fi
	exit 0
esac
exec git "$@"
`, { mode: 0o755 });
	vi.stubEnv('PATH', bin + ':' + process.env.PATH);
	expect(await prepareWriter(roots, ports, 'inspect')).toEqual(writer);
	expect(await git(content.root, 'log', '-1', '--format=%s %P')).toBe('outside ' + before);
});

/** 전역 훅·의존 파일·실행 흔적은 모두 시험 전용 HOME 안에 둔다. */
async function forwarding() {
	const home = process.env.HOME!;
	const dir = join(home, 'shared hooks');
	const entry = join(dir, 'pre-commit');
	const actual = join(home, 'program/pre-commit');
	const helper = join(home, 'forward.sh');
	const log = join(home, 'calls');
	await mkdir(dir);
	await mkdir(dirname(actual));
	await writeFile(actual, '#!/bin/sh\necho called >> "$HOME/calls"\n. "$HOME/forward.sh"\n', { mode: 0o700 });
	await symlink(actual, entry);
	await writeFile(helper, 'common=$(git rev-parse --git-common-dir) || exit 1\nexec "$common/hooks/pre-commit"\n', { mode: 0o600 });
	await writeFile(join(home, '.gitconfig'), '[core]\n\thooksPath = "~/shared hooks"\n', { flag: 'a' });
	const diagnose = (...paths: string[]) => run(process.execPath, ['scripts/verify-writer-hook.ts', '--trust', ...paths]);
	const trust = async () => {
		const { stdout } = await diagnose(actual, helper);
		expect(stdout.trim()).toMatch(/^[\w-]+$/);
		vi.stubEnv('HUB_WRITER_HOOK_PROOF', stdout.trim());
	};
	return { home, dir, entry, actual, helper, log, diagnose, trust };
}

it('전역 훅의 전달을 확인한 뒤에만 라이브와 관리 실험을 보호하고 직접 만든 워크트리는 그대로 둔다', async () => {
	const trial = await content.addWorktree('trial', 'topic/trial');
	const mine = await content.addWorktree('mine', 'mine');
	const target = { ...roots, experiment: { root: trial, branch: 'topic/trial' } };
	const { home, log, trust } = await forwarding();
	await refused(roots, /core.hooksPath/);
	await expect(lstat(log)).rejects.toMatchObject({ code: 'ENOENT' });
	await trust();
	expect(await readFile(log, 'utf8')).toBe('called\n'.repeat(4));
	const before = await snapshot(home);
	expect(await prepareWriter(roots, ports)).toEqual({ root: content.root, gitDir: admin, commonDir: admin, branch: 'main' });
	expect(await prepareWriter(target, ports)).toMatchObject({ root: trial, branch: 'topic/trial' });
	expect(await snapshot(home)).toEqual(before);
	await blocked(content.root);
	await blocked(trial);
	await committed(mine);
	expect(await readFile(log, 'utf8')).toBe('called\n'.repeat(7));
});

it('명시한 실행 파일이 다르거나 pre-commit이 별도 등록되면 진단조차 훅을 실행하지 않는다', async () => {
	const { home, actual, helper, log, diagnose } = await forwarding();
	await expect(diagnose(helper)).rejects.toMatchObject({ code: 1, stdout: '' });
	await writeFile(join(home, '.gitconfig'), '[hook "other"]\n\tevent = pre-commit\n\tcommand = exit 0\n', { flag: 'a' });
	await expect(diagnose(actual, helper)).rejects.toMatchObject({ code: 1, stdout: '' });
	await expect(lstat(log)).rejects.toMatchObject({ code: 'ENOENT' });
	await refused(roots, /pre-commit/);
});

it('비전달, 항상 거부, 거부 무시, 주 워크트리만 전달하는 훅은 진단값을 발급하지 않는다', async () => {
	const { actual, helper, log, diagnose } = await forwarding();
	const forward = await readFile(helper, 'utf8');
	for (const script of ['exit 0', 'exit 1', forward.replace('exec ', '') + 'exit 0', '[ -d .git ] || exit 0\n' + forward]) {
		await writeFile(helper, script + '\n');
		await expect(diagnose(actual, helper)).rejects.toMatchObject({ code: 1, stdout: '' });
		const calls = await readFile(log);
		await refused(roots, /전달/);
		expect(await readFile(log)).toEqual(calls);
	}
});

it('전역 전달을 확인해도 라이브·실험의 재지정, 등록, 실행 해제, 공용 훅 충돌을 보존한다', async () => {
	const { dir, log, trust } = await forwarding();
	await trust();
	const root = await content.addWorktree('trial', 'trial');
	const trial = { ...roots, experiment: { root, branch: 'trial' } };
	await git(content.root, 'config', 'extensions.worktreeConfig', 'true');
	for (const folder of [root, content.root]) {
		for (const [key, value] of [['core.hooksPath', dir], ['team.repoHooksPath', 'custom']]) {
			await git(folder, 'config', '--worktree', key, value);
			await refused(trial, /core.hooksPath/);
			await git(folder, 'config', '--worktree', '--unset', key);
		}
	}
	await git(root, 'config', 'hook.team.event', 'pre-commit');
	await refused(trial, /pre-commit/);
	await git(root, 'config', '--unset', 'hook.team.event');
	await git(root, 'config', 'hook.pre-commit.enabled', 'false');
	await refused(trial, /pre-commit/);
	await git(root, 'config', '--unset', 'hook.pre-commit.enabled');
	await writeFile(hook, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
	await refused(trial, /pre-commit/);
	expect(await readFile(log, 'utf8')).toBe('called\n'.repeat(4));
});

it('진단 뒤 바뀐 전역 훅의 부모·링크·실행 권한과 손상된 증거를 거절한다', async () => {
	const { home, actual, entry, dir, trust, log } = await forwarding();
	await trust();
	const proof = process.env.HUB_WRITER_HOOK_PROOF;
	vi.stubEnv('HUB_WRITER_HOOK_PROOF', proof + '!');
	await refused(roots, /전달/);
	vi.stubEnv('HUB_WRITER_HOOK_PROOF', proof);
	await rename(dir, dir + '.old');
	await mkdir(dir);
	await rename(join(dir + '.old', 'pre-commit'), entry);
	await refused(roots, /전달/);
	await rename(entry, join(dir + '.old', 'pre-commit'));
	await rename(dir, dir + '.new');
	await rename(dir + '.old', dir);
	await rename(entry, entry + '.old');
	await symlink(actual, entry);
	await refused(roots, /전달/);
	await rename(entry, entry + '.new');
	await rename(entry + '.old', entry);
	await chmod(actual, 0o600);
	await refused(roots, /전달/);
	await writeFile(join(home, '.gitconfig'), '[core]\n hooksPath = "~/shared hooks"\n', { flag: 'a' });
	await refused(roots, /core.hooksPath/);
	expect(await readFile(log, 'utf8')).toBe('called\n'.repeat(4));
});

it('서버가 확인한 뒤 전달 의존 파일이 바뀌면 다음 저장을 멈추고 그 훅을 실행하지 않는다', async () => {
	const path = join(content.root, 'write-tests/a.json');
	await mkdir(dirname(path));
	await writeFile(path, '{"title":"first"}');
	await git(content.root, 'add', 'write-tests');
	await git(content.root, 'commit', '-qm', 'seed');
	const { log, helper, trust } = await forwarding();
	await trust();
	const service = createWriteService(roots, { ...ports, validate: async () => true }, { testResources: true });
	const url = 'https://hub.example/api/hub/test-write-resources/a';
	const save = async (title: string) => {
		const read = await service.testResource(new Request(url), 'a');
		expect(read.status).toBe(200);
		const headers = { origin: new URL(url).origin, 'content-type': 'application/json', 'if-match': read.headers.get('etag')! };
		return service.testResource(new Request(url, { method: 'PUT', headers, body: JSON.stringify({ title }) }), 'a');
	};
	expect((await save('second')).status).toBe(204);
	const head = await git(content.root, 'rev-parse', 'HEAD');
	await writeFile(helper, 'exit 0\n');
	expect((await save('third')).status).toBe(403);
	expect(await git(content.root, 'rev-parse', 'HEAD')).toBe(head);
	expect(await readFile(path, 'utf8')).toBe('{"title":"second"}');
	expect(await readFile(log, 'utf8')).toBe('called\n'.repeat(4));
	await refused(roots, /전달/);
});

it.each([
	['전달 의존 파일이 바뀌면', 'echo "# 바뀜" >> "$HOME/forward.sh"', /전달을 확인하지 못했습니다/],
	['같은 폴더를 전역 대신 저장소의 설정이 가리키면',
		'"$real" config --global --unset core.hooksPath; "$real" -C "$2" config core.hooksPath "$HOME/shared hooks"', /관리 경로가 바뀌었거나/]
])('등록을 읽는 동안 %s 앞서 읽은 것으로 허용하지 않는다', async (_, change, message) => {
	// 진단값에 PATH도 들어가므로 진단 전에 끼운다. armed가 있을 때만, 설정을 다 읽은 뒤에 바꾸고 등록의 답을 낸다.
	await shimGit(
		['--get-all core.hooksPath', '"$real" "$@"; code=$?; touch "$HOME/routed"; exit $code'],
		['worktree list', 'if [ -e "$HOME/armed" ]; then while [ ! -e "$HOME/routed" ]; do sleep 0.05; done; ' +
			'sleep 1; ' + change + '; fi']
	);
	const { home, trust } = await forwarding();
	await trust();
	expect(await prepareWriter(roots, ports)).toMatchObject({ root: content.root });
	await rm(join(home, 'routed'));
	await writeFile(join(home, 'armed'), '');
	expect(await prepareWriter(roots, ports, 'inspect')).toMatchObject({ message: expect.stringMatching(message) });
});

it('실험을 확인하는 동안 라이브의 등록 파일이 링크로 바뀌면 훅과 표시를 쓰지 않는다', async () => {
	await git(content.root, 'switch', '-c', 'mine');
	const live = join(dirname(content.root), 'live');
	await git(content.root, 'worktree', 'add', live, 'main');
	const trial = await content.addWorktree('trial', 'trial');
	const registration = join(await git(live, 'rev-parse', '--absolute-git-dir'), 'gitdir');
	const trialDir = await git(trial, 'rev-parse', '--absolute-git-dir');
	const target = { ...roots, contentRoot: live, experiment: { root: trial, branch: 'trial' } };
	const result = await prepareWriter(target, {
		readCheckout: async (root) => {
			if (root === trial) {
				await rename(registration, registration + '.saved');
				await symlink(registration + '.saved', registration);
			}
			return readCheckout(root);
		}
	});
	expect(result).toHaveProperty('message');
	expect(await readlink(registration)).toBe(registration + '.saved');
	await expect(lstat(hook)).rejects.toMatchObject({ code: 'ENOENT' });
	await expect(lstat(join(trialDir, 'presentation-hub-writer'))).rejects.toMatchObject({ code: 'ENOENT' });
});
