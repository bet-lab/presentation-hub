import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { AddMediaJson } from '../../src/slices/media/index.server.ts';
import { tempDir } from './build.ts';
import { contentRepo, gitIn, type ContentRepo } from './content-repo.ts';

// 매체 들이기 시험이 함께 쓰는 도움 함수. 단언은 두지 않고, 뜻대로 되지 않으면 던진다.
// 만든 것은 모두 리포 밖 임시 폴더에 두고, 지우는 일은 넘겨받은 cleanups 에 적는다.

export type Cleanups = (() => Promise<void>)[];

export const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
export const JPEG_HEAD = [0xff, 0xd8, 0xff, 0xe0];
/** mp4 의 첫 상자(ftyp isom) */
export const MP4_HEAD = [0, 0, 0, 0x18, ...Buffer.from('ftypisom'), 0, 0, 2, 0, ...Buffer.from('isommp41')];

/** 머리만 그 형식이고 나머지는 무작위인 바이트. 부를 때마다 다른 매체다. 영상의 머리를 주면 풀 수 없는 영상이 된다 */
export const fakeMedia = (head: number[], bytes = 2000): Buffer => Buffer.concat([Buffer.from(head), randomBytes(bytes)]);
export const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** 예제 내용을 git 리포로 만든 임시 내용 리포 */
export async function tempContentRepo(cleanups: Cleanups): Promise<ContentRepo> {
	const made = await contentRepo();
	cleanups.push(made.cleanup);
	return made;
}

/** 들일 파일을 두는 임시 폴더. 내용 리포 밖이다 */
export async function mediaFiles(
	cleanups: Cleanups,
	entries: Record<string, Uint8Array | string>
): Promise<{ dir: string; path(name: string): string }> {
	const tmp = await tempDir('ph-media-files-');
	cleanups.push(tmp.cleanup);
	for (const [name, bytes] of Object.entries(entries)) await writeFile(join(tmp.dir, name), bytes);
	return { dir: tmp.dir, path: (name) => join(tmp.dir, name) };
}

/** 허브 리포 노릇을 하는 임시 리포. 예제 내용 폴더(examples/content)를 가진다 */
export async function fakeHubRepo(cleanups: Cleanups): Promise<{ root: string; example: string; git(...args: string[]): Promise<string> }> {
	const tmp = await tempDir('ph-media-hub-');
	cleanups.push(tmp.cleanup);
	const root = join(tmp.dir, 'hub');
	const example = join(root, 'examples/content');
	await mkdir(join(example, 'decks'), { recursive: true });
	await writeFile(join(example, 'package.json'), '{}\n');
	const git = gitIn(root);
	await git('init', '--quiet', '-b', 'main');
	await git('add', '--all');
	await git('commit', '--quiet', '-m', 'hub');
	return { root, example, git };
}

export const added = (result: AddMediaJson): Extract<AddMediaJson, { ok: true }> => {
	if (!result.ok) throw new Error(`들이지 못했다: ${result.message}`);
	return result;
};

export const refused = (result: AddMediaJson): string => {
	if (result.ok) throw new Error('거절해야 하는데 들였다');
	return result.message;
};

export const objectAt = (mediaDir: string, sha: string): string => join(mediaDir, 'objects', sha.slice(0, 2), sha);
export const metaPath = (sha: string): string => `media/meta/${sha.slice(0, 2)}/${sha}.json`;
export const metaAt = (contentRoot: string, sha: string): string => join(contentRoot, metaPath(sha));
export const deviceMedia = (repoRoot: string): string => join(repoRoot, '.git/hub/media');

// ---------- 진짜 영상 ----------

const ffmpeg = promisify(execFile);

const QUIET = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y'];
const EXACT = ['-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact'];
/** 0.5초, 64×36, 초당 12프레임의 단색 장면 */
const scene = (color: string): string[] => ['-f', 'lavfi', '-i', `color=c=${color}:s=64x36:r=12:d=0.5`];
const TONE = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5'];

/**
 * ffmpeg 로 만든 작은 H.264 영상(mp4)의 바이트. colors 는 장면의 색을 차례로 적는다(장면 하나가 0.5초다). 첫 색이 같으면 첫
 * 프레임이 같다. sound 면 소리 트랙을 함께 담는다
 */
export async function clip(dir: string, colors: readonly string[], o: { sound?: boolean } = {}): Promise<Buffer> {
	const out = join(dir, `clip-${randomBytes(6).toString('hex')}.mp4`);
	const inputs = colors.flatMap(scene);
	const joined = colors.length > 1 ? ['-filter_complex', `${colors.map((_, at) => `[${at}:v]`).join('')}concat=n=${colors.length}:v=1[v]`, '-map', '[v]'] : ['-map', '0:v'];
	const sound = o.sound === true ? [...TONE] : [];
	const soundMap = o.sound === true ? ['-map', `${colors.length}:a`, '-c:a', 'aac'] : [];
	await ffmpeg('ffmpeg', [...QUIET, ...inputs, ...sound, ...joined, ...soundMap, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', ...EXACT, '-f', 'mp4', out]);
	return readFile(out);
}

/** 같은 영상을 다른 그릇(mov)에 그대로 옮겨 담은 바이트. 영상은 같고 파일의 바이트는 다르다 */
export async function rewrapped(dir: string, mp4: Uint8Array): Promise<Buffer> {
	const from = join(dir, `wrap-${randomBytes(6).toString('hex')}.mp4`);
	const out = `${from}.mov`;
	await writeFile(from, mp4);
	await ffmpeg('ffmpeg', [...QUIET, '-i', from, '-c', 'copy', '-fflags', '+bitexact', '-f', 'mov', out]);
	return readFile(out);
}

/** 영상 트랙 없이 소리만 든 mp4 의 바이트 */
export async function soundOnly(dir: string): Promise<Buffer> {
	const out = join(dir, `sound-${randomBytes(6).toString('hex')}.mp4`);
	await ffmpeg('ffmpeg', [...QUIET, ...TONE, '-c:a', 'aac', '-fflags', '+bitexact', '-map_metadata', '-1', '-f', 'mp4', out]);
	return readFile(out);
}

/** 관계 파일 이름에서 읽은 파생본 하나 */
export type Relation = { role: string; version: number; sha: string; path: string };

/** 그 내용 폴더에서 그 원본의 관계 파일들(이름 차례). 폴더가 없으면 빈 목록이다 */
export async function relationsOf(contentRoot: string, original: string): Promise<Relation[]> {
	const dir = `media/derived/${original}`;
	const names = await readdir(join(contentRoot, dir)).catch(() => []);
	return names.toSorted().flatMap((name) => {
		const read = /^([a-z][a-z0-9-]*)\.v([1-9][0-9]*)\.([0-9a-f]{64})\.json$/.exec(name);
		const [, role = '', version = '', sha = ''] = read ?? [];
		return read === null ? [] : [{ role, version: Number(version), sha, path: `${dir}/${name}` }];
	});
}

/** 그 역할의 관계 파일이 하나뿐일 때 그것. 아니면 던진다 */
export async function onlyRelation(contentRoot: string, original: string, role: string): Promise<Relation> {
	const found = (await relationsOf(contentRoot, original)).filter((one) => one.role === role);
	const [only] = found;
	if (only === undefined || found.length !== 1) throw new Error(`${role} 관계 파일이 하나가 아니다(${found.length}개): ${original}`);
	return only;
}
