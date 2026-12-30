/** 임시 저장소의 디스크 번호만 바꾼다. 옛 판의 진단과 회차 형식은 새 구현을 부르지 않고 만든다. */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { oldProof } from '../helpers/old-hook.ts';
import { openSyncHistory } from '../../src/slices/content-landing/sync-history.server.ts';
import { hookProof, writerHookPath } from '../../src/slices/content-landing/writer-route.server.ts';
import { origin, post, syncService } from '../helpers/sync-service.ts';

const stat = (path: string) => lstatSync(path, { bigint: true });
const disk = stat('/').dev;
const previous = disk + 1n;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const history = (root: string) => join(root, '.git', 'hub-sync-' + hash('origin') + '.json');
const checkout = (root: string) => ({ root, gitDir: join(root, '.git'), commonDir: join(root, '.git'), branch: 'main' });
const identity = (root: string, dev: bigint) => [root, join(root, '.git'), join(root, '.git')].map((path) => dev + ':' + stat(path).ino).join('/');
const success = (head: string) => ({
	state: 'synced', stage: 'done', problem: null, retry: 'none', head, remote: head, experiment: null
} as const);
const at = '2026-12-01T00:00:00.000Z';
const record = (root: string, head: string, dev: bigint) => JSON.stringify({
	version: 1, identity: identity(root, dev), report: success(head), lastSyncedAt: at
});

