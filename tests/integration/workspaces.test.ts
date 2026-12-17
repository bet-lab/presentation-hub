import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { isHttpError } from '@sveltejs/kit';
import { afterEach, describe, expect, it } from 'vitest';
import { createGenerationPool, createGenerations } from '../../src/slices/stage-build/index.server.ts';
import { createWorkspaceGate, listWorkspaces, requireWorkspace, type WorkspaceGate } from '../../src/slices/workspaces/index.server.ts';
import { BUILDER, HUB, tempDir } from '../helpers/build.ts';
import { contentRepo, type ContentRepo } from '../helpers/content-repo.ts';

// 작업 공간의 목록과 여는 문. 내용 리포는 예제 내용을 리포 밖 임시 폴더에 복사해 git init 한 것이고, 워크트리는 그 옆에 둔다.
// 감시 빌드를 부르는 포트는 부른 차례를 적는 가짜다. 세대를 함께 쓰는 시험만 실제 풀과 실제 빌더로 돈다.

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

async function repo(): Promise<ContentRepo> {
	const made = await contentRepo();
	cleanups.push(made.cleanup);
	return made;
}

/** 부른 차례를 'start <이름>'·'stop <이름>' 으로 적는 가짜 포트 */
function fakePorts(): {
	calls: string[];
	start(o: { name: string; contentRoot: string }): Promise<{ ok: true }>;
	stop(o: { name: string }): Promise<void>;
} {
	const calls: string[] = [];
	return {
		calls,
		start: async ({ name }) => {
			calls.push(`start ${name}`);
			return { ok: true };
		},
		stop: async ({ name }) => {
			calls.push(`stop ${name}`);
		}
	};
}

function gate(root: string, ports: ReturnType<typeof fakePorts>, limit = 4): WorkspaceGate {
	const made = createWorkspaceGate({ contentRoot: root, limit }, ports);
	cleanups.push(() => made.close());
	return made;
}

const rejection = async (promise: Promise<unknown>): Promise<unknown> =>
	promise.then(
		() => null,
		(error: unknown) => error
	);

describe('작업 공간 목록', () => {
	it('git worktree list 로 찾은 워크트리가 목록에 나오고 라이브는 빠진다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const review = await content.addWorktree('review-2', 'review');
		const list = await listWorkspaces(content.root);
		expect(list).toEqual({
			workspaces: [
				{ name: 'draft', path: draft, branch: 'draft', openable: true },
				{ name: 'review-2', path: review, branch: 'review', openable: true }
			]
		});
		expect(list.workspaces.some((w) => w.path === content.root)).toBe(false);
	});

	it('브랜치 이름에 / 가 든 워크트리도 폴더 이름으로 연다', async () => {
		const content = await repo();
		const path = await content.addWorktree('feature-x', 'feature/x');
		expect((await listWorkspaces(content.root)).workspaces).toEqual([
			{ name: 'feature-x', path, branch: 'feature/x', openable: true }
		]);
		const ports = fakePorts();
		expect(await gate(content.root, ports).open('feature-x')).toEqual({ name: 'feature-x', path });
		expect(ports.calls).toEqual(['start feature-x']);
	});

	it('폴더 이름이 소문자·숫자·하이픈 꼴이 아니면 openable 이 false 이고 /w/ 로 열리지 않는다', async () => {
		const content = await repo();
		const path = await content.addWorktree('Draft_1', 'draft');
		expect((await listWorkspaces(content.root)).workspaces).toEqual([{ name: 'Draft_1', path, branch: 'draft', openable: false }]);
		const ports = fakePorts();
		const opening = gate(content.root, ports);
		expect(await opening.open('Draft_1')).toBeNull();
		expect(await opening.open('draft-1')).toBeNull();
		expect(isHttpError(await rejection(requireWorkspace(opening, 'Draft_1')), 404)).toBe(true);
		expect(ports.calls).toEqual([]);
	});

	it('분리된 HEAD 의 워크트리는 branch 가 null 이고 열 수 있다', async () => {
		const content = await repo();
		const path = await content.addWorktree('loose', null);
		expect((await listWorkspaces(content.root)).workspaces).toEqual([{ name: 'loose', path, branch: null, openable: true }]);
	});

	it('폴더 이름이 같은 워크트리가 둘이면 둘 다 열 수 없다', async () => {
		const content = await repo();
		const first = await content.addWorktree('one/draft', 'first');
		const second = await content.addWorktree('two/draft', 'second');
		const solo = await content.addWorktree('solo', 'solo');
		expect((await listWorkspaces(content.root)).workspaces).toEqual([
			{ name: 'draft', path: first, branch: 'first', openable: false },
			{ name: 'draft', path: second, branch: 'second', openable: false },
			{ name: 'solo', path: solo, branch: 'solo', openable: true }
		]);
		const ports = fakePorts();
		expect(await gate(content.root, ports).open('draft')).toBeNull();
		expect(ports.calls).toEqual([]);
	});

	it('내용 폴더가 리포의 맨 위가 아니거나 git 리포가 아니면 목록이 비어 있다', async () => {
		const content = await repo();
		await content.addWorktree('draft', 'draft');
		expect(await listWorkspaces(join(content.root, 'scenes'))).toEqual({ workspaces: [] });
		// 허브의 예제 내용은 허브 리포의 하위 폴더다. 허브 리포의 워크트리를 작업 공간으로 내지 않는다
		expect(await listWorkspaces(join(HUB, 'examples/content'))).toEqual({ workspaces: [] });
		const plain = await tempDir('ph-plain-');
		cleanups.push(plain.cleanup);
		expect(await listWorkspaces(plain.dir)).toEqual({ workspaces: [] });
		const ports = fakePorts();
		expect(await gate(join(content.root, 'scenes'), ports).open('draft')).toBeNull();
		expect(ports.calls).toEqual([]);
	});
});

