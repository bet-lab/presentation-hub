/** 최종본을 허브의 주소로 열어 발표한다. 덱을 지운 뒤에도 보관한 HTML 하나로 넘기고, 발표자 보기의 두 화면까지 함께 넘어간다. */
import { expect, type Page } from '@playwright/test';
import { ready } from '../helpers/baked-deck.ts';
import { test } from '../helpers/working-copy-e2e.ts';

const LIVE = '.ph-stage:not([inert])';
const TIME = { timeout: 10_000 };
const TITLES = ['여는 장', '가운데 장', '닫는 장'];
const deck = {
	v: 1, id: 'talk', title: '보관할 발표', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: TITLES.map((title, i) => ({
		id: 'page-' + i, scene: i === 1 ? 'sample-card' : 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [], notes: title + '의 노트'
	}))
};

/** 화면처럼 같은 출처에서 보낸다. */
async function send(url: string, method: string, path: string, body: object | null, headers: Record<string, string> = {}) {
	const response = await fetch(url + path, {
		method, body: body && JSON.stringify(body), headers: { origin: url, 'content-type': 'application/json', ...headers }
	});
	const text = await response.text();
	return { status: response.status, etag: response.headers.get('etag') ?? '', body: text ? JSON.parse(text) : null };
}

/** 발표 화면의 제목과 주소, 발표자 보기의 번호와 노트, 그 안의 두 화면이 모두 이 자리를 가리킨다. */
async function at(stage: Page, stop: number, presenter?: Page): Promise<void> {
	await expect(stage).toHaveURL(new RegExp('[&]at=' + stop + '$'), TIME);
	await ready(stage);
	await expect(stage.locator(LIVE).locator('h1, h2')).toHaveText(TITLES[stop] ?? '');
	if (!presenter) return;
	await expect(presenter.locator('.ph-presenter-place-now')).toHaveText(String(stop + 1), TIME);
	await expect(presenter.locator('.ph-presenter-notes-body')).toHaveText(TITLES[stop] + '의 노트');
	const frame = (which: 'now' | 'next') => presenter.locator('.ph-presenter-' + which + ' .ph-presenter-frame');
	const shown = async (which: 'now' | 'next', title: string | undefined) => {
		await expect(frame(which)).toHaveAttribute('data-state', title === undefined ? 'end' : 'shown', TIME);
		if (title !== undefined) await expect(frame(which).frameLocator('iframe').locator(LIVE).locator('h1, h2')).toHaveText(title, TIME);
	};
	await shown('now', TITLES[stop]);
	await shown('next', TITLES[stop + 1]);
}

test('덱을 지운 뒤에도 최종본 주소로 발표하고, 발표자 보기와 두 창이 함께 넘어간다', async ({ page, context, site }) => {
	test.setTimeout(240_000);
	await site.start(120_000, { bake: true });
	const { url } = site;
	const hidden = { ...deck.segments[0], skip: true, id: 'excluded-cover', props: { title: 'PRIVATE-COVER' }, notes: 'PRIVATE-NOTES' };
	const raw = { ...deck, segments: [hidden, ...deck.segments] };
	const created = await send(url, 'POST', '/api/decks/talk', { deck: raw }, { 'if-none-match': '*' });
	expect(created.status, JSON.stringify(created.body)).toBe(201);
	let kept = { status: 202, body: { final: { id: '', stops: 0 } } };
	await expect.poll(async () => {
		kept = await send(url, 'POST', '/api/finals', { deck: 'talk', etag: created.etag, name: '봄 학회' });
		return kept.status;
	}, { timeout: 120_000, intervals: [500] }).toBe(201);
	const { final } = kept.body;
	expect(final.stops).toBe(3);
	const html = await (await fetch(url + '/finals/' + final.id)).text();
	const offline = await (await fetch(url + '/decks/talk/offline')).text();
	for (const file of [html, offline]) {
		expect(file.includes(TITLES[0])).toBe(true);
		for (const value of [hidden.id, hidden.notes, hidden.props.title]) expect(file.includes(value), value).toBe(false);
	}
	expect((await send(url, 'DELETE', '/api/decks/talk', null, { 'if-match': created.etag })).status).toBe(200);
	expect((await fetch(url + '/decks/talk/present')).status).toBe(404);

	// 발표 화면과 발표자 보기, 그 안의 두 화면이 읽는 것은 보관한 파일 하나다.
	const address = url + '/finals/' + final.id;
	const others: string[] = [];
	context.on('weberror', (error) => others.push(error.error().message));
	context.on('request', (request) => {
		const target = new URL(request.url());
		target.hash = '';
		if (target.protocol !== 'blob:' && target.protocol !== 'data:' && target.href !== address) others.push(target.href);
	});
	await page.goto(address);
	await ready(page);
	await at(page, 0);
	await page.keyboard.press('ArrowRight');
	await at(page, 1);
	const [presenter] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	await expect(presenter.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', TIME);
	expect(presenter.url()).toBe(address + '#presenter&s=' + new URLSearchParams(new URL(page.url()).hash.slice(1)).get('s'));
	await expect(presenter).toHaveTitle('발표자 보기 · 보관할 발표');
	await at(page, 1, presenter);
	await presenter.keyboard.press('ArrowRight');
	await at(page, 2, presenter);
	await page.keyboard.press('ArrowLeft');
	await at(page, 1, presenter);
	// 어느 창을 다시 불러와도 같은 파일로 이어진다.
	await presenter.reload();
	await expect(presenter.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', TIME);
	await page.reload();
	await at(page, 1, presenter);
	await presenter.keyboard.press('ArrowLeft');
	await at(page, 0, presenter);
	expect(others).toEqual([]);
});
