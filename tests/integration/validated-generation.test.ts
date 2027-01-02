import { cp, readFile, readdir, rename, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it, onTestFinished, vi } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { createNotifier, type Notice } from '../../src/platform/notify.server.ts';
import { listDecks } from '../../src/apps/decks.server.ts';
import * as processes from '../../src/platform/child-json.server.ts';
import * as sources from '../../src/slices/stage-build/scene-source.server.ts';
import { createDeckExport, createLiveBakes, runBuilderProcess, type LiveVerifier } from '../../src/slices/stage-build/index.server.ts';
import { BUILDER, copyExampleContent, HUB, tempDir } from '../helpers/build.ts';
import { builderBarrier } from '../helpers/builder-barrier.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';

const id = 'saved';
const scene = 'scenes/sample-card/scene.ts';
const deck = (title: string) => deckJson({
	id, title, segments: [{ id: 'one', scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [] }]
});
const version = { engine: 'chromium', browser: '123', comparator: '1' } as const;
const wait = { timeout: 25_000 };

async function fixture(extra: { startBlocked?: boolean; compare?: LiveVerifier['compare']; watchMode?: 'native' | 'poll' } = {}) {
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const tmp = await tempDir('ph-validated-');
	onTestFinished(tmp.cleanup);
	const barrier = await builderBarrier();
	onTestFinished(barrier.cleanup);
	const root = content.root;
	const cacheDir = join(tmp.dir, 'cache');
	const dataDir = join(tmp.dir, 'data');
	await rename(join(root, 'decks'), join(root, 'examples'));
	await putDeck(root, id, deck('처음'));
	const notifier = createNotifier();
	onTestFinished(notifier.close);
	const publish = vi.fn(notifier.publish);
	const open = vi.fn(bakePorts.openDeck);
	const live = createLiveBakes({
		...bakePorts, hubRoot: HUB, contentRoot: root, cacheDir, cachePath: cacheDir,
		dataDir, builderJs: barrier.builderJs, watchMode: extra.watchMode ?? 'poll', startBlocked: extra.startBlocked,
		origin: 'http://localhost', skipBake: !extra.compare, publish,
		list: (scenes) => listDecks({ contentRoot: root, scenes }), openDeck: open,
		objectHomes: async () => [], candidates: async () => [], derived: async () => [],
		select: async () => ({ media: [], aliases: {} }), verified: async () => true,
		verifier: { version: async () => version, compare: extra.compare ?? vi.fn(), close: async () => {} }
	});
	onTestFinished(live.close);
	const events = () => notifier.subscribe(live.greeting()).text().then((text) => text.split('\n\n')
		.filter((part) => part.includes('event: ')).map((part) => {
			const [id, event, data] = part.split('\n');
			expect(id).toMatch(/^id: (greeting:)?[a-f0-9-]{36}$/);
			return { event: event.slice(7), data: JSON.parse(data.slice(6)) };
		}).filter(({ event }) => event !== 'subscribed'));
	return { live, root, barrier, cacheDir, dataDir, open, events, notifier, publish };
}

async function candidate(changeScene = true, files: Record<string, string> = {}) {
	const copy = await copyExampleContent();
	onTestFinished(copy.cleanup);
	const tmp = await tempDir('ph-candidate-');
	onTestFinished(tmp.cleanup);
	const original = await readFile(join(copy.root, scene), 'utf8');
	const source = changeScene ? original.replace('카드', '새 카드') : original;
	await writeFile(join(copy.root, scene), source);
	for (const [path, text] of Object.entries(files)) await writeFile(join(copy.root, path), text);
	const built = await runBuilderProcess({ hubRoot: HUB, contentRoot: copy.root, cacheDir: tmp.dir }, {
		builderJs: BUILDER, timeoutMs: 25_000
	});
	if (!built.ok) throw new Error(JSON.stringify(built.errors));
	return { source, built, cleanup: tmp.cleanup };
}

