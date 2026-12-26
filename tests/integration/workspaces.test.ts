import { execFile } from 'node:child_process';
import { chmod, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { isHttpError } from '@sveltejs/kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGenerationPool, createGenerations } from '../../src/slices/stage-build/index.server.ts';
import {
	createWorkspaceGate,
	listWorkspaces,
	listWorkspacesForBrowser,
	requireWorkspace,
	warmRecent,
	type WorkspaceGate
} from '../../src/slices/workspaces/index.server.ts';
import { BUILDER, HUB, tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, type ContentRepo } from '../helpers/content-repo.ts';

// 작업 공간의 목록과 여는 문. 내용 리포는 예제 내용을 리포 밖 임시 폴더에 복사해 git init 한 것이고, 워크트리는 그 옆에 둔다.
// 감시 빌드를 부르는 포트는 부른 차례를 적는 가짜다. 세대를 함께 쓰는 시험만 실제 풀과 실제 빌더로 돈다.

// 문이 목록을 읽은 바로 뒤에 시험의 일을 끼운다. 목록을 읽은 뒤 문이 폴더를 다시 볼 때까지 사이의 변화를 본다.
// 끼울 일이 없으면 목록 읽기는 그대로다
const afterList = vi.hoisted(() => ({ work: null as (() => Promise<void>) | null }));
vi.mock('../../src/slices/workspaces/worktrees.server.ts', async (importOriginal) => {
	const original = await importOriginal<typeof import('../../src/slices/workspaces/worktrees.server.ts')>();
	return {
		...original,
		listWorktrees: async (...args: Parameters<typeof original.listWorktrees>) => {
			const listed = await original.listWorktrees(...args);
			const work = afterList.work;
			afterList.work = null;
			await work?.();
			return listed;
		}
	};
});

// 문이 걸어 둔 경로를 다시 볼 때(realpath) 시험의 일을 한 번 끼운다. 새 감시를 시작하기 바로 앞에서 폴더를 다시 보는 사이의
// 변화를 본다. 끼울 일이 없으면 파일 시스템 읽기는 그대로다
const duringLook = vi.hoisted(() => ({ path: null as string | null, work: null as (() => void) | null }));
vi.mock('node:fs/promises', async (importOriginal) => {
	const original = await importOriginal<typeof import('node:fs/promises')>();
	return {
		...original,
		realpath: (...args: Parameters<typeof original.realpath>) => {
			if (duringLook.work !== null && args[0] === duringLook.path) {
				const work = duringLook.work;
				duringLook.work = null;
				work();
			}
			return original.realpath(...args);
		}
	};
});

const run = promisify(execFile);
const cleanups: (() => Promise<void>)[] = [];
afterEach(() => cleanAll(cleanups.splice(0).toReversed()));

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

/**
 * 멈추기가 던질 수 있는 가짜 포트. failures 에 이름마다 남은 실패 횟수를 두면 그 이름의 stop 이 그만큼 던진다(감시는 그대로 돈다).
 * 시작했고 아직 멈춤이 확인되지 않은 감시를 이름마다 세고, 그 합의 최댓값을 most 에 둔다. stop 이 되면 그 이름의 감시가 모두 멈춘다
 */
function flakyPorts(): {
	calls: string[];
	failures: Map<string, number>;
	running(): number;
	most: number;
	start(o: { name: string; contentRoot: string }): Promise<{ ok: true }>;
	stop(o: { name: string }): Promise<void>;
} {
	const live = new Map<string, number>();
	const running = (): number => [...live.values()].reduce((sum, count) => sum + count, 0);
	const made = {
		calls: [] as string[],
		failures: new Map<string, number>(),
		running,
		most: 0,
		start: async ({ name }: { name: string }) => {
			made.calls.push(`start ${name}`);
			live.set(name, (live.get(name) ?? 0) + 1);
			made.most = Math.max(made.most, running());
			return { ok: true } as const;
		},
		stop: async ({ name }: { name: string }) => {
			made.calls.push(`stop ${name}`);
			const left = made.failures.get(name) ?? 0;
			if (left > 0) {
				made.failures.set(name, left - 1);
				throw new Error(`${name} 의 감시를 멈추지 못했다`);
			}
			live.delete(name);
		}
	};
	return made;
}

function gate(root: string, ports: Pick<ReturnType<typeof fakePorts>, 'start' | 'stop'>, limit = 4): WorkspaceGate {
	const made = createWorkspaceGate({ contentRoot: root, limit }, ports);
	cleanups.push(() => made.close());
	return made;
}

const rejection = async (promise: Promise<unknown>): Promise<unknown> =>
	promise.then(
		() => null,
		(error: unknown) => error
	);

/** work 가 도는 동안 console.error 에 쓴 것을 모은다 */
async function errorsDuring(work: () => Promise<void>): Promise<string> {
	const logged: unknown[][] = [];
	const original = console.error;
	console.error = (...args: unknown[]) => logged.push(args);
	try {
		await work();
	} finally {
		console.error = original;
	}
	return JSON.stringify(logged);
}

/**
 * PATH 의 맨 앞에 git 을 감싼 스크립트를 두고 work 를 돌린다. 감싼 git 은 인자에 word 가 있으면 code 로 끝나고, 그 밖은 진짜 git 에 넘긴다
 */
async function withFailingGit(word: string, code: number, work: () => Promise<void>): Promise<void> {
	const real = (await run('sh', ['-c', 'command -v git'])).stdout.trim();
	const bin = await tempDir('ph-fake-git-');
	cleanups.push(bin.cleanup);
	const script = join(bin.dir, 'git');
	await writeFile(script, `#!/bin/sh\nfor a in "$@"; do\n\tif [ "$a" = ${word} ]; then echo "${word} 를 읽지 못했다" >&2; exit ${code}; fi\ndone\nexec '${real}' "$@"\n`);
	await chmod(script, 0o755);
	const path = process.env.PATH;
	process.env.PATH = `${bin.dir}:${path ?? ''}`;
	try {
		await work();
	} finally {
		process.env.PATH = path;
	}
}

/** git worktree list 가 실패하는 동안 work 를 돌린다 */
const withFailingWorktreeList = (work: () => Promise<void>): Promise<void> => withFailingGit('worktree', 1, work);

/** 폴더의 권한을 잠시 0 으로 두고 work 를 돌린다. 그 아래 경로는 실제 경로를 읽지 못한다(EACCES) */
async function withLockedFolder(folder: string, work: () => Promise<void>): Promise<void> {
	await chmod(folder, 0o000);
	try {
		await work();
	} finally {
		await chmod(folder, 0o755);
	}
}

/** 열려 있던 draft 가 work 동안 목록을 읽지 못하고(null, 404) 감시가 멈추지 않으며, 뒤에 다시 시작하지 않고 그대로 열리는지 본다 */
async function expectKeptThrough(content: ContentRepo, draft: string, work: (check: () => Promise<void>) => Promise<void>): Promise<void> {
	const ports = fakePorts();
	const opening = gate(content.root, ports);
	expect(await opening.open('draft')).toEqual({ name: 'draft', path: draft });
	await work(async () => {
		await errorsDuring(async () => {
			expect(await listWorkspaces(content.root)).toBeNull();
			expect(isHttpError(await rejection(requireWorkspace(opening, 'draft')), 404)).toBe(true);
		});
	});
	expect(ports.calls).toEqual(['start draft']);
	expect(await opening.open('draft')).toEqual({ name: 'draft', path: draft });
	expect(ports.calls).toEqual(['start draft']);
}

/** 알림 스트림을 읽는다. 받은 글을 모아 두고 조건이 맞을 때까지 기다린다. 스트림이 끝나면 실패한다 */
function sseReader(response: Response): { until(found: (text: string) => boolean): Promise<string> } {
	const body = response.body;
	if (body === null) throw new Error('알림 응답에 본문이 없다');
	const stream = body.getReader();
	const decoder = new TextDecoder();
	let text = '';
	cleanups.push(async () => {
		await stream.cancel();
	});
	return {
		until: async (found) => {
			while (!found(text)) {
				const chunk = await stream.read();
				if (chunk.done) throw new Error(`알림 스트림이 끝났다: ${JSON.stringify(text)}`);
				text += decoder.decode(chunk.value, { stream: true });
			}
			return text;
		}
	};
}

/** 받은 글에 든 빌드 알림 가운데 성공한 것의 세대 id. 받은 차례대로다 */
const builtGenerations = (text: string): string[] =>
	text.split('\n\n').flatMap((frame) => {
		const data = /^event: build\ndata: (.*)$/m.exec(frame)?.[1];
		if (data === undefined) return [];
		const event: unknown = JSON.parse(data);
		const generation: unknown = Reflect.get(Object(event), 'generation');
		return Reflect.get(Object(event), 'ok') === true && typeof generation === 'string' ? [generation] : [];
	});

/** PATH 를 빈 폴더 하나로 두고 work 를 돌린다. git 을 띄우지 못한다 */
async function withoutGit(work: () => Promise<void>): Promise<void> {
	const bin = await tempDir('ph-no-git-');
	cleanups.push(bin.cleanup);
	const path = process.env.PATH;
	process.env.PATH = bin.dir;
	try {
		await work();
	} finally {
		process.env.PATH = path;
	}
}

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
		expect(list?.workspaces.some((w) => w.path === content.root)).toBe(false);
	});

	it('브랜치 이름에 / 가 든 워크트리도 폴더 이름으로 연다', async () => {
		const content = await repo();
		const path = await content.addWorktree('feature-x', 'feature/x');
		expect((await listWorkspaces(content.root))?.workspaces).toEqual([
			{ name: 'feature-x', path, branch: 'feature/x', openable: true }
		]);
		const ports = fakePorts();
		expect(await gate(content.root, ports).open('feature-x')).toEqual({ name: 'feature-x', path });
		expect(ports.calls).toEqual(['start feature-x']);
	});

	it('폴더 이름이 소문자·숫자·하이픈 꼴이 아니면 openable 이 false 이고 /w/ 로 열리지 않는다', async () => {
		const content = await repo();
		const path = await content.addWorktree('Draft_1', 'draft');
		expect((await listWorkspaces(content.root))?.workspaces).toEqual([{ name: 'Draft_1', path, branch: 'draft', openable: false }]);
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
		expect((await listWorkspaces(content.root))?.workspaces).toEqual([{ name: 'loose', path, branch: null, openable: true }]);
	});

	it('폴더 이름이 같은 워크트리가 둘이면 둘 다 열 수 없다', async () => {
		const content = await repo();
		const first = await content.addWorktree('one/draft', 'first');
		const second = await content.addWorktree('two/draft', 'second');
		const solo = await content.addWorktree('solo', 'solo');
		expect((await listWorkspaces(content.root))?.workspaces).toEqual([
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

	it('git worktree list 가 실패하면 목록을 읽지 못한 것(null)이고 로그에 적으며, 문은 404 로 답한다', async () => {
		const content = await repo();
		await content.addWorktree('draft', 'draft');
		const ports = fakePorts();
		const opening = gate(content.root, ports);
		await withFailingWorktreeList(async () => {
			const logged = await errorsDuring(async () => {
				expect(await listWorkspaces(content.root)).toBeNull();
				expect(isHttpError(await rejection(requireWorkspace(opening, 'draft')), 404)).toBe(true);
			});
			expect(logged).toContain('worktree 를 읽지 못했다');
		});
		expect(ports.calls).toEqual([]);
		// git 이 다시 읽히면 연다
		expect((await opening.open('draft'))?.name).toBe('draft');
	});

	it('브라우저로 가는 목록은 기기의 경로를 싣지 않고, 열 수 없는 것은 그 까닭을 싣는다', async () => {
		const content = await repo();
		await content.addWorktree('draft', 'feature/draft');
		await content.addWorktree('Draft_1', 'upper');
		await content.addWorktree('one/twin', 'first');
		await content.addWorktree('two/twin', 'second');
		await rm(await content.addWorktree('gone', 'gone'), { recursive: true, force: true });
		const list = await listWorkspacesForBrowser(content.root);
		expect(list).toEqual({
			workspaces: [
				{ name: 'Draft_1', branch: 'upper', openable: false, blocked: '이름은 소문자·숫자·하이픈으로 64자까지 쓸 수 있습니다' },
				{ name: 'draft', branch: 'feature/draft', openable: true, blocked: null },
				{ name: 'gone', branch: 'gone', openable: false, blocked: '폴더가 없습니다' },
				{ name: 'twin', branch: 'first', openable: false, blocked: '같은 이름의 폴더가 둘 있습니다' },
				{ name: 'twin', branch: 'second', openable: false, blocked: '같은 이름의 폴더가 둘 있습니다' }
			]
		});
		const text = JSON.stringify(list);
		expect(text).not.toContain('"path"');
		expect(text).not.toContain(dirname(content.root));
		// 워크트리가 없는 리포와 git 리포가 아닌 폴더는 빈 목록이다
		const plain = await tempDir('ph-plain-');
		cleanups.push(plain.cleanup);
		expect(await listWorkspacesForBrowser(plain.dir)).toEqual({ workspaces: [] });
		expect(await listWorkspacesForBrowser((await repo()).root)).toEqual({ workspaces: [] });
	});

	it('브라우저로 가는 목록은 목록을 읽지 못하면 빈 목록 대신 503 을 던진다', async () => {
		const content = await repo();
		await content.addWorktree('draft', 'draft');
		await withFailingWorktreeList(async () => {
			await errorsDuring(async () => {
				expect(isHttpError(await rejection(listWorkspacesForBrowser(content.root)), 503)).toBe(true);
			});
		});
		await withoutGit(async () => {
			await errorsDuring(async () => {
				expect(isHttpError(await rejection(listWorkspacesForBrowser(content.root)), 503)).toBe(true);
			});
		});
		expect((await listWorkspacesForBrowser(content.root)).workspaces.map((w) => w.name)).toEqual(['draft']);
	});

	it('git 을 띄우지 못하면 목록을 읽지 못한 것(null)이고, 열려 있던 작업 공간의 감시를 멈추지 않는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const ports = fakePorts();
		const opening = gate(content.root, ports);
		expect(await opening.open('draft')).toEqual({ name: 'draft', path: draft });
		await withoutGit(async () => {
			const logged = await errorsDuring(async () => {
				expect(await listWorkspaces(content.root)).toBeNull();
				expect(isHttpError(await rejection(requireWorkspace(opening, 'draft')), 404)).toBe(true);
			});
			expect(logged).toContain('ENOENT');
		});
		expect(ports.calls).toEqual(['start draft']);
		// git 이 돌아오면 그 감시 그대로 연다(다시 시작하지 않는다)
		expect(await opening.open('draft')).toEqual({ name: 'draft', path: draft });
		expect(ports.calls).toEqual(['start draft']);
	});

	it('내용 폴더에 .git 이 있는데 git rev-parse 가 0 이 아닌 코드로 끝나면 읽지 못한 것이고, 열려 있던 감시를 멈추지 않는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		await expectKeptThrough(content, draft, (check) => withFailingGit('rev-parse', 128, check));
	});

	it('잠근 워크트리의 폴더가 비어 .git 이 없으면 폴더가 없는 것으로 치고, 열려 있던 감시를 걷는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		// 잠근 워크트리는 git 이 폴더가 없어도 prunable 로 내지 않는다(빠진 외장 디스크의 빈 마운트 폴더가 이렇다)
		await content.git('worktree', 'lock', draft);
		const ports = fakePorts();
		const opening = gate(content.root, ports);
		expect(await opening.open('draft')).toEqual({ name: 'draft', path: draft });

		await rm(draft, { recursive: true, force: true });
		await mkdir(draft);
		expect((await listWorkspaces(content.root))?.workspaces).toEqual([{ name: 'draft', path: draft, branch: 'draft', openable: false }]);
		expect(await opening.open('draft')).toBeNull();
		expect(ports.calls).toEqual(['start draft', 'stop draft']);
	});

	it('등록된 폴더가 다른 리포의 체크아웃으로 가는 링크로 바뀌면 폴더가 없는 것으로 치고, 링크의 이름으로도 대상의 이름으로도 열지 않는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const elsewhere = await repo();
		await rm(draft, { recursive: true, force: true });
		await symlink(elsewhere.root, draft);
		expect((await listWorkspaces(content.root))?.workspaces).toEqual([{ name: 'draft', path: draft, branch: 'draft', openable: false }]);
		const ports = fakePorts();
		const opening = gate(content.root, ports);
		expect(await opening.open('draft')).toBeNull();
		expect(await opening.open(basename(elsewhere.root))).toBeNull();
		expect(ports.calls).toEqual([]);
	});

	it('등록된 폴더가 같은 리포의 다른 워크트리로 가는 링크로 바뀌면 그 폴더는 없는 것으로 치고, 링크 대상의 워크트리는 그대로 연다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const review = await content.addWorktree('review', 'review');
		await rm(draft, { recursive: true, force: true });
		await symlink(review, draft);
		expect((await listWorkspaces(content.root))?.workspaces).toEqual([
			{ name: 'draft', path: draft, branch: 'draft', openable: false },
			{ name: 'review', path: review, branch: 'review', openable: true }
		]);
		const ports = fakePorts();
		const opening = gate(content.root, ports);
		expect(await opening.open('draft')).toBeNull();
		expect(await opening.open('review')).toEqual({ name: 'review', path: review });
		expect(ports.calls).toEqual(['start review']);
	});

	it('내용 폴더나 그 부모로 가는 링크로 내용 폴더를 주어도 워크트리를 열고, 워크트리를 내용 폴더로 주면 주 워크트리를 연다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const links = await tempDir('ph-content-link-');
		cleanups.push(links.cleanup);
		await symlink(content.root, join(links.dir, 'root'));
		await symlink(dirname(content.root), join(links.dir, 'parent'));
		for (const root of [join(links.dir, 'root'), join(links.dir, 'parent', basename(content.root))]) {
			expect((await listWorkspaces(root))?.workspaces, root).toEqual([{ name: 'draft', path: draft, branch: 'draft', openable: true }]);
			const ports = fakePorts();
			expect(await gate(root, ports).open('draft')).toEqual({ name: 'draft', path: draft });
			expect(ports.calls).toEqual(['start draft']);
		}
		const main = basename(content.root);
		expect((await listWorkspaces(draft))?.workspaces).toEqual([{ name: main, path: content.root, branch: 'main', openable: true }]);
		const ports = fakePorts();
		expect(await gate(draft, ports).open(main)).toEqual({ name: main, path: content.root });
	});

	it.skipIf(process.getuid?.() === 0)('워크트리 폴더의 실제 경로를 권한 때문에 읽지 못하면 없는 것이 아니라 읽지 못한 것이고, 감시를 멈추지 않는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('nest/draft', 'draft');
		await expectKeptThrough(content, draft, (check) => withLockedFolder(dirname(draft), check));
	});

	it.skipIf(process.getuid?.() === 0)('워크트리 폴더 자신을 잠가 그 안의 .git 을 읽지 못하면(git 이 prunable 로 내도) 없는 것이 아니라 읽지 못한 것이고, 감시를 멈추지 않는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		await expectKeptThrough(content, draft, (check) => withLockedFolder(draft, check));
	});

	it.skipIf(process.getuid?.() === 0)('목록을 읽은 뒤 문이 워크트리 폴더를 다시 볼 때 권한 때문에 읽지 못하면 그 요청만 null 로 답하고, 감시를 멈추지 않는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('nest/draft', 'draft');
		const ports = fakePorts();
		const opening = gate(content.root, ports);
		expect(await opening.open('draft')).toEqual({ name: 'draft', path: draft });
		const nest = dirname(draft);
		try {
			afterList.work = () => chmod(nest, 0o000);
			const logged = await errorsDuring(async () => {
				expect(await opening.open('draft')).toBeNull();
			});
			expect(logged).toContain('EACCES');
		} finally {
			await chmod(nest, 0o755);
		}
		expect(ports.calls).toEqual(['start draft']);
		expect(await opening.open('draft')).toEqual({ name: 'draft', path: draft });
		expect(ports.calls).toEqual(['start draft']);
	});

	it('목록을 읽은 뒤 문이 워크트리 폴더를 다시 볼 때 폴더가 사라졌거나 링크로 바뀌었으면 null 로 답하고 감시를 걷는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const review = await content.addWorktree('review', 'review');
		const ports = fakePorts();
		const opening = gate(content.root, ports);
		for (const name of ['draft', 'review']) expect((await opening.open(name))?.name).toBe(name);
		afterList.work = () => rm(draft, { recursive: true, force: true });
		expect(await opening.open('draft')).toBeNull();
		const elsewhere = await repo();
		afterList.work = async () => {
			await rm(review, { recursive: true, force: true });
			await symlink(elsewhere.root, review);
		};
		expect(await opening.open('review')).toBeNull();
		expect(ports.calls).toEqual(['start draft', 'start review', 'stop draft', 'stop review']);
	});

	it.skipIf(process.getuid?.() === 0)('내용 폴더의 실제 경로를 권한 때문에 읽지 못하면 리포가 아닌 것이 아니라 읽지 못한 것이고, 감시를 멈추지 않는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		await expectKeptThrough(content, draft, (check) => withLockedFolder(dirname(content.root), check));
	});
});