describe('작업 공간을 여는 문', () => {
	it('다섯째 작업 공간을 열면 가장 오래 열지 않은 것의 감시만 멈춘다', async () => {
		const content = await repo();
		const names = ['one', 'two', 'three', 'four', 'five'];
		for (const name of names) await content.addWorktree(name, name);
		const ports = fakePorts();
		const opening = gate(content.root, ports, 4);
		// 같은 틱에 연달아 열어도 여는 차례로 고른다
		const first = await Promise.all(names.slice(0, 4).map((name) => opening.open(name)));
		expect(first.map((w) => w?.name)).toEqual(['one', 'two', 'three', 'four']);
		expect(ports.calls).toEqual(['start one', 'start two', 'start three', 'start four']);

		expect((await opening.open('five'))?.name).toBe('five');
		expect(ports.calls.slice(4)).toEqual(['stop one', 'start five']);

		// 다시 연 것은 차례가 오른다. 이미 연 이름은 다시 시작하지 않는다
		expect((await opening.open('two'))?.name).toBe('two');
		expect(ports.calls).toHaveLength(6);
		expect((await opening.open('one'))?.name).toBe('one');
		expect(ports.calls.slice(6)).toEqual(['stop three', 'start one']);
	});

	it('같은 틱에 한도를 넘게 열어도 한도를 넘기지 않고 같은 것을 두 번 밀어내지 않는다', async () => {
		const content = await repo();
		const names = ['one', 'two', 'three', 'four'];
		for (const name of names) await content.addWorktree(name, name);
		const ports = fakePorts();
		const opening = gate(content.root, ports, 2);
		await Promise.all(names.map((name) => opening.open(name)));
		expect(ports.calls).toEqual(['start one', 'start two', 'stop one', 'start three', 'stop two', 'start four']);
	});

	it('열어 둔 사이에 지워진 워크트리는 null 로 답하고 감시를 걷는다', async () => {
		const content = await repo();
		const removed = await content.addWorktree('removed', 'removed');
		const vanished = await content.addWorktree('vanished', 'vanished');
		const ports = fakePorts();
		const opening = gate(content.root, ports);
		expect(await opening.open('removed')).toEqual({ name: 'removed', path: removed });
		expect(await opening.open('vanished')).toEqual({ name: 'vanished', path: vanished });

		// git worktree remove 로 지웠다
		await content.git('worktree', 'remove', '--force', removed);
		expect(await opening.open('removed')).toBeNull();
		expect(ports.calls.slice(2)).toEqual(['stop removed']);

		// 폴더만 지웠다(git 이 prunable 로 적는다)
		await rm(vanished, { recursive: true, force: true });
		expect((await listWorkspaces(content.root)).workspaces).toEqual([
			{ name: 'vanished', path: vanished, branch: 'vanished', openable: false }
		]);
		expect(await opening.open('vanished')).toBeNull();
		expect(ports.calls.slice(3)).toEqual(['stop vanished']);

		// 걷은 것은 다시 걷지 않는다
		expect(await opening.open('vanished')).toBeNull();
		expect(ports.calls).toHaveLength(4);
	});

	it('목록에 없는 이름, .. 이나 % 로 감싼 / 가 든 이름은 어느 폴더로도 풀리지 않는다', async () => {
		const content = await repo();
		await content.addWorktree('draft', 'draft');
		// 리포의 부모 폴더에 목록에 없는 폴더도 둔다. 이름을 경로에 이으면 이 폴더로 풀린다
		await mkdir(join(content.root, '..', 'stray'));
		const ports = fakePorts();
		const opening = gate(content.root, ports);
		for (const name of ['..', '%2E%2E', 'a%2Fb', 'a/b', '', 'stray', 'content', 'missing-name']) {
			expect(await opening.open(name), JSON.stringify(name)).toBeNull();
			expect(isHttpError(await rejection(requireWorkspace(opening, name)), 404), JSON.stringify(name)).toBe(true);
		}
		expect(ports.calls).toEqual([]);
		// 목록에 있는 이름은 연다
		expect((await requireWorkspace(opening, 'draft')).name).toBe('draft');
		expect(ports.calls).toEqual(['start draft']);
	});

	it('감시 빌드를 시작하지 못하면 null 로 답하고 연 것으로 세지 않는다', async () => {
		const content = await repo();
		for (const name of ['one', 'two']) await content.addWorktree(name, name);
		const calls: string[] = [];
		const opening = createWorkspaceGate(
			{ contentRoot: content.root, limit: 1 },
			{
				start: async ({ name }) => {
					calls.push(`start ${name}`);
					return name === 'one' ? { ok: false, message: '시험이 거절했다' } : { ok: true };
				},
				stop: async ({ name }) => {
					calls.push(`stop ${name}`);
				}
			}
		);
		cleanups.push(() => opening.close());
		const logged: unknown[][] = [];
		const original = console.error;
		console.error = (...args: unknown[]) => logged.push(args);
		try {
			expect(await opening.open('one')).toBeNull();
		} finally {
			console.error = original;
		}
		expect(JSON.stringify(logged)).toContain('시험이 거절했다');
		// 한도가 1 이어도 one 을 연 것으로 세지 않아 밀어내지 않는다
		expect((await opening.open('two'))?.name).toBe('two');
		expect(calls).toEqual(['start one', 'start two']);
		await opening.close();
		expect(calls.slice(2)).toEqual(['stop two']);
	});

	it('장면·테마·잠금 파일이 라이브와 같은 작업 공간은 라이브의 세대를 그대로 쓴다', async () => {
		const content = await repo();
		const same = await content.addWorktree('same', 'same');
		const cache = await tempDir('ph-workspace-cache-');
		cleanups.push(cache.cleanup);
		const live = createGenerations({ settings: { hubRoot: HUB, contentRoot: content.root, cacheDir: cache.dir }, builderJs: BUILDER, onBuild: () => {} });
		cleanups.push(() => live.close());
		const pool = createGenerationPool({ settings: { hubRoot: HUB, cacheDir: cache.dir }, builderJs: BUILDER });
		cleanups.push(() => pool.close());
		const opening = createWorkspaceGate({ contentRoot: content.root, limit: 4 }, { start: pool.start, stop: pool.stop });
		cleanups.push(() => opening.close());

		const liveId = (await live.current()).generation?.manifest.id;
		expect(liveId).toMatch(/^[0-9a-f]{16}$/);
		expect(await opening.open('same')).toEqual({ name: 'same', path: same });
		const workspace = await pool.current({ name: 'same' });
		expect(workspace.lastBuild?.ok, JSON.stringify(workspace.lastBuild)).toBe(true);
		expect(workspace.generation?.manifest.id).toBe(liveId);
		expect(await readdir(join(cache.dir, 'generations'))).toEqual([liveId]);
	});
});
