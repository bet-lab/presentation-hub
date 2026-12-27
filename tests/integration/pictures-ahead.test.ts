/** 띄운 허브가 라이브의 목록에 놓일 그림을 스스로 찍어 두는지. 화면이 청하는 주소로 받아, 찍어 둔 것을 그대로 받는지 본다. */
import { chmod, mkdir, readdir, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it, onTestFinished } from 'vitest';
import type { DeckJson } from '../../src/slices/deck-editing/format.wire.ts';
import { lookName, pictureUrl } from '../../src/slices/deck-editing/picture-look.client.ts';
import { deckJson } from '../helpers/decks.ts';
import { startHub } from '../helpers/hub.ts';
import { pinnedRepo, sceneSvelte, sceneTs, segment } from '../helpers/pinned.ts';

const deck = (id: string, titles: string[]): DeckJson => ({
	...JSON.parse(deckJson({ id, title: id, segments: [] })),
	segments: titles.map((title, at) => segment(`s${at}`, { scene: 'one', props: { title }, beats: at === 1 ? [{ at: 1 }] : [] }))
});
const text = (value: DeckJson) => JSON.stringify(value, null, 2) + '\n';

/** 전원이 power 인 기기에서 허브를 띄운다. macOS 만 pmset 을 부르고, 시험을 도는 Linux 에는 배터리가 없다 */
async function open(power: 'AC Power' | 'Battery Power') {
	const repo = await pinnedRepo();
	onTestFinished(repo.cleanup);
	const [first, second] = [deck('first', ['가', '나']), deck('second', ['다', '라'])];
	await repo.commit({
		'scenes/one/scene.ts': sceneTs('one'), 'scenes/one/Scene.svelte': sceneSvelte('하나'),
		'scenes/two/scene.ts': sceneTs('two'), 'scenes/two/Scene.svelte': sceneSvelte('둘'),
		'decks/first/deck.json': text(first), 'decks/second/deck.json': text(second)
	});
	const bin = join(repo.dir, 'bin');
	await mkdir(bin);
	await writeFile(join(bin, 'pmset'), `#!/bin/sh\necho "Now drawing from '${power}'"\n`);
	await chmod(join(bin, 'pmset'), 0o755);
	const cacheDir = join(repo.dir, 'hub-cache');
	const hub = await startHub({
		content: repo.root, cacheDir, env: { HUB_PICTURES_AHEAD: '', PATH: bin + delimiter + (process.env.PATH ?? '') }
	});
	onTestFinished(() => hub.close());
	const pictures = async () => (await readdir(join(cacheDir, 'thumbnails')).catch(() => [])).filter((name) => name.endsWith('.png')).length;
	/** 그림이 least 장을 넘은 뒤 더 늘지 않을 때까지 기다린다 */
	const settled = async (least: number) => {
		await expect.poll(pictures, { timeout: 60_000, interval: 500 }).toBeGreaterThan(least);
		let count = 0;
		while (count !== await pictures()) {
			count = await pictures();
			await delay(3_000);
		}
		return count;
	};
	const generation = async (): Promise<string> => (await (await fetch(hub.url + '/decks.json')).json()).generation;
	return { repo, hub, first, second, pictures, settled, generation };
}

it('띄운 뒤 장면, 덱 카드, 슬라이드의 그림을 찍어 두고, 장면을 더하거나 덱을 고치면 달라진 것만 더 찍는다', async () => {
	const { repo, hub, first, second, settled, generation } = await open('AC Power');
	/** 화면이 청하는 주소들의 답. 모두 찍어 둔 것이면 'hit' 하나다 */
	const answers = async (scenes: string[], decks: DeckJson[]) => {
		const id = await generation();
		const urls = [
			...scenes.map((scene) => `/scenes/${scene}/thumbnail?generation=${id}&revision=1`),
			...decks.map((row) => `/decks/${row.id}/thumbnails/0`),
			...decks.flatMap((row) => row.segments.map((part, index) => pictureUrl({ id: row.id }, {
				segment: part.id, beat: part.beats.length, look: lookName({ deck: row, generation: { id } }, { segment: part, index })
			})))
		];
		const kinds = new Set<string>();
		for (const url of urls) {
			const response = await fetch(hub.url + url);
			kinds.add(`${response.status} ${response.headers.get('x-thumbnail-cache')}`);
		}
		return [...kinds];
	};
	const before = await settled(0);
	expect(await answers(['one', 'two'], [first, second]), hub.output()).toEqual(['200 hit']);

	const old = await generation();
	await repo.commit({ 'scenes/three/scene.ts': sceneTs('three'), 'scenes/three/Scene.svelte': sceneSvelte('셋') });
	await expect.poll(generation, { timeout: 45_000 }).not.toBe(old);
	expect(await settled(before)).toBe(before + 1);
	expect(await answers(['one', 'two', 'three'], [first, second])).toEqual(['200 hit']);

	const edited = deck('second', ['다', '고친 라']);
	await repo.commit({ 'decks/second/deck.json': text(edited) });
	await settled(before + 1);
	expect(await answers(['one', 'two', 'three'], [first, edited])).toEqual(['200 hit']);
}, 180_000);

it.runIf(process.platform === 'darwin')('배터리로 도는 동안에는 사람이 청한 그림만 찍는다', async () => {
	const { hub, pictures } = await open('Battery Power');
	expect((await fetch(hub.url + '/scenes/one/thumbnail')).headers.get('x-thumbnail-cache')).toBe('miss');
	await delay(8_000);
	expect(await pictures()).toBe(1);
}, 60_000);