it.runIf(process.platform === 'darwin')('재시동 전 진단은 그때 기록한 번호로 원문까지 다시 대조하고 같은 원문의 훅 교체도 거절한다', async () => {
	const { first, dir, base } = await syncService();
	const entry = join(dir, 'pre-commit');
	await writeFile(entry, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
	const route = { entry, origin: 'file:global', version: 'git' };
	const { commonDir } = checkout(first);
	await writeFile(history(first), record(first, base, previous));
	const legacy = oldProof(route, previous);
	const current = hookProof(route, [entry]);
	expect(current === oldProof(route, disk)).toBe(false);
	// 새 판의 실제 진단을 다른 부팅의 프로세스에서 확인한다. 훅 원문과 진단값은 출력하지 않는다.
	const path = new URL('../../src/slices/content-landing/writer-route.server.ts', import.meta.url);
	const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
		import fs from 'node:fs';
		import { syncBuiltinESMExports } from 'node:module';
		for (const name of ['statSync', 'lstatSync', 'fstatSync']) {
			const original = fs[name];
			fs[name] = (...args) => {
				const found = original(...args);
				if (typeof found?.dev === 'bigint') found.dev += 1n;
				if (args[0] === '/' || (found?.isDirectory() && found.uid === 0n)) found.birthtimeNs += 1n;
				return found;
			};
		}
		syncBuiltinESMExports();
		const { writerHookPath } = await import(${JSON.stringify(path.href)});
		const route = ${JSON.stringify(route)};
		if (writerHookPath(route, ${JSON.stringify(commonDir)}) !== route.entry) process.exit(1);
	`], { timeout: 15_000, env: { ...process.env, HUB_WRITER_HOOK_PROOF: current }, stdio: 'ignore' });
	expect(child.status).toBe(0);
	for (const proof of [legacy, current]) {
		vi.stubEnv('HUB_WRITER_HOOK_PROOF', proof);
		expect(writerHookPath(route, commonDir)).toBe(entry);
		expect(writerHookPath({ ...route, version: 'other' }, commonDir)).toHaveProperty('message');
	}
	await rename(entry, entry + '.old');
	await writeFile(entry, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
	for (const proof of [legacy, current]) {
		vi.stubEnv('HUB_WRITER_HOOK_PROOF', proof);
		expect(writerHookPath(route, commonDir)).toHaveProperty('message');
	}
});

it.runIf(process.platform === 'darwin')('옛 회차의 기기 번호만 달라지면 다시 받고 옛 판도 읽는 형식으로 현재 번호를 남긴다', async () => {
	const { first, second, base, open, advance, head } = await syncService();
	const old = open();
	await old.ready;
	await old.close();
	await writeFile(history(first), record(first, base, previous));
	const resumed = await openSyncHistory(checkout(first), 'origin');
	expect(resumed.initial).toEqual({ lastSyncedAt: at, report: success(base) });
	expect(readFileSync(history(first), 'utf8')).toBe(record(first, base, disk));
	const tip = await advance('다른 허브의 변경');
	const service = open();
	expect(await service.run()).toMatchObject({ state: 'synced' });
	expect(await head()).toBe(tip);
	await service.close();
	const raw = readFileSync(history(first), 'utf8');
	const { lastSyncedAt, report } = JSON.parse(raw);
	expect(report).toEqual(success(tip));
	// 옛 판은 report를 unknown으로 읽고 나머지 네 필드를 순서대로 다시 직렬화했다.
	expect(raw).toBe(JSON.stringify({ version: 1, identity: identity(first, disk), report, lastSyncedAt }));
	const anchor = join(first, '.git/hub-location.json');
	const saved = JSON.parse(readFileSync(anchor, 'utf8'));
	expect(saved.device).toBe(String(previous));
	const verified = await openSyncHistory(checkout(first), 'origin');
	await unlink(anchor);
	expect(verified.current()).toBe(false);
	saved.folders[0][1] = 'volume-other';
	await writeFile(anchor, JSON.stringify(saved));
	await expect(openSyncHistory(checkout(first), 'origin')).rejects.toThrow();
	await copyFile(history(first), history(second));
	await expect(openSyncHistory(checkout(second), 'origin')).rejects.toThrow();
});

it('서로 다른 번호가 섞이거나 폴더가 바뀌면 기록을 살려 쓰지 않는다', async () => {
	const { first, second, base, open, dir } = await syncService();
	const service = open();
	await service.ready;
	await service.close();
	const bad = record(first, base, previous).replace(String(previous) + ':', String(disk) + ':');
	await writeFile(history(first), bad);
	await expect(openSyncHistory(checkout(first), 'origin')).rejects.toThrow();
	await writeFile(history(first), record(second, base, previous));
	await expect(openSyncHistory(checkout(first), 'origin')).rejects.toThrow();
	await writeFile(history(first), record(first, base, disk));
	await rename(first, join(dir, 'old'));
	await mkdir(first);
	await rename(join(dir, 'old/.git'), join(first, '.git'));
	await expect(openSyncHistory(checkout(first), 'origin')).rejects.toThrow();
});

it.runIf(process.platform === 'darwin')('옛 실험 등록의 디스크 번호만 달라져도 같은 작업 사본을 다시 열고 등록 원문은 보존한다', async () => {
	const { first, open } = await syncService();
	const before = open();
	const take = () => post({ action: 'try', name: 'draft' });
	expect((await before.experiment(take())).status).toBe(200);
	await before.close();
	const path = join(first, '.git/presentation-hub-experiments/draft');
	const raw = readFileSync(path, 'utf8').replaceAll(String(disk) + ':', String(previous) + ':');
	await writeFile(path, raw);
	const after = open();
	expect((await after.experiment(take())).status).toBe(200);
	expect(readFileSync(path, 'utf8')).toBe(raw);
});

it.runIf(process.platform === 'darwin')('위치 기록이 없는 옛 회차는 쓰기 표시의 경로와 브랜치도 확인한다', async () => {
	const { first, open, base } = await syncService();
	const server = open();
	await server.ready;
	await server.close();
	const marker = join(first, '.git/presentation-hub-writer');
	const original = readFileSync(marker, 'utf8');
	await writeFile(history(first), record(first, base, previous));
	for (const wrong of [original.replace(first, first + '-other'), original.replace('refs/heads/main', 'refs/heads/other')]) {
		await writeFile(marker, wrong);
		await expect(openSyncHistory(checkout(first), 'origin')).rejects.toThrow();
	}
	await unlink(marker);
	await expect(openSyncHistory(checkout(first), 'origin')).rejects.toThrow();
	await writeFile(marker, original);
	expect((await openSyncHistory(checkout(first), 'origin')).initial.report).toEqual(success(base));
});

it.runIf(process.platform === 'darwin').each([null, 'origin'])('복원한 폴더에서 새 저장은 새 위치에 쓰되 옛 회차는 인수하지 않는다 (%s)', async (remote) => {
	const { first, dir, open, a } = await syncService();
	const file = 'write-tests/a.json';
	await mkdir(join(first, 'write-tests'));
	await writeFile(join(first, file), '{"title":"0"}');
	await a('add', '-A');
	await a('commit', '-qm', '저장 준비');
	const put = async (server: ReturnType<typeof open>, title: string) => {
		const url = origin + '/api/hub/write-tests/a';
		const get = await server.testResource(new Request(url), 'a');
		const response = await server.testResource(new Request(url, {
			method: 'PUT', headers: { origin, 'content-type': 'application/json', 'if-match': get.headers.get('etag')! },
			body: JSON.stringify({ title })
		}), 'a');
		expect(response.status).toBe(204);
		expect(await a('show', 'HEAD:' + file)).toBe(readFileSync(join(first, file), 'utf8'));
		expect(JSON.parse(readFileSync(join(first, file), 'utf8'))).toEqual({ title });
	};
	const one = open({ remote });
	await one.ready;
	await put(one, '1');
	if (remote) expect((await one.run()).state).toBe('synced');
	await one.close();
	const path = join(first, '.git/hub-location.json');
	const before = readFileSync(path, 'utf8');
	execFileSync('cp', ['-Rp', first, join(dir, 'restored')]);
	await rename(first, join(dir, 'original'));
	await rename(join(dir, 'restored'), first);
	const two = open({ remote });
	await two.ready;
	await put(two, '2');
	expect(readFileSync(path, 'utf8')).not.toBe(before);
	if (remote) expect(await two.run()).toMatchObject({ problem: 'journal' });
	await two.close();
	const three = open({ remote });
	expect(await three.ready).toEqual({});
	await put(three, '3');
	if (remote) expect(await three.run()).toMatchObject({ problem: 'journal' });
}, 60_000);

it.runIf(process.platform === 'darwin').each(['외장 볼륨', '폴더 이동', '생성 시각과 실험', '빈 위치 파일'])(
	'%s에서도 끝난 작업의 위치만 다시 적고 파일과 브랜치를 함께 저장한다', async (how) => {
		const { first, open, dir, a } = await syncService();
		const file = 'write-tests/a.json';
		await mkdir(join(first, 'write-tests'));
		await writeFile(join(first, file), '{"title":"0"}');
		await a('add', '-A');
		await a('commit', '-qm', '저장 준비');
		const remote = how === '외장 볼륨' ? null : 'origin';
		const url = origin + '/api/hub/write-tests/a';
		const put = async (server: ReturnType<typeof open>, title: string) => {
			const get = await server.testResource(new Request(url), 'a');
			const reply = await server.testResource(new Request(url, {
				method: 'PUT', headers: { origin, 'content-type': 'application/json', 'if-match': get.headers.get('etag')! },
				body: JSON.stringify({ title })
			}), 'a');
			expect(reply.status).toBe(204);
		};
		const one = open({ remote });
		await one.ready;
		await put(one, '1');
		if (remote) expect((await one.run()).state).toBe('synced');
		if (how === '생성 시각과 실험') expect((await one.experiment(post({ action: 'try', name: 'draft' }))).status).toBe(200);
		await one.close();
		let root = first;
		if (how === '외장 볼륨') {
			const provider = await import('../../src/platform/volume.server.ts');
			const mounted = vi.spyOn(provider, 'startupVolume').mockReturnValue(false);
			const volume = vi.spyOn(provider, 'volume').mockImplementation(String);
			onTestFinished(() => { mounted.mockRestore(); volume.mockRestore(); });
		} else if (how === '폴더 이동') {
			root = join(dir, 'moved');
			await rename(first, root);
			await unlink(join(root, '.git/presentation-hub-writer'));
		} else if (how === '생성 시각과 실험') {
			const before = stat(first).birthtimeNs;
			execFileSync('touch', ['-t', '202001010000', first]);
			expect(stat(first).birthtimeNs).not.toBe(before);
		} else await writeFile(join(first, '.git/hub-location.json'), '');
		for (const title of ['2', '3']) {
			const next = open({ remote }, undefined, root);
			await next.ready;
			await put(next, title);
			const contents = readFileSync(join(root, file), 'utf8');
			expect(JSON.parse(contents)).toEqual({ title });
			expect(execFileSync('git', ['-C', root, 'show', 'HEAD:' + file], { encoding: 'utf8' })).toBe(contents);
			expect(existsSync(join(root, '.git/hub-write.json'))).toBe(false);
			if (remote) expect((await next.run()).state).toBe('synced');
			await next.close();
		}
	}, 60_000
);

it.runIf(process.platform === 'darwin')('다른 위치에서 중단된 회차가 남아 있으면 복구 안내를 보이고 기록과 브랜치를 보존한다', async () => {
	const { first, open, advance, head, policy } = await syncService();
	await advance('원격 변경');
	policy.valid = false;
	const one = open();
	expect((await one.run()).problem).toBe('validation');
	await one.close();
	const anchor = join(first, '.git/hub-location.json');
	const old = readFileSync(anchor, 'utf8');
	const before = await head();
	execFileSync('touch', ['-t', '202001010000', first]);
	const next = open();
	await next.ready;
	const review = await next.review(new Request(origin + '/api/hub/changes'));
	expect(await review.json()).toMatchObject({ state: 'blocked', message: expect.stringContaining('옮기기 전의 작업') });
	expect(readFileSync(anchor, 'utf8')).toBe(old);
	expect(await head()).toBe(before);
});
