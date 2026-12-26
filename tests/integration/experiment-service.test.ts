/** 허브와 내용 모두 합성 Git이다. 명령, 자동 저장, 반영이 실제로 같은 쓰기 차례를 쓰는지 확인한다. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { link, mkdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import { libraryApi } from '../../src/apps/hub-server/library-api.server.ts';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import {
	commandCheckout, createExperimentOwner, createWriteService, HUB_COMMAND_VERSION, HUB_COMMAND_VERSION_HEADER,
	HUB_DROP_PATH, HUB_EXPERIMENT_PATH, HUB_LAND_PATH, inspectCatchup, prepareWriter, readExperimentCommandResponse, type ExperimentPorts
} from '../../src/slices/content-landing/index.server.ts';
import { indexBusy } from '../../src/slices/content-landing/experiment-save.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, gitIn } from '../helpers/content-repo.ts';
import { keepFlipping } from '../helpers/outside-git.ts';

// 저장 도중에만 생기는 경합을 만든다. 끼울 일이 없으면 실제 저장 그대로다.
const during = vi.hoisted(() => ({ save: null as null | (() => Promise<void>) }));
vi.mock('../../src/slices/content-landing/experiment-save.server.ts', async (load) => {
	const original = await load<typeof import('../../src/slices/content-landing/experiment-save.server.ts')>();
	return {
		...original,
		saveExperiment: ((target, expected, progress, message) => original.saveExperiment(target, expected, async (step, next) => {
			const intrude = step === 'candidate' ? during.save : null;
			if (intrude) during.save = null;
			await intrude?.();
			await progress?.(step, next);
		}, message)) satisfies typeof original.saveExperiment
	};
});

const origin = 'http://127.0.0.1:3678';
const name = 'paper';
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
	await cleanAll(cleanup.splice(0).reverse());
	vi.unstubAllEnvs();
});

function request(body: unknown, path = HUB_EXPERIMENT_PATH, extra: Record<string, string> = {}, host = origin, signal?: AbortSignal) {
	return new Request(host + path, {
		method: 'POST', signal, headers: { origin, 'content-type': 'application/json', [HUB_COMMAND_VERSION_HEADER]: HUB_COMMAND_VERSION, ...extra },
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
}

async function fixture() {
	const repo = await contentRepo();
	cleanup.push(repo.cleanup);
	const home = dirname(repo.root);
	vi.stubEnv('HOME', home);
	vi.stubEnv('XDG_CONFIG_HOME', home);
	const hubRoot = join(home, 'hub');
	await mkdir(hubRoot);
	await gitIn(hubRoot)('init', '-b', 'main');
	for (const part of ['node_modules', 'skills']) await symlink(join(HUB, part), join(hubRoot, part));
	const roots = { hubRoot, contentRoot: repo.root };
	const file = 'article.txt';
	const liveFile = join(repo.root, file);
	const commitLive = async (text: string) => {
		await writeFile(liveFile, text);
		await repo.git('add', file);
		await repo.git('commit', '-qm', '라이브 변경');
		return (await repo.git('rev-parse', 'HEAD')).trim();
	};
	await commitLive('before\n');
	const root = join(repo.root + '.workspaces', name);
	const trialFile = join(root, file);
	const checked: string[] = [];
	const paused = new Set<string>();
	const lock = join(repo.root, '.git/index.lock');
	const interrupt = { once: false };
	const open = (overrides: Partial<ExperimentPorts> = {}) => {
		const writes = createWriteService(roots, {
			readCheckout, validate: async () => true,
			library: { ...libraryApi, eventRevision: () => '', workspaceEventRevision: () => undefined, changed() {}, workspaceChanged() {} },
			experiments: {
				delayMs: 120_000, prepare: async () => true,
				builds: {
					pause: async (key) => { paused.add(key); },
					resume: async (key) => { paused.delete(key); },
					errors: async () => ['장면 빌드 진단']
				},
				authoring: async (commit) => ({ state: 'checked', commit, errors: [] }),
				...overrides
			},
			landing: {
				withCandidate: async (commit, use) => {
					checked.push(commit);
					await use({ commit });
					return true;
				},
				publish: async (_, apply) => {
					if (interrupt.once) {
						interrupt.once = false;
						await writeFile(lock, '');
					}
					return await apply() === true;
				}
			}
		}, { testResources: false, localOrigin: origin });
		cleanup.push(writes.close);
		const send = async (body: unknown, expected = 200) => {
			const response = await writes.experiment(request(body));
			const result = readExperimentCommandResponse(await response.json());
			expect(response.status, JSON.stringify(result)).toBe(expected);
			if (!result) throw new Error('실험 명령 응답 형식');
			return result;
		};
		const take = () => send({ action: 'try', name });
		const run = async (action: string, expected = 200, args: object = {}) =>
			send({ ...await here(), action, ...args }, expected);
		const land = async (sent?: Awaited<ReturnType<typeof here>>) => writes.land(request(sent ?? await here(), HUB_LAND_PATH));
		return { ...writes, take, run, send, land };
	};
	async function here() {
		const actual = await commandCheckout(root, process.env);
		if (!actual) throw new Error('실험 체크아웃을 확인하지 못했습니다.');
		return { branch: actual.branch, checkout: actual.checkout };
	}
	return { repo, roots, root, trialFile, liveFile, file, open, here, commitLive, paused, checked, interrupt, lock };
}

it('경로를 내주는 명령은 로컬 CLI에서만 받고 중복 필드와 허브 밖의 작업 사본을 거절한다', async () => {
	const { repo, root, open, here, trialFile } = await fixture();
	const server = open();
	const body = { action: 'try', name };
	const remote = 'https://hub.example';
	for (const [input, status] of [
		[request(body, HUB_EXPERIMENT_PATH, { origin: remote }, remote), 403],
		[request(body, HUB_EXPERIMENT_PATH, { 'sec-fetch-site': 'same-origin' }), 403],
		[request(body, HUB_EXPERIMENT_PATH, { [HUB_COMMAND_VERSION_HEADER]: 'old' }), 409],
		[request('{"action":"try","name":"bad","name":"paper"}'), 400],
		[request({ ...body, root }), 400]
	] as const) {
		const result = await server.experiment(input);
		expect(result.status).toBe(status);
		expect(await result.text()).not.toContain(root);
	}
	expect(await repo.git('branch', '--list', name)).toBe('');
	expect(await server.take()).toMatchObject({ state: 'ready', owner: 'files', branch: name, root, dirty: false });
	const { checkout } = await here();
	await writeFile(trialFile, 'edit');
	for (const mismatch of [{ ...checkout, repository: '0'.repeat(64) }, { ...checkout, commit: '1'.repeat(40) }]) {
		await server.run('save', 409, { checkout: mismatch });
	}
	expect((await here()).checkout).toEqual(checkout);
	expect(await server.run('status')).toMatchObject({ state: 'ready', dirty: true, errors: ['장면 빌드 진단'] });
	const manual = await repo.addWorktree('manual', 'manual');
	const other = await commandCheckout(manual, process.env);
	await server.send({ action: 'save', branch: 'manual', checkout: other?.checkout }, 409);
});

it('검사 뒤 다시 고친 파일을 반영 직전에 저장하고 다음 실험 명령 전에 미완 게시를 먼저 복구한다', async () => {
	const { open, trialFile, repo, file, liveFile, checked, lock, interrupt, here } = await fixture();
	const server = open({
		authoring: async (commit) => {
			await writeFile(trialFile, 'second');
			expect(await repo.git('show', commit + ':' + file)).toBe('first');
			return { state: 'checked', commit, errors: [] };
		}
	});
	await server.take();
	await writeFile(trialFile, 'first');
	const result = await server.run('check');
	expect(result).toEqual({ state: 'checked', commit: (await here()).checkout.commit, errors: [] });
	interrupt.once = true;
	const response = await server.land();
	expect(await response.json()).toMatchObject({ state: 'unknown', code: 'recovery-needed' });
	const fixed = (await here()).checkout.commit;
	expect(checked).toEqual([fixed]);
	await unlink(lock);
	await writeFile(trialFile, 'third');
	expect(await server.run('save')).toMatchObject({ state: 'updated', active: false });
	expect(checked).toEqual([fixed, fixed]);
	expect(await readFile(liveFile, 'utf8')).toBe('second');
	expect(await repo.git('show', name + ':' + file)).toBe('third');
});

/** 검사가 끝나지 않은 채 멈춰 있게 한다. 받은 커밋과 그때의 라이브를 차례로 적는다. */
function heldChecks() {
	const calls: { commit: string; base: string | undefined; finish: () => void }[] = [];
	const authoring: ExperimentPorts['authoring'] = (commit, _, base) => new Promise((resolve) => {
		calls.push({ commit, base, finish: () => resolve({ state: 'checked', commit, errors: [] }) });
	});
	cleanup.push(async () => { for (const { finish } of calls) finish(); });
	const started = (count: number) => vi.waitFor(() => expect(calls).toHaveLength(count), { timeout: 20_000, interval: 20 });
	return { calls, authoring, started };
}