it.each(['poll', 'native'] as const)('긴 반영의 앞뒤에서 덱·세대·구독을 함께 바꾼다. 늦은 %s 감시가 같은 변경을 다시 내지 않는다', async (watchMode) => {
	const { live, root, cacheDir, open, events, publish, notifier, barrier } = await fixture({ watchMode });
	const { source, built, cleanup } = await candidate();
	const before = await live.decks();
	const first = await live.greeting();
	const stream = events();
	const reading = Promise.withResolvers<void>();
	const started = Promise.withResolvers<void>();
	const early = live.read(async (current) => {
		await reading.promise;
		return [current.generation?.manifest.id, await readFile(join(root, 'decks', id, 'deck.json'), 'utf8')];
	});
	const finish = Promise.withResolvers<void>();
	const path = join(root, scene);
	await barrier.hold();
	await writeFile(path, (await readFile(path, 'utf8')) + '\n');
	await barrier.started(2);
	publish.mockClear();
	const applying = live.publishValidated(built, async () => {
		await writeFile(path, '미완성 장면');
		await putDeck(root, id, deck('미완성'));
		started.resolve();
		await finish.promise;
		await writeFile(path, source);
		await putDeck(root, id, deck('완성'));
		return true;
	});
	try {
		await delay(150);
		expect(await readFile(path, 'utf8')).not.toContain('미완성');
		reading.resolve();
		expect(await early).toEqual([before.generation, deck('처음')]);
		await barrier.open();
		await Promise.race([started.promise, applying.then(() => { throw new Error('반영 콜백 없음'); })]);
		open.mockClear();
		const mid = events();
		const read = vi.fn(async () => readFile(join(root, 'decks', id, 'deck.json'), 'utf8'));
		const page = live.read(read);
		const list = live.decks();
		await delay(1300);
		expect(open).not.toHaveBeenCalled();
		expect(read).not.toHaveBeenCalled();
		expect(publish).not.toHaveBeenCalled();
		expect(await live.greeting()).toEqual(first);
		expect((await live.generations.file(built.manifest.id, 'player.html')).status).toBe(404);
		finish.resolve();
		expect(await applying).toBe(true);
		await cleanup();
		const after = await list;
		expect(await page).toBe(deck('완성'));
		expect(after.decks[0].title).toBe('완성');
		expect(after.decks[0].bake.input).not.toBe(before.decks[0].bake.input);
		expect(after.generation).toBe(built.manifest.id);
		expect(after.revision).not.toBe(before.revision);
		expect((await live.generations.current()).generation?.dir).toBe(join(cacheDir, 'generations', built.manifest.id));
		for (const generation of [before.generation, built.manifest.id]) {
			expect((await live.generations.file(String(generation), 'player.html')).status).toBe(200);
		}
		const last = await live.greeting();
		expect(last).toEqual([
			{ event: 'build', data: { ok: true, generation: after.generation, themeErrors: [] } },
			{ event: 'decks', data: { revision: after.revision } }
		]);
		const reconnected = events();
		await delay(800);
		await live.generations.idle();
		notifier.close();
		expect(await reconnected).toEqual(last);
		expect(await stream).toEqual([...first, ...last]);
		expect(await mid).toEqual([...first, ...last]);
		expect(publish.mock.calls.flat()).toEqual(last);
		expect(await barrier.starts()).toBe(2);
		expect(await live.decks()).toEqual(after);
		await writeFile(path, source.replace('새 카드', '외부 저장'));
		await expect.poll(async () => (await live.generations.current()).generation?.manifest.id, wait).not.toBe(after.generation);
	} finally {
		reading.resolve();
		finish.resolve();
		await barrier.open();
		await applying;
	}
});

it('반영한 세대도 고치지 않은 장면의 그림을 잇는다', async () => {
	const { live, root } = await fixture();
	// 앞에서 쓰지 않던 런타임 함수를 하나 써서 함께 쓰는 청크를 바꾼다
	const file = 'scenes/sample-card/Scene.svelte';
	const drawn = (await readFile(join(root, file), 'utf8')).replace('</h2>', '</h2>{@html title}');
	const { built } = await candidate(true, { [file]: drawn });
	await live.decks();
	const before = (await live.generations.current()).generation;
	expect(await live.publishValidated(built, async () => {
		await writeFile(join(root, scene), (await readFile(join(root, scene), 'utf8')).replace('카드', '새 카드'));
		await writeFile(join(root, file), drawn);
		return true;
	})).toBe(true);
	const after = (await live.generations.current()).generation;
	expect(after?.manifest.id).toBe(built.manifest.id);
	const bundle = (generation: typeof before) => new Map(generation?.manifest.signatures?.scenes).get('title');
	expect(bundle(after)).not.toBe(bundle(before));
	const [old, now] = [new Map(before?.codes?.scenes), new Map(after?.codes?.scenes)];
	expect([...now].filter(([id, code]) => old.get(id) !== code).map(([id]) => id)).toEqual(['sample-card']);
	expect(after?.codes?.player).toBe(before?.codes?.player);
});

