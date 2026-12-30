import { expect, it } from 'vitest';
import { readHubBuild, type HubBuildJson } from './hub-build.wire.ts';

const A = 'a'.repeat(40);
const of = (revision: string | null, more: Partial<HubBuildJson> = {}): HubBuildJson =>
	({ revision, edited: false, committedAt: '2026-12-30T11:00:00+09:00', release: null, ...more });

it('꼴이 다른 응답은 판으로 읽지 않는다', () => {
	expect(readHubBuild(of(A))).toEqual(of(A));
	expect(readHubBuild({ ...of(A), revision: 'main' })).toBeNull();
	expect(readHubBuild('<html>')).toBeNull();
});
