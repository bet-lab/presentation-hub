/** 서로 다른 검증기가 같은 데이터 폴더를 쓴다. 실제 빌더·감시·게시를 쓰고 대조 결과만 제어한다. */
import { writeFileSync } from 'node:fs';
import { mkdir, readFile, readdir, readlink, realpath, rename, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, expect, it, vi, type TestContext } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { listDecks } from '../../src/slices/deck-catalog/index.server.ts';
import * as child from '../../src/slices/stage-build/auto-bake-process.server.ts';
import * as locks from '../../src/slices/stage-build/bake-publish-lock.server.ts';
import * as builder from '../../src/slices/stage-build/builder-process.server.ts';
import * as publishing from '../../src/slices/stage-build/live-publish.server.ts';
import * as tree from '../../src/slices/stage-build/tree-watch.server.ts';
import { parseBakeCompletion, type BakeComparisonJson } from '../../src/slices/stage-build/bake-store.server.ts';
import { createLiveBakes, type LiveVerifier } from '../../src/slices/stage-build/index.server.ts';
import { readLiveInput } from '../../src/slices/stage-build/live-input.server.ts';
import { publishLive } from '../../src/slices/stage-build/live-publish.server.ts';
import { BUILDER, HUB, copyExampleContent, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { themeCss } from '../helpers/theme.ts';

const id = 'test';
const chromium = { engine: 'chromium', browser: '123', comparator: '1' } as const;
const webkit = { ...chromium, engine: 'webkit' } as const;
const wait = { timeout: 40_000 };

afterEach(() => { vi.restoreAllMocks(); });

function verifier(version: BakeComparisonJson['version'], failure?: 'compare' | 'ready') {
	const compare = vi.fn<LiveVerifier['compare']>(async () => {
		const at = { stop: 0, segmentId: 'one', pixels: 0, channel: 0 };
		return {
			version, ok: !failure,
			checks: [
				{ ...at, format: 'hub', phase: 'repaint' }, { ...at, format: 'inline', phase: 'repaint' },
				{ ...at, format: 'folder', phase: 'repaint' }, { ...at, format: 'inline', phase: 'compare' },
				{ ...at, format: 'folder', phase: 'compare' }
			],
			failures: failure ? [{ ...at, format: 'folder', phase: failure, message: '실패', pixels: 1, channel: 255, evidence: null }] : []
		};
	});
	return { version: async () => version, compare, close: async () => {} };
}

/** 한 덱의 A를 게시한 뒤 같은 폴더에 검증기를 더 열거나 다음 판을 저장한다. */
async function start({ onTestFinished }: TestContext, failure?: 'ready', scene = 'title', theme = 'default') {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const tmp = await tempDir('ph-versions-');
	onTestFinished(tmp.cleanup);
	const cacheDir = join(tmp.dir, 'cache');
	const dataDir = join(tmp.dir, 'data');
	const dir = join(dataDir, 'bakes', id);
	const pointer = () => readlink(join(dir, '.current'));
	const latest = join(dir, 'latest');
	const record = async () => parseBakeCompletion(JSON.parse(await readFile(join(latest, 'completion.json'), 'utf8')));
	await rename(join(content.root, 'decks'), join(content.root, 'unused'));
	if (theme === 'ink') {
		await mkdir(join(content.root, 'themes/ink'));
		await writeFile(join(content.root, 'themes/shared.css'), themeCss(theme));
		await symlink('themes/shared.css', join(content.root, 'style.css'));
		await symlink('../../style.css', join(content.root, 'themes/ink/theme.css'));
	}
	const save = (title: string) => putDeck(content.root, id, deckJson({
		id, title, segments: [{ id: 'one', scene, sceneVersion: 1, seed: 1, props: { title }, beats: [] }]
	}).replace('"theme": "default"', `"theme": "${theme}"`));
	await save('A');
	const build = vi.spyOn(child, 'runAutoBake');
	const common = {
		...bakePorts, hubRoot: HUB, contentRoot: content.root, builderJs: BUILDER, cacheDir, cachePath: cacheDir, dataDir,
		origin: 'http://localhost', skipBake: false, watchMode: 'poll' as const, publish() {},
		objectHomes: async () => [], candidates: async () => [], derived: async () => [],
		select: async () => ({ media: [], aliases: {} }), verified: async () => true
	};
	const open = (verifier: LiveVerifier) => {
		const live = createLiveBakes({ ...common, verifier, list: (scenes) => listDecks({ contentRoot: content.root, scenes }) });
		onTestFinished(live.close);
		return { live, status: async () => (await live.decks()).decks[0]?.bake };
	};
	const chrome = verifier(chromium, failure);
	const first = open(chrome);
	await expect.poll(async () => (await first.status())?.state, wait).toBe(failure ? 'failed' : 'ready');
	return { build, chrome, first, open, common, save, dir, latest, pointer, record };
}

it('캐시 링크 뒤의 ..는 대조 그림까지 같은 폴더를 쓰고 굽는 중 대상이 달라지면 게시하지 않는다', async (ctx) => {
	const bake = child.runAutoBake;
	const { build, first, open, common, save, pointer, record } = await start(ctx);
	await first.live.close();
	const home = dirname(common.cacheDir);
	await mkdir(join(home, 'parts'));
	await mkdir(join(home, 'other/parts'), { recursive: true });
	await mkdir(join(home, 'other/cache'));
	const link = join(home, 'other/link');
	await symlink('../parts', link);
	common.cachePath = link + '/../cache';
	const other = verifier(webkit);
	const { status } = open(other);
	await expect.poll(status, wait).toMatchObject({ state: 'ready' });
	const before = await pointer();
	expect(other.compare.mock.calls[0][0].diagnosticsDir).toBe(join(common.cacheDir, 'bake-diagnostics', id, (await record())!.inputHash));
	build.mockImplementationOnce(async (...args) => {
		const result = await bake(...args);
		await symlink('parts', link + '-new');
		await rename(link + '-new', link);
		return result;
	});
	const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
	await save('B');
	await expect.poll(status, wait).toMatchObject({ state: 'failed' });
	expect(errors.mock.calls.flat().map(String).join(' ')).toContain('캐시 폴더가 바뀌었다');
	expect(other.compare).toHaveBeenCalledOnce();
	expect(await pointer()).toBe(before);
	expect(await readdir(join(home, 'other/cache'))).toEqual([]);
});

it.for(['자식 실패 먼저', '복구 빌드 먼저', '검증한 세대 인수'])('쓰지 않는 장면을 고치면 덱을 다시 저장하지 않고 B만 게시한다 (%s)', async (recovery, ctx) => {
	const bake = vi.fn(child.runAutoBake);
	const { build, first, chrome, common, save, dir, latest, pointer, record } = await start(ctx);
	const before = await pointer();
	const scene = join(common.contentRoot, 'scenes/sample-card/scene.ts');
	const original = await readFile(scene, 'utf8');
	const last = async () => (await first.live.generations.current()).lastBuild;
	const { lastBuild: initial, generation } = await first.live.generations.current();
	const release = Promise.withResolvers<void>();
	vi.spyOn(console, 'error').mockImplementation(() => {});
	// 덱은 title만 쓴다. 굽기 자식이 읽기 직전에 다른 장면을 깨뜨리고 실패한 답만 늦출 수 있게 한다.
	build.mockImplementationOnce(async (...args) => {
		await writeFile(scene, original + '\nexport const = ;\n');
		const reply = await bake(...args);
		if (recovery === '복구 빌드 먼저') await release.promise;
		return reply;
	});
	try {
		await save('B');
		await expect.poll(() => bake.mock.settledResults[0]?.value, wait).toMatchObject({ ok: false, reason: 'failed' });
		await expect.poll(last, wait).toMatchObject({ ok: false });
		if (recovery !== '복구 빌드 먼저') await expect.poll(first.status, wait).toMatchObject({ state: 'failed' });
		expect(await pointer()).toBe(before);
		expect(await readFile(join(dir, 'last-passed/deck.html'), 'utf8')).toContain('"title":"A"');
		expect(chrome.compare).toHaveBeenCalledOnce();
		if (recovery === '검증한 세대 인수') {
			// 장면을 원본으로 되돌리면서 검증한 세대를 인수하면 감시는 같은 세대를 다시 빌드하지 않는다.
			if (!generation) throw new Error('복구할 세대가 없다');
			expect(await first.live.publishValidated(generation, async () => {
				await writeFile(scene, original);
				return true;
			})).toBe(true);
		} else {
			await writeFile(scene, original);
		}
		await expect.poll(last, wait).toEqual(initial);
		await first.live.generations.idle();
	} finally {
		release.resolve();
	}
	// 목록 조회로 복구를 일으키지 않는다.
	await expect.poll(pointer, wait).not.toBe(before);
	await expect.poll(first.status, wait).toMatchObject({ state: 'ready', input: (await record())?.inputHash });
	expect(await readFile(join(latest, 'deck.html'), 'utf8')).toContain('"title":"B"');
	expect(await realpath(join(dir, 'last-passed'))).toBe(await realpath(latest));
	expect(build).toHaveBeenCalledTimes(3);
	expect(chrome.compare).toHaveBeenCalledTimes(2);
});

it('한쪽만 실패해도 두 서버가 같은 출력에서 자기 판정을 유지하고 훼손과 다음 저장을 놓치지 않는다', async (ctx) => {
	const { build, chrome, first, open, save, dir, latest, pointer, record } = await start(ctx);
	const passed = await realpath(latest);
	const single = await record();
	expect(single?.otherComparisons).toBeUndefined();
	const other = verifier(webkit, 'compare');
	const second = open(other);
	const states = async () => [(await first.status())?.state, (await second.status())?.state];
	await expect.poll(states, wait).toEqual(['ready', 'failed']);
	expect((await second.status())?.different).toEqual([1]);
	expect(await realpath(join(dir, 'last-passed'))).toBe(passed);
	const combined = await record();
	expect(combined).toMatchObject({
		htmlHash: single?.htmlHash, zipHash: single?.zipHash, verdict: { comparison: { version: webkit, ok: false } },
		otherComparisons: [single?.verdict.comparison]
	});
	expect(parseBakeCompletion({ ...combined, otherComparisons: [combined?.verdict.comparison] })).toBeNull();
	expect(parseBakeCompletion({ ...combined, otherComparisons: [{ ...single?.verdict.comparison, checks: [] }] })).toBeNull();
	const stable = await pointer();
	await first.live.close();
	const again = open(chrome);
	await expect.poll(async () => (await again.status())?.state, wait).toBe('ready');
	expect(await pointer()).toBe(stable);
	expect([build, chrome.compare, other.compare].map((call) => call.mock.calls.length)).toEqual([1, 1, 1]);

	await writeFile(join(latest, 'deck.zip'), '손상');
	expect((await again.status())?.state).toBe('checking');
	expect((await second.status())?.state).toBe('checking');
	await expect.poll(async () => [(await again.status())?.state, (await second.status())?.state], wait).toEqual(['ready', 'failed']);
	expect(await pointer()).not.toBe(stable);
	expect((await readFile(join(latest, 'deck.zip'))).subarray(0, 2).toString()).toBe('PK');
	await second.live.close();
	await save('B');
	expect((await again.status())?.state).toBe('checking');
	await expect.poll(async () => (await again.status())?.state, wait).toBe('ready');
	expect((await record())?.inputHash).not.toBe(single?.inputHash);
	expect((await record())?.otherComparisons).toBeUndefined();
	expect(await realpath(join(dir, 'last-passed'))).toBe(await realpath(latest));
});

it('브라우저·비교기 판마다 직접 대조하고 일시적 실패만 재시작 때 갱신한다. 취소된 사본은 게시하지 않는다', async (ctx) => {
	const { build, first, common, dir, pointer, record } = await start(ctx, 'ready');
	expect((await first.status())?.unchecked).toEqual([1]);
	const generation = await first.live.generations.current();
	const input = await readLiveInput(common.contentRoot, id, generation, common);
	await first.live.close();
	if (!input || !generation.generation) throw new Error('첫 입력을 읽을 수 없다');
	const generationId = generation.generation.manifest.id;
	const run = async (verifier: LiveVerifier, observed?: string, stop = new AbortController()) => {
		const job = { id, signal: stop.signal, shutdown: stop.signal, isCurrent: () => !stop.signal.aborted };
		const result = await publishLive({ ...common, verifier }, job, input, async () => generationId, job.isCurrent, observed);
		if (typeof result === 'string') throw new Error(result);
		if (result && 'childFailure' in result) throw new Error(result.childFailure);
		return result;
	};
	// 단독 검증기의 일시 실패는 기존처럼 자식부터 다시 굽는다.
	const chrome = verifier(chromium);
	expect((await run(chrome))?.bake.state).toBe('ready');
	expect(build).toHaveBeenCalledTimes(2);
	const newer = verifier({ ...chromium, browser: '124' }, 'compare');
	const next = verifier({ ...chromium, comparator: '2' }, 'ready');
	expect((await run(newer))?.bake.different).toEqual([1]);
	expect((await run(next))?.bake.unchecked).toEqual([1]);
	const other = verifier(webkit);
	const latest = await run(other);
	const stable = await pointer();
	expect((await run(next, latest?.stamp))?.bake.unchecked).toEqual([1]);
	expect((await run(newer))?.bake.different).toEqual([1]);
	expect((await run(chrome))?.bake.state).toBe('ready');
	expect(await pointer()).toBe(stable);
	for (const check of [chrome, newer, next, other]) expect(check.compare).toHaveBeenCalledTimes(1);

	const stop = new AbortController();
	const cancelled = verifier({ ...webkit, browser: '125' });
	cancelled.compare.mockImplementationOnce(async () => {
		stop.abort();
		return { ok: true, version: await cancelled.version(), checks: [], failures: [] };
	});
	expect(await run(cancelled, undefined, stop)).toBeNull();
	expect(await pointer()).toBe(stable);
	expect((await readdir(dir)).filter((name) => /^\.(staging|next|work)-/.test(name))).toEqual([]);
	const fixed = verifier(await next.version());
	expect((await run(fixed))?.bake.state).toBe('ready');
	expect(fixed.compare).toHaveBeenCalledOnce();
	expect(await pointer()).not.toBe(stable);
	expect((await record())?.otherComparisons).toHaveLength(3);
	expect((await run(newer))?.bake.different).toEqual([1]);
	expect(newer.compare).toHaveBeenCalledOnce();
	expect(build).toHaveBeenCalledTimes(2);
});

/** 원본 대조가 먼저 변경을 찾고 주기 감시의 훑기를 앞당길 때까지 장면·테마 알림을 보류한다. */
function holdStageWatch() {
	const watch = tree.watchTree;
	vi.spyOn(tree, 'watchTree').mockImplementation((root, base, mode, notify, fail, ...rest) => {
		const pending: (() => void)[] = [];
		let held = true;
		const observer = watch(root, base, mode, (name) => {
			if (held && name && /^(scenes|themes)\//.test(name)) pending.push(() => notify(name));
			else notify(name);
		}, fail, ...rest);
		return {
			close: observer.close, checkpoint: observer.checkpoint,
			scan() {
				held = false;
				for (const send of pending.splice(0)) send();
				observer.scan?.();
			}
		};
	});
}

it('감시보다 먼저 중간 링크를 거치는 테마를 깨뜨리면 B는 게시되지 않고 A를 보존한 뒤 C로 복구한다', async (ctx) => {
	holdStageWatch();
	const { first, chrome, save, pointer, dir, latest, common } = await start(ctx, undefined, 'sample-card', 'ink');
	const before = await pointer();
	const passed = await realpath(join(dir, 'last-passed'));
	const css = join(common.contentRoot, 'themes/shared.css');
	const compare = verifier(chromium).compare;
	chrome.compare.mockImplementationOnce(async (...args) => {
		const result = await compare(...args);
		writeFileSync(css, 'body { color: red; }');
		return result;
	});
	await save('B');
	await expect.poll(async () => (await first.status())?.state, wait).toMatch(/^(ready|failed)$/);
	expect(await pointer()).toBe(before);
	expect((await first.status())?.state).toBe('failed');
	expect(await realpath(join(dir, 'last-passed'))).toBe(passed);
	expect(await readFile(join(latest, 'deck.html'), 'utf8')).toContain('"title":"A"');
	await save('C');
	await writeFile(css, themeCss('ink'));
	await expect.poll(first.status, wait).toMatchObject({ state: 'ready' });
	expect(await readFile(join(latest, 'deck.html'), 'utf8')).toContain('"title":"C"');
});

it.for(['통과', '불일치'])('감시보다 먼저 장면을 깨뜨리면 %s 결과도 게시하지 않고 A를 보존한다', async (outcome, ctx) => {
	holdStageWatch();
	const { first, build, chrome, save, pointer, dir, latest, common } = await start(ctx, undefined, 'sample-card');
	const generation = vi.spyOn(builder, 'runBuilder');
	const before = await pointer();
	const component = join(common.contentRoot, 'scenes/sample-card/Scene.svelte');
	const original = await readFile(component);
	const publish = vi.spyOn(publishing, 'publishLive');
	const compare = verifier(chromium, outcome === '불일치' ? 'compare' : undefined).compare;
	chrome.compare.mockImplementationOnce(async (...args) => {
		const result = await compare(...args);
		writeFileSync(component, '<p></div>');
		return result;
	});
	await save('B');
	await expect.poll(() => publish.mock.settledResults[0]?.type, wait).toBe('fulfilled');
	expect(compare).toHaveBeenCalledOnce();
	expect(await pointer()).toBe(before);
	expect((await first.status())?.state).not.toBe('ready');
	expect(await realpath(join(dir, 'last-passed'))).toBe(await realpath(latest));
	expect(await readFile(join(latest, 'deck.html'), 'utf8')).toContain('"title":"A"');
	await expect.poll(async () => (await first.status())?.state, wait).toBe('failed');
	await first.live.generations.idle();
	expect(generation).toHaveBeenCalledOnce();
	expect(build).toHaveBeenCalledTimes(2);
	expect(await pointer()).toBe(before);
	expect((await readdir(dir)).filter((name) => /^\.(work|staging|next)-/.test(name))).toEqual([]);
	await writeFile(component, original);
	await expect.poll(first.status, wait).toMatchObject({ state: 'ready' });
	expect(await readFile(join(latest, 'deck.html'), 'utf8')).toContain('"title":"B"');
	expect(build).toHaveBeenCalledTimes(3);
});

it('두 번째 서버가 A를 재사용해 게시 잠금을 잡은 뒤 장면을 지워도 A와 첫 검증 기록이 남는다', async (ctx) => {
	// 알림이 아예 유실돼도 직접 찾은 경로로 재빌드해야 한다.
	vi.spyOn(tree, 'watchTree').mockReturnValue({ close() {}, checkpoint() {} });
	const { open, pointer, build, record, common } = await start(ctx, undefined, 'sample-card');
	const before = await pointer();
	const saved = await record();
	const publish = vi.spyOn(publishing, 'publishLive');
	const other = verifier(webkit);
	const lock = locks.withPublicationLock;
	let removed = false;
	vi.spyOn(locks, 'withPublicationLock').mockImplementation((dir, run, busy) => lock(dir, async (owns) => {
		if (other.compare.mock.calls.length && !removed) {
			await rename(join(common.contentRoot, 'scenes/sample-card/Scene.svelte'), join(common.contentRoot, 'removed'));
			removed = true;
		}
		return run(owns);
	}, busy));
	const second = open(other);
	await expect.poll(() => publish.mock.settledResults[0]?.type, wait).toBe('fulfilled');
	expect(removed).toBe(true);
	expect(await pointer()).toBe(before);
	expect(await record()).toEqual(saved);
	await expect.poll(second.status, wait).toMatchObject({ state: 'failed' });
	expect(await pointer()).toBe(before);
	expect(build).toHaveBeenCalledOnce();
	expect(other.compare).toHaveBeenCalledOnce();
});