it('굽기가 요청한 재빌드가 진행 중이면 게시 뒤 허브 변경만 다시 확인하고 같은 세대는 알리지 않는다', async () => {
	const { live, root, barrier, publish } = await fixture();
	const { built, source } = await candidate();
	await live.decks();
	await barrier.hold();
	live.generations.rebuild();
	await barrier.started(2);
	publish.mockClear();
	const applied = live.publishValidated(built, async () => {
		await writeFile(join(root, scene), source);
		return true;
	});
	await barrier.open();
	expect(await applied).toBe(true);
	const final = await live.greeting();
	await live.generations.idle();
	expect(await barrier.starts()).toBe(3);
	expect(publish.mock.calls.flat()).toEqual(final);
});

it('준비 실패는 쓰기를 부르지 않고 취소 중의 다른 덱·장면 변경은 감시가 다시 읽는다', async () => {
	const { live, root, cacheDir, publish } = await fixture();
	const { built } = await candidate();
	const first = await live.decks();
	const current = await live.generations.current();
	const apply = vi.fn(async () => true);
	publish.mockClear();
	await expect(live.publishValidated({ ...built, sourcePins: [] }, apply)).rejects.toThrow('원본 파일 상태');
	await expect(live.publishValidated({ ...built, manifest: { ...built.manifest, id: '../other' } }, apply)).rejects.toThrow();
	const collision = join(cacheDir, 'generations', built.manifest.id);
	await symlink(built.dir, collision, 'dir');
	await expect(live.publishValidated(built, apply)).rejects.toThrow();
	expect(apply).not.toHaveBeenCalled();
	expect(await live.generations.current()).toEqual(current);
	expect(await live.decks()).toEqual(first);
	expect(publish).not.toHaveBeenCalled();
	await rename(collision, join(cacheDir, 'link'));
	expect(await live.publishValidated(built, async () => {
		await putDeck(root, id, deck('외부'));
		await writeFile(join(root, scene), (await readFile(join(root, scene), 'utf8')).replace('카드', '외부'));
		await delay(550);
		expect(publish).not.toHaveBeenCalled();
		return false;
	})).toBe(false);
	await expect.poll(async () => (await live.decks()).decks[0]?.title, wait).toBe('외부');
	await expect.poll(async () => (await live.generations.current()).generation?.manifest.id, wait).not.toBe(first.generation);
	expect((await live.generations.current()).generation?.manifest.id).not.toBe(built.manifest.id);
	expect(await readdir(join(cacheDir, 'generations'))).toEqual(expect.not.arrayContaining([built.manifest.id]));
	expect((await readdir(join(cacheDir, 'generations'))).some((path) => path.startsWith('.validated-'))).toBe(false);
});

it('중단과 결과를 모르는 예외는 복구 확인까지 닫고 같은 세대의 덱만 바뀌어도 한 번씩 알린다', async () => {
	const { live, root, publish } = await fixture();
	const before = await live.decks();
	const first = await live.greeting();
	const { built: current } = await candidate(false);
	expect(current.manifest.id).toBe(before.generation);
	expect(current.dir).not.toBe((await live.generations.current()).generation?.dir);
	publish.mockClear();
	await expect(live.publishValidated(current, async () => {
		await putDeck(root, id, deck('절반'));
		throw new Error('응답 분실');
	})).rejects.toThrow('응답 분실');
	await expect(live.decks()).rejects.toMatchObject({ status: 503 });
	expect(await live.publishValidated(current, async () => 'interrupted')).toBe(false);
	expect(await live.publishValidated(current, async () => false)).toBe(false);
	await delay(600);
	expect(await live.greeting()).toEqual(first);
	await expect(live.decks()).rejects.toMatchObject({ status: 503 });
	await expect(live.read(async () => true)).rejects.toMatchObject({ status: 503 });
	expect(publish).not.toHaveBeenCalled();
	expect(await live.publishValidated(current, async () => {
		await putDeck(root, id, deck('복구'));
		return true;
	})).toBe(true);
	const after = await live.decks();
	expect(after.generation).toBe(before.generation);
	expect(after.revision).not.toBe(before.revision);
	expect(after.decks[0].title).toBe('복구');
	await delay(650);
	expect(publish.mock.calls.flat()).toEqual(await live.greeting());
});

