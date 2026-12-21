import { cp, mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { runAuthoring, type AuthoringCommand, type AuthoringResult } from '../../src/apps/hub-server/authoring.server.ts';
import { prepareMediaDeck } from '../helpers/bake-media.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { matchTextureColor, matchVideoColor } from '../helpers/color.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { deviceMedia, objectAt } from '../helpers/media-add.ts';
import { pixelChange, sampleRgb } from '../helpers/png.ts';

const shot = { action: 'shot', deck: 'media-colors', stop: 1 } as const;

function fileOf(result: AuthoringResult, commit: string, cache: string) {
	expect(result).toMatchObject({ state: 'shot', commit, file: expect.stringMatching(/\.png$/) });
	if (result.state !== 'shot') throw new Error('촬영한 그림이 없습니다.');
	expect(dirname(result.file)).toBe(join(cache, 'exports'));
	return result.file;
}

test('저장 뒤 검사와 촬영 도중 덱과 장면을 바꿔도 같은 커밋의 그림과 재생용 영상이 나온다', async ({ browserName }, info) => {
	test.setTimeout(180_000);
	const { dir, cleanup } = await tempDir('ph-authoring-media-');
	const tmp = process.env.TMPDIR;
	try {
		const root = join(dir, 'content');
		const scratch = join(dir, 'checks');
		const cacheDir = join(dir, 'cache');
		await mkdir(scratch);
		await mkdir(root);
		const git = gitIn(root);
		await git('init', '--quiet', '-b', 'draft');
		for (const file of ['package.json', 'pnpm-lock.yaml']) await cp(join(HUB, 'examples/content', file), join(root, file));
		const { play } = await prepareMediaDeck(root, dir);
		const deck = join(root, 'decks/media-colors/deck.json');
		const scene = join(root, 'scenes/probe-media/mount.ts');
		const deckText = await readFile(deck, 'utf8');
		// MOV 원본을 직접 재생해도 화면은 같을 수 있어 선택된 재생본 주소도 확인한다.
		const sceneText = (await readFile(scene, 'utf8')).replace('video.src = mediaUrl(clip);',
			`video.src = mediaUrl(clip); if (!video.src.endsWith('/media/${play}')) reject(new Error('재생본 주소 오류'));`);
		expect(sceneText).toContain(play);
		await writeFile(scene, sceneText);
		const save = async () => {
			await git('add', '--all');
			await git('commit', '--quiet', '-m', '작성');
			return (await git('rev-parse', 'HEAD')).trim();
		};
		const commit = await save();
		const input = {
			hubRoot: HUB, contentRoot: root, commit, cacheDir, testResources: false,
			captureEngine: browserName === 'webkit' ? 'webkit' : 'chromium'
		} as const;
		process.env.TMPDIR = scratch;
		const original = fileOf(await runAuthoring(input, shot), commit, cacheDir);
		const before = await readFile(original);
		expect(matchVideoColor(sampleRgb(before, { x: 160, y: 90, w: 320, h: 180 })).color).toBe('blue');
		const cell = (x: number, y: number) => matchTextureColor(sampleRgb(before, { x, y, w: 160, h: 90 })).color;
		expect([cell(720, 45), cell(1040, 45), cell(720, 225), cell(1040, 225)]).toEqual(['magenta', 'cyan', 'yellow', 'orange']);

		// 격리 사본을 꺼내기 시작하면 쓰는 쪽에서 작업 사본과 브랜치를 옮긴다.
		const whileRunning = async (command: AuthoringCommand, nextDeck: string, nextScene: string) => {
			let finished = false;
			const result = runAuthoring(input, command).finally(() => { finished = true; });
			try {
				await expect.poll(async () => (await readdir(scratch)).some((name) => name.startsWith('ph-write-'))).toBe(true);
				await writeFile(deck, nextDeck);
				await writeFile(scene, nextScene);
				expect(await save()).not.toBe(commit);
				expect(finished).toBe(false);
			} finally {
				await result;
			}
			expect((await readdir(scratch)).filter((name) => name.startsWith('ph-write-'))).toEqual([]);
			return result;
		};
		const check = await whileRunning({ action: 'check' }, '{', '장면 오류');
		expect(check).toEqual({ state: 'checked', commit, errors: [] });
		const green = deckText.replace('2500', '1500');
		const white = sceneText.replace('rgb(0, 0, 0)', 'rgb(255, 255, 255)');
		const after = fileOf(await whileRunning(shot, green, white), commit, cacheDir);
		expect(after).not.toBe(original);
		const captured = await readFile(after);
		const change = pixelChange(before, captured);
		expect(change).toEqual({ pixels: 0, channel: 0 });
		expect(await readFile(deck, 'utf8')).toBe(green);
		expect(await readFile(scene, 'utf8')).toBe(white);
		await writeFile(info.outputPath('original.png'), before);
		await writeFile(info.outputPath('during.png'), captured);
		// 실제 새 커밋을 찍으면 덱의 다른 시각과 바뀐 장면 배경색이 모두 드러나야 한다.
		const latest = (await git('rev-parse', 'HEAD')).trim();
		const current = fileOf(await runAuthoring({ ...input, commit: latest }, shot), latest, cacheDir);
		const changed = await readFile(current);
		expect(matchVideoColor(sampleRgb(changed, { x: 160, y: 90, w: 320, h: 180 })).color).toBe('green');
		const background = { x: 40, y: 600, w: 1200, h: 60 };
		expect(sampleRgb(captured, background)).toEqual([0, 0, 0]);
		expect(sampleRgb(changed, background)).toEqual([255, 255, 255]);
		await writeFile(info.outputPath('latest.png'), changed);
		await writeFile(info.outputPath('comparison.json'), JSON.stringify({ check, latest, play, change, next: pixelChange(before, changed) }));
		await writeFile(scene, sceneText.replace('if (!video.src.endsWith', 'if (video.src.endsWith'));
		const failed = await save();
		expect(await runAuthoring({ ...input, commit: failed }, shot)).toMatchObject({
			state: 'rejected', code: 'shot-failed', commit: failed, message: expect.stringContaining('정지 자리 0')
		});
		await unlink(objectAt(deviceMedia(root), play));
		expect(await runAuthoring(input, shot)).toMatchObject({
			state: 'rejected', code: 'check-failed', commit, message: expect.stringContaining('media-derived-missing')
		});
		expect(await readdir(join(cacheDir, 'exports'))).toHaveLength(3);
		expect(await readFile(original)).toEqual(before);
		await expect(stat(join(root, 'node_modules'))).rejects.toMatchObject({ code: 'ENOENT' });
	} finally {
		if (tmp === undefined) delete process.env.TMPDIR;
		else process.env.TMPDIR = tmp;
		await cleanup();
	}
});
