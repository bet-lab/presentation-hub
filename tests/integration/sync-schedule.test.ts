/** 실제 단발 타이머, 쓰기 큐와 SvelteKit의 HTTP 변환을 함께 통과한다. 원격 전송만 주입한다. */
import { once } from 'node:events';
import { createServer } from 'node:http';
import { getRequest, setResponse } from '@sveltejs/kit/node';
import { expect, it } from 'vitest';
import { inWriteQueue, writeInTurn } from '../../src/platform/write-queue.server.ts';
import { createSyncSchedule, type ScheduledReport } from '../../src/slices/content-landing/sync-schedule.server.ts';
import { createSyncStatus } from '../../src/slices/content-landing/sync-status.server.ts';

const head = 'a'.repeat(40);
const synced: ScheduledReport = {
	state: 'synced', stage: 'done', problem: null, retry: 'none', head, remote: head, experiment: null
};

it('라이브 쓰기 중 만료한 타이머는 다음 차례에 한 번만 진입하고 그동안 GET은 기다리지 않는다', async () => {
	const queued = Promise.withResolvers<void>();
	const submitted = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	let turns = 0;
	const schedule = createSyncSchedule({
		enabled: true,
		quietMs: 10,
		run: () => {
			const job = inWriteQueue(() => writeInTurn(async () => {
				turns++;
				return synced;
			}));
			queued.resolve();
			return job;
		}
	});
	const handle = createSyncStatus(schedule, { writeBlocked: () => false });
	const server = createServer((request, response) => {
		const result = handle(getRequest({ request, response, base: 'http://' + request.headers.host }));
		if (request.method === 'POST') submitted.resolve();
		void result.then((reply) => setResponse(response, reply)).catch(() => response.destroy());
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	const held = inWriteQueue(async () => {
		schedule.changed(head);
		await release.promise;
	});
	try {
		const address = server.address();
		if (!address || typeof address === 'string') throw new Error('시험 포트를 확인할 수 없습니다.');
		const origin = 'http://127.0.0.1:' + address.port;
		const url = origin + '/api/hub/sync';
		const signal = AbortSignal.timeout(5000);
		await queued.promise;
		const get = await fetch(url, { signal });
		expect(get.status).toBe(200);
		expect(await get.json()).toMatchObject({ sync: { running: true, report: null } });
		const cli = schedule.manual();
		const web = fetch(url, { method: 'POST', headers: { origin }, signal });
		await submitted.promise;
		expect(turns).toBe(0);
		release.resolve();
		const post = await web;
		expect(post.status).toBe(200);
		expect(await post.json()).toMatchObject({ sync: { running: false, report: { state: 'synced' } } });
		expect(await cli).toEqual(synced);
		expect(turns).toBe(1);
	} finally {
		release.resolve();
		await held;
		await schedule.close();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});

it('라이브 변경이 없어도 실제 짧은 주기 뒤 회차를 시작하고 큐가 실패한 다음에 다시 실행한다', async () => {
	const schedule = createSyncSchedule({
		enabled: true, intervalMs: 15,
		run: () => inWriteQueue(async () => {
			if (++attempts === 1) throw new Error('일시적 실패');
			return synced;
		})
	});
	let attempts = 0;
	try {
		await expect.poll(() => schedule.read()?.report?.state).toBe('synced');
		expect(attempts).toBeGreaterThanOrEqual(2);
		expect(schedule.read()?.lastSyncedAt).toMatch(/Z$/);
	} finally {
		await schedule.close();
	}
});
