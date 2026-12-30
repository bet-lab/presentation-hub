import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildFrom, hubBuild } from '../../src/slices/hub-shell/hub-build.server.ts';

const AT = '2026-12-30T02:00:00Z';

describe('빌드한 커밋을 읽는다', () => {
	let root: string;
	const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], {
		encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_DATE: AT, GIT_COMMITTER_DATE: AT }
	}).trim();
	const release = (value: unknown) => writeFileSync(join(root, 'release.json'), JSON.stringify(value));
	const commit = (message: string) => {
		git('add', '.');
		git('commit', '-qm', message, '--allow-empty');
	};
	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), 'hub-build-'));
		git('init', '-q', '-b', 'main');
		git('config', 'user.name', 'test');
		git('config', 'user.email', 'test@example.com');
		writeFileSync(join(root, 'a.txt'), '1');
		commit('first');
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		rmSync(root, { recursive: true, force: true });
	});

	it('릴리스가 없으면 커밋만 적는다', () => {
		expect(buildFrom(root)).toEqual({ revision: git('rev-parse', 'HEAD'), edited: false, committedAt: AT, release: null });
	});

	it('릴리스를 적은 PR의 머지만 정식판이고, 그 뒤의 커밋은 아니다', () => {
		git('switch', '-qc', 'release');
		release({ name: 'v1.0.0', date: '2027-01-05' });
		commit('release');
		git('switch', '-q', 'main');
		git('merge', '-q', '--no-ff', '-m', 'merge', 'release');
		expect(buildFrom(root)).toMatchObject({ revision: git('rev-parse', 'HEAD'), release: { name: 'v1.0.0', date: '2027-01-05' } });
		commit('second');
		expect(buildFrom(root).release).toBeNull();
	});

	it('앞 커밋이 없는 얕은 클론에서는 정식판이라고 하지 않는다', () => {
		release({ name: 'v1.0.0', date: '2027-01-05' });
		commit('release');
		const shallow = join(root, 'shallow');
		git('clone', '-q', '--depth=1', 'file://' + root, shallow);
		expect(buildFrom(shallow)).toMatchObject({ revision: git('rev-parse', 'HEAD'), release: null });
	});

	it.each([{ name: 'v1.0.0', date: '1월 5일' }, { name: 'v1.0.0', date: '2027-02-29' }, { name: ' ', date: '2027-01-05' }])('꼴이 틀린 릴리스 파일이면 빌드를 멈춘다', (value) => {
		release(value);
		commit('release');
		expect(() => buildFrom(root)).toThrow();
	});

	it('커밋한 릴리스만 읽는다', () => {
		release({ name: 'v1.0.0', date: '2027-01-05' });
		commit('release');
		release({ name: 'v2.0.0', date: '2027-02-05' });
		expect(buildFrom(root)).toMatchObject({ edited: true, release: { name: 'v1.0.0' } });
	});

	it('고친 파일이나 새 파일이 커밋되지 않았으면 적는다', () => {
		writeFileSync(join(root, 'a.txt'), '2');
		expect(buildFrom(root)).toMatchObject({ revision: git('rev-parse', 'HEAD'), edited: true });
		git('checkout', '-q', 'a.txt');
		writeFileSync(join(root, 'new.txt'), '1');
		git('config', 'status.showUntrackedFiles', 'no');
		expect(buildFrom(root).edited).toBe(true);
	});

	it('저장소의 아래 폴더나 저장소가 아닌 폴더에서는 남의 커밋을 적지 않는다', () => {
		mkdirSync(join(root, 'inner'));
		expect(buildFrom(join(root, 'inner')).revision).toBeNull();
		const outside = mkdtempSync(join(tmpdir(), 'hub-build-'));
		vi.stubEnv('GIT_DIR', join(root, '.git'));
		expect(buildFrom(outside).revision).toBeNull();
		rmSync(outside, { recursive: true });
	});
});

it('빌드 표식이 없으면 모른다고 답하고 캐시하지 않는다', async () => {
	const response = hubBuild();
	expect(response.headers.get('cache-control')).toBe('no-store');
	expect(await response.json()).toEqual({ revision: null, edited: false, committedAt: null, release: null });
});