it('검사가 도는 동안에도 같은 실험의 저장·상태·반영과 다른 실험의 인수를 받고, 검사는 시작할 때의 커밋과 라이브로 끝난다', async () => {
	const { open, trialFile, liveFile, repo, here } = await fixture();
	const held = heldChecks();
	const server = open({ authoring: held.authoring });
	await server.take();
	const live = (await repo.git('rev-parse', 'main')).trim();
	await writeFile(trialFile, 'first');
	const check = server.run('check');
	await held.started(1);
	const { commit } = (await here()).checkout;

	await writeFile(trialFile, 'second');
	expect(await server.run('save')).toMatchObject({ state: 'updated', active: false });
	expect(await server.run('status')).toMatchObject({ state: 'ready', dirty: false });
	expect(await server.send({ action: 'try', name: 'other' })).toMatchObject({ state: 'ready', branch: 'other' });
	expect((await server.land()).status).toBe(200);
	expect(await readFile(liveFile, 'utf8')).toBe('second');
	expect((await repo.git('rev-parse', 'main')).trim()).not.toBe(live);

	held.calls[0].finish();
	expect(await check).toEqual({ state: 'checked', commit, errors: [] });
	expect((await here()).checkout.commit).not.toBe(commit);
	expect(held.calls[0]).toMatchObject({ commit, base: live });
}, 60_000);

