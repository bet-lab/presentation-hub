import { afterEach, describe, expect, it, vi } from 'vitest';
import { watchHubBuild } from './hub-build.svelte.ts';
import { isOutdated, releaseName, shortRevision } from './hub-build.client.ts';
import { readHubBuild, type HubBuildJson } from './hub-build.wire.ts';
import { updateState } from './hub-update.client.ts';
import { readHubUpdate, type HubUpdateJson } from './hub-update.wire.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const of = (revision: string | null, more: Partial<HubBuildJson> = {}): HubBuildJson =>
	({ revision, edited: false, committedAt: '2026-12-30T11:00:00+09:00', release: null, ...more });

it('꼴이 다른 응답은 판으로 읽지 않는다', () => {
	expect(readHubBuild(of(A))).toEqual(of(A));
	expect(readHubBuild({ ...of(A), revision: 'main' })).toBeNull();
	expect(readHubBuild('<html>')).toBeNull();
});

it('커밋하지 않은 파일이 섞이면 정식판이라고 하지 않고, 커밋 옆에 그렇게 적는다', () => {
	const release = { name: 'v1.0.0', date: '2026-12-30' };
	expect(releaseName(of(A, { release }))).toBe('v1.0.0');
	expect(releaseName(of(A, { release, edited: true }))).toBeNull();
	expect(releaseName(of(A))).toBeNull();
	expect(shortRevision(of(A, { edited: true }))).toBe('a'.repeat(9) + ' + 수정');
});

it('두 커밋을 모두 알 때만 다르다고 한다', () => {
	expect(isOutdated(of(A), of(B))).toBe(true);
	expect(isOutdated(of(A), of(A))).toBe(false);
	expect(isOutdated(of(null), of(B))).toBe(false);
	expect(isOutdated(of(A), null)).toBe(false);
});

const AT = '2026-12-30T11:00:00.000Z';

describe('업데이트 상태', () => {
	const HOUR = 3_600_000;
	const seen = (raw: object, hours: number, revision: string | null = A) => {
		const update = readHubUpdate({ checkedAt: AT, target: B, since: AT, reason: null, ...raw });
		if (!update) throw new Error('기록의 꼴이 다르다');
		return updateState(update, of(revision), Date.parse(AT) + hours * HOUR);
	};

	it('기다리면 되는 동안에는 까닭만 적고, 하루 넘게 밀리거나 실패했을 때만 머리줄에 알린다', () => {
		const waiting = { result: 'waiting', reason: 'in-use' };
		expect(seen(waiting, 0)).toMatchObject({ label: '새 버전 bbbbbbbbb', detail: expect.stringContaining('쓰는 중'), alert: null });
		const long = { ...waiting, checkedAt: '2026-12-31T12:00:00.000Z' };
		expect(seen(long, 24)).toMatchObject({ alert: null });
		expect(seen(long, 25)).toMatchObject({ detail: expect.stringContaining('쓰는 중'), alert: { text: '업데이트 지연', tone: 'news' } });
		expect(seen({ result: 'failed', reason: 'rolled-back' }, 0)).toMatchObject({ detail: expect.stringContaining('되돌렸습니다'), alert: { text: '업데이트 실패', tone: 'problem' } });
		expect(seen({ ...waiting, reason: 'offline', target: null }, 0)).toMatchObject({ label: '확인하지 못함', alert: null });
	});

	it('확인하는 명령이 하루 넘게 돌지 않았으면 앞 결과가 무엇이든 그렇게 알린다', () => {
		for (const raw of [{ result: 'current', target: null }, { result: 'waiting', reason: 'in-use' }]) {
			expect(seen(raw, 24)).toMatchObject({ alert: null });
			expect(seen(raw, 25)).toMatchObject({ detail: expect.stringContaining('하루 넘게'), alert: { text: '업데이트 확인 멈춤', tone: 'problem' } });
		}
	});

	it('손으로 그 판을 설치했으면 앞서 실패했어도 최신 버전이다', () => {
		expect(seen({ result: 'failed', reason: 'build' }, 0, B)).toEqual({ label: '최신 버전', detail: null, alert: null });
	});

	it('올라가 있다는 커밋이 도는 판과 다르면 최신 버전이라고 하지 않는다', () => {
		for (const result of ['current', 'updated']) {
			expect(seen({ result }, 0, B)).toEqual({ label: '최신 버전', detail: null, alert: null });
			expect(seen({ result }, 0, null)).toMatchObject({ label: '최신 버전' });
			expect(seen({ result }, 0, A)).toEqual({ label: '확인하지 못함', detail: expect.stringContaining('버전이 바뀌었습니다'), alert: null });
		}
	});

	it('모르는 결과나 까닭, 경로가 든 기록은 읽지 않는다', () => {
		const good = { checkedAt: AT, target: B, since: AT, result: 'failed', reason: 'build' };
		expect(readHubUpdate(good)).not.toBeNull();
		for (const bad of [
			{ reason: '/Users/someone' }, { result: 'broken' }, { target: 'main' }, { checkedAt: '어제' },
			{ checkedAt: '2026-12-30 (/home/someone)' }, { since: '2026-12-30 (hub.example.test:8443)' }
		]) {
			expect(readHubUpdate({ ...good, ...bad })).toBeNull();
		}
	});
});

