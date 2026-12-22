import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it, onTestFinished, vi } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import type { Notice } from '../../src/platform/notify.server.ts';
import { listDecks } from '../../src/slices/deck-catalog/index.server.ts';
import { createLiveBakes, runBuilderProcess } from '../../src/slices/stage-build/index.server.ts';
import { BUILDER, copyExampleContent, HUB, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { themeCss } from '../helpers/theme.ts';

const ids = ['one', 'two'];
const changedCss = themeCss('shared', '.ph-theme[data-theme="shared"] { color: #12636d; }');
const deck = (id: string) => deckJson({ id, title: id, segments: [
	{ id: 'one', scene: 'title', sceneVersion: 1, props: { title: id }, seed: 1, beats: [] }
] }).replace('"theme": "default"', '"theme": "shared"');

/** 테마 하나를 함께 쓰는 덱 둘의 내용 */
async function content(css: string) {
	const copy = await copyExampleContent();
	onTestFinished(copy.cleanup);
	const tmp = await tempDir('ph-validated-notices-');
	onTestFinished(tmp.cleanup);
	await rename(join(copy.root, 'decks'), join(tmp.dir, 'unused'));
	await mkdir(join(copy.root, 'themes/shared'), { recursive: true });
	await writeFile(join(copy.root, 'themes/shared/theme.css'), css);
	for (const id of ids) await putDeck(copy.root, id, deck(id));
	return { root: copy.root, dir: tmp.dir };
}

it.each([
	['성공하면 그 한 번으로 알린다', true],
	['취소되면 다시 읽어 알린다', false]
])('묶어 보내려던 입력 알림이 남은 채 검증한 세대의 인수가 %s', { timeout: 60_000 }, async (_, adopts) => {
	const { root, dir } = await content(themeCss('shared'));
	const next = await content(changedCss);
	const built = await runBuilderProcess({ hubRoot: HUB, contentRoot: next.root, cacheDir: join(next.dir, 'cache') }, {
		builderJs: BUILDER, timeoutMs: 25_000
	});
	if (!built.ok) throw new Error(JSON.stringify(built.errors));
	const publish = vi.fn<(event: Notice) => void>();
	const revisions = () => publish.mock.calls.flatMap(([{ event, data }]) => (event === 'decks' ? [data] : []));
	const live = createLiveBakes({
		...bakePorts, hubRoot: HUB, contentRoot: root, cacheDir: join(dir, 'cache'), cachePath: join(dir, 'cache'),
		dataDir: join(dir, 'data'), builderJs: BUILDER, watchMode: 'poll', origin: 'http://localhost', skipBake: true, publish,
		list: (scenes) => listDecks({ contentRoot: root, scenes }),
		objectHomes: async () => [], candidates: async () => [], derived: async () => [],
		select: async () => ({ media: [], aliases: {} }), verified: async () => true,
		verifier: { version: async () => ({ engine: 'chromium', browser: '123', comparator: '1' }), compare: vi.fn(), close: async () => {} }
	});
	onTestFinished(live.close);
	const before = await live.decks();
	await delay(300);

	// 알림을 묶는 타이머를 늦춰, 두 덱의 갱신이 끝나고 알림만 남았을 때 인수를 시작한다. 취소하지 않은 타이머는 인수가 끝난 뒤에 울린다.
	const applying = Promise.withResolvers<Awaited<ReturnType<typeof live.publishValidated>>>();
	const inside: number[] = [];
	const adopt = () => {
		inside.push(publish.mock.calls.length);
		return live.publishValidated(built, async () => {
			await delay(200);
			inside.push(publish.mock.calls.length);
			return adopts;
		});
	};
	const real = globalThis.setTimeout;
	const timer = vi.spyOn(globalThis, 'setTimeout');
	onTestFinished(() => timer.mockRestore());
	timer.mockImplementation(((run: () => void, ms?: number, ...rest: []) => {
		if (run.name !== 'flushNotice') return real(run, ms, ...rest);
		timer.mockRestore();
		publish.mockClear();
		void delay(300).then(adopt).then(applying.resolve, applying.reject);
		return real(run, 2500);
	}) as typeof setTimeout);
	await writeFile(join(root, 'themes/shared/theme.css'), changedCss);
	expect(await applying.promise).toBe(adopts);
	expect(inside).toEqual([0, 0]);

	if (adopts) expect(publish.mock.calls.flat()).toEqual(await live.greeting());
	else await expect.poll(revisions, { timeout: 10_000 }).not.toEqual([]);
	await live.generations.idle();
	const after = await live.decks();
	const sent = revisions();
	expect(sent.at(-1)).toEqual({ revision: after.revision });
	expect(after.generation).toBe(built.manifest.id);
	for (const [index, { bake }] of after.decks.entries()) expect(bake.input).not.toBe(before.decks[index].bake.input);
	// 남은 타이머가 있었다면 이때 같은 판을 한 번 더 알린다.
	await delay(2500);
	expect(revisions()).toEqual(sent);
});
