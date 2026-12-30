import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildFrom, hubBuild } from '../../src/slices/hub-shell/hub-build.server.ts';

describe('빌드한 커밋을 읽는다', () => {
	let root: string;
	const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], {
		encoding: 'utf8',
		env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_DATE: '2026-12-30T02:00:00Z', GIT_COMMITTER_DATE: '2026-12-30T02:00:00Z' }
	}).trim();
	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), 'hub-build-'));
		git('init', '-q');
		git('config', 'user.name', 'test');
		git('config', 'user.email', 'test@example.com');
		writeFileSync(join(root, 'a.txt'), '1');
		git('add', '.');
		git('commit', '-qm', 'first');
	});
	afterEach(() => rmSync(root, { recursive: true, force: true }));

	it('태그가 없으면 커밋만 적는다', () => {
		expect(buildFrom(root)).toEqual({ revision: git('rev-parse', 'HEAD'), edited: false, committedAt: '2026-12-30T02:00:00Z', release: null });
	});

	it('그 커밋에 붙은 릴리스만 적고, 다음 커밋에는 이어 쓰지 않는다', () => {
		git('tag', '-a', 'v1.9.0', '-m', 'r');
		git('tag', '-a', 'v1.10.0', '-m', 'r');
		git('tag', 'nightly');
		expect(buildFrom(root).release).toEqual({ name: 'v1.10.0', date: '2026-12-30T02:00:00Z' });
		git('commit', '-qm', 'second', '--allow-empty');
		expect(buildFrom(root).release).toBeNull();
	});

	it('커밋하지 않은 수정이 섞였는지 적는다', () => {
		git('tag', 'v1.0.0');
		writeFileSync(join(root, 'a.txt'), '2');
		expect(buildFrom(root)).toMatchObject({ revision: git('rev-parse', 'HEAD'), edited: true });
	});

	it('저장소의 아래 폴더나 저장소가 아닌 폴더에서는 남의 커밋을 적지 않는다', () => {
		mkdirSync(join(root, 'inner'));
		expect(buildFrom(join(root, 'inner')).revision).toBeNull();
		rmSync(join(root, '.git'), { recursive: true });
		expect(buildFrom(root).revision).toBeNull();
	});
});

it('빌드 표식이 없으면 모른다고 답하고 캐시하지 않는다', async () => {
	const response = hubBuild();
	expect(response.headers.get('cache-control')).toBe('no-store');
	expect(await response.json()).toEqual({ revision: null, edited: false, committedAt: null, release: null });
});
