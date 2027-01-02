/** 공개 참고를 별도 Git에 넣고 실제 서버의 원문·추출 결과·커밋과 복구를 대조한다. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, cp, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { checkLibraryMedia } from '../../src/apps/library.server.ts';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { createExperimentOwner, prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import { extractPdf } from '../../src/slices/references/pdf.server.ts';
import { checkReference, formatReference, parseReference } from '../../src/slices/requests/index.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { themeCss } from '../helpers/theme.ts';
import { cli, collected, meta, post, put } from './theme-fixture.ts';

const run = promisify(execFile);
const site = 'site-cellular-patterns';
const effect = 'effect-life';
const deck = 'deck-cellular-automata';
const itemPath = (id: string) => 'library/items/' + id + '.json';
const objectPath = (ref: string) => 'media/objects/' + ref.slice(6, 8) + '/' + ref.slice(6);
const tag = (bytes: string | Uint8Array) => '"' + createHash('sha256').update(bytes).digest('hex') + '"';
const crop = { kind: 'crop', capture: 0, x: 132, y: 240, width: 297, height: 222 };
const font = { kind: 'font', index: 0 };
const rights = { note: '저작자 표시', license: '공개 수업 자료' };

async function frame(path: string, at: number) {
	const { stdout } = await run('ffmpeg', [
		'-v', 'error', '-ss', String(at), '-i', path, '-frames:v', '1', '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'
	], { encoding: 'buffer' });
	return stdout;
}

async function fixture() {
	const { dir, cleanup } = await tempDir('ph-assets-');
	const close: (() => Promise<void>)[] = [];
	onTestFinished(async () => {
		try {
			await cleanAll([...close.reverse(), cleanup]);
		} finally {
			vi.unstubAllEnvs();
		}
	});
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
	const root = join(dir, 'live');
	const example = join(HUB, 'examples/content');
	await mkdir(join(root, 'library/items'), { recursive: true });
	for (const file of ['package.json', 'pnpm-lock.yaml', ...[site, effect, deck].map(itemPath)]) {
		await copyFile(join(example, file), join(root, file));
	}
	const original = JSON.parse(await readFile(join(root, itemPath(site)), 'utf8'));
	await put(root, itemPath(site), { ...original, rights, url: 'https://example.org/grid' });
	await cp(join(example, 'media'), join(root, 'media'), { recursive: true });
	await writeFile(join(root, '.gitignore'), 'node_modules/\n.hub/\n.agents/skills/\n.claude/skills/\n');
	const git = gitIn(root);
	await git('init', '-qb', 'main');
	await git('add', '-A');
	await git('commit', '-qm', '공개 참고');
	const head = async () => (await git('rev-parse', 'HEAD')).trim();
	const initial = await head();
	const start = async (nodeArgs?: string[], content = root) => {
		const hub = await startHub({ content, nodeArgs, env: { pnpm_config_offline: 'true', HUB_AUTOSAVE_MS: '120000' } });
		close.push(hub.close);
		return hub;
	};
	return { root, git, head, start, initial };
}

async function get(hub: Hub, source: string, base = '/api') {
	const response = await fetch(hub.url + base + '/library/items/' + source);
	const text = await response.text();
	expect(response.status, text + hub.output()).toBe(200);
	expect(response.headers.get('etag')).toBe(tag(text));
	return { source, etag: tag(text), title: '격자', text, item: JSON.parse(text) };
}

function create(hub: Hub, id: string, body: object | string, base = '/api', extra: Record<string, string> = {}) {
	return fetch(hub.url + base + '/assets/' + id, {
		method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body),
		headers: { origin: hub.url, 'content-type': 'application/json', 'if-none-match': '*', ...extra }
	});
}

function select({ source, etag, title }: Awaited<ReturnType<typeof get>>, selection: object) {
	return { source, etag, title, selection };
}

describe('참고에서 애셋 뽑기', { timeout: 120_000 }, () => {
	it('추출한 애셋에 요청하고 명령으로 답해도 원본·매체·추출 결과와 기존 요청을 보존한다', async () => {
		const { root, git, head, start, initial } = await fixture();
		const hub = await start();
		const source = await get(hub, site);
		const id = 'asset-request';
		const submit = (item: string) => fetch(hub.url + '/api/requests', {
			method: 'POST', headers: { origin: hub.url, 'content-type': 'application/json' },
			body: JSON.stringify({ deck: null, target: { item }, text: '색을 확인해 주세요.' })
		});
		expect((await submit(id)).status).toBe(422);
		expect(await head()).toBe(initial);
		const first = await submit(site);
		expect(first.status, hub.output()).toBe(201);
		const originalPin = await first.json();
		const extract = () => create(hub, id, select(source, crop));
		expect((await extract()).status, hub.output()).toBe(201);
		const extracted = await head();
		const asset = await get(hub, id);
		const response = await submit(id);
		expect(response.status, hub.output()).toBe(201);
		const pin = await response.json();
		const reply = '색을 확인했습니다.';
		await cli(hub, root, 0, 'request', 'reply', '--library', pin.id, '--revision', response.headers.get('etag')!.slice(1, -1), '--reply', reply);
		const answered = await head();
		expect((await extract()).status).toBe(412);
		expect(await head()).toBe(answered);
		const file = 'library/requests/' + pin.id + '.json';
		expect((await git('diff', '--name-only', extracted, answered)).trim()).toBe(file);
		const raw = await git('show', 'HEAD:' + file);
		expect(JSON.parse(raw)).toEqual({ ...pin, status: 'done', reply });
		const { requests } = await (await fetch(hub.url + '/api/requests')).json();
		expect(requests).toHaveLength(2);
		expect(requests).toContainEqual(expect.objectContaining({ request: originalPin, issues: [] }));
		expect(requests).toContainEqual(expect.objectContaining({ file, raw, etag: tag(raw), issues: [] }));
		expect(await get(hub, site)).toEqual(source);
		expect(await get(hub, id)).toEqual(asset);
		expect(await git('status', '--porcelain')).toBe('');
	});

	it('캡처 화소·녹화 시간·PDF 쪽·색 순서·서체를 보존하고 매체와 항목을 한 번씩만 커밋한다', async () => {
		const { root, git, head, start, initial } = await fixture();
		const hub = await start();
		const original = await get(hub, site);
		const video = await get(hub, effect);
		const pages = await get(hub, deck);
		async function save(id: string, source: typeof original, selection: object) {
			const before = await head();
			const response = await create(hub, id, select(source, selection));
			const text = await response.text();
			expect(response.status, text + hub.output()).toBe(201);
			expect(response.headers.get('cache-control')).toBe('no-store');
			expect(response.headers.get('etag')).toBe(tag(text));
			expect((await get(hub, id)).text).toBe(text);
			expect(await git('show', 'HEAD:' + itemPath(id))).toBe(text);
			expect((await git('rev-parse', 'HEAD^')).trim()).toBe(before);
			const files = (await git('diff', '--name-only', before, 'HEAD')).trim().split('\n');
			const item = JSON.parse(text);
			expect(item).toMatchObject({ id, kind: 'asset', from: source.source, rights: source.item.rights });
			expect(item.url).toBe(source.item.url);
			expect(item.notes).toBeUndefined();
			if (selection === crop || source === video) {
				const hash = item.detail.value.slice(6);
				expect(item.media).toEqual([item.detail.value]);
				expect(files).toContain(itemPath(id));
				expect(files).toContain(`media/meta/${hash.slice(0, 2)}/${hash}.json`);
				expect(files.some((path) => path.startsWith('media/derived/' + hash + '/'))).toBe(true);
				expect(files.some((path) => path.startsWith('media/objects/'))).toBe(false);
			} else expect(files).toEqual([itemPath(id)]);
			return item;
		}

		const image = await save('asset-grid', original, crop);
		const device = (ref: string) => join(root, '.git/hub', objectPath(ref));
		const actual = await sharp(device(image.detail.value)).raw().toBuffer({ resolveWithObject: true });
		const expected = await sharp(join(root, objectPath(original.item.detail.captures[0])))
			.extract({ left: crop.x, top: crop.y, width: crop.width, height: crop.height }).raw().toBuffer();
		expect(actual.info).toMatchObject({ width: crop.width, height: crop.height });
		expect(actual.data.equals(expected)).toBe(true);
		const clip = await save('asset-motion', video, { kind: 'clip', from: 0.5, to: 1.5 });
		const probe = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
			'-show_entries', 'stream=duration,nb_frames', '-of', 'json', device(clip.detail.value)]);
		expect(JSON.parse(probe.stdout).streams).toEqual([{ duration: '1.000000', nb_frames: '24' }]);

		const first = await frame(device(clip.detail.value), 0);
		const recording = join(root, objectPath(video.item.detail.recording));
		const distance = (pixels: Buffer) => first.reduce((sum, pixel, i) => sum + Math.abs(pixel - pixels[i]), 0);
		expect(distance(await frame(recording, 0.5))).toBeLessThan(distance(await frame(recording, 0)));

		const page = await save('asset-page', pages, { kind: 'page', page: 2 });
		const pdf = await extractPdf(await readFile(join(HUB, 'scripts/examples/library/cellular-automata.pdf')));
		const second = pages.item.detail.pages[1].image;
		expect(page.detail).toEqual({ kind: 'image', value: second });
		expect(page.media).toEqual([second]);
		expect((await sharp(device(second)).raw().toBuffer()).equals(await sharp(pdf.pngs[1]).raw().toBuffer())).toBe(true);
		const colors = await save('asset-colors', original, { kind: 'palette', indices: [2, 0] });
		expect(colors).toMatchObject({ media: [], detail: { kind: 'palette', value: ['#0072b2', '#ffffff'] } });
		expect(await save('asset-face', original, font)).toMatchObject({ media: [], detail: { kind: 'font', value: 'Pretendard' } });
		for (const source of [original, video, pages]) expect((await get(hub, source.source)).text).toBe(source.text);
		expect(await git('diff', '--name-only', initial, 'HEAD', '--', 'media/objects')).toBe('');
		expect((await git('rev-list', '--count', initial + '..HEAD')).trim()).toBe('5');
		expect(await git('status', '--porcelain')).toBe('');
		expect((await checkLibraryMedia({ hubRoot: HUB, contentRoot: root }, { readCheckout })).issues).toEqual([]);
		const before = await head();
		const copy = await create(hub, 'asset-repeat', select(original, crop));
		expect(copy.status).toBe(201);
		expect((await copy.json()).detail).toEqual(image.detail);
		expect((await git('diff', '--name-only', before, 'HEAD')).trim()).toBe(itemPath('asset-repeat'));
		expect((await save('asset-ink', pages, { kind: 'palette', indices: [0] })).detail.value).toEqual(['#ffffff']);
		expect((await save('asset-type', pages, font)).detail.value).toBe('Pretendard-Regular');
	});

	it('잘못된 범위와 경로·출처·이용 조건 위조를 막고 원본 판·동일 id·재시도를 대조한다', async () => {
		const { git, root, initial, head, start } = await fixture();
		const hub = await start();
		const original = await get(hub, site);
		const video = await get(hub, effect);
		const pages = await get(hub, deck);
		const id = 'asset-trial';
		const body = select(original, font);
		for (const change of [{ from: deck }, { source: '../site-grid' }, { path: itemPath(site) }, { rights: { note: '공개' } },
			{ url: 'https://example.org/' }, { source: 'asset-other' }, { media: [] }, { title: '' }]) {
			expect((await create(hub, id, { ...body, ...change })).status).toBe(400);
		}
		expect((await create(hub, id, JSON.stringify(body).replace('"index":0', '"index":1,"index":0'))).status).toBe(400);
		expect((await create(hub, id, '{')).status).toBe(400);
		expect((await create(hub, id, { ...body, title: 'x'.repeat(64 * 1024) })).status).toBe(413);
		expect((await create(hub, id, body, '/api', { 'content-type': 'application/json; charset=latin1' })).status).toBe(415);
		expect((await create(hub, id, { ...body, source: 'site-missing' })).status).toBe(412);
		expect((await create(hub, 'asset-a%2Fb', body)).status).toBe(404);
		expect((await create(hub, site, body)).status).toBe(404);
		expect((await create(hub, id, body, '/api', { origin: 'https://elsewhere.example' })).status).toBe(403);
		expect((await create(hub, id, body, '/api', { 'if-none-match': original.etag })).status).toBe(412);
		expect((await fetch(hub.url + '/api/assets/' + id, {
			method: 'POST', headers: { origin: hub.url, 'content-type': 'application/json' }, body: JSON.stringify(body)
		})).status).toBe(428);
		for (const invalid of [
			...[{ ...crop, x: -1 }, { ...crop, y: 719 }, { ...crop, width: 0 }, { ...crop, capture: 1 },
				{ ...crop, ref: video.item.detail.recording }, { ...font, index: 1 }, { ...font, value: '다른 서체' },
				{ kind: 'palette', indices: [0, 0] }, { kind: 'palette', indices: [] }, { kind: 'page', page: 1 }
			].map((pick) => select(original, pick)),
			...[0, 1.5, 5].map((page) => select(pages, { kind: 'page', page })),
			...[[0, 3.1], [1, 1], [-1, 0], [1.5, 1]].map(([from, to]) => select(video, { kind: 'clip', from, to }))
		]) {
			const response = await create(hub, id, invalid);
			expect(response.status, JSON.stringify(invalid)).toBe(422);
			expect(await response.text()).not.toContain(root);
		}
		expect(await head()).toBe(initial);
		expect((await fetch(hub.url + '/api/library/items/' + site, {
			method: 'PUT', headers: { origin: hub.url, 'content-type': 'application/json', 'if-match': original.etag },
			body: JSON.stringify({ favorite: true })
		})).status).toBe(204);
		expect((await create(hub, id, body)).status).toBe(412);
		const latest = await get(hub, site);
		const retry = () => create(hub, id, select(latest, font));
		expect((await Promise.all([retry(), retry()])).map((r) => r.status).sort()).toEqual([201, 412]);
		expect((await retry()).status).toBe(412);
		expect((await create(hub, id, select(latest, crop))).status).toBe(412);
		expect((await get(hub, id)).item.detail).toEqual({ kind: 'font', value: 'Pretendard' });
		expect((await git('rev-list', '--count', initial + '..HEAD')).trim()).toBe('2');
		await writeFile(join(root, itemPath(site)), original.text);
		expect((await get(hub, site)).text).toBe(latest.text);
		expect((await create(hub, 'asset-later', select(latest, font))).status).toBe(409);
	});

	it('기기의 원본이 손상되면 예제의 같은 이름으로 대체하지 않고 매체와 항목을 함께 거절한다', async () => {
		const { root, git, initial, head, start } = await fixture();
		const hub = await start();
		const source = await get(hub, site);
		const path = objectPath(source.item.detail.captures[0]);
		const bytes = await readFile(join(root, path));
		bytes[bytes.length - 1] ^= 1;
		const hash = source.item.detail.captures[0].slice(6);
		await mkdir(join(root, '.git/hub/media/objects', hash.slice(0, 2)), { recursive: true });
		await writeFile(join(root, '.git/hub', path), bytes);
		const response = await create(hub, 'asset-damaged', select(source, crop));
		expect(response.status).toBe(422);
		expect(await response.text()).not.toContain(root);
		expect(await head()).toBe(initial);
		expect(await git('status', '--porcelain')).toBe('');
	});

	it('후보 검사에서 거절되면 준비한 매체 메타와 애셋을 따로 남기지 않는다', async () => {
		const { root, git, start, head } = await fixture();
		await put(root, 'themes/ink/theme.css', themeCss('ink'));
		await put(root, 'themes/ink/theme.json', {
			v: 1, id: 'ink', name: '먹', status: 'candidate', sources: [{ item: 'site-missing', took: '격자' }],
			reinterpret: meta.reinterpret
		});
		await git('add', 'themes');
		await git('commit', '-qm', '출처가 없는 테마');
		const before = await head();
		const hub = await start();
		const response = await create(hub, 'asset-unused', select(await get(hub, site), crop));
		expect(response.status, hub.output()).toBe(422);
		expect(await head()).toBe(before);
		expect(existsSync(join(root, itemPath('asset-unused')))).toBe(false);
		expect(await git('status', '--porcelain')).toBe('');
	});

	it('테마 출처와 덱의 매체 참조를 구분하고 원본과 애셋을 같은 목록에서 다시 찾는다', async () => {
		const { root, git, start } = await fixture();
		const first = await start();
		const original = await get(first, site);
		const id = 'asset-paper';
		expect((await create(first, id, select(original, crop))).status).toBe(201);
		const asset = await get(first, id);
		await first.close();
		await put(root, 'library/sets/paper.json', {
			v: 1, id: 'paper', name: '격자', about: [], members: [{ item: id }], created: collected
		});
		await put(root, 'themes/ink/theme.css', themeCss('ink'));
		await put(root, 'themes/ink/theme.json', {
			v: 1, id: 'ink', name: '먹', status: 'candidate', set: 'paper', reinterpret: meta.reinterpret,
			sources: [{ item: id, took: '간격' }, { item: site, took: '색' }]
		});
		await git('add', 'themes', 'library/sets');
		await git('commit', '-qm', '테마 출처');
		const hub = await start();
		const image = asset.item.detail.value;
		const slides = ['first', 'second'].map((id) => ({
			id, scene: 'full-image', sceneVersion: 3, seed: 1, props: { image, caption: '격자', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 }, beats: []
		}));
		const book = { v: 1, title: '격자', canvas: { w: 1280, h: 720 } };
		const note = { id: 'intro', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '관찰' }, beats: [], notes: image };
		for (const entry of [{ id: 'book', theme: 'ink', segments: [note] }, { id: 'slides', theme: 'default', segments: slides }]) {
			const response = await fetch(hub.url + '/api/decks/' + entry.id, {
				method: 'POST', headers: { origin: hub.url, 'content-type': 'application/json', 'if-none-match': '*' },
				body: JSON.stringify({ deck: { ...book, ...entry } })
			});
			expect(response.status, await response.text() + hub.output()).toBe(201);
		}
		const catalog = await (await fetch(hub.url + '/api/library')).json();
		expect(catalog.themeIssues).toEqual([]);
		expect(catalog.usage).toContainEqual({ item: id, themes: [{ id: 'ink', direct: true, via: [] }], decks: ['book'] });
		expect(catalog.usage).toContainEqual({ item: site, themes: [{ id: 'ink', direct: true, via: [id] }], decks: ['book'] });
		expect(catalog.deckMedia).toEqual([{ deck: 'slides', hashes: [image.slice('media:'.length)] }]);
		const targets = { items: catalog.targets, themes: ['ink'], sets: ['paper'] };
		for (const text of ['item:' + id, 'item:' + site]) {
			const target = parseReference(text);
			expect(checkReference(target, targets)).toBeNull();
			expect(formatReference(target)).toBe(text);
		}
		expect((await get(hub, id)).text).toBe(asset.text);
		expect((await get(hub, site)).text).toBe(original.text);
	});

	it('실험의 원본을 고정하고 라이브·읽기 전용·인계한 사본과 분리한다', async () => {
		const { root, head, initial, start } = await fixture();
		const tree = await inWriteQueue(async () => {
			const live = await prepareWriter({ contentRoot: root, hubRoot: HUB }, { readCheckout });
			if ('message' in live) throw new Error(live.message);
			const owner = createExperimentOwner(HUB, { readCheckout, prepare: async () => true, resolving: async () => false });
			const result = await owner.take(live, 'paper', 'hub');
			if ('message' in result) throw new Error(result.message);
			return result;
		});
		const hub = await start();
		const base = '/api/w/paper';
		const live = await get(hub, site);
		expect((await fetch(hub.url + base + '/library/items/' + site, {
			method: 'PUT', headers: { origin: hub.url, 'content-type': 'application/json', 'if-match': live.etag },
			body: JSON.stringify({ favorite: true })
		})).status).toBe(204);
		const changed = await get(hub, site, base);
		const id = 'asset-paper';
		expect((await create(hub, id, select(live, crop), base)).status).toBe(412);
		expect((await create(hub, id, select(changed, crop))).status).toBe(412);
		const journal = join(tree.gitDir, 'hub-catchup.json');
		await writeFile(journal, '중단', { flag: 'wx' });
		expect((await create(hub, id, select(changed, crop), base)).status).toBe(409);
		await unlink(journal);
		const result = await create(hub, id, select(changed, crop), base);
		expect(result.status, await result.text() + hub.output()).toBe(201);
		const asset = await get(hub, id, base);
		expect(await gitIn(tree.root)('show', 'HEAD:' + itemPath(id))).toBe(asset.text);
		expect((await fetch(hub.url + '/api/library/items/' + id)).status).toBe(404);
		expect((await post(hub, 'experiment', { action: 'try', name: 'paper' })).status).toBe(200);
		expect((await create(hub, 'asset-next', select(changed, font), base)).status).toBe(403);
		expect(await head()).toBe(initial);
		expect((await get(hub, site)).text).toBe(live.text);
		const example = await start(undefined, join(HUB, 'examples/content'));
		expect((await create(example, id, select(await get(example, site), font))).status).toBe(403);
	});

	it('애셋 파일 교체 직후 프로세스가 멈춰도 같은 커밋의 매체와 인덱스를 복구한다', async () => {
		const { root, git, head, initial, start } = await fixture();
		const id = 'asset-resume';
		const script = `
			import fs from 'node:fs';
			import { syncBuiltinESMExports } from 'node:module';
			const link = fs.linkSync;
			fs.linkSync = function (from, to) {
				link(from, to);
				if (to.endsWith('/${itemPath(id)}')) process.exit(79);
			};
			syncBuiltinESMExports();
		`;
		const hub = await start(['--import', 'data:text/javascript,' + encodeURIComponent(script)]);
		const body = select(await get(hub, site), crop);
		await expect(create(hub, id, body)).rejects.toThrow();
		const journal = join(root, '.git/hub-write.json');
		const record = JSON.parse(await readFile(journal, 'utf8'));
		expect(record).toMatchObject({ from: initial, to: await head() });
		expect(record.paths).toContain(itemPath(id));
		const metadata = record.paths.find((path: string) => path.startsWith('media/meta/'));
		expect(existsSync(join(root, metadata))).toBe(false);
		const restarted = await start();
		expect((await get(restarted, id)).text).toBe(await git('show', 'HEAD:' + itemPath(id)));
		expect(await readFile(join(root, metadata), 'utf8')).toBe(await git('show', ':' + metadata));
		expect((await create(restarted, id, body)).status).toBe(412);
		expect(await head()).toBe(record.to);
		expect(existsSync(journal)).toBe(false);
		expect(await git('status', '--porcelain')).toBe('');
	});
});
