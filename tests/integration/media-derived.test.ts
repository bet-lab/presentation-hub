// 영상과 그림을 들일 때 만드는 파생본과 그 관계 파일, 그리고 플레이어와 굽기가 쓸 파생본을 고르는 일.
// ffmpeg 로 만든 작은 진짜 영상을 예제 내용을 git 리포로 만든 임시 내용 리포의 워크트리에 들여 본다. 허브 리포 노릇은 임시
// 리포가 한다(이 허브 리포에는 쓰지 않는다). 먼저 pnpm build 가 있어야 한다.
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, readFile, rename, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMedia, checkDeckMedia, ENCODING, openMediaShelf, type AddMediaJson, type EncodingJson } from '../../src/slices/media/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, isFile, listFiles, tempDir } from '../helpers/build.ts';
import { gitIn, type ContentRepo } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { linkContent, run } from '../helpers/hub-commands.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import {
	added,
	clip,
	deviceMedia,
	fakeHubRepo,
	fakeMedia,
	mediaFiles,
	metaAt,
	metaPath,
	MP4_HEAD,
	objectAt,
	onlyRelation,
	PNG_HEAD,
	refused,
	relationsOf,
	rewrapped,
	sha256,
	soundOnly,
	tempContentRepo,
	type Cleanups
} from '../helpers/media-add.ts';
import { worktreeChanges, worktreeSnapshot } from '../helpers/worktree.ts';

const cleanups: Cleanups = [];
/** 시험용 영상을 만드는 임시 폴더 */
let work = '';

beforeAll(async () => {
	const tmp = await tempDir('ph-media-clips-');
	cleanups.push(tmp.cleanup);
	work = tmp.dir;
});

afterAll(async () => {
	for (const cleanup of cleanups.toReversed()) await cleanup();
});

/** 이 기기의 ffmpeg 에 WebP 인코더(libwebp)가 있는가 */
const HAS_WEBP_ENCODER = / libwebp /.test((await run('ffmpeg', ['-hide_banner', '-encoders'], HUB)).output);

const BLUE = '0x3366cc';
const RED = '0xcc3366';
const GREEN = '0x33cc66';

const repo = (): Promise<ContentRepo> => tempContentRepo(cleanups);
const files = (entries: Record<string, Uint8Array | string>): ReturnType<typeof mediaFiles> => mediaFiles(cleanups, entries);

/** reports 를 주면 들이는 동안 알린 줄을 거기에 모은다 */
const add = (
	contentDir: string,
	paths: string[],
	o: { hubRoot?: string; source?: string | null; encoding?: EncodingJson; reports?: string[] } = {}
): Promise<AddMediaJson> =>
	addMedia(
		{ contentDir, hubRoot: o.hubRoot ?? HUB, files: paths, source: o.source ?? null, encoding: o.encoding ?? ENCODING },
		{ readCheckout, report: (line) => void o.reports?.push(line) }
	);

/** 워크트리에 새 파일로 생겼을 때 worktreeChanges 가 적는 줄 */
const created = (paths: readonly string[]): string[] =>
	paths.flatMap((path) => [`git status 에 새로 나타났다: ?? ${path}`, `새로 생겼다: ${path}`]).toSorted();

/** 파일이 그대로인지 견줄 값(고친 때와 색인 번호) */
const stamp = async (path: string): Promise<[number, number]> => {
	const info = await stat(path);
	return [info.mtimeMs, info.ino];
};

/** ffprobe 가 적은 값들(줄마다 하나) */
async function probe(file: string, args: string[]): Promise<string[]> {
	const ran = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', ...args, '-of', 'csv=p=0', file], HUB);
	if (ran.code !== 0) throw new Error(`ffprobe 가 실패했다(종료 코드 ${ran.code}).\n${ran.output}`);
	return ran.output.split('\n').map((line) => line.trim()).filter((line) => line !== '');
}