it('검사는 한 번에 하나씩 하고, 기다리다 끊긴 요청과 서버를 닫은 뒤의 차례는 시작하지 않는다', async () => {
	const { open, trialFile, here } = await fixture();
	const held = heldChecks();
	const server = open({ authoring: held.authoring });
	await server.take();
	const first = server.run('check');
	await held.started(1);

	const gone = new AbortController();
	const left = server.experiment(request({ ...await here(), action: 'check' }, HUB_EXPERIMENT_PATH, {}, origin, gone.signal));
	await server.run('status');
	await writeFile(trialFile, 'next');
	const before = (await here()).checkout.commit;
	const second = server.run('check');
	// 두 요청 모두 저장은 마치고 검사 차례만 기다린다.
	await vi.waitFor(async () => expect((await here()).checkout.commit).not.toBe(before), { timeout: 20_000 });
	// 기다리는 사이에 메모리를 회수해도 요청이 끊긴 것을 알아야 한다. 요청의 신호만 붙들면 끊김이 전달되지 않는다.
	setFlagsFromString('--expose-gc');
	runInNewContext('gc')();
	gone.abort();
	expect(held.calls).toHaveLength(1);
	held.calls[0].finish();
	await first;
	await held.started(2);
	const { commit } = (await here()).checkout;
	expect(held.calls[1].commit).toBe(commit);
	expect((await left).status).toBe(503);

	const last = server.experiment(request({ ...await here(), action: 'check' }));
	await server.run('save');
	await server.close();
	held.calls[1].finish();
	expect(await second).toMatchObject({ state: 'checked', commit });
	expect((await last).status).toBe(503);
	expect(held.calls).toHaveLength(2);
}, 60_000);

