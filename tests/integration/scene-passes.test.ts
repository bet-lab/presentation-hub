/** 통과한 그림의 기록 파일과, 기록이 있을 때 그리는 그림. 브라우저는 대역이다. */
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { InvalidValue, Screen } from '../../src/slices/scene-check/check.values.ts';
import type { ManifestJson } from '../../src/slices/scene-check/check.wire.ts';
import { createPassRecord } from '../../src/slices/scene-check/passed.server.ts';
import { loadPngCodec } from '../../src/slices/scene-check/png.server.ts';
import type { ExpandDeck } from '../../src/slices/scene-check/ports.ts';
import { checkScenes, type PassedPorts } from '../../src/slices/scene-check/run.server.ts';

const folder = async () => {
	const dir = await mkdtemp(join(tmpdir(), 'ph-passed-'));
	onTestFinished(async () => {
		vi.restoreAllMocks();
		await chmod(dir, 0o700);
		await rm(dir, { recursive: true, force: true });
	});
	return dir;
};
const key = (n: number) => n.toString(16).padStart(64, '0');
const FILE = 'scene-passes.txt';

function manifestOf(change: Partial<{ player: string; card: string; ink: string; title: string; media: string }> = {}): ManifestJson {
	const { player = 'p', card = 'c', ink = 'i', title = '처음', media } = change;
	const fields = media
		? Object.fromEntries([['image', { kind: 'media', label: '그림', description: null, pixels: false }]])
		: Object.fromEntries([['title', { kind: 'text', label: '제목', description: null }]]);
	const scene = (id: string) => ({
		js: id + '.js', css: [], preview: Object.fromEntries([media ? ['image', media] : ['title', title]]),
		meta: { id, version: 1, name: id, kind: 'slide', fields, anchors: [], beats: null, beatDur: 600, continuable: false, variantOf: null }
	});
	return {
		id: 'g', player: { html: 'player.html', js: 'player.js', css: [] }, scenes: { card: scene('card'), note: scene('note') },
		themes: { default: { css: 'd.css', fonts: [] }, ink: { css: 'i.css', fonts: [] } },
		drawing: { bake: 'b', player, themes: [['default', 'd'], ['ink', ink]], scenes: [['card', card], ['note', 'n']] }
	};
}

it('기록은 최근 것부터 정한 수만 남기고, 두 허브가 함께 써도 온전한 파일 하나만 남는다', async () => {
	const dir = join(await folder(), 'cache');
	const record = createPassRecord(dir, 3);
	await record.add([]);
	await expect(readdir(dir)).rejects.toMatchObject({ code: 'ENOENT' });
	await record.add([key(1), key(2)]);
	await record.add([key(3)]);
	await record.add([key(1), key(4)]);
	expect([...await record.read()]).toEqual([key(1), key(4), key(3)]);

	const [a, b] = [createPassRecord(dir), createPassRecord(dir)];
	await Promise.all(Array.from({ length: 20 }, (_, n) => (n % 2 ? a : b).add([key(100 + n)])));
	const text = await readFile(join(dir, FILE), 'utf8');
	expect(text).toMatch(/^(?:[0-9a-f]{64}\n)+$/);
	expect(await readdir(dir)).toEqual([FILE]);
});

it('기록이 없거나 잘렸거나 다른 내용이거나 쓸 수 없어도 던지지 않고 아는 열쇠만 쓴다', async () => {
	vi.spyOn(console, 'warn').mockImplementation(() => undefined);
	const dir = await folder();
	const record = createPassRecord(dir);
	const file = join(dir, FILE);
	expect((await record.read()).size).toBe(0);
	await writeFile(file, [key(1), 'x'.repeat(64), '', '{"v":1}', key(2) + '0', key(3).slice(1)].join('\n'));
	expect([...await record.read()]).toEqual([key(1)]);
	await writeFile(file, Buffer.alloc(3 * 1024 * 1024, key(5) + '\n'));
	expect((await record.read()).size).toBe(0);
	await record.add([key(6)]);
	expect([...await record.read()]).toEqual([key(6)]);

	// 링크는 읽지 않고, 쓸 때는 링크가 가리키는 파일을 건드리지 않는다
	const outside = join(dir, 'outside');
	await writeFile(outside, key(7) + '\n');
	await rm(file);
	await symlink(outside, file);
	expect((await record.read()).size).toBe(0);
	await record.add([key(8)]);
	expect(await readFile(outside, 'utf8')).toBe(key(7) + '\n');
	expect([...await record.read()]).toEqual([key(8)]);

	await chmod(dir, 0o500);
	await record.add([key(9)]);
	expect([...await record.read()]).toEqual([key(8)]);
	await chmod(dir, 0o700);
	await rm(file);
	await mkdir(join(file, 'inside'), { recursive: true });
	await record.add([key(9)]);
	expect((await record.read()).size).toBe(0);
	expect((await readdir(dir)).sort()).toEqual(['outside', FILE]);
	// 캐시 폴더를 만들 수 없는 자리
	await createPassRecord(join(outside, 'cache')).add([key(9)]);
});