describe('영상의 파생본 만들기', { timeout: 180_000 }, () => {
	it('영상을 들이면 재생용 파생본과 포스터가 매체로 들어가고, 워크트리에는 메타 파일과 관계 파일만 생긴다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const video = await clip(work, [BLUE, RED, GREEN], { sound: true });
		const original = sha256(video);
		const from = await files({ 'talk.mp4': video });
		const before = await worktreeSnapshot(draft);
		const reports: string[] = [];
		const result = added(await add(draft, [from.path('talk.mp4')], { reports }));

		// 덱이 가리키는 것은 원본이다. 파생본은 참조로 알리지 않는다
		expect(result.added).toEqual([{ name: 'talk.mp4', ref: `media:${original}`, type: 'video/mp4', size: video.length }]);
		expect(reports).toEqual(['영상의 파생본(재생용, 포스터)을 만든다: talk.mp4']);
		const [play, poster] = [await onlyRelation(draft, original, 'play'), await onlyRelation(draft, original, 'poster')];
		expect([play.version, poster.version]).toEqual([1, 1]);
		// 커밋에 담을 것: 원본의 메타 파일, 파생본마다 메타 파일과 관계 파일
		expect(result.commit).toEqual([metaPath(original), metaPath(play.sha), play.path, metaPath(poster.sha), poster.path]);
		expect(worktreeChanges(before, await worktreeSnapshot(draft)).toSorted()).toEqual(created(result.commit));
		// 관계 파일의 내용은 빈 객체다. 사실은 경로에 있다
		for (const one of [play, poster]) expect(await readFile(join(draft, one.path), 'utf8')).toBe('{}\n');

		// 파생본도 해시 이름의 매체다. 바이트는 기기의 매체 폴더에, 메타 파일은 워크트리에 있다
		const media = deviceMedia(content.root);
		expect((await readFile(objectAt(media, original))).equals(video)).toBe(true);
		const [playBytes, posterBytes] = [await readFile(objectAt(media, play.sha)), await readFile(objectAt(media, poster.sha))];
		expect(sha256(playBytes)).toBe(play.sha);
		expect(sha256(posterBytes)).toBe(poster.sha);
		expect(await readFile(metaAt(draft, play.sha), 'utf8')).toBe(
			`{\n\t"sha256": "${play.sha}",\n\t"size": ${playBytes.length},\n\t"type": "video/mp4"\n}\n`
		);
		expect(JSON.parse(await readFile(metaAt(draft, poster.sha), 'utf8'))).toEqual({ sha256: poster.sha, size: posterBytes.length, type: 'image/jpeg' });
		expect(await readdir(join(media, 'tmp'))).toEqual([]);

		// 재생용은 H.264(yuv420p)에 소리는 AAC 이고, 색인(moov)이 바이트(mdat)보다 앞에 있다
		expect(await probe(objectAt(media, play.sha), ['-show_entries', 'stream=codec_name,pix_fmt,width,height'])).toEqual(['h264,64,36,yuv420p']);
		const sound = await run('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', objectAt(media, play.sha)], HUB);
		expect(sound.output.trim()).toBe('aac');
		expect(playBytes.indexOf('moov')).toBeGreaterThan(0);
		expect(playBytes.indexOf('moov')).toBeLessThan(playBytes.indexOf('mdat'));
		// 1.5초 영상에 키프레임이 0.5초마다 있다
		const keyframes = await probe(objectAt(media, play.sha), ['-skip_frame', 'nokey', '-show_entries', 'frame=pts_time']);
		// 줄의 첫 칸이 시각이다(첫 프레임의 줄에는 덧붙은 칸이 있다)
		expect(keyframes.map((line) => Number(line.split(',')[0]))).toEqual([0, 0.5, 1]);
		// 포스터는 첫 프레임 크기의 JPEG 다
		expect(await probe(objectAt(media, poster.sha), ['-show_entries', 'stream=codec_name,width,height'])).toEqual(['mjpeg,64,36']);
	});

	it('같은 영상을 다시 넣으면 파생본을 다시 만들지 않고, 관계 파일이 없는 브랜치에서 넣으면 같은 이름으로 다시 만든다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const video = await clip(work, [BLUE]);
		const original = sha256(video);
		const from = await files({ 'talk.mp4': video });
		const first = added(await add(draft, [from.path('talk.mp4')]));
		const [play, poster] = [await onlyRelation(draft, original, 'play'), await onlyRelation(draft, original, 'poster')];
		const kept = [
			...[play.sha, poster.sha].flatMap((sha) => [objectAt(deviceMedia(content.root), sha), metaAt(draft, sha)]),
			...[play.path, poster.path].map((path) => join(draft, path))
		];
		const stamps = (): Promise<[number, number][]> => Promise.all(kept.map(stamp));
		const before = await stamps();

		const reports: string[] = [];
		const second = added(await add(draft, [from.path('talk.mp4')], { reports }));
		expect(second).toEqual(first);
		expect(reports).toEqual([]);
		expect(await stamps()).toEqual(before);

		// 다른 브랜치의 워크트리에는 관계 파일이 아직 없다. 다시 만들지만 같은 기기의 같은 ffmpeg 라 같은 바이트이고, 같은 이름이다
		const other = await content.addWorktree('other', 'other');
		const third = added(await add(other, [from.path('talk.mp4')], { reports }));
		expect(reports).toHaveLength(1);
		expect(third).toEqual(first);
		expect(await stamps()).toEqual(before);
		expect(await readdir(join(deviceMedia(content.root), 'tmp'))).toEqual([]);

		// 두 브랜치가 같은 영상을 저마다 커밋해 합쳐도 충돌하지 않는다
		for (const worktree of [draft, other]) {
			const git = gitIn(worktree);
			await git('add', '--', ...first.commit);
			await git('commit', '--quiet', '-m', 'video');
		}
		await gitIn(draft)('merge', '--quiet', '--no-edit', 'other');
		expect(await gitIn(draft)('status', '--porcelain')).toBe('');
		expect((await relationsOf(draft, original)).map((one) => one.path)).toEqual([play.path, poster.path]);
	});

	it('첫 프레임이 같은 두 영상은 같은 포스터를 가리키고, 그릇만 다른 두 영상은 재생용도 같다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const short = await clip(work, [BLUE]);
		const long = await clip(work, [BLUE, RED]);
		const moved = await rewrapped(work, short);
		const from = await files({ 'short.mp4': short, 'long.mp4': long, 'short.mov': moved });
		const result = added(await add(draft, [from.path('short.mp4'), from.path('long.mp4'), from.path('short.mov')]));
		expect(result.added.map((one) => one.type)).toEqual(['video/mp4', 'video/mp4', 'video/quicktime']);
		const [a, b, c] = [sha256(short), sha256(long), sha256(moved)];
		expect(new Set([a, b, c]).size).toBe(3);
		const poster = { a: await onlyRelation(draft, a, 'poster'), b: await onlyRelation(draft, b, 'poster'), c: await onlyRelation(draft, c, 'poster') };
		const play = { a: await onlyRelation(draft, a, 'play'), b: await onlyRelation(draft, b, 'play'), c: await onlyRelation(draft, c, 'play') };
		expect([poster.b.sha, poster.c.sha]).toEqual([poster.a.sha, poster.a.sha]);
		expect(play.c.sha).toBe(play.a.sha);
		expect(play.b.sha).not.toBe(play.a.sha);
		const shelf = openMediaShelf({ contentRoot: draft, hubRoot: HUB }, { readCheckout });
		const uses = [{ ref: `media:${a}`, pixels: false }, { ref: `media:${c}`, pixels: true }];
		expect(await shelf.selectForBake({ contentRoot: draft, uses })).toEqual({
			media: [{ ref: `media:${play.a.sha}`, pixels: true }],
			aliases: { [a]: play.a.sha, [c]: play.a.sha }
		});
		// 같은 파생본의 메타 파일은 하나이고 커밋 목록에 한 번만 적는다. 관계 파일은 원본마다 있다
		expect(new Set(result.commit).size).toBe(result.commit.length);
		expect(result.commit).toEqual(expect.arrayContaining([metaPath(poster.a.sha), poster.a.path, poster.b.path, poster.c.path, play.a.path, play.c.path]));
		expect(result.commit).toHaveLength(3 + 2 + 1 + 6);
		expect(await listFiles(join(deviceMedia(content.root), 'objects'))).toHaveLength(3 + 2 + 1);
	});

	it('정책의 판을 올려 다시 들이면 새 판의 관계 파일이 더해지고, 덱 파일과 옛 관계 파일은 그대로다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const video = await clip(work, [BLUE]);
		const original = sha256(video);
		const from = await files({ 'talk.mp4': video });
		added(await add(draft, [from.path('talk.mp4')]));
		await putDeck(draft, 'film', deckJson({ id: 'film', title: '영상', segments: [{ id: 'one', scene: 'pan-board', sceneVersion: 1, seed: 1, props: { clip: `media:${original}` }, beats: [] }] }));
		const before = await worktreeSnapshot(draft);

		const reports: string[] = [];
		const next: EncodingJson = { ...ENCODING, version: 2 };
		const second = added(await add(draft, [from.path('talk.mp4')], { encoding: next, reports }));
		// 옛 판의 파생본은 다시 쓰지 않고 새로 만든다
		expect(reports).toHaveLength(1);
		const relations = await relationsOf(draft, original);
		expect(relations.map((one) => `${one.role}.v${one.version}`)).toEqual(['play.v1', 'play.v2', 'poster.v1', 'poster.v2']);
		const fresh = relations.filter((one) => one.version === 2);
		const [play, poster] = fresh;
		if (play === undefined || poster === undefined) throw new Error('새 판의 관계 파일이 없다');
		expect(second.commit).toEqual([metaPath(original), metaPath(play.sha), play.path, metaPath(poster.sha), poster.path]);
		// 워크트리에 더해진 것은 새 판의 관계 파일뿐이다(같은 인자라 바이트가 같아 메타 파일은 있던 것이다). 덱 파일은 바이트 그대로다
		expect(worktreeChanges(before, await worktreeSnapshot(draft)).toSorted()).toEqual(created(fresh.map((one) => one.path)));

		// 그 판으로 다시 넣거나, 앞선 판의 허브로 넣어도 다시 만들지 않는다(쓸 것은 판이 가장 큰 것이다)
		for (const encoding of [next, ENCODING]) {
			const again: string[] = [];
			expect(added(await add(draft, [from.path('talk.mp4')], { encoding, reports: again })).commit).toEqual(second.commit);
			expect(again).toEqual([]);
		}
		expect(await relationsOf(draft, original)).toEqual(relations);
	});

	it('허브의 예제 내용 폴더에서는 파생본의 바이트도 그 폴더의 media/objects/ 에 쓰고 원본의 출처를 적는다', async () => {
		const hub = await fakeHubRepo(cleanups);
		const video = await clip(work, [RED]);
		const original = sha256(video);
		const from = await files({ 'talk.mp4': video });
		const result = added(await add(hub.example, [from.path('talk.mp4')], { hubRoot: hub.root, source: '직접 만든 것' }));
		const [play, poster] = [await onlyRelation(hub.example, original, 'play'), await onlyRelation(hub.example, original, 'poster')];
		const objectPath = (sha: string): string => `media/objects/${sha.slice(0, 2)}/${sha}`;
		expect(result.commit).toEqual([
			...[metaPath(original), objectPath(original)],
			...[metaPath(play.sha), objectPath(play.sha), play.path],
			...[metaPath(poster.sha), objectPath(poster.sha), poster.path]
		]);
		for (const sha of [play.sha, poster.sha]) {
			expect(sha256(await readFile(join(hub.example, objectPath(sha))))).toBe(sha);
			expect(JSON.parse(await readFile(metaAt(hub.example, sha), 'utf8'))).toMatchObject({ sha256: sha, source: '직접 만든 것' });
		}
		// 생긴 것은 git 이 추적하는 자리의 그 파일들뿐이다. 기기의 매체 폴더는 쓰지 않는다
		expect((await hub.git('status', '--porcelain', '--untracked-files=all')).trim().split('\n').toSorted()).toEqual(
			result.commit.map((path) => `?? examples/content/${path}`).toSorted()
		);
		expect(await listFiles(join(hub.root, '.git/hub'))).toEqual([]);
		expect(await readdir(join(hub.example, 'media/tmp'))).toEqual([]);
	});
});

