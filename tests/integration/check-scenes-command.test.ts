// pnpm check:scenes 의 본체(checkScenesMain)가 빌드한 세대에서 그려 볼 장면을 고르고 결과를 알리는 길. 실제 빌더로 시험용
// 내용의 복사본을 빌드하고, 그려 보는 일은 가짜에 맡긴다(브라우저가 필요 없다). 실제 Chrome 으로 그리는 것은 e2e 가 본다.
// 덱이 가리키는 매체가 빠졌는지 보는 검사는 명령이 쓰는 것 그대로 건다.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { checkMedia } from '../../src/apps/cli/check-media.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { checkScenesMain, type CheckMedia, type CheckScenes } from '../../src/slices/stage-build/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { copyFixtureContent } from '../helpers/content.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { PROBE_IMAGE, PROBE_VIDEO } from '../helpers/media.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
	for (const cleanup of cleanups.toReversed()) await cleanup();
});
afterEach(() => {
	vi.restoreAllMocks();
});

type ListScenes = Parameters<typeof checkScenesMain>[4];

const MODULE = pathToFileURL(join(HUB, 'package.json')).href;

// 받은 장면을 모두 통과로 치고, 미리보기가 null 인 장면만 건너뛴 것으로 적는 가짜. 무엇을 그리라고 받았는지 남긴다
const fakeDraw = (): { draw: CheckScenes; asked: string[][] } => {
	const asked: string[][] = [];
	const draw: CheckScenes = async (o) => {
		asked.push(o.scenes);
		return { ok: true, failures: [], skipped: o.scenes.filter((id) => o.manifest.scenes[id]?.preview === null) };
	};
	return { draw, asked };
};

async function content(): Promise<string> {
	const copy = await copyFixtureContent();
	cleanups.push(copy.cleanup);
	return copy.root;
}

/** 표준 출력에 쓴 글을 모으며 명령의 본체를 돌린다. 매체 검사는 주지 않으면 명령이 쓰는 것이다 */
async function run(
	root: string,
	listScenes: ListScenes,
	draw: CheckScenes,
	media: CheckMedia = checkMedia
): Promise<{ code: number; output: string }> {
	const lines: string[] = [];
	vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
		lines.push(String(chunk));
		return true;
	});
	const code = await checkScenesMain(['--content', root], {}, HUB, MODULE, listScenes, HUB_THEME_CONTRACT, draw, media);
	return { code, output: lines.join('') };
}

/** 매체 칸 하나에 그 참조를 둔 구간 */
const mediaSegment = (id: string, ref: string) => ({ id, scene: 'media-card', sceneVersion: 1, seed: 1, props: { image: ref }, beats: [] });

const hexOf = (ref: string): string => ref.slice('media:'.length);
const metaPath = (hex: string): string => `media/meta/${hex.slice(0, 2)}/${hex}.json`;
const objectPath = (hex: string): string => `media/objects/${hex.slice(0, 2)}/${hex}`;

describe('pnpm check:scenes 의 본체', { timeout: 300_000 }, () => {
	it('시험용 내용에서는 그 폴더의 장면만 그리라고 넘기고, 미리보기가 없는 장면은 건너뛴 것으로 알리며 통과한다', async () => {
		const { draw, asked } = fakeDraw();
		const ran = await run(await content(), scanScenes, draw);
		expect(ran.output).toContain('그려 보는 검사: 통과');
		expect(ran.code).toBe(0);
		expect(asked).toHaveLength(1);
		expect(asked[0]).toContain('sample-card');
		expect(asked[0]).toContain('raw-canvas');
		expect(asked[0]).not.toContain('title');
		expect(ran.output).toMatch(/그려 보지 않은 장면 \d+개: [a-z0-9, -]*raw-canvas/);
	});

	it('그려 볼 장면은 빌드가 읽은 장면 목록으로 고른다. 목록을 다시 읽으면 다른 목록이 와도 그것을 쓰지 않는다', async () => {
		const root = await content();
		let calls = 0;
		// 빌드한 뒤의 읽기는 sample-card 가 빠지고 미리보기가 없던 raw-canvas 에 미리보기가 생긴 목록을 준다(빌드 도중 파일이 바뀐 꼴)
		const listScenes: ListScenes = async (roots) => {
			calls += 1;
			const listed = await scanScenes(roots);
			if (calls === 1 || !listed.ok) return listed;
			const scenes = listed.list.scenes
				.filter((scene) => scene.id !== 'sample-card')
				.map((scene) => (scene.id === 'raw-canvas' ? { ...scene, preview: join(scene.dir, 'preview.json') } : scene));
			return { ...listed, list: { scenes } };
		};
		const { draw, asked } = fakeDraw();
		const ran = await run(root, listScenes, draw);
		expect(ran.output).toContain('그려 보는 검사: 통과');
		expect(ran.code).toBe(0);
		expect(asked).toHaveLength(1);
		expect(asked[0]).toContain('sample-card');
		// 빌드한 세대에서 raw-canvas 는 미리보기가 없다. 빌드한 목록으로 보면 건너뛴 통과이고, 다시 읽은 목록으로 보면 null 미리보기의 실패다
		expect(ran.output).toMatch(/그려 보지 않은 장면 \d+개: [a-z0-9, -]*raw-canvas/);
		expect(ran.output).not.toContain('[render-failed] raw-canvas');
	});

	it('빌드가 장면 목록을 읽지 못하면 그려 보지 않고 실패로 끝낸다(그릴 것이 없는 통과로 두지 않는다)', async () => {
		const root = await content();
		for (const listScenes of [
			async (): ReturnType<ListScenes> => ({ ok: false, skipped: [], errors: [{ scene: null, message: 'scenes/ 를 읽지 못했다' }] }),
			async (): ReturnType<ListScenes> => {
				throw new Error('EACCES: scenes/');
			}
		]) {
			const { draw, asked } = fakeDraw();
			const ran = await run(root, listScenes, draw).catch((error: unknown) => ({ code: null, output: String(error) }));
			expect(ran.output).toContain('scenes/');
			expect(ran.output).not.toContain('그려 보는 검사: 통과');
			expect(ran.code).not.toBe(0);
			expect(asked).toEqual([]);
			vi.restoreAllMocks();
		}
	});

	it('값이 null 인 preview.json 은 미리보기가 없는 장면처럼 건너뛰지 않고 그리지 못한 장면으로 실패한다', async () => {
		const root = await content();
		await writeFile(join(root, 'scenes/sample-card/preview.json'), 'null\n');
		const { draw } = fakeDraw();
		const ran = await run(root, scanScenes, draw);
		expect(ran.output).toMatch(/^\[render-failed\] sample-card: .*preview\.json/m);
		expect(ran.output).toContain('그려 보는 검사: 실패(찾은 것 1건)');
		expect(ran.output).not.toMatch(/그려 보지 않은 장면[^\n]*sample-card/);
		expect(ran.code).toBe(1);
	});
});

