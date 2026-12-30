/** 실제 기기 폴더에서 재시작, 쓰다 끊긴 파일, 두 서버가 겹치는 동안의 일정을 확인한다. */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { cleanupScheduleDirectory, createCleanupHistory } from '../../src/slices/content-landing/cleanup-history.server.ts';
import { createCleanupSchedule } from '../../src/slices/content-landing/cleanup-schedule.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';

const day = 86_400_000;

async function fixture() {
	const { dir, cleanup } = await tempDir('hub-cleanup-schedule-');
	onTestFinished(cleanup);
	const options = { dataDir: join(dir, 'data'), protectedPaths: [join(dir, 'content')] };
	const directory = () => cleanupScheduleDirectory(options);
	const path = join(directory(), 'schedule.json');
	const time = { now: 100 * day };
	const run = vi.fn(async () => []);
	function open() {
		let delay = 0;
		let wake = () => {};
		const schedule = createCleanupSchedule({
			enabled: true, directory, history: createCleanupHistory(options), run, now: () => time.now,
			clock: (ms, tick) => { delay = ms; wake = tick; return () => {}; }
		});
		return { ...schedule, delay: () => delay, tick: () => { wake(); return schedule.runOnce(); } };
	}
	return { dir, path, directory, time, run, open };
}

it('깨진 기록과 시계가 뒤로 간 기록은 첫 대기 시각만 남긴다. 읽을 수 없는 링크는 따르지 않는다', async () => {
	const { dir, path, time, run, open } = await fixture();
	for (const raw of ['{"completedAt":', '{"completedAt":-1}', JSON.stringify({ completedAt: time.now + 10 * day })]) {
		writeFileSync(path, raw);
		const first = open();
		expect(first.delay()).toBe(day);
		expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ startedAt: time.now });
		await first.close();
		time.now += day / 2;
		const next = open();
		expect(next.delay()).toBe(day / 2);
		await next.close();
	}
	unlinkSync(path);
	const target = join(dir, 'content');
	writeFileSync(target, '{"completedAt":0}');
	symlinkSync(target, path);
	const blocked = open();
	expect(blocked.delay()).toBeGreaterThan(0);
	time.now += blocked.delay();
	expect(await blocked.tick()).toBe('history-failed');
	expect(readFileSync(target, 'utf8')).toBe('{"completedAt":0}');
	expect(run).not.toHaveBeenCalled();
	await blocked.close();
});

it('다른 서버가 정리 중이면 미루고, 기록 도중 강제 종료되면 이전 완료 시각부터 다시 센다', async () => {
	const { directory, path, time, run, open } = await fixture();
	const first = open();
	expect(await first.runOnce()).toBe('completed');
	await first.close();
	const completed = readFileSync(path, 'utf8');
	expect(JSON.parse(completed)).toEqual({ completedAt: time.now });
	time.now += 2 * day;
	const child = spawn(process.execPath, ['--input-type=module', '-e', `
		import fs from 'node:fs';
		import { syncBuiltinESMExports } from 'node:module';
		import { join } from 'node:path';
		import { claimCleanup } from './src/slices/content-landing/cleanup-schedule-state.server.ts';
		const dir = process.argv[1];
		const claim = claimCleanup(() => dir);
		if (!claim) process.exit(1);
		fs.renameSync = (temp, path) => {
			if (path !== join(dir, 'schedule.json') || JSON.parse(fs.readFileSync(temp)).completedAt !== Number(process.argv[2])) process.exit(2);
			fs.writeSync(1, 'ready');
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
			process.exit(3);
		};
		syncBuiltinESMExports();
		claim.complete(Number(process.argv[2]));
	`, directory(), String(time.now)], { cwd: HUB, stdio: ['pipe', 'pipe', 'inherit'] });
	const exited = once(child, 'exit');
	try {
		expect(await Promise.race([once(child.stdout, 'data').then(([data]) => String(data).trim()), exited])).toBe('ready');
		const next = open();
		time.now += next.delay();
		expect(await next.tick()).toBe('skipped');
		expect(run).toHaveBeenCalledTimes(1);
		await next.close();
	} finally {
		child.kill('SIGKILL');
		await exited;
	}
	expect(readFileSync(path, 'utf8')).toBe(completed);
	const a = open();
	const b = open();
	expect(a.delay()).toBeLessThan(day);
	time.now += a.delay();
	expect(await a.tick()).toBe('completed');
	expect(await b.tick()).toBe('skipped');
	expect(b.delay()).toBe(day);
	expect(run).toHaveBeenCalledTimes(2);
	await Promise.all([a.close(), b.close()]);
});

it('보호 경로 밖의 다른 Git 작업 사본도 부모에서 확인하고 일정 폴더를 만들지 않는다', async () => {
	const { dir } = await fixture();
	writeFileSync(join(dir, '.git'), 'gitdir: elsewhere');
	const dataDir = join(dir, 'elsewhere', 'data');
	expect(() => cleanupScheduleDirectory({ dataDir, protectedPaths: [] })).toThrow();
	expect(existsSync(dataDir)).toBe(false);
});
