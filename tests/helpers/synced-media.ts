/** 같은 그림과 두 영상 원본을 별개 실험에서 저장하고 바이트와 실제 재생 화면을 대조한다. */
import { copyFile, lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { unzipSync } from 'fflate';
import type { LiveListJson } from '../../src/slices/stage-build/index.server.ts';
import { FIXTURE_CONTENT, HUB, isFile } from './build.ts';
import { matchTextureColor, matchVideoColor } from './color.ts';
import { deckJson, putDeck } from './decks.ts';
import { PROBE_IMAGE, PROBE_VIDEO } from './media.ts';
import { deviceMedia, metaPath, objectAt, onlyRelation, relationsOf, rewrapped, sha256 } from './media-add.ts';
import { sampleRgb } from './png.ts';
import type { Device } from './synced-hubs.ts';

export const id = 'spectrum';
const deckPath = `decks/${id}/deck.json`;
const image = PROBE_IMAGE.slice('media:'.length);
const mp4 = PROBE_VIDEO.slice('media:'.length);

/** 그림은 네 색 칸, 보드의 마지막 정지 자리는 영상의 2.5초 프레임이다. */
export function deck(video: string, title = '색의 순서') {
	return deckJson({
		id, title, segments: [
			{ id: 'picture', scene: 'full-image', sceneVersion: 3, seed: 1, beats: [],
				props: { image: PROBE_IMAGE, caption: title, fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 } },
			{ id: 'film', scene: 'pan-board', sceneVersion: 1, seed: 2, beats: [{ at: 1, dur: 2500 }],
				props: { title: '시간에 따른 변화', steps: ['색이 바뀌는 순간'], clip: 'media:' + video, caption: '색의 변화' } }
		]
	});
}

/** 명령 직전까지 저장하지 않은 덱과 관계 파일 전부가 첫 저장 하나에 들어간다. */
export async function author(a: Device, first: string, second: string) {
	// try가 편집 설정을 보충한 경우 실험마다 별도의 준비 커밋이 있다.
	const leftBase = await a.head(first);
	const rightBase = await a.head(second);
	const fixture = (hash: string) => objectAt(join(FIXTURE_CONTENT, 'media'), hash);
	const movBytes = await rewrapped(a.home, await readFile(fixture(mp4)));
	const mov = sha256(movBytes);
	expect(mov).not.toBe(mp4);
	await copyFile(fixture(image), join(a.home, 'chart.png'));
	await copyFile(fixture(image), join(a.home, 'copy.png'));
	await copyFile(fixture(mp4), join(a.home, 'film.mp4'));
	await writeFile(join(a.home, 'film.mov'), movBytes);
	const text = deck(mov);
	await putDeck(first, id, text);
	const added = await a.cli(first, 0, 'media', 'add', join(a.home, 'chart.png'), join(a.home, 'film.mov'));
	const left = await a.head(first);
	expect(added).toContain(left);
	expect(await a.git(first, 'show', '-s', '--format=%P', left)).toBe(leftBase);
	const images = await relationsOf(first, image);
	const videos = await relationsOf(first, mov);
	const webp = await onlyRelation(first, image, 'webp');
	const play = await onlyRelation(first, mov, 'play');
	const poster = await onlyRelation(first, mov, 'poster');
	const files = await a.git(first, 'diff', '--name-only', leftBase, left);
	expect(files.split('\n')).toEqual(expect.arrayContaining([
		deckPath, metaPath(image), metaPath(mov), ...[...images, ...videos].flatMap((r) => [r.path, metaPath(r.sha)])
	]));
	await a.cli(second, 0, 'media', 'add', join(a.home, 'copy.png'), join(a.home, 'film.mp4'));
	const right = await a.head(second);
	expect(await a.git(second, 'show', '-s', '--format=%P', right)).toBe(rightBase);
	expect((await a.git(second, 'diff', '--name-only', rightBase, right)).split('\n')).toEqual(
		expect.arrayContaining([metaPath(image), metaPath(mp4)])
	);
	expect((await onlyRelation(second, mp4, 'poster')).sha).toBe(poster.sha);
	const relations = [...images, ...videos, ...await relationsOf(second, mp4)];
	const hashes = [...new Set([image, mov, mp4, ...relations.map((r) => r.sha)])];
	for (const hash of hashes) {
		expect(await isFile(objectAt(join(HUB, 'examples/content/media'), hash)), hash).toBe(false);
	}
	return { text, left, right, hashes, relations, webp: webp.sha, play: play.sha };
}

/** 메타와 실제 저장소를 독립적으로 확인한다. 이름이 맞아도 원본이나 파생본이 바뀌었으면 실패한다. */
export async function checkObjects(root: string, hashes: string[]) {
	for (const hash of hashes) {
		expect(sha256(await readFile(objectAt(root, hash))), hash).toBe(hash);
	}
}

/** 원격에 둔 매체의 ref다. */
export const mediaRef = (hash: string) => 'refs/hub/media/' + hash;

/** 바이트를 확인한 기기의 파일과 원격의 ref가 가리키는 blob의 Git 이름을 대조한다. */
export async function checkRemote(device: Device, remote: string, hashes: string[]) {
	const media = deviceMedia(device.root);
	await checkObjects(media, hashes);
	for (const hash of hashes) {
		const name = await device.git(remote, 'rev-parse', '--verify', mediaRef(hash));
		expect(await device.git(remote, 'cat-file', '-t', name), hash).toBe('blob');
		expect(await device.git(device.root, 'hash-object', '--no-filters', objectAt(media, hash)), hash).toBe(name);
	}
}

/** 실험마다 파일을 복사하지 않고 해당 기기의 Git 공용 폴더만 사용한다. */
export async function checkTree(root: string, { text, hashes, relations }: {
	text: string; hashes: string[]; relations: { path: string }[];
}) {
	expect(await readFile(join(root, deckPath), 'utf8')).toBe(text);
	await expect(lstat(join(root, 'media/objects'))).rejects.toMatchObject({ code: 'ENOENT' });
	for (const hash of hashes) {
		expect(JSON.parse(await readFile(join(root, metaPath(hash)), 'utf8')).sha256).toBe(hash);
	}
	for (const { path } of relations) expect(await isFile(join(root, path)), path).toBe(true);
}

/** 자리 표시나 다른 구간의 선로딩으로 통과할 수 없도록 현재 무대에서 해독한 매체와 표시한 색을 본다. */
export async function playDeck(page: Page, url: string, info: TestInfo, label: string,
	media: { webp: string; play: string }, color: 'blue' | 'red') {
	await page.goto(url);
	await page.waitForFunction(() => typeof window.__deck === 'object');
	await page.evaluate(() => window.__deck.ready());
	expect(await page.evaluate(() => window.__deck.stops())).toBe(3);
	const stage = page.locator('.ph-stage:not([inert])');
	const picture = stage.locator('img');
	await expect(picture).toBeInViewport();
	expect(await picture.evaluate((el: HTMLImageElement) => [el.complete, el.naturalWidth, el.naturalHeight])).toEqual([true, 64, 64]);
	if (url.startsWith('http:')) await expect(picture).toHaveAttribute('src', '/media/' + media.webp);
	const png = await page.screenshot({ path: info.outputPath(label + '-picture.png') });
	const cells = [[320, 150], [960, 150], [320, 450], [960, 450]];
	expect(cells.map(([x, y]) => matchTextureColor(sampleRgb(png, { x, y, w: 48, h: 48 })).color))
		.toEqual(['magenta', 'cyan', 'yellow', 'orange']);
	await page.evaluate(async () => {
		await window.__deck.seek(2);
		await window.__deck.ready();
	});
	const video = stage.locator('video');
	await expect(video).toBeInViewport();
	if (url.startsWith('http:')) expect(await video.evaluate((el: HTMLVideoElement) => new URL(el.currentSrc).pathname)).toBe('/media/' + media.play);
	await expect.poll(async () => matchVideoColor(sampleRgb(await video.screenshot(), { x: 100, y: 80, w: 160, h: 90 }))).toMatchObject({ color });
	await page.screenshot({ path: info.outputPath(label + '-film.png') });
}

/** 기기 B 자동 굽기의 두 완성본을 따로 옮겨 서버 없이 실제 브라우저로 연다. */
export async function playBakes(b: Device, page: Page, info: TestInfo, engine: string, media: { webp: string; play: string }) {
	const latest = join(b.data, 'bakes', id, 'latest');
	await expect.poll(async () => {
		const list: LiveListJson = await (await fetch(b.url + '/decks.json')).json();
		return list.decks.find((d) => d.id === id)?.bake.state;
	}, { timeout: 60_000 }).toBe('ready');
	await copyFile(join(latest, 'completion.json'), info.outputPath('completion.json'));
	const record = JSON.parse(await readFile(info.outputPath('completion.json'), 'utf8'));
	expect(record.verdict).toMatchObject({ hasPlaceholder: false, comparison: { ok: true, version: { engine }, failures: [] } });
	expect(record.segmentIds).toEqual(['picture', 'film', 'film']);
	const inline = info.outputPath('deck.html');
	await copyFile(join(latest, 'deck.html'), inline);
	await copyFile(join(latest, 'deck.zip'), info.outputPath('deck.zip'));
	const folder = join(b.home, 'offline');
	const zip = unzipSync(await readFile(info.outputPath('deck.zip')));
	const side = { [`media/${media.webp}.webp`]: media.webp, [`media/${media.play}.mp4`]: media.play };
	expect(Object.keys(zip).sort()).toEqual(['index.html', ...Object.keys(side)].sort());
	await mkdir(join(folder, 'media'), { recursive: true });
	for (const [name, hash] of Object.entries(side)) {
		expect(sha256(zip[name])).toBe(hash);
		await writeFile(join(folder, name), zip[name]);
	}
	await writeFile(join(folder, 'index.html'), zip['index.html']);
	await page.context().setOffline(true);
	try {
		await playDeck(page, pathToFileURL(inline).href, info, 'html', media, 'blue');
		await playDeck(page, pathToFileURL(join(folder, 'index.html')).href, info, 'zip', media, 'blue');
	} finally {
		await page.context().setOffline(false);
	}
}