describe('열어 둔 탭', () => {
	const urls = { build: '/api/hub/build', update: '/api/hub/update' };
	const reply = (build: HubBuildJson | null, update: HubUpdateJson | null = null) => vi.fn(async (url: string) =>
		build ? Response.json(url === urls.update ? update : build) : new Response('', { status: 503 }));
	afterEach(() => vi.unstubAllGlobals());

	it('돌아왔을 때 허브가 바뀌었으면 알리고, 1분 안에는 다시 묻지 않는다', async () => {
		let clock = 0;
		vi.stubGlobal('fetch', reply(of(A)));
		const watch = watchHubBuild(urls, of(A), () => clock);
		await watch.returned();
		expect(watch.outdated).toBe(false);
		vi.stubGlobal('fetch', reply(of(B)));
		clock = 59_000;
		await watch.returned();
		expect(watch.outdated).toBe(false);
		clock = 61_000;
		await watch.returned();
		expect(watch.outdated).toBe(true);
		expect(watch.running?.revision).toBe(B);
	});

	it('허브가 이전 판으로 되돌려지면 알림을 거둔다', async () => {
		let clock = 0;
		vi.stubGlobal('fetch', reply(of(B)));
		const watch = watchHubBuild(urls, of(A), () => clock);
		await watch.returned();
		expect(watch.outdated).toBe(true);
		vi.stubGlobal('fetch', reply(of(A)));
		clock = 61_000;
		await watch.returned();
		expect([watch.outdated, watch.running?.revision]).toEqual([false, A]);
	});

	it('허브 정보를 열 때는 1분이 지나지 않았어도 다시 묻고, 늦게 온 앞 답은 버린다', async () => {
		const late = Promise.withResolvers<Response>();
		vi.stubGlobal('fetch', vi.fn(async (url: string) => url === urls.update ? Response.json(null) : late.promise));
		const watch = watchHubBuild(urls, of(A), () => 0);
		const first = watch.returned();
		vi.stubGlobal('fetch', reply(of(B)));
		await watch.ask();
		expect(watch.running?.revision).toBe(B);
		late.resolve(Response.json(of(A)));
		await first;
		expect(watch.running?.revision).toBe(B);
	});

	it('스스로 하는 업데이트를 끄면 앞 결과를 치우고, 답을 듣지 못한 것만으로는 치우지 않는다', async () => {
		const update = readHubUpdate({ checkedAt: AT, target: B, result: 'failed', reason: 'build', since: AT });
		vi.stubGlobal('fetch', reply(of(A), update));
		const watch = watchHubBuild(urls, of(A), () => Date.parse(AT));
		await watch.ask();
		vi.stubGlobal('fetch', reply(null));
		await watch.ask();
		expect(watch.update).toMatchObject({ alert: { text: '업데이트 실패', tone: 'problem' } });
		vi.stubGlobal('fetch', reply(of(A)));
		await watch.ask();
		expect(watch.update).toBeNull();
	});

	it('허브가 답하지 못하면 앞서 안 판을 지킨다', async () => {
		vi.stubGlobal('fetch', reply(null));
		const watch = watchHubBuild(urls, of(A));
		await watch.returned();
		expect([watch.outdated, watch.update]).toEqual([false, null]);
		expect(watch.running?.revision).toBe(A);
	});

	it('스스로 업데이트하는 허브면 밀린 까닭과 마지막으로 확인한 때를 함께 안다', async () => {
		const update = readHubUpdate({ checkedAt: AT, target: B, result: 'failed', reason: 'build', since: AT });
		vi.stubGlobal('fetch', reply(of(A), update));
		const watch = watchHubBuild(urls, of(A), () => Date.parse(AT));
		await watch.returned();
		expect(watch.update).toMatchObject({ checkedAt: AT, label: '새 버전 bbbbbbbbb', alert: { text: '업데이트 실패', tone: 'problem' } });
	});
});
