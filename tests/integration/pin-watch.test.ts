/** 덱만 바꾼 저장은 세대를 다시 짓지 않는다. 커밋에 묶은 장면이 새로 필요할 때만 짓는다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { BuildEventJson, WatchMode } from '../../src/slices/stage-build/index.server.ts';
import { createGenerationWatch } from '../../src/slices/stage-build/watch.server.ts';
import { BUILDER } from '../helpers/build.ts';
import { deckJson } from '../helpers/decks.ts';
import { built, pinnedRepo, sceneSvelte, sceneTs, segment, withTake } from '../helpers/pinned.ts';

const deck = (...segments: object[]): string => deckJson({ id: 'talk', title: '시험 덱', segments });
const MODES: readonly { name: string; watchMode: WatchMode | undefined }[] = [
	{ name: '기본', watchMode: undefined }, { name: '훑어 견주는 감시', watchMode: 'poll' }
];

async function watched(watchMode: WatchMode | undefined) {
	const repo = await pinnedRepo();
	onTestFinished(repo.cleanup);
	const first = await repo.commit({
		'scenes/edited/scene.ts': sceneTs('edited'), 'scenes/edited/Scene.svelte': sceneSvelte('고치기 전'),
		'scenes/quiet/scene.ts': sceneTs('quiet'), 'scenes/quiet/Scene.svelte': sceneSvelte('늘 같은 장면')
	});
	const second = await repo.commit({
		'scenes/edited/Scene.svelte': sceneSvelte('고친 뒤'),
		'decks/talk/deck.json': deck(segment('one', { scene: 'edited' }), segment('two', { scene: 'quiet' }))
	});
	const events: BuildEventJson[] = [];
	let decks = 0;
	// 표식이 있으면 한 번 거절하고, 없으면 진짜 빌더로 짓는다
	const [builderJs, refusal] = [join(repo.dir, 'builder.mjs'), join(repo.dir, 'refuse')];
	await writeFile(builderJs, `import { existsSync, rmSync } from 'node:fs';
const refusal = ${JSON.stringify(refusal)};
if (existsSync(refusal)) {
	rmSync(refusal);
	console.log(JSON.stringify({ ok: false, errors: [{ rule: 'compile-failed', scene: null, message: '열린 파일이 너무 많다' }] }));
} else await import(${JSON.stringify(pathToFileURL(BUILDER).href)});
`);
	const stage = createGenerationWatch({
		settings: repo.request, builderJs, watchMode,
		onBuild: (event) => events.push(event), onDeckChange: () => { decks += 1; }
	});
	const { generations } = stage;
	onTestFinished(() => generations.close());
	await generations.current();
	return {
		repo, first, second, events, stage, generations,
		refuse: () => writeFile(refusal, ''),
		scenes: async () => Object.keys((await generations.current()).generation?.manifest.scenes ?? {}).sort(),
		/** 파일을 바꾸고, 감시가 그 덱을 알린 뒤 빌드가 모두 끝날 때까지 기다린다 */
		async save(files: Record<string, string>) {
			const from = decks;
			await repo.put(files);
			await vi.waitFor(() => expect(decks).toBeGreaterThan(from), { timeout: 20_000, interval: 20 });
		}
	};
}

