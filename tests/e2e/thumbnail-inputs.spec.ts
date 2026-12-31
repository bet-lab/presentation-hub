import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { HUB } from '../helpers/build.ts';
import { contentRepo, type ContentRepo } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { themeCss, themeRoot } from '../helpers/theme.ts';

let content: ContentRepo;
let hub: Hub;

const title = (id: string) => ({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: id }, beats: [] });
const image = (hash: string) => ({ ...title('next'), scene: 'full-image', sceneVersion: 3, props: { image: 'media:' + hash, caption: '', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 } });
const missing = image('0'.repeat(64));
const put = (id: string, segments: unknown[], root = content.root) =>
	putDeck(root, id, deckJson({ id, title: id, segments }));

test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await contentRepo();
	const draft = await content.addWorktree('draft', 'draft');
	// 작업 공간에서만, 숨은 구간의 장면을 올리면 실패한다.
	const file = join(draft, 'scenes/sample-card/Scene.svelte');
	await writeFile(file, (await readFile(file, 'utf8')).replace('</script>', "if (props.title === 'wait') throw new Error('hidden scene failed');\n</script>"));
	for (const [root, weight] of [[content.root, 'Regular'], [draft, 'Bold']] as const) {
		const dir = join(root, 'themes/plain');
		await mkdir(dir, { recursive: true });
		await symlink('..', join(dir, 'root'));
		await copyFile(join(HUB, 'src/themes/default/fonts/Pretendard-' + weight + '.subset.woff2'), join(root, 'themes/shared.woff2'));
		await writeFile(join(dir, 'theme.css'), themeCss('plain', `
			@font-face { font-family: plain__shared; src: url(root/shared.woff2) format('woff2'); }
			${themeRoot('plain')} {
				--font-heading: plain__shared, sans-serif;
				--color-text-primary: #fff;
				--font-size-3xl: 80px;
				--layout-title-max-width: 1200px;
			}
		`));
		await put('linked', [title('fonts')], root);
		await put('hidden', [title('cover'), { ...title('wait'), scene: 'sample-card' }], root);
	}
	hub = await startHub({ content: content.root });
});

test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

async function picture(id: string, stop = 0, prefix = '', query = '') {
	const response = await fetch(hub.url + prefix + '/decks/' + id + '/thumbnails/' + stop + query);
	const bytes = Buffer.from(await response.arrayBuffer());
	return {
		status: response.status, cache: response.headers.get('x-thumbnail-cache'), tag: response.headers.get('etag'),
		pixels: response.ok ? createHash('sha256').update(PNG.sync.read(bytes).data).digest('hex') : null
	};
}

test('첫 구간이 같아도 뒤 구간의 매체 오류는 요청 순서나 동시 촬영에 따라 퍼지거나 가려지지 않는다', async () => {
	test.setTimeout(120_000);
	for (const order of [['bad', 'good'], ['good', 'bad']] as const) {
		const [first, second] = order;
		const same = title(first);
		await put('good', [same, image('9a04f0d0027a98b9717c5a27a61fdf16320f3ee550c3dbeb093bc268de8a73dc')]);
		await put('bad', [same, missing]);
		const responses = await Promise.all(order.map((id) => picture(id)));
		const expected = { good: 200, bad: 422 };
		expect.soft(responses.map((r) => r.status), order.join(', ')).toEqual([expected[first], expected[second]]);
		expect.soft(await picture('good')).toMatchObject({ status: 200, cache: 'hit' });
		expect.soft(await picture('bad')).toMatchObject({ status: 422, tag: null });
	}
});

test('첫 화면과 찾아간 화면에서 띄우는 구간만 매체를 확인하고 그 밖의 변경에는 그림을 재사용한다', async () => {
	const segments: unknown[] = Array.from({ length: 7 }, (_, i) => title('s' + i));
	await put('jump', segments);
	const initial = await picture('jump', 4);
	expect(initial).toMatchObject({ status: 200, cache: 'miss' });
	for (const index of [0, 1, 3, 4, 5]) {
		await put('jump', segments.with(index, missing));
		expect.soft((await picture('jump', 4)).status, '구간 ' + index).toBe(422);
	}
	await put('other', segments.with(2, missing).with(4, { ...title('s4'), notes: '다른 노트' }).with(6, title('later')));
	expect(await picture('other', 4)).toEqual({ ...initial, cache: 'hit' });
});

test('다른 세대에서 숨은 장면의 구현이 바뀌면 그 장면의 촬영 실패만 따로 돌려준다', async () => {
	test.setTimeout(120_000);
	const live = await picture('hidden');
	expect(live).toMatchObject({ status: 200, cache: 'miss' });
	expect(await picture('hidden', 0, '/w/draft')).toMatchObject({ status: 503, tag: null });
	expect(await picture('hidden')).toEqual({ ...live, cache: 'hit' });
});

test('테마 뿌리로 되돌아가는 링크의 같은 글꼴 경로에 다른 바이트를 쓰면 키와 픽셀이 바뀐다', async () => {
	test.setTimeout(120_000);
	const plain = '?theme=plain';
	const live = await picture('linked', 0, '', plain);
	const other = await picture('linked', 0, '/w/draft', plain);
	expect(live, hub.output()).toMatchObject({ status: 200, cache: 'miss' });
	expect(other, hub.output()).toMatchObject({ status: 200, cache: 'miss' });
	expect(other.tag).not.toBe(live.tag);
	expect(other.pixels).not.toBe(live.pixels);
	const unchanged = await picture('linked');
	expect(await picture('linked', 0, '/w/draft')).toEqual({ ...unchanged, cache: 'hit' });
});
