import { mkdir, readFile, readdir, readlink, realpath, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { expect, test } from '@playwright/test';
import type { LiveListJson } from '../../src/slices/stage-build/index.server.ts';
import { copyExampleContent, tempDir } from '../helpers/build.ts';
import { deckMenuItem } from '../helpers/deck-menu.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { themeCss } from '../helpers/theme.ts';

function deck(notes: string) {
	const segment = { sceneVersion: 1, seed: 1, beats: [] };
	return deckJson({
		id: 'live', title: '저장과 평가',
		segments: [
			{ ...segment, id: 'cover', scene: 'title', props: { title: '같은 그림' } },
			{ ...segment, id: 'card', scene: 'sample-card', props: { title: '두 번째' }, notes }
		]
	});
}

async function list(hub: Hub): Promise<LiveListJson> {
	return (await fetch(hub.url + '/decks.json')).json();
}

async function frame(hub: Hub) {
	const html = await (await fetch(hub.url + '/decks/live/presenter')).text();
	return /"frame":"([^"]+)"/.exec(html)?.[1];
}

async function status(hub: Hub) {
	const body = await list(hub);
	const entry = body.decks.find((d) => d.id === 'live');
	if (!entry) throw new Error(JSON.stringify(body) + hub.output());
	return entry.bake;
}