it('테마 목록은 만드는 사이에 실험을 버려도 시작할 때의 커밋에서 읽어 돌려준다', async () => {
	const { open, root, here } = await fixture();
	const started = Promise.withResolvers<void>(), built = Promise.withResolvers<void>();
	cleanup.push(async () => built.resolve());
	const server = open({
		authoring: async (commit) => {
			started.resolve();
			await built.promise;
			return { state: 'themes', commit, themes: [], themeErrors: [] };
		}
	});
	await server.take();
	await mkdir(join(root, 'themes/draft'), { recursive: true });
	await writeFile(join(root, 'themes/draft/theme.json'), '{}');
	await server.run('save');
	const saved = await here();
	const listed = server.experiment(request({ ...saved, action: 'themes' }, HUB_EXPERIMENT_PATH, { 'x-hub-theme-catalog': '1' }));
	await started.promise;

	const drop = async (command: object) => {
		const response = await server.drop(request({ name, checkout: null, ...command }, HUB_DROP_PATH));
		expect(response.status).toBe(200);
		return response.json();
	};
	const { preview } = await drop({ action: 'preview' });
	await drop({ action: 'drop', token: preview.token, remote: null });
	expect(existsSync(root)).toBe(false);
	built.resolve();
	const response = await listed;
	expect(await response.json()).toMatchObject({
		state: 'themes', commit: saved.checkout.commit, catalog: { issues: [{ file: 'themes/draft/theme.json' }] }
	});
	expect(response.status).toBe(200);
}, 60_000);

it('스테이징에만 있는 원문 때문에 저장이 멈추면 보존하는 법과 푸는 명령을 알리고, 그대로 하면 저장된다', async () => {
	const { open, repo, root, trialFile, file } = await fixture();
	const server = open();
	await server.take();
	const git = gitIn(root);
	await writeFile(join(root, 'draft.txt'), 'staged only');
	await git('add', 'draft.txt');
	await unlink(join(root, 'draft.txt'));
	await writeFile(trialFile, 'edited');
	const stopped = await server.run('save', 409);
	const response = await server.land();
	expect(response.status).toBe(409);
	for (const { message } of [stopped, await response.json()]) {
		for (const part of ['스테이징', 'git diff --cached', 'git show :<경로>', 'git restore --staged .']) expect(message).toContain(part);
	}
	expect(await git('show', ':draft.txt')).toBe('staged only');
	expect(await readFile(trialFile, 'utf8')).toBe('edited');
	await git('restore', '--staged', '.');
	expect(await server.run('save')).toMatchObject({ state: 'updated', active: false });
	expect(await repo.git('show', name + ':' + file)).toBe('edited');
});

