/** 격리한 실제 Git 리포에서 허브가 만든 작업 사본과 직접 만든 작업 공간을 구별한다. */
import { execFile, spawnSync } from 'node:child_process';
import { tracingChannel } from 'node:diagnostics_channel';
import fs, { existsSync, renameSync } from 'node:fs';
import { cp, lstat, mkdir, readFile, readdir, realpath, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gitText } from '../../src/platform/git.server.ts';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { prepareWriter, type WriterCheckout } from '../../src/slices/content-landing/index.server.ts';
import {
	createExperimentOwner, type ExperimentOwnerPorts, type ManagedExperiment
} from '../../src/slices/content-landing/experiment-owner.server.ts';
import { dropExperiment, inspectDrop, restoreDrop, type DropPorts } from '../../src/slices/content-landing/drop.server.ts';
import { inspectCatchup, recoverCatchup, startCatchup } from '../../src/slices/content-landing/catchup.server.ts';
import { saveExperiment } from '../../src/slices/content-landing/experiment-save.server.ts';
import { bindWriter, recheckWriter } from '../../src/slices/content-landing/writer-guard.server.ts';
import { ensureInstalled } from '../../src/slices/stage-build/content-package.server.ts';
import { listWorkspaces, readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, quietLog, tempDir } from '../helpers/build.ts';

