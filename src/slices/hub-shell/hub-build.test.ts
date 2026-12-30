import { afterEach, describe, expect, it, vi } from 'vitest';
import { watchHubBuild } from './hub-build.svelte.ts';
import { isOutdated, releaseName, shortRevision } from './hub-build.client.ts';
import { readHubBuild, type HubBuildJson } from './hub-build.wire.ts';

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

describe('열어 둔 탭', () => {
	const reply = (build: HubBuildJson | null) => vi.fn(async () => build ? Response.json(build) : new Response('', { status: 503 }));
	afterEach(() => vi.unstubAllGlobals());

	it('돌아왔을 때 허브가 바뀌었으면 알리고, 1분 안에는 다시 묻지 않는다', async () => {
		let clock = 0;
		vi.stubGlobal('fetch', reply(of(A)));
		const watch = watchHubBuild('/api/hub/build', of(A), () => clock);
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

	it('허브가 답하지 못하면 앞서 안 판을 지킨다', async () => {
		vi.stubGlobal('fetch', reply(null));
		const watch = watchHubBuild('/api/hub/build', of(A));
		await watch.returned();
		expect(watch.outdated).toBe(false);
		expect(watch.running?.revision).toBe(A);
	});
});
