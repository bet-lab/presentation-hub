/** 상태 핸들러의 출처·권한과 브라우저에 도달하는 실제 JSON을 확인한다. */
import { expect, it } from 'vitest';
import { createSyncSchedule, type ScheduledReport } from './sync-schedule.server.ts';
import { createSyncStatus, type CleanupEntry } from './sync-status.server.ts';

const origin = 'https://hub.example:8443';
const url = origin + '/api/hub/sync';
const synced: ScheduledReport = {
	state: 'synced', stage: 'done', problem: null, retry: 'none',
	head: 'a'.repeat(40), remote: 'a'.repeat(40), experiment: null
};

/** 브라우저가 기본으로 보내는 본문 없는 같은 출처 요청이다. */
function post() {
	return new Request(url, { method: 'POST', headers: { origin, 'sec-fetch-site': 'same-origin' } });
}

/** HTTP 시험은 주기 실행 없이 핸들러에 접수한 회차만 진행한다. */
function manual(run = async (): Promise<ScheduledReport | null> => synced) {
	return createSyncSchedule({ enabled: true, now: () => 0, run, clock: () => () => undefined });
}

it('조회도 다른 출처나 Host를 거부하고 POST는 Origin과 빈 본문을 확인한 뒤에만 접수한다', async () => {
	const schedule = manual();
	const handle = createSyncStatus(schedule, { writeBlocked: () => false });
	const rejected: HeadersInit[] = [
		{ origin: 'https://hub.example' }, { origin: 'null' }, { origin: 'http://hub.example:8443' },
		{ origin, host: 'other.example' }, { origin, 'sec-fetch-site': 'same-site' }, { origin, 'sec-fetch-site': 'cross-site' }
	];
	for (const method of ['GET', 'POST']) {
		for (const headers of rejected) {
			const response = await handle(new Request(url, { method, headers }));
			expect(response.status).toBe(403);
			expect(response.headers.get('cache-control')).toBe('no-store');
		}
	}
	expect((await handle(new Request(url, { method: 'POST' }))).status).toBe(403);
	expect((await handle(new Request(url, { method: 'POST', headers: { origin }, body: '{}' }))).status).toBe(400);
	expect((await handle(new Request(url, { method: 'DELETE', headers: { origin } }))).status).toBe(405);
	expect(schedule.read()?.report).toBeNull();
	const get = await handle(new Request(url));
	expect(get.headers.get('cross-origin-resource-policy')).toBe('same-origin');
	expect(await get.json()).toEqual({ sync: { report: null, lastSyncedAt: null, running: false }, writeBlocked: false, cleanup: null });
	expect((await handle(post())).status).toBe(200);
	expect(schedule.read()?.report).toEqual(synced);
	await schedule.close();
});

it('프록시 전달 헤더를 신뢰하지 않고 설정한 로컬 수신 주소에서만 원래 HTTP Origin을 사용한다', async () => {
	const schedule = manual();
	const localOrigin = 'http://127.0.0.1:8123';
	const handle = createSyncStatus(schedule, { localOrigin, writeBlocked: () => false });
	const headers = { origin: localOrigin, 'x-forwarded-host': '127.0.0.1:8123', 'x-forwarded-proto': 'http' };
	expect((await handle(new Request(url, { method: 'POST', headers }))).status).toBe(403);
	expect((await handle(new Request('https://127.0.0.1:8123/api/hub/sync', { method: 'POST', headers }))).status).toBe(200);
	expect((await handle(post())).status).toBe(200);
	await schedule.close();
});

it('권한 확인 중에 겹친 POST와 그 사이 끝난 자동 회차는 이미 접수한 한 결과를 함께 받는다', async () => {
	const gate = Promise.withResolvers<boolean>();
	let count = 0;
	const schedule = manual(async () => { count++; return synced; });
	const handle = createSyncStatus(schedule, { writeBlocked: () => gate.promise });
	const a = handle(post());
	const b = handle(post());
	await schedule.manual();
	gate.resolve(false);
	const replies = await Promise.all([a, b]);
	for (const response of replies) {
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			sync: {
				report: { state: 'synced', stage: 'done', problem: null, retry: 'none', experiment: null },
				lastSyncedAt: '1970-01-01T00:00:00.000Z', running: false
			},
			writeBlocked: false, cleanup: null
		});
	}
	expect(count).toBe(1);
	await schedule.close();
});

it('상태만 읽을 때와 달리 실행을 접수할 때는 라이브를 새로 확인한다', async () => {
	const schedule = manual();
	// 상태 조회가 방금 확인한 값을 쓰는 동안 라이브가 바뀌었다.
	const handle = createSyncStatus(schedule, { writeBlocked: (starting) => starting });
	expect(await (await handle(new Request(url))).json()).toMatchObject({ writeBlocked: false });
	const response = await handle(post());
	expect(response.status).toBe(409);
	expect(await response.json()).toMatchObject({ sync: { report: null }, writeBlocked: true });
	await schedule.close();
});