it('따라잡기를 막는 까닭은 이름과 할 일까지 알리고, 충돌 밖의 편집은 조회와 그만두기를 막지 않는다', async () => {
	const { open, repo, root, commitLive, trialFile, here } = await fixture();
	await mkdir(join(repo.root, 'notes'));
	await writeFile(join(repo.root, 'notes/.gitignore'), 'private/\n');
	await repo.git('add', 'notes/.gitignore');
	await commitLive('live\n');
	const server = open();
	await server.take();
	const base = (await here()).checkout.commit;
	const memo = join(root, 'notes/private/memo.txt');
	await mkdir(dirname(memo));
	await writeFile(memo, 'mine');
	await repo.git('rm', '-q', 'notes/.gitignore');
	const theirs = await commitLive('next\n');
	const stopped = await server.run('catchup', 409);
	expect(stopped).toMatchObject({ code: 'ignored', message: expect.stringMatching(/\.gitignore.*작업 사본 밖으로 옮기고 다시 실행하세요: notes\/private\/memo\.txt$/) });
	expect((await here()).checkout.commit).toBe(base);
	expect(await server.run('status')).toMatchObject({ state: 'ready', active: false, dirty: false });
	expect(await readFile(memo, 'utf8')).toBe('mine');
	await unlink(memo);
	expect(await server.run('catchup')).toMatchObject({ state: 'updated', active: false });
	await repo.git('merge-base', '--is-ancestor', theirs, name);
	await writeFile(trialFile, 'trial\n');
	await commitLive('conflict\n');
	expect(await server.run('catchup')).toMatchObject({ active: true });
	await writeFile(join(root, 'extra.txt'), 'new');
	expect(await server.run('status')).toMatchObject({ active: true, edited: ['extra.txt'] });
	const git = gitIn(root);
	await git('add', 'extra.txt');
	const unstage = expect.stringContaining('git restore --staged .');
	expect(await server.run('status')).toMatchObject({ active: true, blocked: { message: unstage } });
	expect(await server.run('abort', 409)).toMatchObject({ message: unstage });
	await git('restore', '--staged', '.');
	await writeFile(trialFile, 'half done\n');
	expect(await server.run('abort')).toMatchObject({ active: false, kept: { paths: ['article.txt'] } });
	expect(await readFile(trialFile, 'utf8')).toBe('trial\n');
	expect(await readFile(join(root, 'extra.txt'), 'utf8')).toBe('new');
	expect(await server.run('save')).toMatchObject({ active: false });
	expect(await repo.git('show', name + ':extra.txt')).toBe('new');
});

it('무시하던 파일이 드러나 그만두기가 멈춰도 보관본을 거듭 만들지 않고, 알린 파일을 옮기면 끝난다', async () => {
	const { open, repo, root, commitLive, trialFile } = await fixture();
	const server = open();
	await server.take();
	await writeFile(trialFile, 'trial\n');
	await mkdir(join(repo.root, 'notes'));
	await writeFile(join(repo.root, 'notes/.gitignore'), 'private/\n');
	await repo.git('add', 'notes/.gitignore');
	await commitLive('live\n');
	expect(await server.run('catchup')).toMatchObject({ active: true });
	const memo = join(root, 'notes/private/memo.txt');
	await mkdir(dirname(memo));
	await writeFile(memo, 'mine');
	await writeFile(trialFile, 'half done\n');
	for (let i = 0; i < 2; i++) {
		expect(await server.run('abort', 409)).toMatchObject({ code: 'ignored', message: expect.stringMatching(/: notes\/private\/memo\.txt$/) });
	}
	expect(await repo.git('for-each-ref', 'refs/hub/trash')).toBe('');
	await unlink(memo);
	expect(await server.run('abort')).toMatchObject({ active: false, kept: { paths: ['article.txt'] } });
});

