/** 기기마다 격리한 합성 파일에서 정리 이력의 재시작·손상·쓰기 중단과 실제 타이머를 확인한다. */
import {
	existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync,
	rmSync, symlinkSync, unlinkSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { inWriteQueue, writeInTurn } from '../../src/platform/write-queue.server.ts';
import { createCleanupHistory } from '../../src/slices/content-landing/cleanup-history.server.ts';
import { createCleanupSchedule } from '../../src/slices/content-landing/cleanup-schedule.server.ts';
import { createSyncSchedule } from '../../src/slices/content-landing/sync-schedule.server.ts';
import { createSyncStatus, type CleanupEntry } from '../../src/slices/content-landing/sync-status.server.ts';

const hash = 'a7'.repeat(32);
const generation: CleanupEntry = { category: 'generation', name: hash.slice(0, 16), deletedAt: '2026-12-19T00:00:00.000Z' };
const cache: CleanupEntry = { category: 'cache', name: 'thumbnails/' + hash + '.png', deletedAt: '2026-12-20T00:00:00.000Z' };
const media: CleanupEntry = { category: 'media', name: 'objects/a7/' + hash, deletedAt: '2026-12-21T00:00:00.000Z' };
const trash: CleanupEntry = {
	category: 'trash-ref', name: 'refs/hub/trash/test-1/123-' + hash.slice(0, 32), deletedAt: '2026-12-22T00:00:00.000Z'
};

/** 폴더를 다시 열어도 같은 기기 데이터만 보고, 시험이 끝나면 그 시험의 파일만 치운다. */
function device() {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'hub-cleanup-history-')));
	onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	const dataDir = join(root, 'data');
	const protectedDir = join(root, 'cache');
	mkdirSync(protectedDir);
	const reopen = () => createCleanupHistory({ dataDir, protectedPaths: [protectedDir] });
	return { root, dataDir, protectedDir, reopen, folder: join(dataDir, 'cleanup-history-v1') };
}

it('첫 조회는 파일을 만들지 않고 네 범주의 동시 기록과 같은 결과의 재전달은 재시작 후 한 번씩만 보인다', async () => {
	const { dataDir, reopen } = device();
	const a = reopen();
	const b = reopen();
	expect(await a.read()).toEqual([]);
	expect(existsSync(dataDir)).toBe(false);
	expect(await Promise.all([a.record([generation, trash]), b.record([media, cache]), a.record([cache])])).toEqual([true, true, true]);
	const next = { ...media, deletedAt: '2026-12-23T00:00:00.000Z' };
	expect(await b.record([next])).toBe(true);
	expect(await reopen().read()).toEqual([next, trash, media, cache, generation]);
});

it('큰 성공 목록을 나누어 기록하고 종료 때 보류한 마지막 묶음까지 다시 쓴다', async () => {
	const { dataDir, root, reopen } = device();
	const history = reopen();
	const entries = Array.from({ length: 1025 }, (_, i) => ({ ...generation, name: i.toString(16).padStart(16, '0') }));
	const schedule = createCleanupSchedule({
		enabled: true, history,
		run: async () => {
			writeFileSync(dataDir, '기록 중단');
			return entries;
		}
	});
	try {
		expect(await schedule.runOnce()).toBe('history-failed');
		renameSync(dataDir, join(root, 'saved'));
	} finally {
		await schedule.close();
	}
	const restored = await reopen().read();
	expect(restored.map((entry) => entry.name).sort()).toEqual(entries.map((entry) => entry.name));
});

it('서로 다른 손상·미완 파일과 링크는 건너뛰고 마지막 정상 묶음은 보존한다', async () => {
	const { root, folder, reopen } = device();
	const history = reopen();
	for (const [i, entry] of [generation, cache, media].entries()) {
		const before = new Set(existsSync(folder) ? readdirSync(folder) : []);
		expect(await history.record([entry])).toBe(true);
		const name = readdirSync(folder).find((candidate) => !before.has(candidate));
		if (!name) throw new Error('기록이 없습니다.');
		const path = join(folder, name);
		const text = readFileSync(path, 'utf8');
		if (i === 0) writeFileSync(path, text.slice(0, -1));
		if (i === 1) writeFileSync(path, text.replace('2026-12-20', '2026-12-21'));
		if (i === 2) linkSync(path, join(root, 'other'));
	}
	const stray = join(root, 'elsewhere');
	writeFileSync(stray, '/private/secret');
	symlinkSync(stray, join(folder, 'a'.repeat(64) + '-' + 'b'.repeat(36) + '.json'));
	writeFileSync(join(folder, 'unfinished.tmp'), JSON.stringify({ version: 1, entries: [media] }));
	expect(await history.record([trash])).toBe(true);
	expect(await reopen().read()).toEqual([trash]);
	expect(readFileSync(stray, 'utf8')).toBe('/private/secret');
});