it('준비한 파일 손상과 덱 읽기 실패 뒤에도 복구할 수 있고, 작업 공간이 먼저 설치한 캐시를 지킨다', async () => {
	const { live, root, cacheDir, publish, open } = await fixture();
	const { built, source } = await candidate();
	await live.decks();
	const first = await live.greeting();
	publish.mockClear();
	await expect(live.publishValidated(built, async () => {
		await writeFile(join(root, scene), source);
		const generations = join(cacheDir, 'generations');
		const tmp = (await readdir(generations)).find((dir) => dir.startsWith('.validated-'));
		if (!tmp) throw new Error('준비한 세대가 없다');
		await writeFile(join(generations, tmp, 'player.html'), '손상');
		return true;
	})).rejects.toThrow('검사한 세대와 캐시의 파일이 다르다');
	open.mockRejectedValueOnce(new Error('덱을 열 수 없다'));
	await expect(live.publishValidated(built, async () => true)).rejects.toThrow('덱을 열 수 없다');
	expect(await live.greeting()).toEqual(first);
	expect(publish).not.toHaveBeenCalled();
	expect((await live.generations.file(built.manifest.id, 'player.html')).status).toBe(404);
	await expect(live.decks()).rejects.toMatchObject({ status: 503 });
	const shared = join(cacheDir, 'generations', built.manifest.id);
	let original: number | undefined;
	expect(await live.publishValidated(built, async () => {
		await cp(built.dir, shared, { recursive: true });
		original = (await stat(shared)).ino;
		return true;
	})).toBe(true);
	expect((await stat(shared)).ino).toBe(original);
	expect(publish.mock.calls.flat()).toEqual(await live.greeting());
});

it('시작 복구가 막히면 첫 빌드도 하지 않고 검증된 세대를 받은 뒤 연다', async () => {
	const { live, root, barrier, publish, open } = await fixture({ startBlocked: true });
	const { built, source } = await candidate();
	await expect(live.decks()).rejects.toMatchObject({ status: 503 });
	expect(await barrier.starts()).toBe(0);
	expect(open).not.toHaveBeenCalled();
	expect(publish).not.toHaveBeenCalled();
	expect(await live.publishValidated(built, async () => {
		await writeFile(join(root, scene), source);
		return true;
	})).toBe(true);
	expect((await live.decks()).generation).toBe(built.manifest.id);
	expect(publish.mock.calls.flat()).toEqual(await live.greeting());
});

