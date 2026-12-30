/** 실제 기기 폴더에서 재시작, 쓰다 끊긴 파일, 두 서버가 겹치는 동안의 일정을 확인한다. */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, linkSync, mkdirSync, readFileSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { cleanupScheduleDirectory, createCleanupHistory } from '../../src/slices/content-landing/cleanup-history.server.ts';
import { createCleanupSchedule } from '../../src/slices/content-landing/cleanup-schedule.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';

const day = 86_400_000;

async function fixture() {
	const { dir, cleanup } = await tempDir('hub-cleanup-schedule-');
	onTestFinished(cleanup);
	writeFileSync(join(dir, '.git'), 'gitdir: elsewhere');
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

it('홈이 Git 저장소여도 손상·미래·하드링크·읽기 금지 기록을 첫 대기로 교체한다', async () => {
	const { dir, path, time, open } = await fixture();
	const backup = join(dir, 'backup');
	for (const raw of ['{"completedAt":', '{"completedAt":-1}', JSON.stringify({ completedAt: time.now + 10 * day }), 'link', 'private']) {
		writeFileSync(path, raw.startsWith('{') ? raw : '{"completedAt":0}');
		if (raw === 'link') linkSync(path, backup);
		if (raw === 'private') chmodSync(path, 0);
		const first = open();
		expect(first.delay()).toBe(day);
		expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ startedAt: time.now });
		await first.close();
		time.now += day / 2;
		const next = open();
		expect(next.delay()).toBe(day / 2);
		await next.close();
	}
	expect(readFileSync(backup, 'utf8')).toBe('{"completedAt":0}');
});

it('링크를 따라가지 않고 메모리로 하루를 센다', async () => {
	const { dir, path, time, open } = await fixture();
	const target = join(dir, 'content');
	writeFileSync(target, '{"completedAt":0}');
	symlinkSync(target, path);
	const blocked = open();
	expect(blocked.delay()).toBe(day);
	time.now += day;
	expect(await blocked.tick()).toBe('completed');
	expect(readFileSync(target, 'utf8')).toBe('{"completedAt":0}');
	await blocked.close();
});

it('일정 폴더가 읽기 전용이어도 남아 있는 완료 시각부터 주기를 센다', async () => {
	const { directory, path, time, open } = await fixture();
	const dir = directory();
	writeFileSync(path, JSON.stringify({ completedAt: time.now - day / 2 }));
	chmodSync(dir, 0o500);
	try {
		const first = open();
		expect(first.delay()).toBe(day / 2);
		await first.close();
		time.now += day;
		const next = open();
		expect(next.delay()).toBe(30_000);
		await next.close();
	} finally {
		chmodSync(dir, 0o700);
	}
});

it('기록 중단 뒤 두 일정은 한 번만 정리하고 허브의 임시 파일만 치운다', async () => {
	const { directory, path, time, run, open } = await fixture();
	const dir = directory();
	const completed = JSON.stringify({ completedAt: time.now - 2 * day });
	writeFileSync(path, completed);
	const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
		import fs from 'node:fs';
		import { syncBuiltinESMExports } from 'node:module';
		import { writeCleanupTime } from './src/slices/content-landing/cleanup-schedule-state.server.ts';
		fs.renameSync = () => process.kill(process.pid, 'SIGKILL');
		syncBuiltinESMExports();
		writeCleanupTime(process.argv[1], 'completedAt', Number(process.argv[2]));
	`, dir, String(time.now)], { cwd: HUB });
	expect(child.signal).toBe('SIGKILL');
	expect(readFileSync(path, 'utf8')).toBe(completed);
	const [orphan] = readdirSync(dir).filter((name) => name.endsWith('.tmp'));
	const recent = randomUUID() + '.tmp';
	writeFileSync(join(dir, recent), '기록 중');
	const marker = 'running-' + process.pid + '-' + randomUUID();
	const link = randomUUID() + '.tmp';
	mkdirSync(join(dir, marker));
	symlinkSync(path, join(dir, link));
	writeFileSync(join(dir, 'other.tmp'), '다른 파일');
	const a = open();
	const b = open();
	time.now += a.delay();
	const cutoff = new Date(time.now - 3_600_000);
	const old = new Date(cutoff.getTime() - 1);
	utimesSync(join(dir, orphan), old, old);
	utimesSync(join(dir, recent), cutoff, cutoff);
	expect(await Promise.all([a.tick(), b.tick()])).toEqual(['completed', 'skipped']);
	time.now += b.delay();
	expect(await b.tick()).toBe('skipped');
	expect(b.delay()).toBe(day - 30_000);
	expect(run).toHaveBeenCalledTimes(1);
	expect(readdirSync(dir).sort()).toEqual([marker, link, recent, 'other.tmp', 'schedule.json'].sort());
	await Promise.all([a.close(), b.close()]);
});