const cleanups: (() => Promise<void>)[] = [];
const run = promisify(execFile);
afterEach(async () => {
	vi.unstubAllEnvs();
	for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** 다른 리포나 기기의 Git 설정을 빌리지 않는 허브와 라이브. 패키지와 실제 장면은 공개 예제에서 온다. */
async function setup(format = 'sha1') {
	const { dir, cleanup } = await tempDir('ph-owner-');
	cleanups.push(cleanup);
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
	vi.stubEnv('pnpm_config_offline', 'true');
	const hubRoot = join(dir, 'hub');
	const root = join(dir, 'my content');
	const parent = root + '.workspaces';
	await mkdir(hubRoot);
	await gitText(hubRoot, ['init', '-b', 'main']);
	for (const path of ['node_modules', 'skills']) await symlink(join(HUB, path), join(hubRoot, path));
	await cp(join(HUB, 'examples/content'), root, {
		recursive: true, filter: (path) => !path.split('/').includes('node_modules')
	});
	const git = (...args: string[]) => gitText(root, args);
	await git('init', '-b', 'main', '--object-format=' + format);
	await writeFile(join(root, '.gitignore'), 'other-cache/\n');
	await git('add', '--all');
	await git('commit', '-m', '내용');
	const head = await git('rev-parse', 'HEAD');
	const live = await prepareWriter({ hubRoot, contentRoot: root }, { readCheckout });
	if ('message' in live) throw new Error(live.message);
	const open = (overrides: Partial<ExperimentOwnerPorts> = {}) => createExperimentOwner(hubRoot, {
		readCheckout, resolving: async () => false, prepare: async () => true, ...overrides
	});
	return { dir, root, hubRoot, live, head, git, parent, open, owner: open() };
}

/** 정상 경로에서 거절 응답을 놓치지 않고 뒤의 검증은 실제 등록된 폴더에만 한다. */
function accepted(tree: ManagedExperiment | {message: string} | null): ManagedExperiment {
	if (!tree || 'message' in tree) throw new Error(tree?.message ?? '허브 실험이 없습니다.');
	return tree;
}

/** 기존 등록을 참조하는 사본이나 링크를 실제 소유자로 받지 못하고, 반영도 중단한다. */
async function blocked({ live, owner }: Awaited<ReturnType<typeof setup>>, name: string) {
	expect(await inWriteQueue(() => owner.byName(live, name))).toHaveProperty('message');
	expect(await inWriteQueue(() => owner.byBranch(live, name))).toHaveProperty('message');
	expect(await inWriteQueue(() => owner.take(live, name))).toHaveProperty('message');
	expect(await inWriteQueue(() => owner.list(live))).toEqual([]);
}

describe.each(['sha1', 'sha256'])('서버의 실험 소유권 %s', (format) => {
	it('예제에 잠금 설치·타입 검사·스킬 연결을 마쳐 깨끗한 작업 사본을 주고 서버 밖 커밋을 거절한다', async () => {
		const { live, head, open, parent, git, root } = await setup(format);
		const owner = open({ prepare: async (dir) => (await ensureInstalled(dir, dir, quietLog, true)) === null });
		const tree = accepted(await inWriteQueue(() => owner.take(live, 'first-2')));
		expect(tree).toMatchObject({
			owner: 'files', name: 'first-2', branch: 'first-2', root: join(parent, 'first-2'), commonDir: live.commonDir
		});
		expect(await listWorkspaces(root)).toEqual({ workspaces: [
			{ name: tree.name, branch: tree.branch, openable: true, path: tree.root }
		] });
		expect(await git('rev-parse', 'main')).toBe(head);
		expect(await git('rev-parse', 'first-2^')).toBe(head);
		expect(await git('status', '--porcelain')).toBe('');
		expect(await readFile(join(root, '.gitignore'), 'utf8')).toBe('other-cache/\n');
		expect(await readFile(join(tree.root, 'pnpm-lock.yaml'))).toEqual(await readFile(join(root, 'pnpm-lock.yaml')));
		expect(await readFile(join(tree.root, 'node_modules/.hub-install-hash'), 'utf8')).toMatch(/^[a-f0-9]{64}\s*$/);
		expect(await readFile(join(tree.root, '.gitignore'), 'utf8')).toContain('other-cache/');
		for (const [link, target] of [
			['.hub/scene-kit', 'node_modules/@presentation-hub/scene-kit'], ['.hub/svelte', 'node_modules/svelte'],
			['.agents/skills/presentation-hub-authoring-scenes', 'skills/authoring-scenes'],
			['.claude/skills/presentation-hub-authoring-decks', 'skills/authoring-decks'],
			['.agents/skills/presentation-hub-absorbing-themes', 'skills/absorbing-themes'],
			['.claude/skills/presentation-hub-absorbing-themes', 'skills/absorbing-themes'],
			['.hub/skills/absorbing-themes/SKILL.md', 'skills/absorbing-themes/SKILL.md']
		]) expect(await realpath(join(tree.root, link))).toBe(await realpath(join(HUB, target)));
		await run(join(HUB, 'node_modules/.bin/svelte-check'), ['--tsconfig', './tsconfig.json'], { cwd: tree.root });
		expect(await gitText(tree.root, ['status', '--porcelain'])).toBe('');
		await expect(gitText(tree.root, ['commit', '--allow-empty', '-m', '직접'])).rejects.toThrow(/허브 서버/);
		expect(await inWriteQueue(() => open().list(live))).toEqual([tree]);
		expect(await inWriteQueue(() => open().byName(live, tree.name))).toEqual(tree);
		expect(await inWriteQueue(() => open().byBranch(live, tree.branch))).toEqual(tree);
	});

	it('준비 중 실패하면 반영을 막고 다시 시작해 같은 커밋에서 준비를 끝낸다', async () => {
		const ctx = await setup(format);
		const { live, open, git, owner } = ctx;
		const fail = open({ prepare: async () => false });
		expect(await inWriteQueue(() => fail.take(live, 'retry'))).toHaveProperty('message');
		const head = await git('rev-parse', 'retry');
		expect(await inWriteQueue(() => owner.list(live))).toEqual([]);
		expect(await inWriteQueue(() => owner.byBranch(live, 'retry'))).toHaveProperty('message');
		const ready = accepted(await inWriteQueue(() => owner.take(live, 'retry')));
		expect(await git('rev-parse', 'retry')).toBe(head);
		expect(await inWriteQueue(() => open().byName(live, 'retry'))).toEqual(ready);
	});

	it('인수는 깨끗하거나 충돌을 푸는 중에만 허용하며 소유권만 바뀌고 파일은 보존한다', async () => {
		const { live, open, owner } = await setup(format);
		const tree = accepted(await inWriteQueue(() => owner.take(live, 'editing')));
		const hub = { ...tree, owner: 'hub' };
		expect(await inWriteQueue(() => owner.take(live, tree.name, 'hub'))).toEqual(hub);
		const note = join(tree.root, 'note');
		await writeFile(note, '직접 수정');
		expect(await inWriteQueue(() => owner.take(live, tree.name))).toHaveProperty('message');
		expect(await inWriteQueue(() => open().byBranch(live, tree.name))).toEqual(hub);
		const broken = open({ resolving: async () => { throw new Error('손상'); } });
		expect(await inWriteQueue(() => broken.take(live, tree.name))).toHaveProperty('message');
		const resolving = open({ resolving: async () => true });
		expect(await inWriteQueue(() => resolving.take(live, tree.name))).toEqual(tree);
		expect(await inWriteQueue(() => open().list(live))).toEqual([tree]);
		expect(await readFile(note, 'utf8')).toBe('직접 수정');
	});

	it('같은 이름의 두 요청을 큐에서 직렬화하고 준비를 기다리는 동안 끼어든 편집은 보존한다', async () => {
		const { live, open, owner, git } = await setup(format);
		const started = Promise.withResolvers<string>();
		const finish = Promise.withResolvers<boolean>();
		const first = open({ prepare: async (root) => { started.resolve(root); return finish.promise; } });
		const pending = inWriteQueue(() => first.take(live, 'overlap'));
		const folder = await Promise.race([started.promise, pending.then(() => { throw new Error('준비를 시작하지 않았습니다.'); })]);
		const next = inWriteQueue(() => owner.take(live, 'overlap', 'hub'));
		try {
			await writeFile(join(folder, 'note'), '남길 글');
		} finally {
			finish.resolve(true);
		}
		expect(await pending).toHaveProperty('message');
		expect(await next).toHaveProperty('message');
		expect(await readFile(join(folder, 'note'), 'utf8')).toBe('남길 글');
		expect(await git('branch', '--format=%(refname:short)')).toBe('main\noverlap');
		expect(await inWriteQueue(() => owner.list(live))).toEqual([]);
	});
});

it('직접 만든 브랜치·워크트리는 읽기와 직접 커밋을 유지하며 같은 경로나 이름으로 인수하지 않는다', async () => {
	const { root, live, git, owner, parent, dir } = await setup();
	const direct = join(parent, 'direct');
	await git('worktree', 'add', '-b', 'direct', direct);
	await git('worktree', 'add', '-b', 'manual/other', join(dir, 'outside'));
	await git('branch', 'idle');
	for (const name of ['direct', 'outside', 'idle']) {
		expect(await inWriteQueue(() => owner.take(live, name))).toHaveProperty('message');
		expect(await inWriteQueue(() => owner.byName(live, name))).toBeNull();
	}
	expect(await inWriteQueue(() => owner.byBranch(live, 'manual/other'))).toBeNull();
	expect(await inWriteQueue(() => owner.list(live))).toEqual([]);
	expect((await listWorkspaces(root))?.workspaces.map(({ name, openable }) => [name, openable])).toEqual([
		['direct', true], ['outside', true]
	]);
	expect(await gitText(direct, ['status', '--porcelain'])).toBe('');
	await gitText(direct, ['commit', '--allow-empty', '-m', '외부 작업']);
	expect(await git('log', '-1', '--format=%s', 'direct')).toBe('외부 작업');
});

it('이름의 잘못된 조각과 예약 이름, 외부 폴더로 가는 링크, 다른 Git 뿌리를 거절한다', async () => {
	const { live, owner, git, dir, parent, root, hubRoot } = await setup();
	const before = await git('worktree', 'list', '--porcelain');
	const invalid = ['', 'main', '.', '..', '한글', 'UPPER', 'two--dashes', 'a'.repeat(65)];
	for (let i = 0; i < 40; i++) invalid.push('x'.repeat(i) + ['/', '..', '\0', '\n', '\\'][i % 5] + 'y');
	for (const name of invalid) expect(await inWriteQueue(() => owner.take(live, name))).toHaveProperty('message');
	expect(await readdir(dir)).not.toContain('my content.workspaces');
	const wrong: WriterCheckout[] = [
		{ ...live, root: hubRoot }, { ...live, root: join(root, 'decks') }, { ...live, branch: 'other' },
		{ ...live, commonDir: join(hubRoot, '.git') }, { ...live, gitDir: join(dir, 'other') }
	];
	for (const target of wrong) expect(await inWriteQueue(() => owner.take(target, 'no'))).toHaveProperty('message');
	await symlink(root, parent);
	expect(await inWriteQueue(() => owner.take(live, 'alias'))).toHaveProperty('message');
	await unlink(parent);
	await mkdir(parent);
	await gitText(parent, ['init', '-b', 'main']);
	expect(await inWriteQueue(() => owner.take(live, 'nested'))).toHaveProperty('message');
	expect(await readdir(parent)).toEqual(['.git']);
	expect(await git('worktree', 'list', '--porcelain')).toBe(before);
	expect(await git('branch', '--format=%(refname:short)')).toBe('main');
});

it('같은 이름의 다른 등록이나 교체된 경로는 서버를 다시 시작해도 소유하지 않는다', async () => {
	const ctx = await setup();
	const { live, owner, git, dir } = ctx;
	const tree = accepted(await inWriteQueue(() => owner.take(live, 'reused')));
	await git('worktree', 'add', '-b', 'other', join(dir, 'elsewhere', tree.name));
	await blocked(ctx, tree.name);
	await git('worktree', 'move', join(dir, 'elsewhere', tree.name), join(dir, 'other'));
	await rename(tree.root, join(dir, 'original'));
	await cp(join(dir, 'original'), tree.root, { recursive: true, verbatimSymlinks: true });
	await blocked(ctx, tree.name);
	await git('worktree', 'remove', '--force', tree.root);
	await git('worktree', 'add', tree.root, tree.name);
	await blocked(ctx, tree.name);
	await gitText(tree.root, ['commit', '--allow-empty', '-m', '직접']);
});

it('소유 기록의 손상·링크 또는 바뀐 브랜치를 직접 만든 브랜치로 오인하지 않는다', async () => {
	const ctx = await setup();
	const { live, owner, git, dir } = ctx;
	const tree = accepted(await inWriteQueue(() => owner.take(live, 'changed')));
	await gitText(tree.root, ['switch', '-c', 'different']);
	await blocked(ctx, tree.name);
	expect(await inWriteQueue(() => owner.byBranch(live, 'different'))).toHaveProperty('message');
	await gitText(tree.root, ['switch', tree.name]);
	const file = join(live.commonDir, 'presentation-hub-experiments', tree.name);
	await writeFile(file, '{}');
	await blocked(ctx, tree.name);
	await rename(file, join(dir, 'bad'));
	await symlink(join(dir, 'bad'), file);
	await blocked(ctx, tree.name);
	expect((await lstat(file)).isSymbolicLink()).toBe(true);
	expect(await git('rev-parse', tree.name)).toBe(await gitText(tree.root, ['rev-parse', 'HEAD']));
});

it('관리 실험을 거절할 때는 확인할 폴더와 실행할 명령을 적는다', async () => {
	const { live, owner } = await setup();
	const tree = accepted(await inWriteQueue(() => owner.take(live, 'told', 'hub')));
	const lookup = (name: string) => inWriteQueue(() => owner.byBranch(live, name));
	const told = (pattern: RegExp) => ({ message: expect.stringMatching(pattern) });
	await gitText(tree.root, ['switch', '-c', 'different']);
	expect(await lookup('different')).toMatchObject(told(/my content\.workspaces\/told.*git switch told/));
	expect(await lookup('told')).toMatchObject(told(/my content\.workspaces\/told/));
	await gitText(tree.root, ['switch', 'told']);
	await writeFile(join(tree.root, 'note'), '편집');
	expect(await inWriteQueue(() => owner.take(live, 'told'))).toMatchObject(told(/my content\.workspaces\/told.*hub drop told --preview/));
	await unlink(join(live.commonDir, 'presentation-hub-experiments/told'));
	expect(await lookup('told')).toMatchObject(told(/my content\.workspaces\/told.*다른 이름으로 hub try/));
});

it('실험을 만들기 전에 보호하는 허브와 예제, 다른 위치로 연결된 Git 등록 폴더를 거절한다', async () => {
	const { dir, hubRoot, live, owner, parent, git } = await setup();
	const example = join(hubRoot, 'examples/content');
	await mkdir(example, { recursive: true });
	await gitText(example, ['init', '-b', 'main']);
	for (const root of [hubRoot, example]) {
		await gitText(root, ['commit', '--allow-empty', '-m', '독립 리포']);
		const gitDir = join(root, '.git');
		const guarded = { root, branch: 'main', gitDir, commonDir: gitDir };
		expect(await inWriteQueue(() => owner.take(guarded, 'guarded'))).toHaveProperty('message');
		expect(await readdir(gitDir)).not.toContain('presentation-hub-writer');
		expect(await gitText(root, ['branch', '--format=%(refname:short)'])).toBe('main');
	}
	const outside = join(dir, 'elsewhere');
	await mkdir(outside);
	await symlink(outside, join(live.commonDir, 'worktrees'));
	expect(await inWriteQueue(() => owner.take(live, 'alias'))).toHaveProperty('message');
	expect(await readdir(outside)).toEqual([]);
	expect(await readdir(dir)).not.toContain('my content.workspaces');
	expect(await git('branch', '--format=%(refname:short)')).toBe('main');
	await unlink(join(live.commonDir, 'worktrees'));
	expect(accepted(await inWriteQueue(() => owner.take(live, 'normal'))).root).toBe(join(parent, 'normal'));
});

it('준비 도중 브랜치가 바뀌면 새 브랜치에 편집 링크를 걸거나 반영을 허용하지 않는다', async () => {
	const ctx = await setup();
	const { live, open, owner, parent } = ctx;
	const changed = open({
		prepare: async (root) => {
			await gitText(root, ['switch', '-c', 'switched']);
			return true;
		}
	});
	expect(await inWriteQueue(() => changed.take(live, 'switching'))).toHaveProperty('message');
	const root = join(parent, 'switching');
	expect(await readdir(root)).not.toContain('.hub');
	expect(await gitText(root, ['branch', '--show-current'])).toBe('switched');
	expect(await inWriteQueue(() => owner.byBranch(live, 'switched'))).toHaveProperty('message');
	await blocked(ctx, 'switching');
});

it('연결된 타입의 대상이 바뀌면 덮어쓰거나 인계하지 않는다', async () => {
	const ctx = await setup();
	const { live, owner, dir } = ctx;
	const tree = accepted(await inWriteQueue(() => owner.take(live, 'linked', 'hub')));
	const link = join(tree.root, '.hub/svelte');
	await unlink(link);
	await symlink(dir, link);
	await blocked(ctx, tree.name);
	expect(await realpath(link)).toBe(dir);
});

it('기존 타입 경로와 무시 설정이 맞으면 최초 커밋이나 원문을 바꾸지 않는다', async () => {
	const { live, owner, git, root, hubRoot } = await setup();
	const base = accepted(await inWriteQueue(() => owner.take(live, 'base')));
	const original = '// 직접 관리하는 타입 설정\n' + await readFile(join(base.root, 'tsconfig.json'), 'utf8');
	await writeFile(join(root, 'tsconfig.json'), original);
	await cp(join(base.root, '.gitignore'), join(root, '.gitignore'));
	await git('add', '.gitignore', 'tsconfig.json');
	await git('-c', 'core.hooksPath=/dev/null', 'commit', '-m', '편집 설정');
	const next = accepted(await inWriteQueue(() => owner.take(live, 'next')));
	expect(await git('rev-parse', next.name)).toBe(await git('rev-parse', 'main'));
	expect(await readFile(join(next.root, 'tsconfig.json'), 'utf8')).toBe(original);
	expect(await realpath(join(next.root, '.hub/skills'))).toBe(await realpath(join(hubRoot, 'skills')));
});

it.each([
	['/.DS_Store', '.DS_Store\n'], ['.DS_Store', ''], ['/node_modules/', '']
])('라이브의 무시 규칙 %s가 하위 폴더까지 걸리지 않을 때만 실험에 규칙을 보탠다', async (rule, added) => {
	const { live, owner, git, root } = await setup();
	const base = accepted(await inWriteQueue(() => owner.take(live, 'base')));
	const rules = (await readFile(join(base.root, '.gitignore'), 'utf8')).split('\n')
		.map((line) => line === rule.replace(/^\//, '') ? rule : line).join('\n');
	await writeFile(join(root, '.gitignore'), rules);
	await cp(join(base.root, 'tsconfig.json'), join(root, 'tsconfig.json'));
	await git('add', '.gitignore', 'tsconfig.json');
	await git('-c', 'core.hooksPath=/dev/null', 'commit', '-m', '편집 설정');
	const next = accepted(await inWriteQueue(() => owner.take(live, 'next')));
	expect(await readFile(join(next.root, '.gitignore'), 'utf8')).toBe(rules + added);
	await writeFile(join(next.root, 'decks/.DS_Store'), 'Finder');
	expect(await gitText(next.root, ['status', '--porcelain', '--untracked-files=all'])).toBe('');
});

it('경합한 두 생성 요청을 차례대로 처리하고 호출자가 작업 큐를 생략하면 거절한다', async () => {
	const { live, owner, git } = await setup();
	await expect(owner.take(live, 'not-queued')).rejects.toThrow(/큐/);
	const [first, second] = await Promise.all([
		inWriteQueue(() => owner.take(live, 'shared')),
		inWriteQueue(() => owner.take(live, 'shared'))
	]);
	expect(accepted(first)).toEqual(accepted(second));
	expect(await git('branch', '--format=%(refname:short)')).toBe('main\nshared');
	expect(await inWriteQueue(() => owner.list(live))).toEqual([first]);
});

it('설치 도중 훅이 바뀌면 준비를 끝내지 않고 기존 훅이 복구된 뒤에만 재시도를 허용한다', async () => {
	const { live, open, owner } = await setup();
	const hook = join(live.commonDir, 'hooks/pre-commit');
	const original = await readFile(hook);
	const changed = open({
		prepare: async () => {
			await writeFile(hook, '#!/bin/sh\nexit 0\n');
			return true;
		}
	});
	expect(await inWriteQueue(() => changed.take(live, 'interrupted'))).toHaveProperty('message');
	expect(await readFile(hook, 'utf8')).toBe('#!/bin/sh\nexit 0\n');
	await writeFile(hook, original);
	expect(await inWriteQueue(() => owner.list(live))).toEqual([]);
	expect(await inWriteQueue(() => owner.byBranch(live, 'interrupted'))).toHaveProperty('message');
	expect(accepted(await inWriteQueue(() => owner.take(live, 'interrupted'))).owner).toBe('files');
});

it('인계 직후 새 소유자의 허가만 유효하고, 직렬화한 사본과 이전 소유자의 저장은 거절한다', async () => {
	const { live, owner, git, hubRoot, root } = await setup();
	const tree = accepted(await inWriteQueue(() => owner.take(live, 'handoff')));
	const head = await git('rev-parse', tree.name);
	await recheckWriter(await bindWriter(tree));
	const hub = accepted(await inWriteQueue(() => owner.take(live, tree.name, 'hub')));
	await recheckWriter(await bindWriter(hub));
	const file = join(tree.root, 'note');
	await writeFile(file, '기존 편집');
	const index = join(tree.gitDir, 'index');
	const original = await readFile(index);
	const standalone = await prepareWriter({
		hubRoot, contentRoot: root, experiment: { root: tree.root, branch: tree.branch }
	}, { readCheckout }, 'inspect');
	if ('message' in standalone) throw new Error(standalone.message);
	for (const stale of [tree, hub, { ...hub, owner: 'files' as const }, standalone]) {
		await expect(inWriteQueue(() => saveExperiment(stale, head))).rejects.toThrow();
	}
	expect(await git('rev-parse', tree.name)).toBe(head);
	expect(await readFile(index)).toEqual(original);
	expect(await readFile(file, 'utf8')).toBe('기존 편집');
	await unlink(file);
	const next = accepted(await inWriteQueue(() => owner.take(live, tree.name)));
	await writeFile(file, '이어받은 편집');
	await writeFile(join(tree.root, '.DS_Store'), 'Finder');
	await expect(inWriteQueue(() => saveExperiment({ ...next }, head))).rejects.toThrow();
	await expect(inWriteQueue(() => saveExperiment(tree, head))).rejects.toThrow();
	expect((await inWriteQueue(() => saveExperiment(next, head))).paths).toEqual(['note']);
	expect(await git('show', tree.name + ':note')).toBe('이어받은 편집');
});

it('실험 준비 중 사라진 쓰기 표시를 인수나 재시작으로 설치하지 않는다', async () => {
	const ctx = await setup();
	const { live, open, git, parent } = ctx;
	const marker = join(live.commonDir, 'worktrees/pending/presentation-hub-writer');
	const interrupted = open({ prepare: async () => {
		await unlink(marker);
		return true;
	} });
	expect(await inWriteQueue(() => interrupted.take(live, 'pending'))).toHaveProperty('message');
	const head = await git('rev-parse', 'pending');
	await blocked(ctx, 'pending');
	await expect(lstat(marker)).rejects.toHaveProperty('code', 'ENOENT');
	expect(await readdir(join(parent, 'pending'))).not.toContain('.hub');
	expect(await git('rev-parse', 'pending')).toBe(head);
});

it('공용 훅이 없으면 기존 인수와 새 실험 생성을 모두 막고 직접 만든 작업 사본은 그대로 둔다', async () => {
	const ctx = await setup();
	const { live, owner, git, dir } = ctx;
	const tree = accepted(await inWriteQueue(() => owner.take(live, 'missing')));
	const manual = join(dir, 'manual');
	await git('worktree', 'add', '-b', 'manual', manual);
	await writeFile(join(manual, 'note'), '사용자 편집');
	const before = await git('worktree', 'list', '--porcelain');
	const hook = join(live.commonDir, 'hooks/pre-commit');
	await unlink(hook);
	await blocked(ctx, tree.name);
	expect(await inWriteQueue(() => owner.take(live, 'other'))).toHaveProperty('message');
	await expect(lstat(hook)).rejects.toHaveProperty('code', 'ENOENT');
	expect(await git('worktree', 'list', '--porcelain')).toBe(before);
	expect(await readFile(join(manual, 'note'), 'utf8')).toBe('사용자 편집');
});

it.each(['소유자', '라이브 표시', '공용 훅'])('저장 후보를 만든 뒤 %s 변경과 겹치면 두 번째 편집과 인덱스를 보존한다', async (loss) => {
	const { live, owner, git } = await setup();
	const tree = accepted(await inWriteQueue(() => owner.take(live, 'racing')));
	const head = await git('rev-parse', tree.name);
	const note = join(tree.root, 'note');
	const index = join(tree.gitDir, 'index');
	const original = await readFile(index);
	await writeFile(note, '첫 편집');
	await expect(inWriteQueue(() => saveExperiment(tree, head, async (step) => {
		if (step !== 'candidate') return;
		await writeFile(note, '두 번째 편집');
		if (loss === '소유자') {
			const file = join(live.commonDir, 'presentation-hub-experiments', tree.name);
			await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), owner: 'hub' }));
		} else await unlink(loss === '라이브 표시' ? join(live.gitDir, 'presentation-hub-writer') : join(live.commonDir, 'hooks/pre-commit'));
	}))).rejects.toThrow();
	expect(await git('rev-parse', tree.name)).toBe(head);
	expect(await readFile(index)).toEqual(original);
	expect(await readFile(note, 'utf8')).toBe('두 번째 편집');
});