describe('작업 공간을 여는 문', () => {
	it('장면 카드에서 이름을 다시 확인해도 감시를 열거나 마지막으로 연 순서를 바꾸지 않는다', async () => {
		const content = await repo();
		for (const name of ['one', 'two', 'three']) await content.addWorktree(name, name);
		const ports = fakePorts();
		const opening = gate(content.root, ports, 2);
		const picture = { signal: new AbortController().signal, watchedOnly: true };
		await opening.open('one');
		await opening.open('two');
		expect((await requireWorkspace(opening, 'one', picture)).name).toBe('one');
		await opening.open('three');
		expect(isHttpError(await rejection(requireWorkspace(opening, 'one', picture)), 503)).toBe(true);
		expect(isHttpError(await rejection(requireWorkspace(opening, 'gone', picture)), 404)).toBe(true);
		expect(ports.calls).toEqual(['start one', 'start two', 'stop one', 'start three']);
	});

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
		expect((await listWorkspaces(content.root))?.workspaces).toEqual([
			{ name: 'vanished', path: vanished, branch: 'vanished', openable: false }
		]);
		expect(await opening.open('vanished')).toBeNull();
		expect(ports.calls.slice(3)).toEqual(['stop vanished']);

		// 걷은 것은 다시 걷지 않는다
		expect(await opening.open('vanished')).toBeNull();
		expect(ports.calls).toHaveLength(4);
	});

	it('사이에 여는 요청 없이 지우고 같은 경로에 다시 만든 워크트리는 앞 감시를 멈추고 새로 연다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const ports = fakePorts();
		const opening = gate(content.root, ports);
		expect(await opening.open('draft')).toEqual({ name: 'draft', path: draft });

		await content.git('worktree', 'remove', '--force', draft);
		expect(await content.addWorktree('draft', 'again')).toBe(draft);
		expect(await opening.open('draft')).toEqual({ name: 'draft', path: draft });
		expect(ports.calls).toEqual(['start draft', 'stop draft', 'start draft']);
		// 그대로인 폴더는 다시 시작하지 않는다
		expect(await opening.open('draft')).toEqual({ name: 'draft', path: draft });
		expect(ports.calls).toHaveLength(3);
	});

	it('같은 경로에 다시 만든 워크트리는 새 첫 빌드를 기다리고, 그 빌드가 실패하면 앞 워크트리의 세대를 주지 않는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const cache = await tempDir('ph-workspace-cache-');
		cleanups.push(cache.cleanup);
		const pool = createGenerationPool({ settings: { hubRoot: HUB, cacheDir: cache.dir }, builderJs: BUILDER });
		cleanups.push(() => pool.close());
		const opening = createWorkspaceGate({ contentRoot: content.root, limit: 4 }, { start: pool.start, stop: pool.stop });
		cleanups.push(() => opening.close());

		expect(await opening.open('draft')).toEqual({ name: 'draft', path: draft });
		const before = await pool.current({ name: 'draft' });
		expect(before.lastBuild?.ok, JSON.stringify(before.lastBuild)).toBe(true);
		expect(before.generation).not.toBeNull();

		// 새로 만든 워크트리는 장면 하나의 문법이 깨져 빌드가 거절된다
		await content.git('worktree', 'remove', '--force', draft);
		await content.addWorktree('draft', 'again');
		await writeFile(join(draft, 'scenes', 'sample-card', 'Scene.svelte'), '<p>깨짐</p>\n</div>\n');
		expect(await opening.open('draft')).toEqual({ name: 'draft', path: draft });
		const after = await pool.current({ name: 'draft' });
		expect(after.lastBuild?.ok, JSON.stringify(after.lastBuild)).toBe(false);
		expect(after.generation).toBeNull();
	}, 60_000);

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

	it('다른 감시를 멈추느라 기다린 사이에 여는 폴더가 다른 체크아웃으로 가는 링크로 바뀌거나 다시 만들어지면 감시를 시작하지 않는다', async () => {
		const content = await repo();
		const one = await content.addWorktree('one', 'one');
		const two = await content.addWorktree('two', 'two');
		await content.addWorktree('three', 'three');
		const elsewhere = await repo();
		// 멈추는 동안 시험의 일을 끼우는 가짜 포트. 실제 빌더는 멈추는 데 몇 초가 걸릴 수 있다
		const calls: string[] = [];
		let whileStopping: (() => Promise<void>) | null = null;
		const opening = gate(
			content.root,
			{
				start: async ({ name }) => {
					calls.push(`start ${name}`);
					return { ok: true };
				},
				stop: async ({ name }) => {
					calls.push(`stop ${name}`);
					const work = whileStopping;
					whileStopping = null;
					await work?.();
				}
			},
			1
		);
		expect((await opening.open('one'))?.name).toBe('one');

		// one 을 멈추는 사이 two 의 폴더가 다른 리포의 체크아웃으로 가는 링크가 된다
		whileStopping = async () => {
			await rm(two, { recursive: true, force: true });
			await symlink(elsewhere.root, two);
		};
		expect(await opening.open('two')).toBeNull();
		expect(calls).toEqual(['start one', 'stop one']);

		// three 를 열어 두고, 그것을 멈추는 사이 one 을 지우고 같은 경로에 다시 만든다
		expect((await opening.open('three'))?.name).toBe('three');
		whileStopping = async () => {
			await content.git('worktree', 'remove', '--force', one);
			await content.git('worktree', 'add', one, 'one');
		};
		expect(await opening.open('one')).toBeNull();
		expect(calls).toEqual(['start one', 'stop one', 'start three', 'stop three']);
		// 다음 요청은 목록을 새로 읽어 다시 만든 폴더를 연다
		expect(await opening.open('one')).toEqual({ name: 'one', path: one });
	});

	it('새 감시를 시작하기 바로 앞에서 폴더를 다시 보는 사이에 문이 닫히면 감시를 시작하지 않는다', async () => {
		const content = await repo();
		await content.addWorktree('one', 'one');
		const two = await content.addWorktree('two', 'two');
		const calls: string[] = [];
		const closing: { done: Promise<void> | null } = { done: null };
		cleanups.push(async () => {
			duringLook.work = null;
		});
		const opening = gate(
			content.root,
			{
				start: async ({ name }) => {
					calls.push(`start ${name}`);
					return { ok: true };
				},
				stop: async ({ name }) => {
					calls.push(`stop ${name}`);
					if (name !== 'one') return;
					// one 을 멈춘 뒤 문이 two 의 폴더를 다시 볼 때 문을 닫는다
					duringLook.path = two;
					duringLook.work = () => {
						closing.done = opening.close();
					};
				}
			},
			1
		);
		expect((await opening.open('one'))?.name).toBe('one');
		expect(await opening.open('two')).toBeNull();
		expect(closing.done).not.toBeNull();
		await closing.done;
		expect(calls).toEqual(['start one', 'stop one']);
	});

	it('열려 있는 작업 공간을 다시 여는 요청이 목록을 읽은 뒤 폴더를 보는 사이에 문이 닫히면 연 것으로 답하지 않는다', async () => {
		const content = await repo();
		const one = await content.addWorktree('one', 'one');
		const ports = fakePorts();
		const opening = gate(content.root, ports);
		expect((await opening.open('one'))?.name).toBe('one');
		const closing: { done: Promise<void> | null } = { done: null };
		cleanups.push(async () => {
			duringLook.work = null;
		});
		// 목록을 읽은 뒤 문이 one 의 폴더를 볼 때 문을 닫는다
		afterList.work = async () => {
			duringLook.path = one;
			duringLook.work = () => {
				closing.done = opening.close();
			};
		};
		expect(await opening.open('one')).toBeNull();
		expect(closing.done).not.toBeNull();
		await closing.done;
		expect(ports.calls).toEqual(['start one', 'stop one']);
	});

	it('닫은 문은 열지 않고, 닫기 전에 줄 서 있던 열기도 닫힌 뒤에 감시를 시작하지 않는다', async () => {
		const content = await repo();
		for (const name of ['one', 'two']) await content.addWorktree(name, name);
		const ports = fakePorts();
		const opening = gate(content.root, ports);
		const queued = [opening.open('one'), opening.open('two')];
		const closing = opening.close();
		expect(await Promise.all(queued)).toEqual([null, null]);
		await closing;
		expect(await opening.open('one')).toBeNull();
		expect(ports.calls).toEqual([]);
	});

	it('밀어내다 멈추지 못한 감시도 자리를 차지해, 자리가 없으면 새로 열지 않고 null 로 답하며 로그에 적는다', async () => {
		const content = await repo();
		for (const name of ['one', 'two']) await content.addWorktree(name, name);
		const ports = flakyPorts();
		const opening = gate(content.root, ports, 1);
		expect((await opening.open('one'))?.name).toBe('one');
		ports.failures.set('one', 1);
		const logged = await errorsDuring(async () => {
			// 한도가 1 이라 one 을 밀어내다 던진다. one 이 멈췄는지 모르므로 two 는 열지 않는다
			expect(await opening.open('two')).toBeNull();
		});
		expect(logged).toContain('one 의 감시를 멈추지 못했다');
		expect(logged).toContain('two');
		expect(ports.calls).toEqual(['start one', 'stop one']);
		// 다음 요청은 시작하기 전에 one 을 다시 멈춰 보고, 멈추면 자리가 나 two 를 연다
		expect((await opening.open('two'))?.name).toBe('two');
		expect(ports.calls.slice(2)).toEqual(['stop one', 'start two']);
		await opening.close();
		expect(ports.calls.slice(4)).toEqual(['stop two']);
		expect(ports.running()).toBe(0);
		expect(ports.most).toBe(1);
	});

	it('멈추지 못한 감시는 닫을 때 다시 멈춘다', async () => {
		const content = await repo();
		for (const name of ['one', 'two']) await content.addWorktree(name, name);
		const ports = flakyPorts();
		const opening = gate(content.root, ports, 1);
		expect((await opening.open('one'))?.name).toBe('one');
		ports.failures.set('one', 1);
		await errorsDuring(async () => {
			expect(await opening.open('two')).toBeNull();
		});
		await opening.close();
		expect(ports.calls).toEqual(['start one', 'stop one', 'stop one']);
		expect(ports.running()).toBe(0);
	});

	it('멈추지 못한 이름은 다시 멈추는 데 성공하기 전에는 그 이름을 다시 여는 요청에도 시작하지 않는다', async () => {
		const content = await repo();
		for (const name of ['one', 'two']) await content.addWorktree(name, name);
		const ports = flakyPorts();
		const opening = gate(content.root, ports, 1);
		expect((await opening.open('one'))?.name).toBe('one');
		ports.failures.set('one', 2);
		await errorsDuring(async () => {
			expect(await opening.open('two')).toBeNull();
			// 다시 멈춰 보지만 또 던진다. one 이 아직 돌 수 있으므로 one 을 새로 시작하지 않는다
			expect(await opening.open('one')).toBeNull();
		});
		expect(ports.calls).toEqual(['start one', 'stop one', 'stop one']);
		expect(ports.most).toBe(1);
		// 다시 멈추면 그때 새로 연다
		expect((await opening.open('one'))?.name).toBe('one');
		expect(ports.calls.slice(3)).toEqual(['stop one', 'start one']);
		expect(ports.most).toBe(1);
	});

	it('멈추기가 거듭 던져도 시작했고 멈춤이 확인되지 않은 감시의 수는 한도를 넘지 않는다', async () => {
		const content = await repo();
		const names = ['one', 'two', 'three', 'four', 'five'];
		for (const name of names) await content.addWorktree(name, name);
		const ports = flakyPorts();
		const opening = gate(content.root, ports, 2);
		await errorsDuring(async () => {
			for (let round = 0; round < 3; round += 1) {
				for (const name of names) {
					// 이름마다 한 번씩 멈추기가 던진다
					if (round === 0) ports.failures.set(name, 1);
					await opening.open(name);
					expect(ports.running(), `${round} ${name}`).toBeLessThanOrEqual(2);
				}
			}
		});
		expect(ports.most).toBe(2);
		await opening.close();
		expect(ports.running()).toBe(0);
	});

	it('열려 있는 작업 공간은 목록 읽기 실패를 한 번 지나도 감시와 알림 구독이 살아 있다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const cache = await tempDir('ph-workspace-cache-');
		cleanups.push(cache.cleanup);
		const pool = createGenerationPool({ settings: { hubRoot: HUB, cacheDir: cache.dir }, builderJs: BUILDER });
		cleanups.push(() => pool.close());
		const stopped: string[] = [];
		const opening = createWorkspaceGate(
			{ contentRoot: content.root, limit: 4 },
			{
				start: pool.start,
				stop: async (o) => {
					stopped.push(o.name);
					await pool.stop(o);
				}
			}
		);
		cleanups.push(() => opening.close());

		expect(await opening.open('draft')).toEqual({ name: 'draft', path: draft });
		// 구독하기 전에 첫 빌드가 끝나 성공한 세대를 받아 둔다
		const first = await pool.current({ name: 'draft' });
		expect(first.lastBuild?.ok, JSON.stringify(first.lastBuild)).toBe(true);
		const firstId = first.generation?.manifest.id;
		expect(firstId).toMatch(/^[0-9a-f]{16}$/);
		const events = pool.events({ name: 'draft' });
		expect(events.status).toBe(200);
		const stream = sseReader(events);
		// 인사로 그 세대의 빌드 알림이 온다
		await stream.until((text) => builtGenerations(text).includes(firstId ?? ''));

		await withFailingWorktreeList(async () => {
			await errorsDuring(async () => {
				expect(isHttpError(await rejection(requireWorkspace(opening, 'draft')), 404)).toBe(true);
			});
		});
		expect(stopped).toEqual([]);
		expect(pool.events({ name: 'draft' }).status).toBe(200);

		// 감시가 살아 있어 장면을 고치면 다시 빌드하고, 앞서 붙은 구독이 처음과 다른 세대의 성공 알림을 받는다
		const scene = join(draft, 'scenes', 'sample-card', 'Scene.svelte');
		await writeFile(scene, (await readFile(scene, 'utf8')).replace('<h2>{title}</h2>', '<h2>고친 뒤: {title}</h2>'));
		await stream.until((text) => builtGenerations(text).some((id) => id !== firstId));
		// git 이 돌아오면 그 감시 그대로 연다
		expect(await opening.open('draft')).toEqual({ name: 'draft', path: draft });
		expect(stopped).toEqual([]);
	}, 60_000);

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