it('충돌 중 재시작과 쓰기 주체 인계를 거쳐도 저장과 빌드는 멈추고 시작 때의 두 부모를 고정한다', async () => {
	const { open, commitLive, paused, here, trialFile, file, roots, repo } = await fixture();
	const first = open();
	await first.take();
	await writeFile(trialFile, 'trial\n');
	const theirs = await commitLive('live\n');
	const conflict = { active: true, unresolved: [{ path: file, kind: 'text' }] };
	expect(await first.run('catchup')).toMatchObject(conflict);
	expect(paused.has(name)).toBe(true);
	const ours = (await here()).checkout.commit;
	await first.close();
	const owner = createExperimentOwner(roots.hubRoot, {
		readCheckout, prepare: async () => true, resolving: async (tree) => (await inspectCatchup(tree)).active
	});
	await inWriteQueue(async () => {
		const live = await prepareWriter(roots, { readCheckout });
		if ('message' in live) throw new Error(live.message);
		expect(await owner.take(live, name, 'hub')).toMatchObject({ owner: 'hub' });
	});
	paused.clear();
	const next = open({ delayMs: 20 });
	await next.ready;
	expect(paused.has(name)).toBe(true);
	await next.run('save', 409);
	expect(await next.take()).toMatchObject(conflict);
	expect(await next.run('status')).toMatchObject(conflict);
	await next.run('check', 409);
	await next.run('save', 409);
	expect((await next.land()).status).toBe(409);
	await commitLive('later\n');
	await next.run('resolve', 200, { path: file, choice: 'ours', force: false });
	expect(paused.has(name)).toBe(true);
	expect((await next.land()).status).toBe(409);
	expect((await here()).checkout.commit).toBe(ours);
	expect(await next.run('save')).toMatchObject({ active: false, unresolved: [] });
	expect((await repo.git('show', '-s', '--format=%P', name)).trim()).toBe(ours + ' ' + theirs);
	expect(paused.has(name)).toBe(false);
	await writeFile(trialFile, 'after');
	await expect.poll(() => repo.git('show', name + ':' + file), { timeout: 15_000 }).toBe('after');
});

it('명령을 보내는 사이 허브가 자동 저장한 것만 있으면 저장과 반영을 받고, 다른 쓰기로 바뀐 커밋은 거절한다', async () => {
	const { open, repo, liveFile, trialFile, here } = await fixture();
	const server = open({ delayMs: 50 });
	await server.take();
	const head = async () => (await here()).checkout.commit;
	const edit = async (text: string) => {
		const sent = await here();
		await writeFile(trialFile, text);
		await vi.waitFor(async () => expect(await head()).not.toBe(sent.checkout.commit), { timeout: 20_000, interval: 50 });
		return sent;
	};
	const first = await edit('first\n');
	await edit('second\n');
	expect(await server.send({ ...first, action: 'save' })).toMatchObject({ state: 'updated', commit: await head() });
	expect(await server.send({ ...first, action: 'check' })).toMatchObject({ state: 'checked', commit: await head() });
	const second = await edit('third\n');
	expect((await server.land(second)).status).toBe(200);
	expect(await readFile(liveFile, 'utf8')).toBe('third\n');

	// 같은 내용의 커밋이라 자동 저장은 할 일이 없다. 브랜치만 허브 밖에서 움직인다.
	const before = await here();
	const outside = (await repo.git('commit-tree', name + '^{tree}', '-p', name, '-m', '다른 쓰기')).trim();
	await repo.git('update-ref', 'refs/heads/' + name, outside);
	await server.send({ ...before, action: 'save' }, 409);
	expect((await server.land(before)).status).toBe(409);
	const after = await edit('fourth\n');
	await server.send({ ...before, action: 'save' }, 409);
	expect(await server.send({ ...after, action: 'save' })).toMatchObject({ state: 'updated', commit: await head() });
});