it.each(['candidate', 'recorded', 'moved', 'file', 'index'])('따라잡기 %s 직후 허가를 잃으면 멈추고 복구도 권한을 기다린다', async (stop) => {
	const { live, owner, git, root } = await setup();
	const tree = accepted(await inWriteQueue(() => owner.take(live, 'catching')));
	const head = await git('rev-parse', tree.name);
	await writeFile(join(root, 'note'), '라이브 원문');
	await git('add', 'note');
	await git('-c', 'core.hooksPath=/dev/null', 'commit', '-m', '라이브 편집');
	const theirs = await git('rev-parse', 'main');
	const marker = join(tree.gitDir, 'presentation-hub-writer');
	const original = await readFile(marker);
	const journal = join(tree.gitDir, 'hub-catchup.json');
	const index = join(tree.gitDir, 'index');
	const before = await readFile(index);
	const note = join(tree.root, 'note');
	await expect(inWriteQueue(() => startCatchup(tree, head, theirs, async (step) => {
		if (step === stop) await unlink(marker);
	}))).rejects.toThrow();
	const moved = stop !== 'candidate' && stop !== 'recorded';
	const current = await git('rev-parse', tree.name);
	expect(current !== head).toBe(moved);
	if (stop !== 'index') expect(await readFile(index)).toEqual(before);
	if (stop === 'file' || stop === 'index') expect(await readFile(note, 'utf8')).toBe('라이브 원문');
	else await expect(lstat(note)).rejects.toHaveProperty('code', 'ENOENT');
	const pending = stop === 'candidate' ? null : await readFile(journal);
	await inspectCatchup(tree);
	await expect(inWriteQueue(() => recoverCatchup(tree))).rejects.toThrow();
	await expect(lstat(marker)).rejects.toHaveProperty('code', 'ENOENT');
	if (pending) expect(await readFile(journal)).toEqual(pending);
	else await expect(lstat(journal)).rejects.toHaveProperty('code', 'ENOENT');
	await writeFile(marker, original);
	const reopened = accepted(await inWriteQueue(() => owner.byName(live, tree.name)));
	expect((await inWriteQueue(() => recoverCatchup(reopened))).problem).toBeNull();
	expect(await git('rev-parse', tree.name)).toBe(current);
	await expect(lstat(journal)).rejects.toHaveProperty('code', 'ENOENT');
	expect(await gitText(tree.root, ['status', '--porcelain'])).toBe('');
	expect(await git('rev-parse', 'main')).toBe(theirs);
});