describe('pnpm check:scenes 의 매체 검사', { timeout: 300_000 }, () => {
	it('덱이 가리키는 매체의 바이트와 메타 파일이 모두 있으면 본 덱과 매체의 수를 알리며 통과한다', async () => {
		const root = await content();
		await putDeck(root, 'album', deckJson({ id: 'album', title: '앨범', segments: [mediaSegment('one', PROBE_IMAGE), mediaSegment('two', PROBE_VIDEO), mediaSegment('again', PROBE_IMAGE)] }));
		await putDeck(root, 'plain', deckJson({ id: 'plain', title: '글만' }));
		const ran = await run(root, scanScenes, fakeDraw().draw);
		expect(ran.output).toContain('매체 검사: 통과(덱 2개가 가리키는 매체 2개)');
		expect(ran.output).toContain('check:scenes: 통과');
		expect(ran.code).toBe(0);
	});

	it('제외한 장만 쓰는 누락 매체는 알리고 포함한 장도 쓰면 계속 막는다', async () => {
		const root = await content();
		const ref = 'media:' + 'f'.repeat(64);
		const skip = { ...mediaSegment('gone', ref), skip: true };
		const album = (image: string) => deckJson({ id: 'album', title: '앨범', segments: [skip, mediaSegment('show', image)] });
		await putDeck(root, 'album', album(PROBE_IMAGE));
		const warning = await run(root, scanScenes, fakeDraw().draw);
		expect(warning.code, warning.output).toBe(0);
		expect(warning.output).toContain('제외한 슬라이드의 누락 매체 1건');
		await putDeck(root, 'album', album(ref));
		const blocked = await run(root, scanScenes, fakeDraw().draw);
		expect(blocked.code).toBe(1);
		expect(blocked.output).toContain('[media-missing] 덱 album 구간 show');
		expect(blocked.output).not.toContain('[media-missing] 덱 album 구간 gone');
	});

	it('이 기기에 바이트가 없는 매체와 메타 파일이 없는 매체를 덱 id, 구간 id 와 함께 알리고 실패한다', async () => {
		const root = await content();
		const [image, video] = [hexOf(PROBE_IMAGE), hexOf(PROBE_VIDEO)];
		const nowhere = 'f'.repeat(64);
		await putDeck(root, 'album', deckJson({ id: 'album', title: '앨범', segments: [mediaSegment('cover', PROBE_IMAGE), mediaSegment('clip', PROBE_VIDEO)] }));
		await putDeck(root, 'ghost', deckJson({ id: 'ghost', title: '없는 매체', segments: [mediaSegment('gone', `media:${nowhere}`)] }));
		// 그림은 메타 파일만 없고(바이트는 있다), 영상은 바이트만 없다(메타 파일은 받았다)
		await rm(join(root, metaPath(image)));
		await rm(join(root, objectPath(video)));
		const ran = await run(root, scanScenes, fakeDraw().draw);
		const lines = ran.output.split('\n');
		expect(lines).toContainEqual(expect.stringMatching(new RegExp(`^\\[media-meta-missing\\] 덱 album 구간 cover: media:${image} 의 메타 파일이 이 내용 폴더에 없다\\(${metaPath(image)}\\)`)));
		const clip = lines.find((line) => line.startsWith(`[media-missing] 덱 album 구간 clip: media:${video} 의 바이트가 이 기기에 없다.`));
		expect(clip).toBeDefined();
		expect(clip).not.toContain('메타 파일');
		expect(lines).toContainEqual(expect.stringMatching(new RegExp(`^\\[media-missing\\] 덱 ghost 구간 gone: media:${nowhere} 의 바이트가 이 기기에 없다\\. 메타 파일\\(${metaPath(nowhere)}\\)도 없다\\.`)));
		expect(ran.output).toContain('매체 검사: 실패(찾은 것 3건)');
		// 빌드와 그려 보는 검사가 통과해도 명령은 실패다
		expect(ran.output).toContain('그려 보는 검사: 통과');
		expect(ran.output).toContain('check:scenes: 실패');
		expect(ran.code).toBe(1);
	});

	it('관계 파일이 가리키는 파생본의 바이트나 메타 파일이 없으면 원본, 역할과 함께 알리고 실패한다', async () => {
		const root = await content();
		const [image, video] = [hexOf(PROBE_IMAGE), hexOf(PROBE_VIDEO)];
		const nowhere = 'f'.repeat(64);
		const relate = async (name: string): Promise<void> => {
			await mkdir(join(root, 'media/derived', video), { recursive: true });
			await writeFile(join(root, 'media/derived', video, name), '{}\n');
		};
		await putDeck(root, 'film', deckJson({ id: 'film', title: '영상', segments: [mediaSegment('clip', PROBE_VIDEO)] }));

		// 쓸 파생본의 바이트와 메타 파일이 있으면 통과한다. 그 뒤의 차례에 빠진 것이 있어도 플레이어가 쓰지 않으므로 알리지 않는다
		await relate(`play.v2.${image}.json`);
		await relate(`play.v1.${nowhere}.json`);
		const fine = await run(root, scanScenes, fakeDraw().draw);
		expect(fine.output).toContain('매체 검사: 통과(덱 1개가 가리키는 매체 1개)');
		expect(fine.code).toBe(0);

		// 재생용: 쓸 차례의 맨 앞 것부터 바이트가 이 기기에 하나도 없다. 포스터: 바이트는 있는데 메타 파일이 없다
		await rm(join(root, 'media/derived', video, `play.v2.${image}.json`));
		await relate(`poster.v1.${image}.json`);
		await rm(join(root, metaPath(image)));
		const ran = await run(root, scanScenes, fakeDraw().draw);
		const lines = ran.output.split('\n');
		expect(lines).toContainEqual(
			`[media-derived-missing] 덱 film 구간 clip: media:${video} 의 파생본(play)의 바이트가 이 기기에 없다. 메타 파일(${metaPath(nowhere)})도 없다. ` +
				'원본 파일을 들이기 명령(.hub/media-add)으로 다시 넣는다(파생본을 다시 만든다)'
		);
		expect(lines).toContainEqual(
			`[media-derived-meta-missing] 덱 film 구간 clip: media:${video} 의 파생본(poster) media:${image} 의 메타 파일이 이 내용 폴더에 없다(${metaPath(image)}). ` +
				'원본 파일을 들이기 명령(.hub/media-add)으로 다시 넣고 그 메타 파일을 커밋에 담는다'
		);
		// 원본은 온전하다. 찾은 것은 파생본 둘뿐이다
		expect(ran.output).not.toContain('[media-missing]');
		expect(ran.output).not.toContain('[media-meta-missing]');
		expect(ran.output).toContain('매체 검사: 실패(찾은 것 2건)');
		expect(ran.output).toContain('check:scenes: 실패');
		expect(ran.code).toBe(1);
	});

	it('읽지 못한 덱은 가리키는 매체를 보지 못한 것이라 실패로 알린다', async () => {
		const root = await content();
		await putDeck(root, 'broken', '{ "segments": [');
		await putDeck(root, 'fine', deckJson({ id: 'fine', title: '멀쩡한 덱', segments: [mediaSegment('cover', PROBE_IMAGE)] }));
		const ran = await run(root, scanScenes, fakeDraw().draw);
		expect(ran.output).toMatch(/^\[deck-unreadable\] 덱 broken: /m);
		expect(ran.output).toContain('매체 검사: 실패(찾은 것 1건)');
		expect(ran.code).toBe(1);
	});

	it('매체 검사를 돌리지 못하면 그 까닭을 알리고 실패한다. 다른 갈래의 결과는 그대로 알린다', async () => {
		const failing: CheckMedia = async () => {
			throw new Error('git 을 띄우지 못했다');
		};
		const ran = await run(await content(), scanScenes, fakeDraw().draw, failing);
		expect(ran.output).toContain('그려 보는 검사: 통과');
		expect(ran.output).toContain('매체 검사: 실패. 검사를 돌리지 못했다: git 을 띄우지 못했다');
		expect(ran.output).toContain('check:scenes: 실패');
		expect(ran.code).toBe(1);
	});
});
