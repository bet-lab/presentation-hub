import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { unzipSync } from 'fflate';
import { FIXTURE_CONTENT, HUB } from './build.ts';
import { addFixtureScene } from './content.ts';
import { deckJson, putDeck } from './decks.ts';
import { PROBE_IMAGE, PROBE_VIDEO } from './media.ts';
import { objectAt, onlyRelation, rewrapped, sha256 } from './media-add.ts';

const run = promisify(execFile);
const DECK = 'media-colors';
const fixture = (ref: string): Promise<Buffer> => readFile(objectAt(join(FIXTURE_CONTENT, 'media'), ref.slice('media:'.length)));

/** 시험 영상을 MOV 로 옮겨 그림과 함께 들인다. 덱에는 두 원본을 적고 재생용 MP4 의 해시는 관계 파일에서 따로 읽는다. */
export async function prepareMediaDeck(content: string, dir: string): Promise<{ play: string; png: Buffer }> {
	await addFixtureScene(content, 'content/scenes/probe-media');
	const mov = await rewrapped(dir, await fixture(PROBE_VIDEO));
	const png = await fixture(PROBE_IMAGE);
	const clip = join(dir, 'colors.mov');
	const texture = join(dir, 'texture.png');
	await writeFile(clip, mov);
	await writeFile(texture, png);
	await run(process.execPath, ['build/media-add.js', '--content', content, clip, texture], {
		cwd: HUB,
		env: { ...process.env, HUB_CACHE_DIR: join(dir, 'ingest-cache') }
	});
	const original = sha256(mov);
	const play = await onlyRelation(content, original, 'play');
	const segment = {
		id: 'colors',
		scene: 'probe-media',
		sceneVersion: 1,
		seed: 1,
		props: { clip: `media:${original}`, texture: PROBE_IMAGE },
		// 초마다 색이 바뀌는 영상의 파란 구간 가운데로 건너뛴다.
		beats: [{ at: 1, dur: 2500 }]
	};
	await putDeck(content, DECK, deckJson({ id: DECK, title: '빛과 색', segments: [segment] }));
	return { play: play.sha, png };
}

/** 실제 명령으로 굽는다. ZIP 은 HTML 과 재생용 MP4 두 파일만 있어야 하며, 둘을 한글과 공백이 든 다른 경로에 푼다. */
export async function bakeMediaDeck(content: string, dir: string, mode: 'inline' | 'folder', play: string): Promise<string> {
	const out = join(dir, mode === 'inline' ? 'deck.html' : 'deck.zip');
	await run(process.execPath, ['build/bake.js', DECK, '--content', content, '--mode', mode, '--out', out], {
		cwd: HUB,
		env: { ...process.env, HUB_CACHE_DIR: join(dir, `cache-${mode}`) }
	});
	if (mode === 'inline') return out;

	const files = unzipSync(await readFile(out));
	const html = files['index.html'];
	const side = `media/${play}.mp4`;
	const video = files[side];
	if (html === undefined || video === undefined || Object.keys(files).length !== 2 || sha256(video) !== play) {
		throw new Error(`ZIP 에 index.html 과 재생용 파생본 ${side} 만 있어야 한다. 받은 파일은 ${Object.keys(files).join(', ')}`);
	}
	const moved = join(dir, '옮긴 발표 자료');
	await mkdir(join(moved, 'media'), { recursive: true });
	await writeFile(join(moved, 'index.html'), html);
	await writeFile(join(moved, side), video);
	return join(moved, 'index.html');
}