it('저장 후보를 기다리는 인계는 저장 중 다시 고친 파일까지 깨끗해진 뒤에만 성공한다', async () => {
	const { live, owner, git } = await setup();
	const tree = accepted(await inWriteQueue(() => owner.take(live, 'queued')));
	const head = await git('rev-parse', tree.name);
	const file = join(tree.root, 'note');
	await writeFile(file, '첫 편집');
	const ready = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	const saving = inWriteQueue(() => saveExperiment(tree, head, async (step) => {
		if (step !== 'candidate') return;
		ready.resolve();
		await resume.promise;
	}));
	await Promise.race([ready.promise, saving.then(() => { throw new Error('후보를 만들지 못했습니다.'); })]);
	const transfer = inWriteQueue(() => owner.take(live, tree.name, 'hub'));
	try {
		await writeFile(file, '두 번째 편집');
	} finally {
		resume.resolve();
	}
	const first = await saving;
	expect(first.problem).toBeNull();
	expect(await transfer).toHaveProperty('message');
	expect(await readFile(file, 'utf8')).toBe('두 번째 편집');
	expect(await git('show', tree.name + ':note')).toBe('첫 편집');
	expect((await inWriteQueue(() => saveExperiment(tree, first.head))).problem).toBeNull();
	expect(accepted(await inWriteQueue(() => owner.take(live, tree.name, 'hub'))).owner).toBe('hub');
	expect(await git('show', tree.name + ':note')).toBe('두 번째 편집');
});

