import { cp, mkdir, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as child from '../../src/platform/child-json.server.ts';
import { runAuthoring, type AuthoringCommand } from '../../src/apps/hub-server/authoring.server.ts';
import { runAutoBake } from '../../src/slices/stage-build/index.server.ts';
import { withPinnedGeneration } from '../../src/slices/stage-build/pinned-generation.server.ts';
import { writeCandidateShot } from '../../src/slices/stage-build/shot.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { PROBE_IMAGE } from '../helpers/media.ts';
import { themeCss } from '../helpers/theme.ts';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	vi.unstubAllEnvs();
	for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function repo() {
	const { dir, cleanup } = await tempDir('ph-authoring-');
	cleanups.push(cleanup);
	const root = join(dir, 'content');
	const cacheDir = join(dir, 'cache');
	await mkdir(root);
	vi.stubEnv('pnpm_config_offline', 'true');
	const git = gitIn(root);
	await git('init', '--quiet', '--object-format=sha256', '-b', 'draft');
	for (const file of ['package.json', 'pnpm-lock.yaml']) await cp(join(HUB, 'examples/content', file), join(root, file));
	const put = async (path: string, text: string) => {
		await mkdir(dirname(join(root, path)), { recursive: true });
		await writeFile(join(root, path), text);
	};
	const commit = async () => {
		await git('add', '--all');
		await git('commit', '--quiet', '-m', '작성');
		return (await git('rev-parse', 'HEAD')).trim();
	};
	const run = (commit: string, command: AuthoringCommand) => runAuthoring({
		hubRoot: HUB, contentRoot: root, commit, testResources: false, cacheDir, captureEngine: 'chromium'
	}, command);
	return { dir, root, cacheDir, run, put, commit };
}

describe('저장한 커밋으로 작성 명령 실행', { timeout: 120_000 }, () => {
	it('미완성 덱이 있어도 같은 커밋의 변형·입력 칸·멈춤점과 테마 검사 결과를 낸다', async () => {
		const { root, run, put, commit } = await repo();
		const variant = 'title--compact';
		const file = 'scenes/' + variant + '/scene.ts';
		const sample = join(HUB, 'examples/content/scenes/sample-card');
		await put(file, (await readFile(join(sample, 'scene.ts'), 'utf8'))
			.replace("'sample-card'", "'title--compact', variantOf: 'title', beats: [0.5, 1]"));
		await cp(join(sample, 'Scene.svelte'), join(root, 'scenes', variant, 'Scene.svelte'));
		await put('themes/ink/theme.css', themeCss('ink'));
		await put('themes/broken/theme.css', themeCss('broken', '', ['--color-text-primary']));
		await putDeck(root, 'book', '{');
		const saved = await commit();
		await put(file, '구문 오류');
		await put('themes/broken/theme.css', themeCss('broken'));
		const latest = await commit();

		const scenes = await run(saved, { action: 'scenes' });
		expect(scenes).toMatchObject({
			state: 'scenes', commit: saved, scenes: expect.arrayContaining([
				expect.objectContaining({ id: 'pan-board', beats: [0.2, 0.4, 0.6, 0.8, 1] }),
				expect.objectContaining({
					id: variant, variantOf: 'title', beats: [0.5, 1], fields: { title: { kind: 'text', label: '제목', description: null } }
				})
			])
		});
		expect(await run(saved, { action: 'themes' })).toMatchObject({
			state: 'themes', commit: saved, themes: ['default', 'ink'],
			themeErrors: expect.arrayContaining([expect.objectContaining({ theme: 'broken' })])
		});
		expect(await run(latest, { action: 'scenes' })).toMatchObject({ state: 'rejected', commit: latest, code: 'build-failed' });
		expect(await run(saved, { action: 'check' })).toMatchObject({ state: 'checked', commit: saved, errors: [expect.stringContaining('broken')] });
		await put('themes/broken/theme.css', themeCss('broken'));
		await put(file, (await readFile(join(sample, 'scene.ts'), 'utf8')).replace("'sample-card'", "'title--compact', variantOf: 'title'"));
		const wrong = (title: unknown) => ({ id: `s${String(title)}`, scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [] });
		await putDeck(root, 'book', deckJson({ id: 'book', title: '제목', segments: ['하나', 2, 3, 4, 5, 6, 7].map(wrong) }));
		const checked = await run(await commit(), { action: 'check' });
		const lines = checked.state === 'checked' ? checked.errors : [];
		expect(lines).toHaveLength(6);
		expect(lines[0]).toBe('덱 book · 2번 구간 · /props/title · 이 칸의 값은 글(문자열)이어야 한다');
		expect(lines[5]).toBe('덱 book · 외 1건은 hub deck check book로 보세요.');
		expect(await readdir(join(root, 'themes/ink'))).toEqual(['theme.css']);
	});

	it('유효하지 않은 커밋·덱·자리와 빠진 매체를 거절하며 결과 파일을 만들지 않는다', async () => {
		const { root, run, commit, cacheDir } = await repo();
		await putDeck(root, 'book', deckJson({ id: 'book', title: '제목' }));
		const saved = await commit();
		const shot = { action: 'shot', deck: 'book', stop: 0 } as const;
		for (const oid of ['HEAD', saved.slice(0, 10), saved.slice(0, 40)]) {
			expect(await run(oid, shot)).toMatchObject({ state: 'rejected', code: 'check-failed', commit: oid });
		}
		for (const command of [shot, { ...shot, deck: '../book' }, { ...shot, deck: 'absent' }, { ...shot, stop: -1 }]) {
			expect(await run(saved, command)).toMatchObject({ state: 'rejected', code: 'shot-input', commit: saved });
		}
		await putDeck(root, 'book', deckJson({
			id: 'book', title: '제목', segments: [{
				id: 'first', scene: 'full-image', sceneVersion: 3, seed: 1, props: { image: PROBE_IMAGE, caption: '그림', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 }, beats: []
			}]
		}));
		const missing = await commit();
		expect(await run(missing, { action: 'check' })).toMatchObject({
			state: 'checked', commit: missing, errors: [expect.stringContaining('media-missing')]
		});
		expect(await run(missing, shot)).toMatchObject({ state: 'rejected', commit: missing, code: 'check-failed' });
		await expect(stat(cacheDir)).rejects.toMatchObject({ code: 'ENOENT' });
	});

	it('완성된 파일마다 새 경로를 주고 소스 안의 캐시와 exports 링크를 거절한다', async () => {
		const { dir, cacheDir, root } = await repo();
		const bytes = new Uint8Array([1, 2]);
		const write = (cache: string) => writeCandidateShot(cache, [root], bytes);
		const files = await Promise.all([write(cacheDir), write(cacheDir)]);
		expect(new Set(files).size).toBe(2);
		for (const file of files) {
			expect(dirname(file)).toBe(join(cacheDir, 'exports'));
			expect(file).toMatch(/\.png$/);
			expect((await stat(file)).mode & 0o777).toBe(0o600);
			expect(await readFile(file)).toEqual(Buffer.from(bytes));
		}
		await expect(write(join(root, 'cache'))).rejects.toThrow();
		const other = join(dir, 'other');
		await mkdir(other);
		await symlink(root, join(other, 'exports'));
		const before = await readdir(root);
		await expect(write(other)).rejects.toThrow();
		expect(await readdir(root)).toEqual(before);
		const moved = join(dir, 'alias');
		await symlink(cacheDir, moved);
		await expect(write(moved)).rejects.toThrow();
		expect(await readdir(join(cacheDir, 'exports'))).toHaveLength(2);
	});
});

it('hub check는 빌더가 시한을 넘겼을 때 내용 검사 오류를 세지 않고 중단 이유를 돌려준다', async () => {
	const { run, commit } = await repo();
	const id = await commit();
	const timedOut = vi.spyOn(child, 'runJsonChild').mockResolvedValueOnce({
		ok: false, timedOut: true, message: 'private path', lingering: null
	});
	try {
		const result = await run(id, { action: 'check' });
		expect(result).toMatchObject({ state: 'rejected', code: 'check-unavailable', message: expect.stringContaining('제한 시간') });
		expect(JSON.stringify(result)).not.toContain('private path');
	} finally {
		timedOut.mockRestore();
	}
});

it('고정 세대와 자동 굽기는 내용 오류 대신 실행 시한이 지났음을 알린다', async () => {
	const { dir, root, cacheDir, commit } = await repo();
	const id = await commit();
	const timedOut = vi.spyOn(child, 'runJsonChild').mockResolvedValue({
		ok: false, timedOut: true, message: 'private path', lingering: null
	});
	try {
		const roots = { hubRoot: HUB, contentRoot: root };
		await expect(withPinnedGeneration({
			...roots, commit: id, scenes: [], testResources: false, signal: new AbortController().signal
		}, async () => true)).rejects.toThrow('고정 세대 빌드가 제한 시간을 넘겼습니다.');
		expect(await runAutoBake({ ...roots, cacheDir, id: 'talk', stagingDir: join(dir, 'stage') }))
			.toEqual({ ok: false, reason: 'failed', message: '자동 굽기가 제한 시간을 넘겼습니다.' });
		expect(timedOut.mock.calls.map(([request]) => request.timeoutMs)).toEqual([120_000, 120_000]);
	} finally {
		timedOut.mockRestore();
	}
});