it('진행 중인 실제 굽기를 취소하고 파일 교체가 끝나면 완성된 덱만 굽는다', async () => {
	const baked: string[] = [];
	let cancelled = false;
	const { live, root, dataDir, publish } = await fixture({
		compare: async ({ htmlPath, segmentIds }, signal) => {
			if (!htmlPath) throw new Error('구운 HTML이 없다');
			baked.push((await readFile(htmlPath, 'utf8')).match(/"title":"([^"]+)"/)?.[1] ?? '');
			if (baked.length === 1) {
				if (signal && !signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
				cancelled = signal?.aborted === true;
			}
			return {
				ok: true, version, failures: [],
				checks: segmentIds.flatMap((segmentId, stop) => {
					const check = { segmentId, stop, pixels: 0, channel: 0 };
					return [
						{ ...check, format: 'hub', phase: 'repaint' }, { ...check, format: 'inline', phase: 'repaint' },
						{ ...check, format: 'folder', phase: 'repaint' }, { ...check, format: 'inline', phase: 'compare' },
						{ ...check, format: 'folder', phase: 'compare' }
					];
				})
			};
		}
	});
	const current = (await live.generations.current()).generation;
	if (!current) throw new Error('첫 세대가 없다');
	await expect.poll(() => baked, wait).toEqual(['처음']);
	publish.mockClear();
	expect(await live.publishValidated(current, async () => {
		expect(cancelled).toBe(true);
		await putDeck(root, id, deck('굽지 않을 덱'));
		await delay(1450);
		expect(publish).not.toHaveBeenCalled();
		await putDeck(root, id, deck('최종'));
		return true;
	})).toBe(true);
	expect(publish.mock.calls.flat()).toEqual(await live.greeting());
	await expect.poll(async () => (await live.decks()).decks[0].bake.state, wait).toBe('ready');
	expect(baked).toEqual(['처음', '최종']);
	expect(await readFile(join(dataDir, 'bakes', id, 'latest/deck.html'), 'utf8')).toContain('"title":"최종"');
});

it('구독 직전 알림의 판을 인사보다 먼저 바로 보내고 인사에도 붙이며, 인사보다 먼저 보낸 실제 알림은 각각 새 판을 쓴다', async () => {
	const notifier = createNotifier();
	onTestFinished(notifier.close);
	const before = notifier.revision();
	notifier.publish({ event: 'library', data: 1 });
	const subscribed = notifier.revision();
	const greeting = Promise.withResolvers<Notice[]>();
	const stream = notifier.subscribe(greeting.promise).text();
	notifier.publish({ event: 'library', data: 2 });
	const library = notifier.revision();
	notifier.publish({ event: 'decks', data: 3 });
	const decks = notifier.revision();
	expect(new Set([before, subscribed, library, decks]).size).toBe(4);
	greeting.resolve([{ event: 'build', data: 0 }, { event: 'decks', data: 0 }]);
	await greeting.promise;
	notifier.close();
	expect(await stream).toBe([
		'id: greeting:' + subscribed, 'event: subscribed', 'data: {}', '',
		'id: ' + library, 'event: library', 'data: 2', '',
		'id: ' + decks, 'event: decks', 'data: 3', '',
		'id: greeting:' + subscribed, 'event: build', 'data: 0', '', ''
	].join('\n'));
});

it('접속과 첫 빌드가 겹쳐도 같은 세대를 인사로 다시 보내지 않는다', async () => {
	const { live, events, notifier } = await fixture();
	const stream = events();
	await live.decks();
	notifier.close();
	const builds = (await stream).filter(({ event }) => event === 'build');
	expect(builds).toEqual((await live.greeting()).filter(({ event }) => event === 'build'));
});

it.each(['원본을 여는 중', '덱을 읽는 중'])('%s 같은 크기로 덮어써도 후보 세대 대신 새 저장을 빌드한다', async (when) => {
	const { live, root, publish, open } = await fixture();
	const { built, source } = await candidate();
	const before = await live.decks();
	const path = join(root, scene);
	const external = source.replace('새 카드', '밖 카드');
	expect(Buffer.byteLength(external)).toBe(Buffer.byteLength(source));
	expect(external).not.toBe(source);
	publish.mockClear();
	if (when === '원본을 여는 중') {
		const read = sources.readSource;
		const replacing = vi.spyOn(sources, 'readSource').mockImplementation(async (file, follow) => {
			if (file !== path) return read(file, follow);
			await rename(path, join(root, '.saved'));
			try {
				return await read(file, follow);
			} finally {
				await writeFile(path, external);
			}
		});
		onTestFinished(() => replacing.mockRestore());
	} else {
		open.mockImplementationOnce(async (input) => {
			const deck = await bakePorts.openDeck(input);
			await writeFile(path, external);
			return deck;
		});
	}
	expect(await live.publishValidated(built, async () => {
		await writeFile(path, source);
		return true;
	})).toBe('external');
	const after = await live.decks();
	expect(after.generation).not.toBe(before.generation);
	expect(after.generation).not.toBe(built.manifest.id);
	expect(await readFile(path, 'utf8')).toBe(external);
	expect(publish.mock.calls.flat().filter(({ event }) => event === 'build')).toEqual([
		{ event: 'build', data: { ok: true, generation: after.generation, themeErrors: [] } }
	]);
});

it('라이브 구성의 파일을 굽는 동안 반영 뒤의 덱 목록이 먼저 답한다', async () => {
	const { live, root } = await fixture();
	const { built } = await candidate(false);
	const before = await live.decks();
	const download = createDeckExport({
		hubRoot: HUB, deckIdIssue: () => null, print: vi.fn(), workspace: vi.fn(),
		live: use => live.read(snapshot => use(snapshot, root))
	});
	const baking = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const child = vi.spyOn(processes, 'runJsonChild').mockImplementationOnce(async () => {
		baking.resolve();
		await finish.promise;
		return { ok: true, value: 'export-changed' };
	});
	const file = download(new Request('http://hub/decks/saved/export', {
		method: 'POST', headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ format: 'html', notes: false, selection: { run: 'short', generation: before.generation, tag: before.decks[0].tag } })
	}), id);
	await baking.promise;
	const applying = live.publishValidated(built, async () => false);
	const list = live.decks();
	try {
		await expect(Promise.race([list.then(value => value.decks[0].id), delay(5000, '목록 대기')])).resolves.toBe(id);
	} finally {
		finish.resolve();
		child.mockRestore();
		await list;
		expect(await applying).toBe(false);
		expect((await file).status).toBe(409);
	}
});