describe.each(MODES)('묶은 장면의 감시($name)', ({ watchMode }) => {
	it('덱이 새 묶음을 부르면 다시 짓고, 가진 것으로 넉넉하면 짓지 않는다', async () => {
		const { repo, first, second, events, generations, scenes, save } = await watched(watchMode);
		expect(events).toHaveLength(1);
		expect(await scenes()).toEqual(['edited', 'quiet']);

		// 다른 까닭으로 덱을 고친 저장과, 코드가 그대로인 버전을 남긴 저장은 짓지 않는다
		await save({ 'decks/talk/deck.json': deck(segment('one', { scene: 'edited' }), withTake('two', 'quiet', { scene: 'quiet', at: first })) });
		// 앞 모습이 다른 버전을 남기면 짓는다. 이 저장의 빌드가 두 번째다
		await save({ 'decks/talk/deck.json': deck(withTake('one', 'edited', { scene: 'edited', at: first }), segment('two', { scene: 'quiet' })) });
		await vi.waitFor(() => expect(events).toHaveLength(2), { timeout: 45_000 });
		expect(await scenes()).toEqual(['edited', `edited@${first}`, 'quiet']);
		const { generation } = await generations.current();
		expect(generation?.manifest.pins).toEqual([`edited@${first}:at`]);

		// 버전을 바꾼 저장과 버전을 지운 저장은 짓지 않는다. 그 뒤 라이브러리가 부른 묶음만 짓는다
		await save({ 'decks/talk/deck.json': deck(withTake('one', `edited@${first}`, { scene: 'edited', at: second }), segment('two', { scene: 'quiet' })) });
		await vi.waitFor(() => expect(generations.settled()).toBe(true));
		await save({ 'decks/talk/deck.json': deck(segment('one', { scene: `edited@${first}` })) });
		expect(events).toHaveLength(2);
		expect(generations.confirmSources({ scenes: [`edited@${first}`], theme: 'default' })).toBe(true);
		expect(generations.confirmSources({ scenes: [`quiet@${first}`], theme: 'default' })).toBe(false);

		await repo.put({ 'library/items/kept.json': JSON.stringify({ v: 1, segment: segment('kept', { scene: `quiet@${second}` }) }) });
		await vi.waitFor(() => expect(events).toHaveLength(3), { timeout: 45_000 });
		expect(await scenes()).toEqual(['edited', `edited@${first}`, 'quiet', `quiet@${second}`]);
	}, 240_000);

	it('후보에서 지은 세대를 이어받으면 거기 있는 묶음을 다시 짓지 않는다', async () => {
		const { repo, first, events, stage, generations, scenes, save } = await watched(watchMode);
		const one = segment('one', { scene: `edited@${first}` });
		await stage.pause();
		await repo.put({ 'decks/talk/deck.json': deck(one) });
		const candidate = built(await repo.build());
		stage.checkpoint();
		const sources = await stage.sourcesFor(candidate)();
		expect(sources && stage.adopt(candidate, sources)).toMatchObject({ ok: true });
		stage.resume();
		await save({ 'decks/talk/deck.json': deck(one, segment('two', { scene: 'quiet' })) });
		await vi.waitFor(() => expect(generations.settled()).toBe(true));
		expect(await scenes()).toEqual(['edited', `edited@${first}`, 'quiet']);
		expect((await generations.current()).generation?.manifest.id).toBe(candidate.manifest.id);
		expect(events).toHaveLength(1);
	}, 180_000);

	it('묶음을 짓는 빌드가 거절되면 앞 세대를 그대로 쓰고, 같은 묶음을 부르는 다음 저장이 다시 짓는다', async () => {
		const { first, events, generations, scenes, save, refuse } = await watched(watchMode);
		const one = segment('one', { scene: `edited@${first}` });
		await refuse();
		await save({ 'decks/talk/deck.json': deck(one) });
		await vi.waitFor(() => expect(events).toHaveLength(2), { timeout: 45_000 });
		expect(events.at(-1)?.ok).toBe(false);
		expect(await scenes()).toEqual(['edited', 'quiet']);
		await vi.waitFor(() => expect(generations.settled()).toBe(false));
		await save({ 'decks/talk/deck.json': deck(one, segment('two', { scene: 'quiet' })) });
		await vi.waitFor(() => expect(events).toHaveLength(3), { timeout: 45_000 });
		expect(await scenes()).toEqual(['edited', `edited@${first}`, 'quiet']);
	}, 180_000);

	it('짓지 못하는 묶음을 되풀이해 짓지 않는다', async () => {
		const { events, generations, save, repo } = await watched(watchMode);
		const lost = `quiet@${'f'.repeat(40)}`;
		await save({ 'decks/talk/deck.json': deck(segment('one', { scene: lost })) });
		await vi.waitFor(() => expect(events).toHaveLength(2), { timeout: 45_000 });
		const { generation } = await generations.current();
		expect(generation?.manifest.failedPins).toEqual([{ name: lost, message: expect.stringContaining('찾지 못했습니다') as string }]);
		// 같은 묶음을 부르는 다음 저장은 이미 아는 실패다
		await save({ 'decks/talk/deck.json': deck(segment('one', { scene: lost }), segment('two', { scene: 'quiet' })) });
		await vi.waitFor(() => expect(generations.settled()).toBe(true));
		expect(events).toHaveLength(2);
		expect(await readFile(`${repo.root}/decks/talk/deck.json`, 'utf8')).toContain(lost);
	}, 180_000);
});