it('주소·오류·계획 항목을 성공으로 저장하지 않고 같은 응답의 확인된 항목은 잃지 않는다', async () => {
	const { folder, reopen } = device();
	const bad = [
		{ ...generation, name: '/private/secret' }, { ...cache, name: 'https://secret@example' },
		{ ...trash, name: 'refs/hub/trash/../secret' }, { ...media, error: 'secret' }, { ...media, deletedAt: '' }
	];
	expect(await reopen().record([generation, ...bad])).toBe(false);
	expect(await reopen().read()).toEqual([generation]);
	for (const file of readdirSync(folder)) expect(readFileSync(join(folder, file), 'utf8')).not.toContain('secret');
});

it('보호 폴더와 그 안을 가리키는 링크로는 쓰지 않으며 저장 불가 중에는 새 삭제도 시작하지 않는다', async () => {
	const { root, protectedDir, dataDir, reopen, folder } = device();
	const direct = createCleanupHistory({ dataDir: join(protectedDir, 'data'), protectedPaths: [protectedDir] });
	expect(await direct.flush()).toBe(false);
	const alias = join(root, 'alias');
	symlinkSync(protectedDir, alias);
	const linked = createCleanupHistory({ dataDir: join(alias, 'data'), protectedPaths: [protectedDir] });
	expect(await linked.flush()).toBe(false);
	mkdirSync(dataDir);
	symlinkSync(protectedDir, folder);
	let runs = 0;
	const schedule = createCleanupSchedule({ enabled: true, history: reopen(), run: async () => { runs++; return [media]; } });
	try {
		expect(await schedule.runOnce()).toBe('history-failed');
		expect(runs).toBe(0);
		expect(readdirSync(protectedDir)).toEqual([]);
	} finally {
		await schedule.close();
	}
});

it('성공 직후 디스크가 막히면 조회 결과를 보존하고 다음 삭제보다 앞서 기록을 다시 쓴다', async () => {
	const { dataDir, root, reopen } = device();
	const history = reopen();
	let runs = 0;
	const schedule = createCleanupSchedule({
		enabled: true, history,
		run: async () => {
			if (++runs > 1) return [cache];
			writeFileSync(dataDir, '다른 파일');
			return [generation];
		}
	});
	try {
		expect(await schedule.runOnce()).toBe('history-failed');
		const pending = await history.read();
		expect(pending).toEqual([generation]);
		pending[0].name = '/private/secret';
		expect(await history.read()).toEqual([generation]);
		expect(await schedule.runOnce()).toBe('history-failed');
		expect(runs).toBe(1);
		expect(readFileSync(dataDir, 'utf8')).toBe('다른 파일');
		renameSync(dataDir, join(root, 'saved'));
		expect(await schedule.runOnce()).toBe('completed');
		expect(await reopen().read()).toEqual([cache, generation]);
	} finally {
		await schedule.close();
	}
});

it('원격 없는 기기도 실제 타이머가 큐를 열고 후속 단계 실패 전후의 삭제 성공분만 상태 API에 남긴다', async () => {
	const { protectedDir, reopen } = device();
	const victim = join(protectedDir, generation.name);
	writeFileSync(victim, '만료된 세대');
	const history = reopen();
	const recorded = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const sync = createSyncSchedule({ enabled: false, run: async () => null });
	const request = new Request('https://hub.example/api/hub/sync');
	const status = createSyncStatus(sync, { writeBlocked: () => false, cleanup: history.read });
	const cleanup = createCleanupSchedule({
		enabled: true, intervalMs: 15, history,
		run: (_, __, record) => inWriteQueue(async () => {
			await writeInTurn(async () => unlinkSync(victim));
			await record([generation]);
			recorded.resolve();
			await release.promise;
			throw new Error('/private/secret');
		})
	});
	try {
		await recorded.promise;
		const active = cleanup.runOnce();
		expect(existsSync(victim)).toBe(false);
		expect(await (await status(request)).json()).toEqual({ sync: null, writeBlocked: false, cleanup: { entries: [generation] } });
		release.resolve();
		expect(await active).toBe('failed');
	} finally {
		release.resolve();
		await cleanup.close();
		await sync.close();
	}
	expect(await reopen().read()).toEqual([generation]);
});