describe('영상을 들이지 못하는 경우', { timeout: 180_000 }, () => {
	/** 거절하고 아무것도 쓰지 않았는지 본다. 거절한 글을 돌려준다 */
	const refusedUntouched = async (content: ContentRepo, draft: string, result: Promise<AddMediaJson>): Promise<string> => {
		const before = await worktreeSnapshot(draft);
		const message = refused(await result);
		expect(worktreeChanges(before, await worktreeSnapshot(draft)), message).toEqual([]);
		expect(await listFiles(join(deviceMedia(content.root), 'objects')), message).toEqual([]);
		return message;
	};

	it('ffmpeg 를 부르지 못하면 영상은 거절하고 설치하라고 알린다. 그림만이면 들인다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const from = await files({ 'figure.png': fakeMedia(PNG_HEAD), 'talk.mp4': await clip(work, [BLUE]) });
		const absent: EncodingJson = { ...ENCODING, ffmpeg: join(work, 'no-such-ffmpeg') };
		const message = await refusedUntouched(content, draft, add(draft, [from.path('figure.png'), from.path('talk.mp4')], { encoding: absent }));
		expect(message).toContain('영상을 들이려면 ffmpeg 가 있어야 한다');
		expect(message).toContain(absent.ffmpeg);
		expect(message).toContain('brew install ffmpeg');
		expect(message).toContain('아무것도 들이지 않았다');
		// 옮겨 쓰기 전에 거절한다. 매체 폴더를 만들지도 않았다
		expect(await listFiles(join(content.root, '.git/hub'))).toEqual([]);
		expect(added(await add(draft, [from.path('figure.png')], { encoding: absent })).added).toHaveLength(1);
	});

	it('원본은 한도 안이어도 재생용 파생본이 100 MiB를 넘으면 그 까닭을 알리고 아무것도 들이지 않는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const from = await files({ 'talk.mp4': await clip(work, [BLUE]) });
		const growing = join(work, 'growing-ffmpeg');
		await writeFile(growing, `#!/usr/bin/env node
			const args = process.argv.slice(2);
			require('node:child_process').execFileSync('ffmpeg', args, { stdio: 'inherit' });
			if (args.includes('libx264')) require('node:fs').truncateSync(args.at(-1), 104857601);
		`, { mode: 0o755 });
		const message = await refusedUntouched(content, draft, add(draft, [from.path('talk.mp4')], { encoding: { ...ENCODING, ffmpeg: growing } }));
		expect(message).toContain(`100.1 MiB 다: ${from.path('talk.mp4')} (재생용 파생본)`);
	});

	it('소리만 든 파일과 풀 수 없는 영상은 거절하고, 함께 넘긴 파일도 들이지 않는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const from = await files({
			'figure.png': fakeMedia(PNG_HEAD),
			'voice.mp4': await soundOnly(work),
			'broken.mp4': fakeMedia(MP4_HEAD, 50_000)
		});
		const voice = await refusedUntouched(content, draft, add(draft, [from.path('figure.png'), from.path('voice.mp4')]));
		expect(voice).toBe(`영상 트랙이 없어 들이지 않았다(소리만 든 파일이다): ${from.path('voice.mp4')}`);
		const broken = await refusedUntouched(content, draft, add(draft, [from.path('figure.png'), from.path('broken.mp4')]));
		expect(broken).toContain(`영상의 파생본(재생용)을 만들지 못해 들이지 않았다: ${from.path('broken.mp4')}\n`);
		expect(await readdir(join(deviceMedia(content.root), 'tmp'))).toEqual([]);
	});

	it('관계 파일을 둘 자리가 워크트리 밖을 가리키거나 폴더가 아니면 거절하고 원본도 걸지 않는다', async () => {
		const outside = await tempDir('ph-media-outside-');
		cleanups.push(outside.cleanup);
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const video = await clip(work, [GREEN]);
		const original = sha256(video);
		const from = await files({ 'talk.mp4': video });
		const dir = join(draft, 'media/derived', original);

		await mkdir(join(draft, 'media/derived'), { recursive: true });
		await symlink(outside.dir, dir);
		const linked = await refusedUntouched(content, draft, add(draft, [from.path('talk.mp4')]));
		expect(linked).toContain('허용한 폴더 밖이라 들이지 않았다');
		expect(linked).toContain('아무것도 들이지 않았다');
		expect(await listFiles(outside.dir)).toEqual([]);

		await rm(dir);
		await writeFile(dir, 'x');
		expect(await refusedUntouched(content, draft, add(draft, [from.path('talk.mp4')]))).toContain('폴더가 아닌 것이 그 자리에 있다');

		// 관계 파일 이름의 자리에 파일이 아닌 것이 있다. 이름은 다른 리포에 먼저 들여 알아낸다(같은 바이트가 나온다)
		const elsewhere = await repo();
		const scratch = await elsewhere.addWorktree('scratch', 'scratch');
		added(await add(scratch, [from.path('talk.mp4')]));
		const play = await onlyRelation(scratch, original, 'play');
		await rm(dir);
		await mkdir(join(draft, play.path), { recursive: true });
		const taken = await refusedUntouched(content, draft, add(draft, [from.path('talk.mp4')]));
		expect(taken).toContain(`관계 파일 자리에 파일이 아닌 것이 있다: ${join(draft, play.path)}`);
		expect(taken).toContain('있던 파일은 그대로 두었고 아무것도 들이지 않았다');
		expect(await isFile(metaAt(draft, original))).toBe(false);
		expect(await readdir(join(deviceMedia(content.root), 'tmp'))).toEqual([]);
	});

	it('파생본을 만드는 사이에 그 워크트리가 라이브의 브랜치로 바뀌면 거절하고 아무것도 쓰지 않는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const from = await files({ 'figure.png': fakeMedia(PNG_HEAD), 'talk.mp4': await clip(work, [BLUE]) });
		// main 을 비워 둔다. 리포의 첫 체크아웃이 main 을 쥐고 있으면 워크트리가 그리로 옮겨 가지 못한다
		await content.git('switch', '--quiet', '--detach');
		const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
		// 인코딩을 시작한다고 알리는 그때(파생본을 만들기 바로 전) 그 워크트리를 main 으로 옮긴다
		const toLive = (): void => void execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', draft, 'switch', '--quiet', 'main'], { env });
		const result = addMedia(
			{ contentDir: draft, hubRoot: HUB, files: [from.path('figure.png'), from.path('talk.mp4')], source: null, encoding: ENCODING },
			{ readCheckout, report: toLive }
		);
		const message = await refusedUntouched(content, draft, result);
		expect(message).toContain(`들이는 사이에 내용 폴더의 상태가 바뀌어 아무것도 들이지 않았다: ${draft}`);
		expect(message).toContain('라이브(main 을 체크아웃한 작업 공간)라 들이지 않았다');
		expect((await gitIn(draft)('branch', '--show-current')).trim()).toBe('main');
		expect(await readdir(join(deviceMedia(content.root), 'tmp'))).toEqual([]);
	});
});