it.each(['공용 훅', '훅 폴더', '라이브 표시', '실험 등록'])('새 실험의 마지막 Git 조회 도중 %s 해제 시 새 쓰기 표시를 설치하지 않는다', async (loss) => {
	const ctx = await setup();
	const { live, open, parent, git, head } = ctx;
	const name = 'revoked';
	const root = join(parent, name);
	const hook = join(live.commonDir, 'hooks/pre-commit');
	const registry = join(live.commonDir, 'presentation-hub-experiments', name);
	const removed = loss === '공용 훅' ? hook : loss === '훅 폴더' ? join(live.commonDir, 'hooks') :
		loss === '라이브 표시' ? join(live.gitDir, 'presentation-hub-writer') : registry;
	const saved = removed + '.saved';
	const prepare = vi.fn(async () => true);
	const owner = open({ prepare });
	type Spawn = { options: { file: string; args: string[] } };
	const trace = tracingChannel<Spawn>('child_process.spawn');
	let revoked = false;
	const observer = {
		start({ options: { file, args } }: Spawn) {
			if (revoked || file !== 'git' || !args.includes(root) ||
				!args.includes('--git-path') || !args.includes('hooks/pre-commit') || !args.includes('--symbolic-full-name')) return;
			renameSync(removed, saved);
			revoked = true;
		}
	};
	trace.subscribe(observer);
	const result = await inWriteQueue(() => owner.take(live, name)).finally(() => trace.unsubscribe(observer));
	expect(revoked).toBe(true);
	const gitDir = await gitText(root, ['rev-parse', '--absolute-git-dir']);
	const marker = join(gitDir, 'presentation-hub-writer');
	const headAtLoss = await git('rev-parse', name);
	const pending = JSON.parse(await readFile(removed === registry ? saved : registry, 'utf8'));
	expect({
		refused: 'message' in result, reinstalled: existsSync(removed), marked: existsSync(marker),
		prepared: prepare.mock.calls.length, editorLinks: existsSync(join(root, '.hub')), owner: pending.owner
	}).toEqual({ refused: true, reinstalled: false, marked: false, prepared: 0, editorLinks: false, owner: headAtLoss });
	expect(await git('rev-parse', 'main')).toBe(head);
	expect(await gitText(root, ['status', '--porcelain'])).toBe('');
	await rename(saved, removed);
	await blocked(ctx, name);
	expect(existsSync(marker)).toBe(false);
	expect(await git('rev-parse', name)).toBe(headAtLoss);
	expect(accepted(await inWriteQueue(() => owner.take(live, 'fresh'))).owner).toBe('files');
});

const stages = ['폴더', '워크트리', '실험 등록', '쓰기 표시'] as const;
type Request = { op: 'try' | 'restore' | 'conflict'; name: string; ref?: string; commit?: string };