test('저장 도중의 판을 버리고 두 파일의 불일치를 거둔 뒤 재시작에서 검증된 판만 복원한다', async ({ browserName, page }, info) => {
	info.setTimeout(240_000);
	const content = await copyExampleContent();
	const tmp = await tempDir('ph-live-');
	const data = join(tmp.dir, 'data');
	const cache = join(tmp.dir, 'cache');
	const dir = join(data, 'bakes/live');
	const latest = join(dir, 'latest');
	const pointer = () => readlink(join(dir, '.current'));
	const start = (cacheDir: string) => startHub({
		content: content.root, cacheDir, env: { HUB_DATA_DIR: data, HUB_TEST_SKIP_BAKE: '' }
	});
	let hub: Hub | undefined;
	try {
		await rename(join(content.root, 'decks'), join(content.root, 'unused'));
		await putDeck(content.root, 'live', deck('처음'));
		hub = await start(cache);
		const first = hub;
		const until = (site: Hub) => expect.poll(async () => (await status(site)).state, { timeout: 45_000 });
		await until(first).toBe('ready');
		const original = await status(first);
		const initial = await pointer();
		await page.goto(first.url + '/decks');
		const ready = page.locator('[data-bake="ready"]');
		await expect(ready).toHaveCount(1);
		expect(await frame(first)).toBe('/decks/live/card?input=' + original.input);

		// 메뉴에서 받은 파일은 구워 둔 파일과 같고 발표자 노트를 담는다. 창을 다시 열어 두고 저장한다.
		const offer = page.getByRole('dialog', { name: '내보내기' });
		const get = offer.getByRole('link', { name: '받기', exact: true });
		await (await deckMenuItem(page, '저장과 평가', '내보내기…')).click();
		const notes = offer.getByRole('checkbox', { name: '발표자 노트 포함' });
		await notes.check();
		const [download] = await Promise.all([page.waitForEvent('download'), get.click()]);
		expect(download.suggestedFilename()).toBe('live.html');
		const received = await readFile(await download.path(), 'utf8');
		expect(received === await readFile(join(latest, 'deck.html'), 'utf8')).toBe(true);
		expect(received.includes('"notes":"처음"')).toBe(true);
		await expect(offer).toHaveCount(0);
		// 노트를 빼고 받으면 같은 이름의 파일에 노트만 없다. 다시 열면 노트를 빼는 쪽으로 돌아온다.
		await (await deckMenuItem(page, '저장과 평가', '내보내기…')).click();
		await expect(notes).not.toBeChecked();
		const [silent] = await Promise.all([page.waitForEvent('download'), get.click()]);
		expect(silent.suggestedFilename()).toBe('live.html');
		const quiet = await readFile(await silent.path(), 'utf8');
		expect([quiet.includes('"처음"'), quiet.includes('저장과 평가')]).toEqual([false, true]);
		// 구워 둔 ZIP 을 그대로 받고, PDF 는 허브가 그 자리에서 찍는다.
		await (await deckMenuItem(page, '저장과 평가', '내보내기…')).click();
		await offer.getByRole('radio', { name: 'ZIP' }).check();
		await notes.check();
		const [zip] = await Promise.all([page.waitForEvent('download'), get.click()]);
		expect(zip.suggestedFilename()).toBe('live.zip');
		expect((await readFile(await zip.path())).equals(await readFile(join(latest, 'deck.zip')))).toBe(true);
		// 허브는 PDF 를 썸네일과 같은 엔진으로 찍는다. 글을 고를 수 있는 PDF 는 Chromium 뿐이라 한 프로젝트에서만 본다.
		if (browserName === 'chromium') {
			await (await deckMenuItem(page, '저장과 평가', '내보내기…')).click();
			await offer.getByRole('radio', { name: 'PDF', exact: true }).check();
			const [pdf] = await Promise.all([page.waitForEvent('download'), offer.getByRole('button', { name: '받기', exact: true }).click()]);
			expect(pdf.suggestedFilename()).toBe('live.pdf');
			expect((await readFile(await pdf.path())).subarray(0, 5).toString()).toBe('%PDF-');
			await expect(offer).toHaveCount(0);
		}
		await (await deckMenuItem(page, '저장과 평가', '내보내기…')).click();
		await expect(get).toBeVisible();

		// 다른 테마만 추가한 세대에선 입력 판과 준비 표시, 게시 포인터 모두 유지된다.
		const generation = (await list(first)).generation;
		const unused = join(content.root, 'themes/unused');
		await mkdir(unused, { recursive: true });
		await writeFile(join(unused, 'theme.css'), themeCss('unused'));
		await expect.poll(async () => (await list(first)).generation, { timeout: 30_000 }).not.toBe(generation);
		expect(await status(first)).toEqual(original);
		await expect(ready).toHaveCount(1);
		expect(await pointer()).toBe(initial);

		// 둘째 자리에서 실제 알림의 첫 목록을 받은 뒤 저장한다.
		const openPair = async (notes: string) => {
			const stage = await page.context().newPage();
			const presenter = await page.context().newPage();
			const token = '0123456789abcdef0123456789abcdef';
			await stage.goto(first.url + '/decks/live/present#s=' + token + '&at=1');
			await Promise.all([
				presenter.waitForResponse('**/decks.json'),
				presenter.goto(first.url + '/decks/live/presenter#presenter&s=' + token)
			]);
			await expect(presenter.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked');
			await expect(presenter.locator('.ph-presenter-notes-body')).toHaveText(notes);
			await expect(presenter.getByRole('status')).toBeEmpty();
			return { stage, presenter };
		};
		const { stage, presenter } = await openPair('처음');

		// 실제 자식이 작업 잠금을 잡은 뒤 같은 자리 수의 노트만 연거푸 저장한다.
		await putDeck(content.root, 'live', deck('오래된 노트'));
		await expect.poll(async () => (await readdir(join(cache, '.bake.lock')).catch(() => [])).length,
			{ timeout: 30_000, intervals: [30, 50, 100] }).toBe(1);
		expect(await status(first)).toMatchObject({ state: 'checking', different: [] });
		await expect(ready).toHaveCount(0);
		await expect(offer).toContainText('파일을 만들고 검사하는 중입니다.');
		await expect(get).toHaveCount(0);
		await putDeck(content.root, 'live', deck('중간'));
		await putDeck(content.root, 'live', deck('마지막 노트'));
		expect(await pointer()).toBe(initial);
		const checkingFrame = await frame(first);
		await expect(presenter.getByRole('status')).toContainText('발표 화면과 이 창을 다시 열면');
		await expect(stage).toHaveURL(/&at=1$/);
		await expect(presenter.locator('.ph-presenter-stop[aria-current="step"]')).toHaveAttribute('data-at', '1');
		await expect(presenter.locator('.ph-presenter-notes-body')).toHaveText('처음');
		await presenter.close();
		await stage.close();
		const reopened = await openPair('마지막 노트');
		await reopened.presenter.close();
		await reopened.stage.close();
		await until(first).toBe('ready');
		await expect(ready).toHaveCount(1);
		await expect(get).toBeVisible();
		await offer.getByRole('button', { name: '취소' }).click();
		expect(await frame(first)).toBe(checkingFrame);
		expect(checkingFrame).toBe('/decks/live/card?input=' + (await status(first)).input);
		expect((await status(first)).input).not.toBe(original.input);
		const html = await readFile(join(latest, 'deck.html'), 'utf8');
		expect(html.includes('마지막 노트')).toBe(true);
		expect(html.includes('오래된 노트')).toBe(false);
		const good = await realpath(latest);

		// 실제 구운 두 파일에서만 둘째 자리가 달라진다. 두 형식의 같은 번호는 한 번만 보낸다.
		const scene = join(content.root, 'scenes/sample-card/Scene.svelte');
		const source = await readFile(scene, 'utf8');
		await writeFile(scene, source.replace('{title}</h2>', "{location.protocol === 'file:' ? '다른 그림' : title}</h2>"));
		await until(first).toBe('failed');
		expect((await status(first)).different).toEqual([2]);
		for (const query of ['', '?format=zip']) {
			expect((await fetch(first.url + '/decks/live/offline' + query)).status).toBe(409);
		}
		await expect(ready).toHaveCount(0);
		await expect(page.locator('[data-bake="failed"]')).toContainText('다르게 그려진 곳 2번 슬라이드');
		expect(await realpath(join(dir, 'last-passed'))).toBe(good);
		const record = JSON.parse(await readFile(join(latest, 'completion.json'), 'utf8'));
		expect(record.verdict.comparison.version.engine).toBe(browserName);
		expect(record.verdict.comparison.failures).toMatchObject([
			{ format: 'inline', phase: 'compare', stop: 1, segmentId: 'card' },
			{ format: 'folder', phase: 'compare', stop: 1, segmentId: 'card' }
		]);
		await writeFile(info.outputPath('live-mismatch.json'), JSON.stringify(record, null, 2));
		await writeFile(scene, source);
		await until(first).toBe('ready');
		expect((await status(first)).different).toEqual([]);
		await expect(ready).toHaveCount(1);
		await page.close();
		const passed = await pointer();
		const result = await status(first);
		await first.close();

		// 빈 세대 캐시로 재시작한다. 판정이 온전하면 포인터가 그대로다.
		hub = await start(join(tmp.dir, 'fresh'));
		await until(hub).toBe('ready');
		expect(await status(hub)).toEqual(result);
		expect(await pointer()).toBe(passed);
		await hub.close();
		await writeFile(join(latest, 'deck.zip'), '손상');
		hub = await start(cache);
		await until(hub).toBe('ready');
		expect(await pointer()).not.toBe(passed);
		expect((await readFile(join(latest, 'deck.zip'))).subarray(0, 2).toString()).toBe('PK');
		await hub.close();
		await putDeck(content.root, 'live', deck('중단 중 수정'));
		hub = await start(cache);
		await until(hub).toBe('ready');
		expect((await status(hub)).input).not.toBe(result.input);
		expect((await readFile(join(latest, 'deck.html'), 'utf8')).includes('중단 중 수정')).toBe(true);
	} catch (error) {
		console.error(hub?.output());
		throw error;
	} finally {
		await hub?.close();
		await tmp.cleanup();
		await content.cleanup();
	}
});

test('HTML 크기 한도를 넘은 덱은 ZIP만 검사하고 직접 ZIP을 고르면 받을 수 있다', async ({ page }, info) => {
	info.setTimeout(150_000);
	const content = await copyExampleContent();
	const tmp = await tempDir('ph-live-zip-');
	const data = join(tmp.dir, 'data');
	const dir = join(data, 'bakes/demo');
	const latest = join(dir, 'latest');
	const start = () => startHub({
		content: content.root, cacheDir: join(tmp.dir, 'cache'),
		env: { HUB_DATA_DIR: data, HUB_TEST_SKIP_BAKE: '', HUB_TEST_INLINE_LIMIT: '1' }
	});
	let hub: Hub | undefined;
	try {
		await rename(join(content.root, 'decks'), join(content.root, 'unused'));
		await mkdir(join(content.root, 'decks'));
		await rename(join(content.root, 'unused/demo'), join(content.root, 'decks/demo'));
		const ready = (site: Hub) => expect.poll(async () => (await list(site)).decks[0]?.bake, { timeout: 60_000 })
			.toMatchObject({ state: 'ready', html: 'too-large' });
		hub = await start();
		await ready(hub);
		expect((await readdir(latest)).sort()).toEqual(['completion.json', 'deck.zip']);
		const record = JSON.parse(await readFile(join(latest, 'completion.json'), 'utf8'));
		expect(record).toMatchObject({ schema: 2, htmlHash: null, verdict: { comparison: { ok: true, failures: [] } } });
		expect(record.verdict.comparison.checks).toHaveLength(9 * 3);
		expect((await fetch(hub.url + '/decks/demo/offline')).status).toBe(409);
		await page.goto(hub.url + '/decks');
		const offer = page.getByRole('dialog', { name: '내보내기' });
		const show = async () => {
			await (await deckMenuItem(page, '작은 규칙이 만드는 무늬', '내보내기…')).click();
			await expect(offer.getByRole('radio', { name: 'HTML' })).toBeChecked();
			await expect(offer.getByRole('button', { name: '받기', exact: true })).toBeDisabled();
			await expect(offer.getByTestId('export-state')).toHaveText(/HTML 크기 한도.*ZIP.*받을 수 있습니다/);
		};
		await show();
		await offer.getByRole('radio', { name: 'ZIP' }).check();
		await offer.getByLabel('발표자 노트 포함').check();
		const [download] = await Promise.all([page.waitForEvent('download'), offer.getByRole('link', { name: '받기', exact: true }).click()]);
		expect(download.suggestedFilename()).toBe('demo.zip');
		const bytes = await readFile(await download.path());
		expect(bytes.equals(await readFile(join(latest, 'deck.zip')))).toBe(true);
		const zip = unzipSync(bytes);
		expect(Object.keys(zip)).toContain('index.html');
		expect(Object.keys(zip).some((file) => file.endsWith('.mp4'))).toBe(true);
		await show();
		await page.close();
		const pointer = await readlink(join(dir, '.current'));
		await hub.close();
		hub = await start();
		await ready(hub);
		expect(await readlink(join(dir, '.current'))).toBe(pointer);
	} finally {
		await hub?.close();
		await content.cleanup();
		await tmp.cleanup();
	}
});
