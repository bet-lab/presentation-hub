import { createHash } from 'node:crypto';
import { cp, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, comparisonResponse, thumbnailSource } from '../../src/slices/stage-build/index.server.ts';
import { specimenPictures } from '../../src/slices/themes/index.server.ts';
import { FIXTURE_CONTENT, HUB, quietLog, tempDir } from '../helpers/build.ts';
import { install } from '../helpers/content.ts';
import { startHub } from '../helpers/hub.ts';
import { emptyContent, specimenPorts } from '../helpers/specimen.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';

it('빈 내용 폴더에서 기본 테마로만 견본을 열어도 덱 목록·자동 굽기·파일에 추가되지 않는다', async ({ onTestFinished }) => {
	const tmp = await tempDir('ph-specimen-empty-');
	onTestFinished(tmp.cleanup);
	await emptyContent(tmp.dir);
	const hub = await startHub({ content: tmp.dir });
	onTestFinished(hub.close);
	const get = (path: string) => fetch(hub.url + path);
	const before = await (await get('/decks.json')).json();
	expect(before).toMatchObject({ decks: [], unreadable: [] });
	const meta = await (await get('/themes/specimen/stops')).json();
	expect(meta).toMatchObject({ title: '테마 견본 덱', generation: before.generation, stops: 14, slideStops: [1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 3] });
	const html = await (await get('/themes/specimen/capture')).text();
	expect(html).toContain('"theme":"default"');
	const sha = createHash('sha256').update(specimenPictures.joined).digest('hex');
	expect(html).toContain('media:' + sha);
	const image = await get('/media/' + sha);
	expect(image.headers.get('content-type')).toBe('image/svg+xml');
	expect(image.headers.get('content-security-policy')).toContain('sandbox');
	expect(await image.text()).toBe(specimenPictures.joined);
	const part = await fetch(hub.url + '/media/' + sha, { headers: { Range: 'bytes=0-3' } });
	expect(part.status).toBe(206);
	expect(await part.text()).toBe('<svg');
	for (const path of ['/decks/specimen/stops', '/decks/specimen/present', '/themes/specimen/present', '/themes/specimen/card']) {
		expect((await get(path)).status, path).toBe(404);
	}
	expect((await get('/themes/specimen/capture?theme=night-field')).status).toBe(400);
	for (const query of ['lang=fr', 'lang=', 'lang=ko&lang=en']) {
		expect((await get('/themes/specimen/stops?' + query)).status, query).toBe(400);
	}
	const write = await fetch(hub.url + '/themes/specimen/capture', {
		method: 'PUT', headers: { origin: hub.url, 'content-type': 'application/json' }, body: '{}'
	});
	expect(write.status).toBe(405);
	expect(await (await get('/decks.json')).json()).toEqual(before);
	expect(await readdir(join(tmp.dir, 'decks'))).toEqual([]);
	expect(await readdir(join(tmp.dir, 'themes'))).toEqual([]);
});

it('내용 매체 없이 그릴 견본의 캔버스·테마·프레임과 멈춤점이 서명을 가르고 같은 입력은 재현된다', async ({ onTestFinished }) => {
	const content = await tempDir('ph-specimen-input-');
	onTestFinished(content.cleanup);
	await emptyContent(content.dir);
	await cp(join(FIXTURE_CONTENT, 'themes/plain'), join(content.dir, 'themes/plain'), { recursive: true });
	await install(content.dir);
	const cache = await tempDir('ph-specimen-generation-');
	onTestFinished(cache.cleanup);
	const generation = await buildGeneration(
		{ hubRoot: HUB, contentRoot: content.dir, cacheDir: cache.dir }, scanScenes, HUB_THEME_CONTRACT, quietLog
	);
	if (!generation.ok) throw new Error(JSON.stringify(generation.errors));
	const current = { generation, lastBuild: null };
	const ports = specimenPorts(current);
	const meta = await (await comparisonResponse(current, null, new URLSearchParams(), 'stops', ports)).json();
	expect(meta).toMatchObject({ title: '테마 견본 덱', stops: 14, slideStops: [1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 3] });
	const pin = new URLSearchParams({ generation: meta.generation, comparison: meta.input });
	const source = async (stop: string, query: URLSearchParams, frame?: { page: number; source: string }) => {
		const result = await thumbnailSource(current, { deck: null, stop }, query, true, {
			...ports,
			expand: (deck) => {
				const timeline = ports.expand(deck);
				if (frame && 'stops' in timeline) timeline.stops[Number(stop)].pageFrame = frame;
				return timeline;
			}
		});
		if ('status' in result) throw new Error(result.message);
		expect(result.html).toContain(query.get('lang') === 'en' ? 'Triangular numbers in dots' : '점으로 그리는 삼각수');
		expect(result.cacheable).toBe(true);
		return result.signature;
	};
	const first = await source('11', pin);
	expect(await source('11', pin)).toBe(first);
	expect(await source('11', new URLSearchParams('theme=default'))).toBe(first);
	const changes = await Promise.all([
		source('12', pin), source('11', new URLSearchParams('height=800')), source('11', new URLSearchParams('lang=en')), source('11', new URLSearchParams('theme=plain')),
		source('11', pin, { page: 11, source: '다른 출처' }), source('11', pin, { page: 4, source: '다른 출처' })
	]);
	expect(new Set([first, ...changes]).size).toBe(changes.length + 1);
	const changed = { ...current, generation: { ...generation, manifest: { ...generation.manifest, id: 'new' } } };
	expect(await thumbnailSource(changed, { deck: null, stop: '11' }, pin, false, ports)).toMatchObject({ status: 409 });
});