it('자동 저장이 막힌 까닭과 경로를 상태에 싣고, 로그에는 실험 이름과 함께 한 번만 적으며, 풀면 저장을 잇는다', async () => {
	const { open, root, repo, trialFile } = await fixture();
	const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
	const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
	cleanup.push(async () => [logged, warned].forEach((spy) => spy.mockRestore()));
	const lines = () => logged.mock.calls.map(String).filter((line) => line.includes('자동 저장'));
	const server = open({ delayMs: 50 });
	await server.take();
	const git = gitIn(root);
	const saved = (text: string) => vi.waitFor(
		async () => expect(await repo.git('show', name + ':article.txt')).toBe(text), { timeout: 20_000, interval: 50 }
	);
	const link = join(root, 'shortcut.txt');
	await symlink('article.txt', link);
	await writeFile(trialFile, 'first\n');
	await vi.waitFor(() => expect(lines()).toHaveLength(1), { timeout: 20_000 });
	expect(lines()[0]).toContain(name);
	expect(lines()[0]).toContain('shortcut.txt');
	expect(await server.run('status')).toMatchObject({
		dirty: true, active: false, blocked: { message: expect.stringMatching(/밖으로 옮기.*: shortcut\.txt$/), paths: ['shortcut.txt'] }
	});
	expect(await server.run('save', 409)).toMatchObject({ code: 'invalid', message: expect.stringMatching(/: shortcut\.txt$/) });
	// 다시 시도해도 까닭이 같으면 로그를 늘리지 않는다.
	await new Promise((resolve) => setTimeout(resolve, 1000));
	expect(lines()).toHaveLength(1);
	await unlink(link);
	await saved('first\n');
	expect(await server.run('status')).not.toHaveProperty('blocked');

	await writeFile(join(root, 'draft.txt'), 'staged only');
	await git('add', 'draft.txt');
	await unlink(join(root, 'draft.txt'));
	await writeFile(trialFile, 'second\n');
	await vi.waitFor(() => expect(lines()).toHaveLength(2), { timeout: 20_000 });
	expect(await server.run('status')).toMatchObject({
		blocked: { message: expect.stringContaining('git restore --staged .'), paths: ['draft.txt'] }
	});
	await git('restore', '--staged', '.');
	await saved('second\n');

	// 안에 다른 저장소가 있는 폴더는 파일 하나로 읽을 수 없다.
	await mkdir(join(root, 'clone'));
	await gitIn(join(root, 'clone'))('init', '-q');
	await writeFile(trialFile, 'third\n');
	await vi.waitFor(() => expect(lines()).toHaveLength(3), { timeout: 20_000 });
	expect(await server.run('status')).toMatchObject({ blocked: { paths: ['clone/'] } });
	// 이미 까닭을 적은 거절을 이유 모를 실패로 한 번 더 적지 않는다.
	expect(warned.mock.calls.map(String).filter((line) => line.includes('failed'))).toEqual([]);
});

it.each(['인덱스를 맞추기 전', '인덱스 잠금을 풀기 전'])('저장이 %s에 끊긴 채 다시 시작하면 새 커밋 없이 마무리하고 버리기를 바로 받는다', async (at) => {
	const { open, root, trialFile, file } = await fixture();
	const first = open();
	await first.take();
	const git = gitIn(root);
	const head = async () => (await git('rev-parse', 'HEAD')).trim();
	const from = await head();
	await writeFile(trialFile, 'first\n');
	await first.run('save');
	await first.close();
	const to = await head();
	const admin = (await git('rev-parse', '--absolute-git-dir')).trim();
	const record = join(admin, 'hub-save.json');
	const lock = join(admin, 'index.lock');
	// 강제 종료가 남기는 두 상태를 그대로 만든다. 잠금의 주인은 이미 끝난 프로세스다.
	await writeFile(record, JSON.stringify({ from, to }));
	if (at === '인덱스를 맞추기 전') await git('read-tree', from);
	else {
		const owner = `hub-index-owner-${spawnSync('git', ['--version']).pid}-${randomUUID()}`;
		await writeFile(join(admin, owner), owner);
		await link(join(admin, owner), lock);
	}
	await writeFile(trialFile, 'second\n');
	const next = open();
	const preview = await next.drop(request({ action: 'preview', name, checkout: null }, HUB_DROP_PATH));
	expect(await preview.json()).toMatchObject({ state: 'preview', preview: { commit: to, dirty: true, changes: [file] } });
	expect(await next.run('status')).not.toHaveProperty('blocked');
	expect([record, lock].map((path) => existsSync(path))).toEqual([false, false]);
	expect(await head()).toBe(to);
	expect(await git('diff', '--cached')).toBe('');
	expect(await readFile(trialFile, 'utf8')).toBe('second\n');
});