/** 실제 파일이나 워크트리를 만든 직후 실험을 만들던 프로세스를 강제 종료한다. */
function crashAfter({ hubRoot, root, live, parent }: Awaited<ReturnType<typeof setup>>, stage: typeof stages[number], request: Request) {
	const { name } = request;
	const file = {
		폴더: join(parent, name), 워크트리: null, '실험 등록': join(live.commonDir, 'presentation-hub-experiments', name),
		'쓰기 표시': join(live.commonDir, 'worktrees', name, 'presentation-hub-writer')
	}[stage];
	const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
		import fs from 'node:fs';
		import cp from 'node:child_process';
		import { syncBuiltinESMExports } from 'node:module';
		const { hubRoot, root, file, request } = JSON.parse(process.argv[1]);
		const stop = () => process.kill(process.pid, 'SIGKILL');
		for (const key of ['mkdirSync', 'renameSync', 'linkSync']) {
			const run = fs[key];
			fs[key] = (...args) => {
				run(...args);
				if (args[key === 'mkdirSync' ? 0 : 1] === file) stop();
			};
		}
		const spawn = cp.ChildProcess.prototype.spawn;
		cp.ChildProcess.prototype.spawn = function (options) {
			if (!file && options.args.includes('worktree') && options.args.includes('add')) this.prependOnceListener('exit', stop);
			return spawn.call(this, options);
		};
		syncBuiltinESMExports();
		const { inWriteQueue } = await import('./src/platform/write-queue.server.ts');
		const { createExperimentOwner } = await import('./src/slices/content-landing/experiment-owner.server.ts');
		const { restoreDrop } = await import('./src/slices/content-landing/drop.server.ts');
		const { prepareWriter } = await import('./src/slices/content-landing/writer-guard.server.ts');
		const { gitText } = await import('./src/platform/git.server.ts');
		const readCheckout = async (path) => ({
			commonDir: await gitText(path, ['rev-parse', '--path-format=absolute', '--git-common-dir']),
			branch: await gitText(path, ['branch', '--show-current'])
		});
		const live = await prepareWriter({ hubRoot, contentRoot: root }, { readCheckout });
		const owner = createExperimentOwner(hubRoot, { readCheckout, prepare: async () => true, resolving: async () => false });
		const { op, name, ref, commit } = request;
		console.error(await inWriteQueue(() => op === 'try' ? owner.take(live, name) : op === 'conflict' ? owner.createConflict(live, commit) :
			restoreDrop(live, ref, commit, { createShared: owner.createShared, track: async () => {} })));
	`, JSON.stringify({ hubRoot, root, file, request })], { cwd: HUB, encoding: 'utf8', timeout: 60_000 });
	expect(child.signal, child.stderr).toBe('SIGKILL');
}

/** 세 명령은 같은 만들기를 쓴다. 되살릴 보관본과 충돌한 커밋은 실제 버리기와 커밋으로 준비한다. */
async function requested(
	{ live, owner, git, head }: Awaited<ReturnType<typeof setup>>, op: Request['op']
): Promise<{ request: Request; again: () => Promise<ManagedExperiment | { message: string }> }> {
	if (op === 'try') {
		return { request: { op, name: 'topic' }, again: () => inWriteQueue(() => owner.take(live, 'topic')) };
	}
	if (op === 'conflict') {
		const commit = await git('commit-tree', head + '^{tree}', '-p', head, '-m', '다른 기기');
		const name = 'sync-' + commit.slice(0, 12);
		return { request: { op, name, commit }, again: () => inWriteQueue(() => owner.createConflict(live, commit)) };
	}
	const name = 'topic';
	const ports: DropPorts = { byName: owner.byName, pause: async () => {}, track: async () => {}, forget: async () => {} };
	await writeFile(join(accepted(await inWriteQueue(() => owner.take(live, name))).root, 'note'), '되살릴 글');
	const { token } = await inWriteQueue(() => inspectDrop(live, name, ports));
	const { ref, commit } = await inWriteQueue(() => dropExperiment(live, name, token, ports));
	return {
		request: { op, name, ref, commit },
		again: () => inWriteQueue(() => restoreDrop(live, ref, commit, { ...ports, createShared: owner.createShared }))
	};
}

describe.each(['try', 'restore', 'conflict'] as const)('%s로 실험을 만들다 강제 종료된 뒤', (op) => {
	it.each(stages)('%s 직후였어도 반영은 막고 같은 명령으로 다시 연다', async (stage) => {
		const ctx = await setup();
		const { live, owner, git, parent } = ctx;
		const { request, again } = await requested(ctx, op);
		const { name } = request;
		crashAfter(ctx, stage, request);
		expect(existsSync(join(parent, name))).toBe(true);
		if (stage !== '폴더') expect(await inWriteQueue(() => owner.byBranch(live, name))).toHaveProperty('message');
		const tree = accepted(await again());
		expect(tree).toMatchObject({ name, branch: name, root: join(parent, name), owner: op === 'try' ? 'files' : 'hub' });
		if (request.commit) expect(await git('rev-parse', name)).toBe(request.commit);
		else expect(await git('rev-parse', name + '^')).toBe(ctx.head);
		expect(await gitText(tree.root, ['status', '--porcelain'])).toBe('');
		expect(await git('branch', '--format=%(refname:short)')).toBe(['main', name].sort().join('\n'));
		expect(await inWriteQueue(() => owner.list(live))).toEqual([tree]);
		expect(await readdir(parent)).toEqual([name]);
	});
});

it.each([
	'새 파일', '무시된 파일', '고친 파일', '지운 파일'
])('만들다 멈춘 폴더에 사용자의 %s가 있으면 남기고 폴더를 옮긴 뒤에만 다시 만든다', async (change) => {
	const ctx = await setup();
	const { live, owner, git, parent } = ctx;
	crashAfter(ctx, '워크트리', { op: 'try', name: 'topic' });
	const root = join(parent, 'topic');
	const path = change === '새 파일' ? 'note' : change === '무시된 파일' ? 'other-cache/note' : 'package.json';
	const file = join(root, path);
	if (change === '무시된 파일') await mkdir(join(root, 'other-cache'));
	if (change === '지운 파일') await unlink(file);
	else await writeFile(file, '사용자의 글');
	const before = await gitText(root, ['status', '--porcelain', '--ignored']);
	for (let i = 0; i < 2; i++) {
		expect(await inWriteQueue(() => owner.take(live, 'topic'))).toMatchObject({
			message: expect.stringMatching(/my content\.workspaces\/topic.*옮긴 뒤.*hub try topic/)
		});
	}
	expect(await gitText(root, ['status', '--porcelain', '--ignored'])).toBe(before);
	const moved = join(ctx.dir, 'moved');
	await rename(root, moved);
	const tree = accepted(await inWriteQueue(() => owner.take(live, 'topic')));
	expect(await gitText(tree.root, ['status', '--porcelain'])).toBe('');
	expect(await inWriteQueue(() => owner.list(live))).toEqual([tree]);
	expect(await git('branch', '--format=%(refname:short)')).toBe('main\ntopic');
	if (change !== '지운 파일') expect(await readFile(join(moved, path), 'utf8')).toBe('사용자의 글');
});

/** 허브가 고른 파일을 바꾸기 직전에 한 번만 다른 프로그램을 끼워 넣는다. */
async function intrude<T>(key: 'renameSync' | 'unlinkSync', at: (path: string) => boolean, act: () => void, work: () => Promise<T>) {
	const original: (...args: string[]) => void = fs[key];
	let done = false;
	const install = (run: typeof original) => {
		Object.assign(fs, { [key]: run });
		syncBuiltinESMExports();
	};
	install((...args) => {
		if (!done && at(args[0])) {
			done = true;
			act();
		}
		original(...args);
	});
	const result = await work().finally(() => install(original));
	expect(done).toBe(true);
	return result;
}

/** 만들다 멈춘 실험과 그 폴더의 파일 하나다. */
async function unfinished() {
	const ctx = await setup();
	crashAfter(ctx, '워크트리', { op: 'try', name: 'topic' });
	const root = join(ctx.parent, 'topic');
	const take = () => inWriteQueue(() => ctx.owner.take(ctx.live, 'topic'));
	return { ...ctx, root, file: join(root, 'package.json'), take, moved: join(ctx.dir, 'moved') };
}

it('만들다 멈춘 폴더를 걷기 직전에 저장한 글은 제자리에 남기고 알린다', async () => {
	const { root, file, parent, moved, take } = await unfinished();
	const stopped = await intrude('renameSync', (path) => path === root, () => { fs.writeFileSync(file, '사용자의 글'); }, take);
	expect(stopped).toMatchObject({ message: expect.stringMatching(/topic.*package\.json.*옮긴 뒤.*hub try topic/) });
	expect(await readFile(file, 'utf8')).toBe('사용자의 글');
	expect(await readdir(parent)).toEqual(['topic']);
	await rename(root, moved);
	expect(accepted(await take()).root).toBe(root);
	expect(await readFile(join(moved, 'package.json'), 'utf8')).toBe('사용자의 글');
});

it('만들다 멈춘 폴더의 파일을 지우는 동안에는 그 경로에 저장할 수 없어 새 글이 말없이 사라지지 않는다', async () => {
	const { root, file, parent, take } = await unfinished();
	const original = await readFile(file, 'utf8');
	let saved = false;
	const tree = accepted(await intrude('unlinkSync', (path) => path.startsWith(root), () => {
		try {
			fs.writeFileSync(file, '사용자의 글');
			saved = true;
		} catch {
			// 자리가 비어 저장이 실패하면 편집기가 알린다.
		}
	}, take));
	expect(saved).toBe(false);
	expect(await readFile(join(tree.root, 'package.json'), 'utf8')).toBe(original);
	expect(await readdir(parent)).toEqual(['topic']);
});

it('만들다 멈춘 폴더를 걷는 동안 같은 자리에 새로 만든 폴더는 지우지 않는다', async () => {
	const { root, git, moved, take } = await unfinished();
	const note = join(root, 'note');
	const stopped = await intrude('unlinkSync', (path) => path.startsWith(root), () => {
		fs.mkdirSync(root, { recursive: true });
		fs.writeFileSync(note, '사용자의 글');
	}, take);
	expect(stopped).toHaveProperty('message');
	expect(await readFile(note, 'utf8')).toBe('사용자의 글');
	expect(await take()).toMatchObject({ message: expect.stringContaining('옮긴 뒤') });
	await rename(root, moved);
	expect(accepted(await take()).root).toBe(root);
	expect(await git('branch', '--format=%(refname:short)')).toBe('main\ntopic');
	expect(await readFile(join(moved, 'note'), 'utf8')).toBe('사용자의 글');
});

it('옮겨 둔 폴더의 글과 원래 자리에 새로 생긴 폴더가 겹치면 둘 다 남기고 옮겨 둔 자리를 알린다', async () => {
	const { root, parent, moved, take } = await unfinished();
	let aside: string | undefined;
	// 자리를 비운 뒤 Git을 조회하는 동안 양쪽에 쓴다.
	const race = { start() {
		if (aside || existsSync(root)) return;
		aside = join(parent, fs.readdirSync(parent)[0]);
		fs.writeFileSync(join(aside, 'package.json'), '옮긴 폴더의 글');
		fs.mkdirSync(root);
		fs.writeFileSync(join(root, 'note'), '원래 자리의 글');
	} };
	const spawns = tracingChannel('child_process.spawn');
	spawns.subscribe(race);
	const stopped = await take().finally(() => spawns.unsubscribe(race));
	if (!aside) throw new Error('자리를 비우지 않았다');
	expect(stopped).toMatchObject({ message: expect.stringContaining(basename(aside)) });
	expect(await readFile(join(aside, 'package.json'), 'utf8')).toBe('옮긴 폴더의 글');
	expect(await readFile(join(root, 'note'), 'utf8')).toBe('원래 자리의 글');
	await rename(root, moved);
	expect(accepted(await take()).root).toBe(root);
	expect(await readFile(join(aside, 'package.json'), 'utf8')).toBe('옮긴 폴더의 글');
});

it('만들다 멈춘 폴더에 직접 만든 커밋은 폴더를 옮긴 뒤에도 브랜치에서 지우지 않는다', async () => {
	const ctx = await setup();
	const { live, owner, git, parent, dir } = ctx;
	crashAfter(ctx, '워크트리', { op: 'try', name: 'topic' });
	const root = join(parent, 'topic');
	await gitText(root, ['commit', '--allow-empty', '-m', '직접']);
	const mine = await git('rev-parse', 'topic');
	expect(await inWriteQueue(() => owner.take(live, 'topic'))).toMatchObject({ message: expect.stringContaining('옮긴 뒤') });
	await rename(root, join(dir, 'moved'));
	expect(await inWriteQueue(() => owner.take(live, 'topic'))).toMatchObject({ message: expect.stringContaining('git branch -m topic') });
	expect(await git('rev-parse', 'topic')).toBe(mine);
	await git('branch', '-m', 'topic', 'mine');
	expect(accepted(await inWriteQueue(() => owner.take(live, 'topic'))).owner).toBe('files');
	expect(await git('rev-parse', 'mine')).toBe(mine);
});

it.each(['워크트리', '실험 등록'] as const)('%s 직후 멈춘 실험의 스테이징에만 남은 변경은 폴더를 옮긴 뒤에도 지우지 않는다', async (stage) => {
	const ctx = await setup();
	const { live, owner, git, parent, dir } = ctx;
	crashAfter(ctx, stage, { op: 'try', name: 'topic' });
	const root = join(parent, 'topic');
	const original = await readFile(join(root, 'package.json'));
	await writeFile(join(root, 'package.json'), '스테이징한 글');
	await gitText(root, ['add', 'package.json']);
	await writeFile(join(root, 'package.json'), original);
	const take = () => inWriteQueue(() => owner.take(live, 'topic'));
	const told = { message: expect.stringMatching(/package\.json.*git branch.*git reset.*hub try topic/) };
	if (stage === '워크트리') expect(await take()).toMatchObject(told);
	else expect(await take()).toHaveProperty('message');
	const moved = join(dir, 'moved');
	await rename(root, moved);
	for (let i = 0; i < 2; i++) expect(await take()).toMatchObject(told);
	// 안내한 명령을 그대로 실행해도 폴더의 다른 파일을 덮지 않고 스테이징한 원문이 남아야 한다.
	const before = await readdir(moved);
	const stopped = await take();
	const command = 'message' in stopped && /그 폴더에서 (git branch .+ && git reset)을/.exec(stopped.message)?.[1];
	if (!command) throw new Error(JSON.stringify(stopped));
	const author = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@localhost' };
	await run('/bin/sh', ['-c', command], { cwd: moved, env: { ...process.env, ...author } });
	expect(await readdir(moved)).toEqual(before);
	expect(accepted(await take()).root).toBe(root);
	const saved = (await git('branch', '--format=%(refname:short)')).split('\n').find((name) => name.startsWith('topic-staged-'));
	expect(await git('show', saved + ':package.json')).toBe('스테이징한 글');
});

it('만들다 멈춘 폴더에서 브랜치 없이 만든 커밋은 폴더를 옮긴 뒤에도 이름을 붙일 때까지 남긴다', async () => {
	const ctx = await setup();
	const { live, owner, git, parent, dir } = ctx;
	crashAfter(ctx, '워크트리', { op: 'try', name: 'topic' });
	const moved = join(dir, 'moved');
	await gitText(join(parent, 'topic'), ['switch', '--detach']);
	await gitText(join(parent, 'topic'), ['commit', '--allow-empty', '-m', '직접']);
	await rename(join(parent, 'topic'), moved);
	const take = () => inWriteQueue(() => owner.take(live, 'topic'));
	expect(await take()).toMatchObject({ message: expect.stringMatching(/git branch <새 이름>.*hub try topic/) });
	const mine = await gitText(moved, ['rev-parse', 'HEAD']);
	await gitText(moved, ['branch', 'mine']);
	expect(accepted(await take()).owner).toBe('files');
	expect(await git('rev-parse', 'mine')).toBe(mine);
});

it.each(['체크아웃 도중', 'HEAD를 정하기 전'])('%s 끊겨 파일이 일부만 있어도 허브가 꺼낸 것만 걷고 다시 만든다', async (step) => {
	const ctx = await setup();
	const { live, owner, parent } = ctx;
	crashAfter(ctx, '워크트리', { op: 'try', name: 'topic' });
	await unlink(join(live.commonDir, 'worktrees/topic/index'));
	await unlink(join(parent, 'topic/package.json'));
	if (step === 'HEAD를 정하기 전') await writeFile(join(live.commonDir, 'worktrees/topic/HEAD'), '0'.repeat(40) + '\n');
	const tree = accepted(await inWriteQueue(() => owner.take(live, 'topic')));
	expect(await gitText(tree.root, ['status', '--porcelain'])).toBe('');
});

it('만들다 멈춘 자리에 사용자가 새로 둔 워크트리는 걷거나 관리하지 않는다', async () => {
	const ctx = await setup();
	const { live, owner, git, parent } = ctx;
	crashAfter(ctx, '폴더', { op: 'try', name: 'topic' });
	const root = join(parent, 'topic');
	await rename(root, root + '-old');
	await git('worktree', 'add', '-b', 'topic', root);
	expect(await inWriteQueue(() => owner.byBranch(live, 'topic'))).toBeNull();
	expect(await inWriteQueue(() => owner.take(live, 'topic'))).toMatchObject({ message: expect.stringContaining('옮긴 뒤') });
	expect(await gitText(root, ['status', '--porcelain'])).toBe('');
	expect(await git('rev-parse', 'topic')).toBe(ctx.head);
});

it.each(['고친 파일', '사라진 표시'])('첫 준비가 %s 때문에 막힌 실험도 폴더를 옮기면 같은 이름으로 다시 만든다', async (cause) => {
	const ctx = await setup();
	const { live, open, owner, git, parent, dir } = ctx;
	const root = join(parent, 'topic');
	const stopped = open({ prepare: async () => {
		if (cause === '고친 파일') await writeFile(join(root, 'note'), '사용자의 글');
		else await unlink(join(live.commonDir, 'worktrees/topic/presentation-hub-writer'));
		return true;
	} });
	expect(await inWriteQueue(() => stopped.take(live, 'topic'))).toHaveProperty('message');
	expect(await inWriteQueue(() => owner.take(live, 'topic'))).toMatchObject({ message: expect.stringContaining('옮긴 뒤') });
	await rename(root, join(dir, 'moved'));
	const tree = accepted(await inWriteQueue(() => owner.take(live, 'topic')));
	expect(await inWriteQueue(() => owner.list(live))).toEqual([tree]);
	expect(await git('branch', '--format=%(refname:short)')).toBe('main\ntopic');
	if (cause === '고친 파일') expect(await readFile(join(dir, 'moved/note'), 'utf8')).toBe('사용자의 글');
});

it.each(['실험 등록', '쓰기 표시'] as const)('첫 준비에서 %s 직후 강제 종료돼도 같은 이름으로 이어받고 그 뒤 사라진 표시는 다시 달지 않는다', async (stage) => {
	const ctx = await setup();
	const { live, owner, git, parent } = ctx;
	const marker = join(live.commonDir, 'worktrees/topic/presentation-hub-writer');
	crashAfter(ctx, stage, { op: 'try', name: 'topic' });
	expect(existsSync(marker)).toBe(stage === '쓰기 표시');
	const head = await git('rev-parse', 'topic');
	expect(await inWriteQueue(() => owner.byName(live, 'topic'))).toMatchObject({ message: expect.stringContaining('hub try') });
	const tree = accepted(await inWriteQueue(() => owner.take(live, 'topic')));
	expect(tree).toMatchObject({ owner: 'files', root: join(parent, 'topic') });
	expect(await git('rev-parse', 'topic')).toBe(head);
	expect(await inWriteQueue(() => owner.list(live))).toEqual([tree]);
	await unlink(marker);
	await blocked(ctx, 'topic');
	expect(existsSync(marker)).toBe(false);
});

it.each(['실험 등록', '쓰기 표시'] as const)('%s 직후 멈춘 준비를 이을 때 표시에 붙은 임시 이름만 떼고 이름이 비슷한 파일은 남긴다', async (stage) => {
	const ctx = await setup();
	const admin = join(ctx.live.commonDir, 'worktrees/topic');
	const marker = join(admin, 'presentation-hub-writer');
	const other = join(admin, '.presentation-hub-00000000-0000-0000-0000-000000000000');
	const left = async () => (await readdir(admin)).filter((name) => name.startsWith('.presentation-hub-'));
	crashAfter(ctx, stage, { op: 'try', name: 'topic' });
	expect(await left()).toHaveLength(stage === '쓰기 표시' ? 1 : 0);
	await writeFile(other, '다른 글');
	accepted(await inWriteQueue(() => ctx.owner.take(ctx.live, 'topic')));
	expect(await left()).toEqual([basename(other)]);
	expect(await readFile(other, 'utf8')).toBe('다른 글');
	expect((await lstat(marker)).nlink).toBe(1);
});

it.each(['없음', '다른 실험의 것'])('첫 준비가 끊겼다는 증거가 맞지 않으면(%s) 표시를 달지 않고 폴더를 옮기도록 안내한다', async (loss) => {
	const ctx = await setup();
	const { live, owner, git } = ctx;
	const admin = join(live.commonDir, 'worktrees/topic');
	const proof = join(live.commonDir, 'presentation-hub-creating/topic');
	crashAfter(ctx, '실험 등록', { op: 'try', name: 'topic' });
	const head = await git('rev-parse', 'topic');
	if (loss === '없음') await unlink(proof);
	else await writeFile(proof, (await readFile(proof, 'utf8')).replaceAll('topic', 'other'));
	await blocked(ctx, 'topic');
	expect(await inWriteQueue(() => owner.take(live, 'topic'))).toMatchObject({ message: expect.stringContaining('옮긴 뒤') });
	expect(existsSync(join(admin, 'presentation-hub-writer'))).toBe(false);
	expect(await git('rev-parse', 'topic')).toBe(head);
	expect(accepted(await inWriteQueue(() => owner.take(live, 'fresh'))).owner).toBe('files');
});

it('첫 준비가 끊긴 뒤 라이브의 훅이 사라졌으면 표시를 달지 않고 훅을 되돌린 뒤에만 잇는다', async () => {
	const ctx = await setup();
	const { live, owner } = ctx;
	const hook = join(live.commonDir, 'hooks/pre-commit');
	crashAfter(ctx, '실험 등록', { op: 'try', name: 'topic' });
	await rename(hook, hook + '.saved');
	await blocked(ctx, 'topic');
	expect(existsSync(join(live.commonDir, 'worktrees/topic/presentation-hub-writer'))).toBe(false);
	expect(existsSync(hook)).toBe(false);
	await rename(hook + '.saved', hook);
	expect(accepted(await inWriteQueue(() => owner.take(live, 'topic'))).owner).toBe('files');
});