/** 세 JPEG 의 크기 정보는 모두 읽히지만 뒤의 두 장은 sharp 의 기본 엄격도로 해독하지 못한다 */
async function jpegWarnings(): Promise<{ clean: Buffer; extra: Buffer; truncated: Buffer }> {
	const clean = await sharp({ create: { width: 80, height: 48, channels: 3, background: '#804020' } }).jpeg().toBuffer();
	const sof = clean.indexOf(Buffer.from([0xff, 0xc0]));
	if (sof < 0) throw new Error('JPEG 의 프레임 시작 표식이 없다');
	return {
		clean,
		extra: Buffer.concat([clean.subarray(0, sof), Buffer.from([1, 2, 3]), clean.subarray(sof)]),
		truncated: clean.subarray(0, -2)
	};
}

describe('JPEG 경고와 그림 파생본', () => {
	it('해독 경고가 나는 그림은 원본만 들이고 함께 넘긴 정상 그림은 두 후보를 만든다. 다시 들이면 빠진 역할만 재시도한다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const { clean, extra, truncated } = await jpegWarnings();
		const from = await files({ clean, extra, truncated });
		const paths = ['extra', 'clean', 'truncated'].map(from.path);
		const first = added(await add(draft, paths));
		const media = deviceMedia(content.root);
		const originals = [extra, clean, truncated].map(sha256);
		expect(first.added.map((item) => item.ref)).toEqual(originals.map((sha) => `media:${sha}`));
		const expected = await relationsOf(draft, sha256(clean));
		expect(expected.map((one) => one.role)).toEqual(['avif', 'webp']);
		expect(first.commit.toSorted()).toEqual([
			...originals.map(metaPath),
			...expected.flatMap((one) => [one.path, metaPath(one.sha)])
		].toSorted());
		const shelf = openMediaShelf({ contentRoot: draft, hubRoot: HUB }, { readCheckout });
		for (const bytes of [extra, truncated]) {
			expect(await sharp(bytes).metadata()).toMatchObject({ width: 80, height: 48, format: 'jpeg' });
			const hash = sha256(bytes);
			expect(await readFile(objectAt(media, hash))).toEqual(bytes);
			expect(await relationsOf(draft, hash)).toEqual([]);
			const uses = [{ ref: `media:${hash}`, pixels: false }];
			expect(await shelf.derived({ contentRoot: draft, uses })).toEqual([]);
			expect(await shelf.selectForBake({ contentRoot: draft, uses })).toEqual({ media: uses, aliases: { [hash]: hash } });
		}
		const decks = { decks: [{ id: 'photos', media: originals.map((sha256) => ({ segment: 'one', sha256 })) }], unreadable: [] };
		expect(await checkDeckMedia({ contentRoot: draft, hubRoot: HUB, decks }, { readCheckout })).toMatchObject({
			missing: [], derived: [], media: 3
		});
		const reports: string[] = [];
		expect(added(await add(draft, paths, { reports }))).toEqual(first);
		expect(reports.some((line) => line.includes('clean'))).toBe(false);
		for (const name of ['extra', 'truncated']) {
			for (const role of ['webp', 'avif']) {
				expect(reports.some((line) => line.includes(name) && line.includes(role))).toBe(true);
			}
		}
		expect(await listFiles(join(media, 'objects'))).toHaveLength(5);
		expect(await readdir(join(media, 'tmp'))).toEqual([]);
	});

	it('한 역할의 실패는 다른 기기에서 만든 정상 관계와 바이트를 바꾸지 않는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const { clean, extra } = await jpegWarnings();
		const from = await files({ clean, extra });
		added(await add(draft, [from.path('clean')]));
		const original = sha256(extra);
		const webp = await onlyRelation(draft, sha256(clean), 'webp');
		const dir = join(draft, 'media/derived', original);
		await mkdir(dir, { recursive: true });
		const relation = `media/derived/${original}/webp.v1.${webp.sha}.json`;
		await writeFile(join(draft, relation), '{}\n');
		const file = objectAt(deviceMedia(content.root), webp.sha);
		const before = await stamp(file);
		const result = added(await add(draft, [from.path('extra')]));
		expect(result.commit).toEqual([metaPath(original), metaPath(webp.sha), relation]);
		expect(await stamp(file)).toEqual(before);
		expect((await relationsOf(draft, original)).map((one) => one.role)).toEqual(['webp']);
		expect(await readdir(join(deviceMedia(content.root), 'tmp'))).toEqual([]);
	});

	it('함께 넘긴 정상 그림의 관계 파일을 쓸 수 없으면 원본도 등록하지 않는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const { clean, truncated } = await jpegWarnings();
		const from = await files({ clean, truncated });
		const blocked = join(draft, 'media/derived', sha256(clean));
		await mkdir(join(draft, 'media/derived'), { recursive: true });
		await writeFile(blocked, 'blocked');
		expect(refused(await add(draft, [from.path('truncated'), from.path('clean')]))).toContain(blocked);
		expect(await listFiles(join(deviceMedia(content.root), 'objects'))).toEqual([]);
		expect(await isFile(metaAt(draft, sha256(truncated)))).toBe(false);
		expect(await readdir(join(deviceMedia(content.root), 'tmp'))).toEqual([]);
	});
});