it('저장할 변경이 없어도 다른 Git이 남긴 인덱스 잠금을 상태에 알린다', async () => {
	const { open, root } = await fixture();
	const server = open();
	await server.take();
	const lock = (await gitIn(root)('rev-parse', '--path-format=absolute', '--git-path', 'index.lock')).trim();
	await writeFile(lock, '');
	expect(await server.run('status')).toMatchObject({
		dirty: false, blocked: { message: expect.stringContaining('index.lock'), paths: [] }
	});
	expect(existsSync(lock)).toBe(true);
	await unlink(lock);
	expect(await server.run('status')).not.toHaveProperty('blocked');
});

it('다른 Git이 인덱스를 쉬지 않고 바꾸면 저장과 반영의 거절, 상태, 자동 저장의 로그가 같은 까닭을 알리고, 그치면 저장한다', async () => {
	const { open, repo, root, trialFile, file } = await fixture();
	const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
	cleanup.push(async () => logged.mockRestore());
	const first = open();
	await first.take();
	await writeFile(trialFile, 'edited');
	const other = keepFlipping(dirname(repo.root), root, 'package.json');
	vi.stubEnv('PATH', other.PATH);
	other.start();
	const message = indexBusy;
	expect(await first.run('save', 409)).toMatchObject({ code: 'external', message });
	expect(await first.run('status')).toMatchObject({ dirty: true, blocked: { message, paths: [] } });
	const landing = await first.land();
	expect(landing.status).toBe(409);
	expect(await landing.json()).toMatchObject({ message });
	await first.close();

	// 새로 연 서버는 편집 알림을 기다리지 않고 첫 자동 저장을 예약한다.
	const next = open({ delayMs: 50 });
	const lines = () => logged.mock.calls.map(String).filter((line) => line.includes('자동 저장'));
	await vi.waitFor(() => expect(lines()).toHaveLength(1), { timeout: 40_000, interval: 50 });
	expect(lines()[0]).toContain(message);
	expect(await next.run('status')).toMatchObject({ dirty: true, blocked: { message, paths: [] } });
	expect(lines()).toHaveLength(1);
	other.stop();
	await vi.waitFor(async () => expect(await repo.git('show', name + ':' + file)).toBe('edited'), { timeout: 20_000, interval: 50 });
	expect(await next.run('status')).not.toHaveProperty('blocked');
});

it('자동 저장 도중 다른 쓰기가 브랜치를 옮기면 그 커밋을 자동 저장으로 세지 않아 옛 커밋의 저장과 반영을 거절한다', async () => {
	const { open, repo, liveFile, trialFile, here } = await fixture();
	const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
	cleanup.push(async () => logged.mockRestore());
	const server = open({ delayMs: 200 });
	await server.take();
	const before = await here();
	// 자동 저장이 거절된 직후의 명령만 본다. 다음 자동 저장이 이력을 새로 시작하기 전에 같은 차례로 넣는다.
	const results: Promise<unknown>[] = [];
	const fromClient = AsyncLocalStorage.snapshot();
	during.save = async () => {
		const outside = (await repo.git('commit-tree', name + '^{tree}', '-p', name, '-m', '다른 쓰기')).trim();
		await repo.git('update-ref', 'refs/heads/' + name, outside);
		fromClient(() => {
			results.push(server.land(before).then(({ status }) => status));
			results.push(server.experiment(request({ ...before, action: 'save' })).then(({ status }) => status));
		});
	};
	await writeFile(trialFile, 'mine\n');
	await vi.waitFor(() => expect(results).toHaveLength(2), { timeout: 20_000 });
	expect(await Promise.all(results)).toEqual([409, 409]);
	expect(await readFile(liveFile, 'utf8')).toBe('before\n');
	expect(await readFile(trialFile, 'utf8')).toBe('mine\n');
});