describe('허브가 켜진 뒤 실험을 미리 여는 일', () => {
	it('마지막 커밋이 최근인 실험부터 한도까지 열고, 사람이 연 것은 밀어내지 않는다', async () => {
		const content = await repo();
		for (const [name, day] of [['old', '01'], ['fresh', '03'], ['middle', '02']]) {
			const path = await content.addWorktree(name, name);
			await run('git', ['-C', path, 'commit', '-q', '--allow-empty', '-m', name], {
				env: { ...process.env, GIT_COMMITTER_DATE: `2099-01-${day}T00:00:00Z` }
			});
		}
		const ports = fakePorts();
		const opening = gate(content.root, ports, 2);
		const built: string[] = [];
		const warm = (on: boolean) => warmRecent(
			{ on, contentRoot: content.root, limit: 2, after: async () => { throw new Error('첫 빌드가 실패했다'); } },
			opening, async ({ name }) => { built.push(name); }
		);
		await warm(false);
		expect(ports.calls).toEqual([]);
		await warm(true);
		expect(ports.calls).toEqual(['start fresh', 'start middle']);
		expect(built).toEqual(['fresh', 'middle']);

		// 미리 연 것은 차례가 없어 먼저 밀려나고, 자리가 없으면 새로 미리 열지 않는다
		await opening.open('middle');
		await opening.open('old');
		expect(ports.calls.slice(2)).toEqual(['stop fresh', 'start old']);
		expect(await opening.warm('fresh')).toBeNull();
		expect(await opening.warm('middle')).not.toBeNull();
		expect(ports.calls.slice(4)).toEqual([]);
		// 이미 열린 것을 미리 열어도 마지막으로 연 차례는 그대로다
		await opening.open('fresh');
		expect(ports.calls.slice(4)).toEqual(['stop middle', 'start fresh']);
	});
});