describe('실제 인코더가 만든 그림', { timeout: 180_000 }, () => {
	it('방향·투명도와 픽셀을 보존하고 두 번째 들이기는 재사용한다. 그림 판을 올려도 옛 관계를 남긴다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const image = await sharp({ create: { width: 61, height: 33, channels: 4, background: '#3366cc80' } })
			.withMetadata({ orientation: 6 }).png().toBuffer();
		const original = sha256(image);
		const from = await files({ 'photo.png': image });
		const paths = [from.path('photo.png')];
		const first = added(await add(draft, paths));
		const originalPixels = await sharp(image).autoOrient().raw().toBuffer();
		const media = deviceMedia(content.root);
		expect(await readFile(objectAt(media, original))).toEqual(image);
		for (const role of ['webp', 'avif']) {
			const one = await onlyRelation(draft, original, role);
			expect(one.version).toBe(1);
			expect(first.commit).toContain(one.path);
			const bytes = await readFile(objectAt(media, one.sha));
			expect(sha256(bytes)).toBe(one.sha);
			expect(JSON.parse(await readFile(metaAt(draft, one.sha), 'utf8'))).toEqual({ sha256: one.sha, size: bytes.length, type: `image/${role}` });
			const decoded = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
			expect(decoded.info).toMatchObject({ width: 33, height: 61, channels: 4 });
			expect(decoded.data.equals(originalPixels)).toBe(true);
		}
		const reports: string[] = [];
		expect(added(await add(draft, paths, { reports, encoding: { ...ENCODING, version: 2 } }))).toEqual(first);
		expect(reports).toEqual([]);
		added(await add(draft, paths, { encoding: { ...ENCODING, imageVersion: 2 } }));
		expect((await relationsOf(draft, original)).map((r) => [r.role, r.version])).toEqual([['avif', 1], ['avif', 2], ['webp', 1], ['webp', 2]]);
	});

	it('발표·굽기가 작은 그림을 함께 고른다. 픽셀을 읽으면 원본이고, 다른 그림이나 없는 바이트는 건너뛴다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const image = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#c04050' } }).png({ compressionLevel: 0 }).toBuffer();
		const original = sha256(image);
		const from = await files({ 'photo.png': image });
		added(await add(draft, [from.path('photo.png')]));
		const webp = await onlyRelation(draft, original, 'webp');
		const avif = await onlyRelation(draft, original, 'avif');
		const shelf = openMediaShelf({ contentRoot: draft, hubRoot: HUB }, { readCheckout });
		const ref = `media:${original}`;
		const wanted = { contentRoot: draft, uses: [{ ref, pixels: false }] };
		expect(await shelf.derived(wanted)).toEqual([{ original, play: webp.sha, poster: null }]);
		expect(await shelf.selectForBake(wanted)).toEqual({ media: [{ ref: `media:${webp.sha}`, pixels: false }], aliases: { [original]: webp.sha } });
		const texture = { ...wanted, uses: [...wanted.uses, { ref, pixels: true }] };
		expect(await shelf.derived(texture)).toEqual([]);
		expect(await shelf.selectForBake(texture)).toEqual({ media: [{ ref, pixels: true }], aliases: { [original]: original } });
		const media = deviceMedia(content.root);
		await unlink(objectAt(media, webp.sha));
		await unlink(metaAt(draft, avif.sha));
		const decks = { decks: [{ id: 'demo', media: [{ segment: 'one', sha256: original }] }], unreadable: [] };
		const check = await checkDeckMedia({ contentRoot: draft, hubRoot: HUB, decks }, { readCheckout });
		expect(check.derived).toMatchObject([{ role: 'avif', bytes: true, meta: false }, { role: 'webp', bytes: false, meta: true }]);
		expect((await shelf.selectForBake(wanted)).aliases).toEqual({ [original]: avif.sha });
		const other = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#000000' } }).avif().toBuffer();
		const otherSha = sha256(other);
		await mkdir(join(media, 'objects', otherSha.slice(0, 2)), { recursive: true });
		await writeFile(objectAt(media, otherSha), other);
		await writeFile(join(draft, 'media/derived', original, `avif.v3.${otherSha}.json`), '{}\n');
		expect((await shelf.selectForBake(wanted)).aliases).toEqual({ [original]: original });
	});

	it('원본보다 작은 후보가 없으면 풀지 않고, 동시·반복 요청은 원본과 가장 작은 후보만 한 번씩 푼다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const png = await sharp({ create: { width: 512, height: 384, channels: 3, background: '#804020' } }).png({ compressionLevel: 0 }).toBuffer();
		const tiny = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#0033ff' } }).webp({ lossless: true }).toBuffer();
		const from = await files({ png, tiny });
		added(await add(draft, [from.path('png'), from.path('tiny')]));
		const original = sha256(png);
		const webp = await onlyRelation(draft, original, 'webp');
		const avif = await onlyRelation(draft, original, 'avif');
		const shelf = openMediaShelf({ contentRoot: draft, hubRoot: HUB }, { readCheckout });
		const wanted = { contentRoot: draft, uses: [{ ref: `media:${original}`, pixels: false }] };
		const media = deviceMedia(content.root);
		const webpFile = objectAt(media, webp.sha);
		const bytes = await readFile(webpFile);
		const avifSize = (await stat(objectAt(media, avif.sha))).size;
		expect(bytes.length).toBeLessThan(avifSize);
		expect(avifSize).toBeLessThan(png.length);

		// 이 구간의 sharp 작업은 픽셀 해독뿐이다. 메타 읽기는 큐를 쓰지 않고 해독 한 번마다 등록과 완료를 알린다.
		let events = 0;
		const count = (): void => { events++; };
		sharp.queue.on('change', count);
		try {
			expect(await shelf.derived({ contentRoot: draft, originals: [sha256(tiny)] })).toEqual([]);
			expect(events).toBe(0);
			const first = await Promise.all(Array.from({ length: 8 }, () => shelf.derived(wanted)));
			for (const rows of first) expect(rows).toEqual([{ original, play: webp.sha, poster: null }]);
			expect(events).toBe(4);
			expect(await shelf.derived(wanted)).toEqual(first[0]);
			expect((await shelf.selectForBake(wanted)).aliases).toEqual({ [original]: webp.sha });
			expect(events).toBe(4);
			await unlink(webpFile);
			expect(await shelf.derived(wanted)).toEqual([{ original, play: avif.sha, poster: null }]);
			expect(events).toBe(6);
		} finally {
			sharp.queue.off('change', count);
		}
	});

	it('같은 이름·크기의 파일을 고치거나 바꿔 끼우면 전에 확인한 그림을 쓰지 않고, 복구 뒤 다시 고른다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const png = await sharp({ create: { width: 512, height: 384, channels: 3, background: '#804020' } }).png({ compressionLevel: 0 }).toBuffer();
		const other = await sharp({ create: { width: 512, height: 384, channels: 3, background: '#204080' } }).webp({ lossless: true, exact: true }).toBuffer();
		const from = await files({ png });
		added(await add(draft, [from.path('png')]));
		const original = sha256(png);
		const webp = await onlyRelation(draft, original, 'webp');
		const avif = await onlyRelation(draft, original, 'avif');
		const media = deviceMedia(content.root);
		const webpFile = objectAt(media, webp.sha);
		const bytes = await readFile(webpFile);
		expect(bytes.length).toBe(other.length);
		const shelf = openMediaShelf({ contentRoot: draft, hubRoot: HUB }, { readCheckout });
		const wanted = { contentRoot: draft, uses: [{ ref: `media:${original}`, pixels: false }] };
		expect((await shelf.selectForBake(wanted)).aliases).toEqual({ [original]: webp.sha });
		await writeFile(webpFile, other);
		expect((await shelf.selectForBake(wanted)).aliases).toEqual({ [original]: avif.sha });
		await writeFile(webpFile, bytes);
		expect((await shelf.selectForBake(wanted)).aliases).toEqual({ [original]: webp.sha });
		await writeFile(webpFile + '.new', other);
		await rename(webpFile + '.new', webpFile);
		expect((await shelf.selectForBake(wanted)).aliases).toEqual({ [original]: avif.sha });
		await writeFile(webpFile, bytes);
		expect((await shelf.selectForBake(wanted)).aliases).toEqual({ [original]: webp.sha });
	});

	it('PNG 에 별도 감마·색도·색 공간이 있으면 디코더의 RGBA 가 같아도 발표와 굽기에 원본을 쓴다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#804020' } }).png({ compressionLevel: 0 }).toBuffer();
		/** IHDR 바로 뒤에 길이·이름·본문·CRC 를 갖춘 청크 하나를 넣는다 */
		const tagged = (name: string, data: Buffer): Buffer => {
			const chunk = Buffer.alloc(12 + data.length);
			chunk.writeUInt32BE(data.length);
			chunk.write(name, 4);
			data.copy(chunk, 8);
			chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), 8 + data.length);
			return Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
		};
		const gamma = Buffer.alloc(4);
		gamma.writeUInt32BE(100_000);
		const chroma = Buffer.alloc(32);
		[31270, 32900, 68000, 32000, 26500, 69000, 15000, 6000].forEach((value, i) => chroma.writeUInt32BE(value, i * 4));
		const images = [tagged('gAMA', gamma), tagged('cHRM', chroma), tagged('cICP', Buffer.from([1, 8, 0, 1]))];
		const from = await files(Object.fromEntries(images.map((image, i) => [`profile-${i}.png`, image])));
		added(await add(draft, images.map((_, i) => from.path(`profile-${i}.png`))));
		const shelf = openMediaShelf({ contentRoot: draft, hubRoot: HUB }, { readCheckout });
		for (const image of images) {
			const original = sha256(image);
			const webp = await onlyRelation(draft, original, 'webp');
			const bytes = await readFile(objectAt(deviceMedia(content.root), webp.sha));
			expect(bytes.length).toBeLessThan(image.length);
			expect((await sharp(image).raw().toBuffer()).equals(await sharp(bytes).raw().toBuffer())).toBe(true);
			const wanted = { contentRoot: draft, uses: [{ ref: `media:${original}`, pixels: false }] };
			expect(await shelf.derived(wanted)).toEqual([]);
			expect((await shelf.selectForBake(wanted)).aliases).toEqual({ [original]: original });
		}
	});

	it('AVIF 의 nclx 전달 특성이 선형이면 sRGB 로 바꾸지 않는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const avif = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#804020' } }).avif({ lossless: true }).toBuffer();
		const nclx = avif.indexOf('nclx');
		expect(nclx).toBeGreaterThan(0);
		avif.writeUInt16BE(8, nclx + 6);
		const from = await files({ 'linear.avif': avif });
		added(await add(draft, [from.path('linear.avif')]));
		const original = sha256(avif);
		const shelf = openMediaShelf({ contentRoot: draft, hubRoot: HUB }, { readCheckout });
		const wanted = { contentRoot: draft, uses: [{ ref: `media:${original}`, pixels: false }] };
		expect(await shelf.derived(wanted)).toEqual([]);
		expect((await shelf.selectForBake(wanted)).aliases).toEqual({ [original]: original });
	});

	it('한 변이 WebP·AVIF 한계를 넘으면 해당 형식만 빼고, 다른 그림과 함께 다시 들여도 같은 원본과 관계가 남는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		/** 같은 색의 가로·세로 한계 밖과 한계 안쪽 그림을 함께 들인다 */
		const frame = (width: number, height: number): Promise<Buffer> =>
			sharp({ create: { width, height, channels: 3, background: '#804020' } }).png().toBuffer();
		const entries = [
			{ name: 'normal', image: await frame(64, 64), roles: ['avif', 'webp'] },
			{ name: 'oversized-wide', image: await frame(16_385, 32), roles: [] },
			{ name: 'oversized-tall', image: await frame(32, 16_385), roles: [] },
			{ name: 'wide', image: await frame(16_384, 32), roles: ['avif'] },
			{ name: 'tall', image: await frame(32, 16_384), roles: ['avif'] },
			{ name: 'edge', image: await frame(16_383, 32), roles: ['avif', 'webp'] }
		];
		const from = await files(Object.fromEntries(entries.map(({ name, image }) => [name, image])));
		const paths = entries.map(({ name }) => from.path(name));
		const result = added(await add(draft, paths));
		expect(result.added.map((one) => one.ref)).toEqual(entries.map(({ image }) => `media:${sha256(image)}`));
		const reports: string[] = [];
		expect(added(await add(draft, paths, { reports }))).toEqual(result);
		expect(reports).toEqual([]);
		for (const { image, roles } of entries) {
			const original = sha256(image);
			expect((await relationsOf(draft, original)).map((one) => one.role)).toEqual(roles);
			expect((await readFile(objectAt(deviceMedia(content.root), original))).equals(image)).toBe(true);
			expect(result.commit).toContain(metaPath(original));
			if (roles.length === 0) continue;
			const avif = await onlyRelation(draft, original, 'avif');
			const bytes = await readFile(objectAt(deviceMedia(content.root), avif.sha));
			expect(sha256(bytes)).toBe(avif.sha);
			expect((await sharp(bytes).raw().toBuffer()).equals(await sharp(image).raw().toBuffer())).toBe(true);
		}
	});

	it('ICC 없는 CMYK JPEG 는 작은 WebP 와 RGBA 가 일치해도 원본을 쓴다. 회색조는 계속 비교한다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const logo = await sharp({ create: { width: 256, height: 128, channels: 3, background: '#ff2255' } })
			.composite([{ input: { create: { width: 128, height: 128, channels: 3, background: '#409ffe' } }, left: 128, top: 0 }])
			.png().toBuffer();
		const cmyk = await sharp(logo).toColourspace('cmyk').jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer();
		const gray = await sharp(logo).toColourspace('b-w').jpeg().toBuffer();
		expect(await sharp(cmyk).metadata()).toMatchObject({ space: 'cmyk', hasProfile: false });
		expect(await sharp(gray).metadata()).toMatchObject({ space: 'b-w', hasProfile: false });
		const from = await files({ cmyk, gray });
		added(await add(draft, [from.path('cmyk'), from.path('gray')]));
		const original = sha256(cmyk);
		const webp = await onlyRelation(draft, original, 'webp');
		const bytes = await readFile(objectAt(deviceMedia(content.root), webp.sha));
		expect(bytes.length).toBeLessThan(cmyk.length);
		expect((await sharp(cmyk).ensureAlpha().raw().toBuffer()).equals(await sharp(bytes).ensureAlpha().raw().toBuffer())).toBe(true);
		const shelf = openMediaShelf({ contentRoot: draft, hubRoot: HUB }, { readCheckout });
		const wanted = { contentRoot: draft, uses: [{ ref: `media:${original}`, pixels: false }] };
		expect(await shelf.derived(wanted)).toEqual([]);
		expect((await shelf.selectForBake(wanted)).aliases).toEqual({ [original]: original });
		const grayWebp = await onlyRelation(draft, sha256(gray), 'webp');
		expect(await shelf.derived({ contentRoot: draft, originals: [sha256(gray)] })).toEqual([
			{ original: sha256(gray), play: grayWebp.sha, poster: null }
		]);
	});

	it('ICC 색상 프로필이 있으면 sRGB 에서 같아 보여도 원본 색을 보존한다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const p3 = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#ff3300' } })
			.withIccProfile('p3').png({ compressionLevel: 0 }).toBuffer();
		expect((await sharp(p3).metadata()).hasProfile).toBe(true);
		const from = await files({ 'photo.png': p3 });
		added(await add(draft, [from.path('photo.png')]));
		const shelf = openMediaShelf({ contentRoot: draft, hubRoot: HUB }, { readCheckout });
		const original = sha256(p3);
		const wanted = { contentRoot: draft, uses: [{ ref: `media:${original}`, pixels: false }] };
		expect(await shelf.derived(wanted)).toEqual([]);
		expect((await shelf.selectForBake(wanted)).aliases).toEqual({ [original]: original });
	});

	it('움직이는 WebP 와 SVG 는 원본만 남긴다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const frames = Buffer.concat([Buffer.alloc(192), Buffer.alloc(192, 255)]);
		const animated = await sharp(frames, { raw: { width: 8, height: 16, channels: 3, pageHeight: 8 } }).webp({ delay: [100, 100] }).toBuffer();
		expect((await sharp(animated).metadata()).pages).toBe(2);
		const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>';
		const from = await files({ 'clip.webp': animated, 'mark.svg': svg });
		const result = added(await add(draft, [from.path('clip.webp'), from.path('mark.svg')]));
		expect(result.commit).toEqual([metaPath(sha256(animated)), metaPath(sha256(Buffer.from(svg)))]);
	});

	it('.hub/media-add 는 원본이 WebP 또는 AVIF 면 반대 형식만 만든다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		await linkContent(draft);
		const frame = sharp({ create: { width: 61, height: 33, channels: 3, background: '#118822' } });
		const webp = await frame.clone().webp().toBuffer();
		const avif = await frame.clone().avif().toBuffer();
		const from = await files({ 'photo.webp': webp, 'photo.avif': avif });
		const ran = await run('./.hub/media-add', [from.path('photo.webp'), from.path('photo.avif')], draft);
		expect(ran.code, ran.output).toBe(0);
		expect((await relationsOf(draft, sha256(webp))).map((r) => r.role)).toEqual(['avif']);
		expect((await relationsOf(draft, sha256(avif))).map((r) => r.role)).toEqual(['webp']);
	});

	// 이 기기의 ffmpeg 에 WebP 인코더가 없으면 건너뛴다(CI 의 리눅스 러너에는 있다)
	it.skipIf(!HAS_WEBP_ENCODER)('WebP 원본을 다시 WebP 로 만들지 않고 AVIF 만 만든다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const out = join(work, 'frame.webp');
		const made = await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', `color=c=${BLUE}:s=64x36:d=0.1`, '-frames:v', '1', '-c:v', 'libwebp', '-f', 'webp', out], HUB);
		expect(made.code, made.output).toBe(0);
		const bytes = await readFile(out);
		const reports: string[] = [];
		const result = added(await add(draft, [out], { reports }));
		expect(result.added).toEqual([{ name: 'frame.webp', ref: `media:${sha256(bytes)}`, type: 'image/webp', size: bytes.length }]);
		const avif = await onlyRelation(draft, sha256(bytes), 'avif');
		expect(result.commit).toEqual([metaPath(sha256(bytes)), metaPath(avif.sha), avif.path]);
		expect(reports).toHaveLength(1);
		expect(await relationsOf(draft, sha256(bytes))).toEqual([avif]);
	});
});

