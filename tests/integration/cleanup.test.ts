/** 보관 도중 중단한 합성 저장소를 실제 쓰기 서비스로 다시 연다. 외부 원격은 두지 않는다. */
import { existsSync } from 'node:fs';
import { mkdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { expect, it, onTestFinished, vi } from 'vitest';
import { gitText } from '../../src/platform/git.server.ts';
import { cleanupSettings } from '../../src/platform/settings.server.ts';
import { inWriteQueue, unfinishedWrites } from '../../src/platform/write-queue.server.ts';
import { thumbnailCache } from '../../src/slices/capture/thumbnail-cache.server.ts';
import { dropExperiment, inspectDrop, type DropPorts } from '../../src/slices/content-landing/drop.server.ts';
import {
	commandCheckout, createExperimentOwner, createWriteService, HUB_DROP_PATH, openWriteTransaction,
	prepareWriter, saveExperiment, type CleanupOptions, HUB_COMMAND_VERSION
} from '../../src/slices/content-landing/index.server.ts';
import { cleanupDeviceMedia, mediaTransferPlan } from '../../src/slices/media/index.server.ts';
import { cleanupGenerations } from '../../src/slices/stage-build/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';

const origin = 'http://127.0.0.1:3155';
const name = 'research';
const day = 86_400_000;
const request = (body: object) => new Request(origin + HUB_DROP_PATH, {
	method: 'POST', headers: { origin, 'content-type': 'application/json', 'x-hub-command-version': HUB_COMMAND_VERSION },
	body: JSON.stringify(body)
});

it('운영에서는 보관 기한을 30일로 고정하고 타이머를 넘는 설정은 하루로 되돌린다', () => {
	expect(cleanupSettings({ HUB_TEST_CLEANUP_RETENTION_MS: '1' })).toEqual({ intervalMs: day, retentionMs: 30 * day });
	for (const value of ['0', '-1', '1e3', '1.5', '1\n', '9007199254740992']) {
		expect(cleanupSettings({
			NODE_ENV: 'test', HUB_TEST_CLEANUP_RETENTION_MS: value, HUB_CLEANUP_INTERVAL_MS: value
		})).toEqual({ intervalMs: day, retentionMs: 30 * day });
	}
	expect(cleanupSettings({ NODE_ENV: 'test', HUB_TEST_CLEANUP_RETENTION_MS: '9', HUB_CLEANUP_INTERVAL_MS: '2147483648' }))
		.toEqual({ intervalMs: day, retentionMs: 9 });
});

async function fixture() {
	const { dir, cleanup } = await tempDir('ph-cleanup-service-');
	const close: (() => Promise<void>)[] = [];
	onTestFinished(async () => {
		try {
			await cleanAll([...close.reverse(), cleanup]);
		} finally {
			vi.unstubAllEnvs();
		}
	});
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
	const hubRoot = join(dir, 'hub');
	const contentRoot = join(dir, 'content');
	const cacheDir = join(dir, 'cache');
	const dataDir = join(dir, 'data');
	for (const path of [hubRoot, contentRoot, cacheDir]) await mkdir(path);
	await gitText(hubRoot, ['init', '-b', 'main']);
	for (const path of ['node_modules', 'skills']) await symlink(join(HUB, path), join(hubRoot, path));
	const git = (...args: string[]) => gitText(contentRoot, args);
	await git('init', '-b', 'main');
	await writeFile(join(contentRoot, 'notes'), '처음');
	await git('add', '--all');
	await git('commit', '-m', '기준');
	const roots = { hubRoot, contentRoot };
	const live = await prepareWriter(roots, { readCheckout });
	if ('message' in live) throw new Error(live.message);
	const prepare = async () => true;
	const owner = createExperimentOwner(hubRoot, { readCheckout, prepare, resolving: async () => false });
	const tree = await inWriteQueue(() => owner.take(live, name));
	if ('message' in tree) throw new Error(tree.message);
	await writeFile(join(tree.root, 'notes'), '마지막 편집');
	const events: string[] = [];
	const time = { now: Date.now() };
	const start = (
		{ firstBuild, ...extra }: Partial<CleanupOptions> & { firstBuild?: () => Promise<void> } = {},
		watch?: { pause: () => Promise<void>; delayMs: number }
	) => {
		const writes = createWriteService(roots, {
			readCheckout, firstBuild, validate: async () => true,
			landing: { withCandidate: async () => false, publish: async () => false },
			experiments: {
				prepare, delayMs: watch?.delayMs ?? 120_000, authoring: async (commit) => ({ state: 'checked', commit, errors: [] }),
				builds: {
					pause: async () => { events.push('pause'); await watch?.pause(); },
					resume: async () => { events.push('resume'); },
					forget: async () => { events.push('forget'); },
					errors: async () => []
				}
			},
			cleanup: {
				cacheDir, cachePath: cacheDir, dataDir, cleanupDeviceMedia, plan: mediaTransferPlan,
				sourcePaths: async (path) => [path, hubRoot], cleanupGenerations, now: () => time.now, ...extra
			}
		}, { testResources: false, localOrigin: origin });
		close.push(writes.close);
		return writes;
	};
	const interrupt = async (progress: DropPorts['progress']) => {
		const ports = {
			progress, byName: owner.byName, now: () => time.now, pause: async () => {}, track: async () => {}, forget: async () => {}
		};
		const preview = await inWriteQueue(() => inspectDrop(live, name, ports));
		return inWriteQueue(() => dropExperiment(live, name, preview.token, ports));
	};
	return { dir, live, owner, tree, time, git, events, start, interrupt };
}

it('감시를 멈추는 사이에 편집되면 보관을 취소하고 같은 사본의 감시와 자동 저장부터 재개한다', async () => {
	const { tree, git, start, events } = await fixture();
	const before = await git('rev-parse', name);
	expect((await inWriteQueue(() => saveExperiment(tree, before))).problem).toBeNull();
	const writes = start({}, {
		delayMs: 100,
		pause: () => writeFile(join(tree.root, 'notes'), '멈추는 중에 편집')
	});
	const target = { name, checkout: null };
	const { preview } = await (await writes.drop(request({ ...target, action: 'preview' }))).json();
	const refused = await writes.drop(request({ ...target, action: 'drop', token: preview.token, remote: null }));
	expect(refused.status).toBe(409);
	expect(events).toEqual(['resume', 'pause', 'resume']);
	await expect.poll(() => git('show', name + ':notes'), { timeout: 15_000 }).toBe('멈추는 중에 편집');
	expect(await git('for-each-ref', '--format=%(refname)', 'refs/hub/trash/')).toBe('');
});

it('동기화 보고서가 없더라도 출처 커밋이 반영되기 전에는 충돌 실험을 버리지 못한다', async () => {
	const { owner, live, git, start } = await fixture();
	const current = await git('rev-parse', 'HEAD');
	const incoming = await git('commit-tree', 'HEAD^{tree}', '-p', current, '-m', '원격에서 온 기록');
	const conflict = await inWriteQueue(() => owner.createConflict(live, incoming));
	const body = { action: 'preview', name: conflict.name, checkout: null };
	const first = start();
	expect(await (await first.drop(request(body))).json()).toMatchObject({ state: 'rejected', code: 'conflict' });
	expect((await first.experiment(request({ action: 'try', name: conflict.name }))).status).toBe(200);
	await first.close();
	const next = start();
	expect((await next.drop(request(body))).status).toBe(409);
	await git('update-ref', 'refs/heads/main', incoming, current);
	expect(await (await next.drop(request(body))).json()).toMatchObject({ state: 'preview', preview: { owner: 'files' } });
});

it('깨끗한 사본에 수집 기록만 남아도 재시작 뒤 보관과 정리, 감시를 막는다', async () => {
	const { tree, git, start, events } = await fixture();
	const head = await git('rev-parse', name);
	expect((await inWriteQueue(() => saveExperiment(tree, head))).problem).toBeNull();
	const journal = join(tree.gitDir, 'hub-collect.json');
	await writeFile(journal, '미완');
	const writes = start();
	const result = await writes.drop(request({ action: 'preview', name, checkout: null }));
	expect(await result.json()).toMatchObject({ state: 'rejected', code: 'media' });
	expect(await writes.cleanupOnce()).toBe('skipped');
	expect(events).toContain('pause');
	expect(events).not.toContain('resume');
	expect(await readFile(journal, 'utf8')).toBe('미완');
});

it('따라잡기 중인 실험은 재기동 뒤에도 감시를 멈추고 버리기와 정리를 막는다', async () => {
	const { tree, live, git, start, events } = await fixture();
	const tx = await openWriteTransaction(live);
	const expected = await git('rev-parse', 'HEAD');
	expect((await inWriteQueue(() => tx.save({
		expected, changes: [{ path: 'notes', bytes: Buffer.from('라이브 내용') }], message: '라이브에서 바꿈'
	}))).problem).toBeNull();
	const here = await commandCheckout(tree.root, process.env);
	if (!here) throw new Error('연결한 사본을 확인하지 못했습니다.');
	const first = start();
	const catchup = await first.experiment(request({ action: 'catchup', branch: name, checkout: here.checkout }));
	expect(await catchup.json()).toMatchObject({ active: true });
	await first.close();
	events.length = 0;
	const next = start();
	const result = await next.drop(request({ action: 'preview', name, checkout: null }));
	expect(await result.json()).toMatchObject({ state: 'rejected', code: 'conflict' });
	expect(await next.cleanupOnce()).toBe('skipped');
	expect(events).toContain('pause');
	expect(events).not.toContain('resume');
});

it('라이브 복구가 끝나기 전에는 이동 뒤 보관과 최초 게시를 보류하고 정상 재시작에서만 이어간다', async () => {
	const { live, interrupt, events, git, start, time } = await fixture();
	const journal = join(live.gitDir, 'hub-write.json');
	let ref = '';
	await expect(interrupt(async (at, moved, archive) => {
		if (at !== 'moved') return;
		ref = archive;
		await writeFile(join(moved, 'notes'), '이동 뒤 변경');
		throw new Error('중단');
	})).rejects.toThrow('중단');
	await writeFile(journal, '{}');
	const stopped = start();
	const publication = () => { events.push('publish'); return { close: async () => {} }; };
	const hidden = stopped.startPublication(publication);
	expect(await stopped.ready).toEqual({ startBlocked: true });
	expect(await hidden.read(async () => true, () => false)).toBe(false);
	expect(await stopped.cleanupOnce()).toBe('skipped');
	expect(events).toEqual([]);
	expect(await git('for-each-ref', '--format=%(refname)', ref)).toBe('');
	await stopped.close();
	await unlink(journal);
	const resumed = start({ firstBuild: async () => { time.now++; } });
	const opened = resumed.startPublication(publication);
	expect(await opened.read(async () => true)).toBe(true);
	expect(events).toEqual(['forget', 'resume', 'publish']);
	expect(await git('show', ref + ':notes')).toBe('이동 뒤 변경');
	expect(await git('branch', '--list', name)).toBe('');
	const status = async () => (await (await resumed.sync(new Request(origin + '/api/hub/sync'))).json()).cleanup.entries;
	const boundary = time.now + 30 * day;
	time.now = boundary;
	expect(await resumed.cleanupOnce()).toBe('completed');
	expect(time.now).toBe(boundary + 1);
	expect(await status()).toEqual([]);
	expect(await git('show', ref + ':notes')).toBe('이동 뒤 변경');
	expect(await resumed.cleanupOnce()).toBe('completed');
	expect(await status()).toEqual([{ category: 'trash-ref', name: ref, deletedAt: new Date(time.now).toISOString() }]);
	expect(await git('for-each-ref', '--format=%(refname)', ref)).toBe('');
	await opened.close();
});

it('첫 빌드 대기 뒤 각 삭제를 확인한 시각을 남기고 이력 재시도와 재시작에서도 한 번만 보인다', async () => {
	const { dir, interrupt, git, start, time } = await fixture();
	const { ref } = await interrupt(undefined);
	const key = 'c'.repeat(64);
	const file = 'thumbnails/' + key + '.png';
	const cache = join(dir, 'cache');
	await thumbnailCache(cache).publish(key, PNG.sync.write(new PNG({ width: 4, height: 3 })), async () => true);
	time.now += 31 * day;
	const data = join(dir, 'data', 'cleanup-history-v1');
	let block = true;
	const writes = start({
		firstBuild: async () => { time.now += 5000; },
		cleanupDeviceMedia: async (...args) => {
			const removed = await cleanupDeviceMedia(...args);
			time.now += 1000;
			if (block) await writeFile(data, '이력 저장 중단');
			return removed;
		},
		cleanupGenerations: async (input) => {
			const result = await cleanupGenerations(input);
			time.now += 2100;
			return result;
		}
	});
	const entries = async (server = writes) => (await (await server.sync(new Request(origin + '/api/hub/sync'))).json()).cleanup.entries;
	expect(await writes.cleanupOnce()).toBe('history-failed');
	expect(await git('for-each-ref', '--format=%(refname)', ref)).toBe('');
	const archive = { category: 'trash-ref', name: ref, deletedAt: new Date(time.now).toISOString() };
	expect(await entries()).toEqual([archive]);
	time.now += day;
	expect(await writes.cleanupOnce()).toBe('history-failed');
	expect(existsSync(join(cache, file))).toBe(true);
	block = false;
	await unlink(data);
	expect(await writes.cleanupOnce()).toBe('completed');
	expect(existsSync(join(cache, file))).toBe(false);
	const expected = [{ category: 'cache', name: file, deletedAt: new Date(time.now).toISOString() }, archive];
	expect(await entries()).toEqual(expected);
	await writes.close();
	const reopened = start();
	expect(await reopened.cleanupOnce()).toBe('completed');
	expect(await entries(reopened)).toEqual(expected);
});

it('반복 편집으로 보류된 실험은 재시작 뒤에도 인수·반영·정리와 복원을 막는다', async () => {
	const { interrupt, git, start, time } = await fixture();
	let ref = '';
	let path = '';
	let count = 0;
	await expect(interrupt(async (at, moved, archive) => {
		if (at !== 'published') return;
		ref = archive;
		path = join(moved, 'notes');
		await writeFile(path, String(++count));
	})).rejects.toThrow(/세 번/);
	time.now += 31 * day;
	const writes = start();
	const commit = await git('rev-parse', ref);
	expect((await writes.experiment(request({ action: 'try', name }))).status).toBe(409);
	expect(await (await writes.land(request({ branch: name }))).json()).toMatchObject({ state: 'rejected', code: 'experiment' });
	expect((await writes.drop(request({ action: 'restore', ref, commit }))).status).toBe(409);
	expect((await writes.drop(request({ action: 'preview', name, checkout: null }))).status).toBe(409);
	expect(await writes.cleanupOnce()).toBe('skipped');
	expect(await readFile(path, 'utf8')).toBe('3');
	expect(await git('show', ref + ':notes')).toBe('2');
});

it('정리를 미루면 까닭과 경로를 상태에 싣고, 달라졌을 때만 로그에 남긴다', async () => {
	const { tree, live, dir, git, start } = await fixture();
	const head = await git('rev-parse', name);
	expect((await inWriteQueue(() => saveExperiment(tree, head))).problem).toBeNull();
	const here = await commandCheckout(tree.root, process.env);
	if (!here) throw new Error('연결한 사본을 확인하지 못했습니다.');
	const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
	onTestFinished(() => warned.mockRestore());
	const writes = start();
	/** 두 회차를 돌려도 같은 까닭은 한 번만 남는다. */
	const held = async () => {
		warned.mockClear();
		await writes.cleanupOnce();
		await writes.cleanupOnce();
		const status = await (await writes.experiment(request({ action: 'status', branch: name, checkout: here.checkout }))).json();
		expect(status).toMatchObject({ state: 'ready' });
		expect(warned.mock.calls.map((call) => call.join(' '))).toEqual(
			status.cleanupHeld.length ? ['자동 정리를 미뤘습니다. ' + status.cleanupHeld.join(' ')] : []
		);
		return status.cleanupHeld;
	};
	expect(await held()).toEqual([]);

	const tmp = join(live.commonDir, 'hub/media/tmp');
	await mkdir(tmp, { recursive: true });
	const receiving = join(tmp, '4321-0123456789abcdef');
	await writeFile(receiving, '받는 중');
	expect(await held()).toEqual([expect.stringMatching('하루 동안 바뀌지 않으면.*' + receiving)]);
	await unlink(receiving);
	await writeFile(join(tmp, 'mine.png'), '모르는 파일');
	expect(await held()).toEqual([expect.stringContaining(join(tmp, 'mine.png'))]);
	await unlink(join(tmp, 'mine.png'));

	const [first, second] = [join(dir, 'first'), join(dir, 'second')];
	for (const path of [first, second]) await git('worktree', 'add', '--detach', path);
	expect(await held()).toEqual([expect.stringContaining(first), expect.stringContaining(second)]);
	await gitText(first, ['switch', '-c', 'first']);
	await gitText(second, ['switch', '-c', 'second']);
	expect(await held()).toEqual([]);
	await writeFile(join(first, 'notes'), '커밋하지 않은 편집');
	await writeFile(join(live.commonDir, 'info/exclude'), 'draft.json\n');
	await mkdir(join(second, 'decks/one'), { recursive: true });
	await writeFile(join(second, 'decks/one/draft.json'), '{}');
	expect(await held()).toEqual([
		expect.stringContaining(join(first, 'notes')), expect.stringContaining(join(second, 'decks/one/draft.json'))
	]);
	await gitText(first, ['checkout', '--', 'notes']);
	await unlink(join(second, 'decks/one/draft.json'));
	// Finder가 폴더를 열 때 남긴 파일은 커밋할 내용이 아니다. 이미 추적하던 것이 바뀐 때만 알린다.
	const finder = join(second, 'decks/one/.DS_Store');
	for (const path of [join(first, '.DS_Store'), finder]) await writeFile(path, 'Finder');
	await writeFile(join(live.commonDir, 'info/exclude'), 'draft.json\n.DS_Store\n');
	expect(await held()).toEqual([]);
	await writeFile(join(live.commonDir, 'info/exclude'), 'draft.json\n');
	expect(await held()).toEqual([]);
	await gitText(second, ['add', finder]);
	expect(await held()).toEqual([expect.stringContaining(finder)]);
	await gitText(second, ['commit', '-m', 'Finder']);
	expect(await held()).toEqual([]);
	await writeFile(finder, '바뀐 Finder');
	expect(await held()).toEqual([expect.stringContaining(finder)]);
	await gitText(second, ['checkout', '--', '.']);
	expect(await held()).toEqual([]);

	await writeFile(join(live.root, 'notes'), '라이브의 외부 편집');
	expect(await held()).toEqual([expect.stringContaining(live.root)]);
});

it('기기 매체와 겹치는 원격 링크, 실험을 가리키는 캐시, 확인할 수 없는 보호 경로에서 삭제를 시작하지 않는다', async () => {
	const { live, dir, start, tree } = await fixture();
	const folder = join(live.commonDir, 'hub/media');
	const alias = join(dir, 'store');
	await mkdir(folder, { recursive: true });
	await symlink(folder, alias);
	const remove = vi.fn(cleanupDeviceMedia);
	for (const options of [{ mediaFolder: alias }, { cacheDir: tree.root, cachePath: tree.root }]) {
		const service = start({ ...options, cleanupDeviceMedia: remove });
		expect(await service.cleanupOnce()).toBe('skipped');
		expect((await service.drop(request({ action: 'preview', name, checkout: null }))).status).toBe(409);
		await service.close();
	}
	const service = start({ cleanupDeviceMedia: remove, sourcePaths: async () => { throw new Error('조회 실패'); } });
	expect(await service.cleanupOnce()).toBe('failed');
	expect(remove).not.toHaveBeenCalled();
	expect(existsSync(tree.root)).toBe(true);
});

it('첫 회차 전과 빈 회차 뒤에 하루에 여러 번 다시 켜도 남은 시간만 기다린다', async () => {
	const { interrupt, time, start } = await fixture();
	await interrupt(undefined);
	const hour = day / 24;
	let delay = 0;
	const clock = (ms: number) => { delay = ms; return () => {}; };
	const first = start({ clock });
	await first.ready;
	expect(delay).toBe(day);
	await first.close();
	time.now += 5 * hour;
	const next = start({ clock, cleanupGenerations: async () => {
		time.now += 1000;
		return { entries: [], skipped: false };
	} });
	await next.ready;
	expect(delay).toBe(19 * hour);
	expect(await next.cleanupOnce()).toBe('completed');
	await next.close();
	for (const left of [18, 12, 6]) {
		time.now += 6 * hour;
		const reopened = start({ clock });
		await reopened.ready;
		expect(delay).toBe(left * hour);
		await reopened.close();
	}
});

it('며칠 뒤 켜면 첫 빌드는 큐 밖에서 기다리고, 쓰는 중이면 줄을 서지 않고 다음에 한 번만 정리한다', async () => {
	const { interrupt, time, start, git } = await fixture();
	const { ref } = await interrupt(undefined);
	const first = start();
	expect(await first.cleanupOnce()).toBe('completed');
	await first.close();
	time.now += 32 * day;
	const building = Promise.withResolvers<void>();
	const built = Promise.withResolvers<void>();
	const saved = Promise.withResolvers<void>();
	const timers: { ms: number; tick: () => void }[] = [];
	const reopened = start({
		firstBuild: () => { building.resolve(); return built.promise; },
		clock: (ms, tick) => { timers.push({ ms, tick }); return () => {}; }
	});
	await reopened.ready;
	const wake = () => {
		const timer = timers.shift()!;
		expect(timer.ms).toBeGreaterThan(0);
		expect(timer.ms).toBeLessThan(day);
		time.now += timer.ms;
		timer.tick();
	};
	try {
		wake();
		await building.promise;
		expect(unfinishedWrites()).toBe(0);
		const save = inWriteQueue(() => saved.promise);
		built.resolve();
		expect(await reopened.cleanupOnce()).toBe('skipped');
		expect(unfinishedWrites()).toBe(1);
		expect(await git('for-each-ref', '--format=%(refname)', ref)).toBe(ref);
		saved.resolve();
		await save;
		wake();
		expect(await reopened.cleanupOnce()).toBe('completed');
		expect(await git('for-each-ref', '--format=%(refname)', ref)).toBe('');
		expect(timers.map(({ ms }) => ms)).toEqual([day]);
	} finally {
		built.resolve();
		saved.resolve();
	}
});

it('실패와 매체 보류 뒤에 다시 켜도 마지막 완료 시각을 유지한다', async () => {
	const { interrupt, time, start } = await fixture();
	await interrupt(undefined);
	const first = start();
	expect(await first.cleanupOnce()).toBe('completed');
	await first.close();
	time.now += 3 * day;
	let delay = 0;
	let wake = () => {};
	const clock = (ms: number, tick: () => void) => { delay = ms; wake = tick; return () => {}; };
	const cases: [Partial<CleanupOptions>, string, number][] = [
		[{ cleanupGenerations: async () => { throw new Error('중단'); } }, 'failed', 900_000],
		[{ cleanupDeviceMedia: async (_, __, ___, held) => { held?.(); return []; } }, 'skipped', 900_000],
		[{}, 'completed', day]
	];
	for (const [options, outcome, next] of cases) {
		const writes = start({ clock, random: () => 0, ...options });
		await writes.ready;
		expect(delay).toBe(30_000);
		time.now += delay;
		wake();
		expect(await writes.cleanupOnce()).toBe(outcome);
		expect(delay).toBe(next);
		await writes.close();
	}
});

it('일정 폴더를 쓸 수 없어도 하루 간격을 지키고 원인을 한 번만 알린 뒤 복구한다', async () => {
	const { dir, tree, git, start, time } = await fixture();
	const head = await git('rev-parse', name);
	expect((await inWriteQueue(() => saveExperiment(tree, head))).problem).toBeNull();
	const here = await commandCheckout(tree.root, process.env);
	if (!here) throw new Error('연결한 사본을 확인하지 못했습니다.');
	const slot = join(dir, 'data', 'cleanup-schedule-v1');
	await mkdir(join(dir, 'data'));
	await writeFile(slot, '일정 폴더를 만들 수 없음');
	const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
	onTestFinished(() => warned.mockRestore());
	let delay = 0;
	let wake = () => {};
	const writes = start({ clock: (ms, tick) => { delay = ms; wake = tick; return () => {}; } });
	const status = async () => (await (await writes.experiment(request({ action: 'status', branch: name, checkout: here.checkout }))).json()).cleanupHeld;
	await writes.ready;
	expect(await status()).toEqual([expect.stringContaining('정리 일정')]);
	for (let i = 0; i < 3; i++) {
		if (i === 2) await unlink(slot);
		expect(delay).toBe(day);
		time.now += delay;
		wake();
		expect(await writes.cleanupOnce()).toBe('completed');
	}
	expect(await status()).toEqual([]);
	expect(warned).toHaveBeenCalledTimes(1);
});

it('다른 서버가 먼저 마쳤으면 다시 정리하지 않고 이전 보류 사유를 지운다', async () => {
	const { dir, tree, git, start, time } = await fixture();
	const head = await git('rev-parse', name);
	await inWriteQueue(() => saveExperiment(tree, head));
	const here = await commandCheckout(tree.root, process.env);
	if (!here) throw new Error('연결한 사본을 확인하지 못했습니다.');
	let delay = 0;
	let wake = () => {};
	const writes = start({
		clock: (ms, tick) => { delay = ms; wake = tick; return () => {}; },
		random: () => 0,
		cleanupDeviceMedia: async (_, __, ___, held) => { held?.(); return []; }
	});
	const status = async () => (await (await writes.experiment(request({ action: 'status', branch: name, checkout: here.checkout }))).json()).cleanupHeld;
	await writes.ready;
	expect(await writes.cleanupOnce()).toBe('skipped');
	expect(await status()).toHaveLength(1);
	await writeFile(join(dir, 'data/cleanup-schedule-v1/schedule.json'), JSON.stringify({ completedAt: time.now }));
	time.now += delay;
	wake();
	expect(await writes.cleanupOnce()).toBe('skipped');
	expect(delay).toBe(day - 900_000);
	expect(await status()).toEqual([]);
});
