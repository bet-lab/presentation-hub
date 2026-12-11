import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { collectScenes, DuplicateSceneError, type SceneRoot } from '../../vite/scenes/collect.ts';

let tmp: string;
let builtin: string;
let content: string;
let roots: SceneRoot[];

beforeEach(() => {
	tmp = mkdtempSync(join(tmpdir(), 'ph-collect-'));
	builtin = join(tmp, 'hub/src/scenes');
	content = join(tmp, 'content/scenes');
	mkdirSync(builtin, { recursive: true });
	mkdirSync(content, { recursive: true });
	roots = [
		{ dir: builtin, origin: 'builtin' },
		{ dir: content, origin: 'content' }
	];
});

afterEach(() => rmSync(tmp, { recursive: true, force: true }));

// 장면 폴더를 만들고 그 실제 경로를 돌려준다.
function folder(root: string, name: string, files = ['scene.ts', 'Scene.svelte']): string {
	const dir = join(root, name);
	mkdirSync(dir, { recursive: true });
	for (const f of files) writeFileSync(join(dir, f), '');
	return realpathSync(dir);
}

it('lists complete scene folders from both roots, sorted by id', () => {
	const title = folder(builtin, 'title');
	const card = folder(content, 'card', ['scene.ts', 'Scene.svelte', 'preview.json']);
	const alpha = folder(content, 'alpha');

	expect(collectScenes(roots)).toEqual({
		scenes: [
			{ id: 'alpha', origin: 'content', dir: alpha, def: join(alpha, 'scene.ts'), component: join(alpha, 'Scene.svelte'), preview: null },
			{
				id: 'card',
				origin: 'content',
				dir: card,
				def: join(card, 'scene.ts'),
				component: join(card, 'Scene.svelte'),
				preview: join(card, 'preview.json')
			},
			{ id: 'title', origin: 'builtin', dir: title, def: join(title, 'scene.ts'), component: join(title, 'Scene.svelte'), preview: null }
		],
		skipped: []
	});
});

it('skips a folder with only scene.ts as incomplete, and lists it once Scene.svelte appears', () => {
	const half = folder(content, 'half', ['scene.ts']);
	expect(collectScenes(roots)).toEqual({ scenes: [], skipped: [{ path: half, reason: 'incomplete' }] });

	writeFileSync(join(half, 'Scene.svelte'), '');
	const scan = collectScenes(roots);
	expect(scan.scenes.map((s) => s.id)).toEqual(['half']);
	expect(scan.skipped).toEqual([]);
});

it('ignores .DS_Store, .tmp-x and _drafts without reporting them', () => {
	writeFileSync(join(content, '.DS_Store'), '');
	folder(content, '.tmp-x');
	folder(builtin, '_drafts');
	expect(collectScenes(roots)).toEqual({ scenes: [], skipped: [] });
});

it.each(['Card', 'my card', '카드', 'a--b--c'])('reports %s as invalid-name', (name) => {
	const dir = folder(content, name);
	expect(collectScenes(roots)).toEqual({ scenes: [], skipped: [{ path: dir, reason: 'invalid-name' }] });
});

it('accepts variant folder panning-board--wide', () => {
	folder(content, 'panning-board--wide');
	expect(collectScenes(roots).scenes.map((s) => s.id)).toEqual(['panning-board--wide']);
});

it('throws DuplicateSceneError naming both paths when an id is in both roots', () => {
	const a = folder(builtin, 'card');
	const b = folder(content, 'card');
	expect(() => collectScenes(roots)).toThrow(DuplicateSceneError);
	try {
		collectScenes(roots);
	} catch (e) {
		const err = e as DuplicateSceneError;
		expect(err.id).toBe('card');
		expect(err.paths).toEqual([a, b]);
		expect(err.message).toContain(a);
		expect(err.message).toContain(b);
	}
});

it('treats a missing root as empty', () => {
	expect(collectScenes([{ dir: join(tmp, 'nowhere/scenes'), origin: 'content' }])).toEqual({ scenes: [], skipped: [] });
});