describe('쓸 파생본 고르기', { timeout: 180_000 }, () => {
	it('판이 가장 큰 것, 같으면 해시가 가장 작은 것 가운데 이 기기에 바이트가 있는 첫 것을 고른다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const video = await clip(work, [BLUE]);
		const original = sha256(video);
		const extras = [fakeMedia(PNG_HEAD), fakeMedia(PNG_HEAD), fakeMedia(PNG_HEAD)];
		const from = await files({ 'talk.mp4': video, 'a.png': extras[0] ?? '', 'b.png': extras[1] ?? '', 'c.png': extras[2] ?? '' });
		added(await add(draft, ['talk.mp4', 'a.png', 'b.png', 'c.png'].map(from.path)));
		const [play, poster] = [await onlyRelation(draft, original, 'play'), await onlyRelation(draft, original, 'poster')];
		// 이 기기에 바이트가 있는 다른 매체 셋(해시 차례)과, 어디에도 없는 해시
		const [low = '', high = '', lone = ''] = extras.map(sha256).toSorted();
		const nowhere = 'f'.repeat(64);
		const relate = (source: string, name: string): Promise<void> =>
			mkdir(join(draft, 'media/derived', source), { recursive: true }).then(() => writeFile(join(draft, 'media/derived', source, name), '{}\n'));
		const shelf = openMediaShelf({ contentRoot: content.root, hubRoot: HUB }, { readCheckout });
		const picked = (originals: string[]): ReturnType<typeof shelf.derived> => shelf.derived({ contentRoot: draft, originals });

		expect(await picked([original])).toEqual([{ original, play: play.sha, poster: poster.sha }]);
		// 관계 파일은 그 워크트리의 것을 읽는다. 라이브에는 아직 없다
		expect(await shelf.derived({ contentRoot: content.root, originals: [original] })).toEqual([]);

		// 판이 큰 것이 앞선다
		await relate(original, `play.v2.${high}.json`);
		expect(await picked([original])).toEqual([{ original, play: high, poster: poster.sha }]);
		// 판이 같으면 해시가 작은 것이 앞선다
		await relate(original, `play.v2.${low}.json`);
		expect(await picked([original])).toEqual([{ original, play: low, poster: poster.sha }]);
		// 바이트가 이 기기에 없는 것은 건너뛴다
		await relate(original, `play.v3.${nowhere}.json`);
		expect(await picked([original])).toEqual([{ original, play: low, poster: poster.sha }]);
		// 관계 파일 이름 꼴이 아닌 것과 폴더는 세지 않는다
		for (const name of ['play.v4.zz.json', `play.v04.${high}.json`, `play.v5.${high}.json.bak`, 'notes.txt']) await relate(original, name);
		await mkdir(join(draft, 'media/derived', original, `play.v9.${high}.json`));
		expect(await picked([original])).toEqual([{ original, play: low, poster: poster.sha }]);

		// 넘긴 차례대로, 겹친 원본은 한 번만 적는다. 관계 파일이 없는 원본과 해시 꼴이 아닌 글은 표에 없다
		await relate(lone, `poster.v1.${high}.json`);
		expect(await picked([lone, original, low, 'nope', original])).toEqual([
			{ original: lone, play: null, poster: high },
			{ original, play: low, poster: poster.sha }
		]);
		// 쓸 것의 바이트가 하나도 없으면 표에 없다. 플레이어는 원본을 쓴다
		await relate(high, `play.v1.${nowhere}.json`);
		expect(await picked([high])).toEqual([]);
	});
});