it('쓰기 제한과 진단 예외는 실행을 닫고 최신 상태만 보여 준다', async () => {
	const schedule = manual();
	for (const writeBlocked of [() => true, () => Promise.reject(new Error('/private/secret'))]) {
		const handle = createSyncStatus(schedule, { writeBlocked });
		const response = await handle(post());
		expect(response.status).toBe(409);
		expect(await response.json()).toEqual({
			sync: { report: null, running: false, lastSyncedAt: null }, cleanup: null, writeBlocked: true
		});
	}
	await schedule.close();
});

it('충돌·복구 중에는 후속 조치가 표시되고, 원격 미게시만으로 기기 쓰기를 막지 않는다', async () => {
	for (const retry of ['land', 'recover', 'next'] as const) {
		const failure: ScheduledReport = retry === 'land'
			? { ...synced, state: 'stopped', stage: 'conflict', problem: 'merge', retry, experiment: 'sync-21' }
			: retry === 'recover'
				? { ...synced, state: 'stopped', stage: 'land', problem: 'recovery', retry }
				: { ...synced, state: 'unpublished', stage: 'upload', problem: 'offline', retry };
		let first = true;
		const schedule = manual(async () => {
			if (!first) return synced;
			first = false;
			return failure;
		});
		const handle = createSyncStatus(schedule, { writeBlocked: () => false });
		const response = await handle(post());
		expect(response.status).toBe(retry === 'next' ? 200 : 409);
		expect(await response.json()).toMatchObject({ sync: { report: { retry, experiment: failure.experiment } }, writeBlocked: false });
		expect((await handle(post())).status).toBe(retry === 'next' ? 200 : 409);
		expect(schedule.read()?.report).toEqual(retry === 'next' ? synced : failure);
		await schedule.close();
	}
});

it('보고서의 원격·경로·추가 필드와 예외 원문을 응답에 넣지 않고 다음 실행을 허용한다', async () => {
	const raw = 'https://secret@host/private';
	const failure = { ...synced, state: 'stopped' as const, stage: 'conflict' as const, retry: 'manual' as const,
		remote: raw, experiment: raw, detail: raw };
	Reflect.set(failure, 'problem', raw);
	const actions = [async () => failure, async () => { throw new Error(raw); }];
	const schedule = manual(async () => actions.shift()?.() ?? synced);
	const handle = createSyncStatus(schedule, { writeBlocked: () => false, cleanup: async () => { throw new Error(raw); } });
	for (const status of [200, 409]) {
		const response = await handle(post());
		expect(response.status).toBe(status);
		expect(await response.json()).toEqual({
			sync: {
				report: { state: 'stopped', stage: 'conflict', problem: 'unknown', retry: 'manual', experiment: null },
				lastSyncedAt: null, running: false
			},
			writeBlocked: false, cleanup: null
		});
	}
	expect(schedule.read()?.report).toEqual({
		state: 'stopped', stage: 'conflict', problem: 'unknown', retry: 'manual',
		head: synced.head, remote: null, experiment: null
	});
	expect((await handle(post())).status).toBe(200);
	await schedule.close();
});

it('원격 없이도 유효한 삭제 이력만 최신순으로 내주고 활성 상태의 빈 이력을 구별한다', async () => {
	const schedule = createSyncSchedule({ enabled: false, run: async () => synced });
	const older: CleanupEntry = { category: 'trash-ref', name: 'refs/hub/trash/item-1', deletedAt: '2026-12-20T00:00:00Z' };
	const newer: CleanupEntry = { category: 'cache', name: 'cache/덱 2', deletedAt: '2026-12-21T00:00:00Z' };
	const unsafe = ['/private', '../escape', 'url://host', 'a//b', 'c:/name', 'x\\y', 'a/./b', 'a/../b', 'a/ /b', 'a\nb'];
	const entries = [
		{ ...older, path: '/private' }, newer, ...unsafe.map((name) => ({ ...older, name })), { ...newer, deletedAt: 'bad' }
	];
	const handle = createSyncStatus(schedule, { cleanup: () => entries, writeBlocked: () => true });
	for (const request of [new Request(url), post()]) {
		const response = await handle(request);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ sync: null, writeBlocked: true, cleanup: { entries: [newer, older] } });
	}
	entries.length = 0;
	expect(await (await handle(new Request(url))).json()).toMatchObject({ sync: null, cleanup: { entries: [] } });
	await schedule.close();
});

it('전송 상태를 다시 읽지 못하면 직전 성공과 예외 원문을 모두 걷는다', async () => {
	const schedule = manual();
	await schedule.manual();
	const handle = createSyncStatus(schedule, {
		writeBlocked: () => false,
		cleanup: () => [],
		pending: async () => { throw new Error('/private/token'); }
	});
	const response = await handle(new Request(url));
	expect(response.status).toBe(200);
	const body = await response.json();
	expect(body).toMatchObject({ sync: { pending: null, report: null }, writeBlocked: false, cleanup: { entries: [] } });
	expect(JSON.stringify(body)).not.toMatch(/private|synced/);
	await schedule.close();
});

it('보내지 않은 변경이 있을 때 옛 탭이 읽는 보고에서도 성공만 거둔다', async () => {
	const schedule = manual();
	const handle = createSyncStatus(schedule, { writeBlocked: () => false, pending: async () => true });
	expect(await (await handle(post())).json()).toMatchObject({
		sync: { pending: true, report: null, lastSyncedAt: '1970-01-01T00:00:00.000Z' }
	});
	await schedule.close();
});
