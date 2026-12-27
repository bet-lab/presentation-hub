/** 새 세대에서 앞의 그림을 다시 쓰는지. 고친 장면과 더한 장면의 그림만 다시 찍어야 목록이 기다리지 않는다. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { previewDeck } from '../../src/slices/scene-catalog/index.server.ts';
import { createGenerations, sceneMetasOf, thumbnailSource, type Generations } from '../../src/slices/stage-build/index.server.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';
import { BUILDER } from '../helpers/build.ts';
import { pinnedRepo, sceneSvelte, sceneTs } from '../helpers/pinned.ts';

type Current = Awaited<ReturnType<Generations['current']>>;

/** 장면마다 미리보기 그림의 서명. 서명이 같으면 디스크의 그림을 쓴다. */
async function pictures(current: Current, ids: string[]): Promise<Record<string, string>> {
	const scenes = sceneMetasOf(current);
	return Object.fromEntries(await Promise.all(ids.map(async (id) => {
		const source = await thumbnailSource(current, { scene: id }, new URLSearchParams(), false, {
			open: () => { throw new Error('장면의 그림은 덱을 열지 않는다'); },
			expand: (deck) => expandDeck(deck, scenes), preview: previewDeck, hashes: () => [], hasMedia: async () => true
		});
		if ('status' in source) throw new Error(source.message);
		return [id, source.signature] as const;
	})));
}

/** 묶은 파일의 서명. 이것이 달라진 장면만 이름이 하는 일을 시험한다. */
const bundleOf = ({ generation }: Current, id: string) => new Map(generation?.manifest.signatures?.scenes).get(id);

const shared = "export const mark = (text: string) => text + '!';\nexport const twice = (text: string) => text + text;\n";
const using = (name: string) => `import { ${name} } from '../_shared/words.ts'; const word = ${name}('글');`;

it('장면을 더하거나 고치면 그 장면의 그림만 다시 찍고, 서버를 다시 켜도 잇는다', async () => {
	const repo = await pinnedRepo();
	onTestFinished(repo.cleanup);
	await repo.commit({
		'scenes/_shared/words.ts': shared,
		'scenes/one/scene.ts': sceneTs('one'), 'scenes/one/Scene.svelte': sceneSvelte('하나 {word}', using('mark')),
		'scenes/two/scene.ts': sceneTs('two'), 'scenes/two/Scene.svelte': sceneSvelte('둘 {word}', using('mark'))
	});
	const open = () => createGenerations({ settings: repo.request, builderJs: BUILDER, onBuild: () => {} });
	const generations = open();
	onTestFinished(() => generations.close());
	const next = async (from: Current) => {
		await expect.poll(async () => (await generations.current()).generation?.manifest.id, { timeout: 45_000 }).not.toBe(from.generation?.manifest.id);
		return generations.current();
	};
	const first = await generations.current();
	const before = await pictures(first, ['one', 'two']);

	await repo.put({ 'scenes/three/scene.ts': sceneTs('three'), 'scenes/three/Scene.svelte': sceneSvelte('셋 {word}', using('twice')) });
	const added = await next(first);
	expect(bundleOf(added, 'one')).not.toBe(bundleOf(first, 'one'));
	const after = await pictures(added, ['one', 'two', 'three']);
	expect(after).toMatchObject(before);

	await repo.put({ 'scenes/two/Scene.svelte': sceneSvelte('고친 둘 {word}', using('twice')) });
	const edited = await next(added);
	const last = await pictures(edited, ['one', 'two', 'three']);
	expect(last).toEqual({ ...after, two: expect.any(String) });
	expect(last.two).not.toBe(after.two);
	// 세대 목록에 적으면 반영할 때 id 가 같은 세대의 파일이 서로 달라진다
	expect(JSON.parse(await readFile(join(edited.generation?.dir ?? '', 'manifest.json'), 'utf8'))).not.toHaveProperty('codes');

	// 다시 켠 서버는 묶지 않고 캐시의 세대를 쓴다. 그때는 묶기 전 모듈의 서명이 없다
	await generations.close();
	const restarted = open();
	onTestFinished(() => restarted.close());
	expect(await pictures(await restarted.current(), ['one', 'two', 'three'])).toEqual(last);
}, 180_000);

it('여러 장면이 함께 쓰는 코드를 고치면 그 코드를 쓰는 장면은 모두 다시 찍는다', async () => {
	const repo = await pinnedRepo();
	onTestFinished(repo.cleanup);
	await repo.commit({
		'scenes/_shared/words.ts': shared,
		'scenes/one/scene.ts': sceneTs('one'), 'scenes/one/Scene.svelte': sceneSvelte('하나 {word}', using('mark')),
		'scenes/plain/scene.ts': sceneTs('plain'), 'scenes/plain/Scene.svelte': sceneSvelte('쓰지 않는다')
	});
	const generations = createGenerations({ settings: repo.request, builderJs: BUILDER, onBuild: () => {} });
	onTestFinished(() => generations.close());
	const first = await generations.current();
	const before = await pictures(first, ['one', 'plain']);
	await repo.put({ 'scenes/_shared/words.ts': shared.replace("'!'", "'?'") });
	await expect.poll(async () => (await generations.current()).generation?.manifest.id, { timeout: 45_000 }).not.toBe(first.generation?.manifest.id);
	const after = await pictures(await generations.current(), ['one', 'plain']);
	expect(after.one).not.toBe(before.one);
	expect(after.plain).toBe(before.plain);
}, 120_000);