describe('허브가 내는 파생본', { timeout: 300_000 }, () => {
	const BOOT = /<script type="application\/json" id="ph-boot">([\s\S]*?)<\/script>/;

	/** 그 주소의 플레이어 문서에 실린 부트 값. 첫 요청은 그 작업 공간의 빌드를 기다린다 */
	const bootAt = async (hub: Hub, path: string): Promise<Record<string, unknown>> => {
		const res = await fetch(`${hub.url}${path}`);
		const html = await res.text();
		if (res.status !== 200) throw new Error(`${path} 가 ${res.status} 로 답했다.\n${html}\n${hub.output()}`);
		const boot: unknown = JSON.parse(BOOT.exec(html)?.[1] ?? 'null');
		if (typeof boot !== 'object' || boot === null) throw new Error(`부트 값이 없다: ${path}`);
		return Object.fromEntries(Object.entries(boot));
	};

	it('덱이 가리키는 영상의 파생본 표를 플레이어 문서에 싣고, 파생본을 매체 주소로 내준다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const hub = await startHub({ content: content.root });
		try {
			const video = await clip(work, [BLUE, RED]);
			const original = sha256(video);
			const from = await files({ 'talk.mp4': video });
			const result = added(await add(draft, [from.path('talk.mp4')]));
			const [play, poster] = [await onlyRelation(draft, original, 'play'), await onlyRelation(draft, original, 'poster')];
			const preview: unknown = JSON.parse(await readFile(join(HUB, 'src/scenes/pan-board/preview.json'), 'utf8'));
			const props = { ...(typeof preview === 'object' ? preview : {}), clip: `media:${original}` };
			const segments = [{ id: 'film', scene: 'pan-board', sceneVersion: 1, seed: 1, props, beats: [] }];
			await putDeck(draft, 'film', deckJson({ id: 'film', title: '들인 영상', segments }));
			const table = [{ original, play: play.sha, poster: poster.sha }];

			// 작업 공간 주소: 커밋하기 전의 워크트리에 있는 관계 파일로 고른다. 발표 문서와 덱 카드의 문서가 같은 표를 싣는다
			expect((await bootAt(hub, '/w/draft/decks/film/present')).derived).toEqual(table);
			expect((await bootAt(hub, '/w/draft/decks/film/card')).derived).toEqual(table);
			expect((await bootAt(hub, '/w/draft/decks/film/capture')).derived).toEqual(table);

			// 파생본은 원본과 같은 매체 주소로 나간다. 형식은 바이트에서 읽는다
			for (const [sha, type] of [[play.sha, 'video/mp4'], [poster.sha, 'image/jpeg']] as const) {
				const res = await fetch(`${hub.url}/media/${sha}`);
				expect(res.status, hub.output()).toBe(200);
				expect(res.headers.get('content-type')).toBe(type);
				expect(sha256(Buffer.from(await res.arrayBuffer()))).toBe(sha);
			}

			// 덱과 커밋에 담을 파일을 한 커밋에 담아 main 에 합치면 발표 주소가 같은 표를 싣는다
			const git = gitIn(draft);
			await git('add', '--', 'decks/film/deck.json', ...result.commit);
			await git('commit', '--quiet', '-m', 'deck with video');
			expect(await git('status', '--porcelain')).toBe('');
			await content.git('merge', '--quiet', '--ff-only', 'draft');
			expect((await bootAt(hub, '/decks/film/present')).derived).toEqual(table);
			expect((await bootAt(hub, '/decks/film/capture')).derived).toEqual(table);
		} finally {
			await hub.close();
		}
	});
});