/** 브라우저 대신 덱을 받아 적는다. overflow가 고른 덱에서만 넘친 글이 있다고 답한다. */
async function checker() {
	const dir = await folder();
	const codec = await loadPngCodec();
	const screen = Screen.parse(1, 1, Uint8Array.from([1, 2, 3, 255]));
	if (screen instanceof InvalidValue) throw new Error(screen.what);
	const png = codec.encode(screen);
	const drawn: string[] = [];
	const state = { browser: 'chromium/1', overflow: (label: string): boolean => label === '', media: true, during: () => {} };
	const documents: string[] = [];
	const expandDeck: ExpandDeck = () => ({
		canvas: { w: 1280, h: 720 }, theme: 'default', segments: [],
		stops: [0, 0.5, 1].map((progress) => ({ segment: 0, progress, at: progress, dur: 0, ease: '', autoAfter: null, pageFrame: null }))
	});
	const run = async (manifest: ManifestJson, before: PassedPorts['before'] | null = async () => null) => {
		drawn.length = 0;
		documents.length = 0;
		const result = await checkScenes({ generationDir: dir, manifest, scenes: ['card', 'note'], saveReport: false }, {
			expandDeck,
			hasMedia: async () => state.media,
			serveMedia: async () => ({ status: 404, headers: {}, body: null }),
			captureDocument: async (made) => {
				const [segment] = Array.isArray(made.segments) ? made.segments : [];
				const canvas = made.canvas;
				const name = [segment, canvas].map((part) => JSON.stringify(part)).join();
				const label = [/"scene":"(\w+)"/.exec(name)?.[1], made.theme, /"h":(\d+)/.exec(name)?.[1]].join(' ');
				drawn.push(label);
				return label;
			},
			captureScreens: async ({ url, steps }) => {
				const label = await (await fetch(url)).text();
				state.during();
				return { ok: true, shots: steps.map(() => ({ png, findings: state.overflow(label) ? ['글이 넘친다'] : [], misnamed: [] })) };
			},
			...(before && { passed: { record: createPassRecord(dir), browser: async () => state.browser, before } })
		});
		return { ...result, drawn: drawn.toSorted() };
	};
	return { dir, run, state };
}

const all = ['card', 'note'].flatMap((scene) => ['default', 'ink'].flatMap((theme) => [`${scene} ${theme} 720`, `${scene} ${theme} 800`]));

it('통과한 그림은 다시 그리지 않는다. 바뀐 장면·테마·미리보기에 걸리는 그림만 그리고 되돌리면 그리지 않는다', async () => {
	const { run } = await checker();
	expect(await run(manifestOf())).toEqual({ ok: true, failures: [], skipped: [], drawn: all });
	expect((await run(manifestOf())).drawn).toEqual([]);
	const of = (part: string) => all.filter((name) => name.includes(part));
	expect((await run(manifestOf({ card: 'c2' }))).drawn).toEqual(of('card'));
	expect((await run(manifestOf({ ink: 'i2' }))).drawn).toEqual(of('ink'));
	expect((await run(manifestOf({ title: '다음' }))).drawn).toEqual(all);
	expect((await run(manifestOf({ player: 'p2' }))).drawn).toEqual(all);
	expect((await run(manifestOf())).drawn).toEqual([]);
	// 사람이 전부 다시 보려고 부르는 명령에는 창구가 없다
	expect((await run(manifestOf(), null)).drawn).toEqual(all);
});

it('찾은 것이 있는 그림은 기록하지 않아 검사할 때마다 다시 그리고 다시 실패한다', async () => {
	const { run, state } = await checker();
	state.overflow = (label) => label === 'card ink 800';
	for (const drawn of [all, ['card ink 800'], ['card ink 800']]) {
		const result = await run(manifestOf());
		expect(result.drawn).toEqual(drawn);
		expect([...new Set(result.failures.map(({ scene, rule, canvas }) => [scene, rule, canvas].join()))])
			.toEqual(['card,canvas-overflow,1280x800']);
	}
	state.overflow = () => false;
	expect(await run(manifestOf())).toMatchObject({ ok: true, drawn: ['card ink 800'] });
	expect((await run(manifestOf())).drawn).toEqual([]);
});

it('미리보기의 매체가 사라지면 그 그림이 통과한 적이 있어도 알린다', async () => {
	const { run, state } = await checker();
	const manifest = manifestOf({ media: 'media:' + 'a'.repeat(64) });
	expect(await run(manifest)).toMatchObject({ ok: true, drawn: all });
	state.media = false;
	const lost = await run(manifest);
	expect(lost.drawn).toEqual([]);
	expect(lost.failures.map(({ scene, rule }) => [scene, rule])).toEqual([['card', 'preview-media-missing'], ['note', 'preview-media-missing']]);
});

it('브라우저의 판이 바뀌면 다시 그리되 받을 쪽이 이미 가진 그림은 뺀다. 뺀 그림은 기록하지 않는다', async () => {
	const { run, state } = await checker();
	await run(manifestOf());
	state.browser = 'chromium/2';
	const next = manifestOf({ card: 'c2' });
	expect((await run(next, async () => manifestOf())).drawn).toEqual(all.filter((name) => name.includes('card')));
	// 받을 쪽을 읽지 못하면 그린 적 없는 것을 모두 그린다
	expect((await run(next, async () => { throw new Error('읽지 못함'); })).drawn).toEqual(all.filter((name) => name.includes('note')));
	state.browser = 'chromium/3';
	const unsigned = { ...manifestOf(), drawing: undefined };
	for (const before of [unsigned, manifestOf({ title: '다른 미리보기' }), manifestOf({ player: 'x' }), { ...manifestOf(), scenes: {} }]) {
		state.browser += '0';
		expect((await run(manifestOf(), async () => before)).drawn).toEqual(all);
	}
});

it('서명이 없는 세대는 늘 그리고, 그리는 사이 브라우저가 바뀌면 남기지 않는다', async () => {
	const { dir, run, state } = await checker();
	const unsigned = { ...manifestOf(), drawing: undefined };
	expect((await run(unsigned)).drawn).toEqual(all);
	expect((await run(unsigned, async () => unsigned)).drawn).toEqual(all);
	state.during = () => { state.browser = 'chromium/2'; };
	expect((await run(manifestOf())).drawn).toEqual(all);
	expect(await readdir(dir)).toEqual([]);
});
