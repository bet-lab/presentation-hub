import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ContentPathError, resolveContentPaths, sceneRoots } from '../../vite/content.ts';
import { HUB_ROOT } from '../../vite/paths.ts';

let tmp: string;

beforeEach(() => {
	tmp = mkdtempSync(join(tmpdir(), 'ph-paths-'));
	mkdirSync(join(tmp, 'content'));
});

afterEach(() => rmSync(tmp, { recursive: true, force: true }));

function pathsUnder(root: string) {
	return {
		root,
		scenes: join(root, 'scenes'),
		themes: join(root, 'themes'),
		decks: join(root, 'decks'),
		media: join(root, 'media'),
		library: join(root, 'library')
	};
}

it('defaults to <hub>/examples/content', () => {
	const expected = pathsUnder(realpathSync(join(HUB_ROOT, 'examples/content')));
	expect(HUB_ROOT).toBe(realpathSync(HUB_ROOT));
	expect(resolveContentPaths(undefined, HUB_ROOT)).toEqual(expected);
	expect(resolveContentPaths('', HUB_ROOT)).toEqual(expected);
	expect(sceneRoots(HUB_ROOT, expected)).toEqual([
		{ dir: join(HUB_ROOT, 'src/scenes'), origin: 'builtin' },
		{ dir: expected.scenes, origin: 'content' }
	]);
});

it('resolves a relative path against cwd and strips a trailing slash', () => {
	expect(resolveContentPaths('content/', HUB_ROOT, tmp)).toEqual(pathsUnder(realpathSync(join(tmp, 'content'))));
});

it('returns the realpath when given a symlink made by the test', () => {
	symlinkSync(join(tmp, 'content'), join(tmp, 'link'));
	expect(resolveContentPaths(join(tmp, 'link'), HUB_ROOT).root).toBe(realpathSync(join(tmp, 'content')));
});

it.runIf(process.platform === 'darwin')('returns the /private realpath for a path under /var', () => {
	const base = tmpdir().startsWith('/var/') ? tmpdir() : '/var/tmp';
	const dir = mkdtempSync(join(base, 'ph-var-'));
	try {
		expect(dir.startsWith('/var/')).toBe(true);
		expect(resolveContentPaths(dir, HUB_ROOT).root).toBe(`/private${dir}`);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it('throws ContentPathError naming the path when it does not exist', () => {
	const missing = join(tmp, 'missing');
	expect(() => resolveContentPaths(missing, HUB_ROOT)).toThrow(ContentPathError);
	expect(() => resolveContentPaths(missing, HUB_ROOT)).toThrow(missing);
});

it('throws ContentPathError when the path is a file', () => {
	const file = join(tmp, 'file.txt');
	writeFileSync(file, '');
	expect(() => resolveContentPaths(file, HUB_ROOT)).toThrow(ContentPathError);
});