describe('들이기 명령과 영상', { timeout: 180_000 }, () => {
	it('.hub/media-add 는 파생본을 만든다고 알리고, 커밋에 담을 파일로 파생본의 메타 파일과 관계 파일도 찍는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		await linkContent(draft);
		const video = await clip(work, [RED, BLUE]);
		const original = sha256(video);
		const from = await files({ 'talk.mp4': video });
		const ran = await run('./.hub/media-add', [from.path('talk.mp4')], draft);
		expect(ran.code, ran.output).toBe(0);
		const [play, poster] = [await onlyRelation(draft, original, 'play'), await onlyRelation(draft, original, 'poster')];
		const lines = ran.output.split('\n');
		expect(lines).toContain('영상의 파생본(재생용, 포스터)을 만든다: talk.mp4');
		// 참조로 찍는 것은 원본 하나다
		expect(lines.filter((line) => line.startsWith('media:'))).toEqual([`media:${original}\tvideo/mp4\t${video.length}\ttalk.mp4`]);
		const listed = lines.slice(lines.indexOf(`커밋에 담을 파일(${draft} 기준):`) + 1).filter((line) => line !== '');
		expect(listed).toEqual([metaPath(original), metaPath(play.sha), play.path, metaPath(poster.sha), poster.path].map((path) => `  ${path}`));
		// 명령은 커밋하지 않는다. 찍은 파일을 모두 담으면 매체 폴더에 커밋하지 않은 것이 남지 않는다
		const git = gitIn(draft);
		expect(await git('log', '--oneline')).toBe(await content.git('log', '--oneline'));
		await git('add', '--', ...listed.map((line) => line.trim()));
		await git('commit', '--quiet', '-m', 'video');
		expect(await git('status', '--porcelain', '--untracked-files=all', '--', 'media')).toBe('');
	});
});
