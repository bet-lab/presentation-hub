import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { deckMenu, deckMenuItem } from '../helpers/deck-menu.ts';
import { axe } from '../helpers/hub-screen.ts';

// 같은 세대에서 판정이 바뀌는 순서와 응답이 도착하는 순서를 따로 정한다.
const png = join(import.meta.dirname, 'present.spec.ts-snapshots', 'stop-1-chrome-linux.png');
const deck = (id: string, state: string, input = id, different: number[] = []) => ({
	id,
	title: id,
	theme: 'default',
	canvas: { w: 1280, h: 720 },
	segmentCount: state === 'empty' ? 0 : 1,
	warnings: [],
	bake: { input, state, different }
});
const list = (revision: string, ...decks: ReturnType<typeof deck>[]) => ({
	generation: 'one',
	revision,
	decks,
	unreadable: []
});

async function mockEvents(page: Page): Promise<void> {
	await page.addInitScript(() => {
		class Events extends EventTarget {
			constructor() {
				super();
				window.addEventListener('notify-decks', this.send);
			}
			send = (event: Event): void => {
				if (!(event instanceof CustomEvent)) return;
				const { generation, revision } = event.detail;
				if (generation) this.dispatchEvent(new MessageEvent('build', { data: JSON.stringify({ ok: true, generation }) }));
				if (revision !== undefined) this.dispatchEvent(new MessageEvent('decks', { data: JSON.stringify({ revision }) }));
			};
			close(): void {
				window.removeEventListener('notify-decks', this.send);
			}
		}
		Object.assign(window, { EventSource: Events });
	});
}

const notify = (page: Page, revision: string | undefined, generation?: string) =>
	page.evaluate((detail) => window.dispatchEvent(new CustomEvent('notify-decks', { detail })), { revision, generation });

test('파일 이름 변경 직후 알림이 목록 조회를 대체해도 새 메뉴로 초점이 돌아간다', async ({ page }) => {
	await mockEvents(page);
	const tag = '"' + 'a'.repeat(64) + '"';
	const book = { ...deck('book', 'empty'), tag };
	await page.route('**/api/access', (route) => route.fulfill({ json: { writable: true, held: false } }));
	await page.route('**/api/decks/book/rename', (route) => route.fulfill({ status: 204, headers: { etag: tag } }));
	await page.route('**/decks.json', (route) => route.fulfill({ json: list('a', book) }));
	await page.goto('/decks');
	await (await deckMenuItem(page, 'book', '파일 이름 바꾸기…')).click();
	const field = page.getByRole('textbox', { name: '파일 이름' });
	await field.fill('new-book');
	const release = Promise.withResolvers<void>();
	await page.route('**/decks.json', async (route) => {
		await release.promise;
		await route.fulfill({ json: list('c', { ...book, id: 'new-book' }) });
	});
	try {
		const first = page.waitForRequest('**/decks.json');
		await field.press('Enter');
		await first;
		const next = page.waitForRequest('**/decks.json');
		await notify(page, 'b');
		await notify(page, 'c');
		await next;
	} finally {
		release.resolve();
	}
	await expect(page.locator('[data-deck-menu="new-book"]')).toBeVisible();
	await expect(deckMenu(page, 'book')).toBeFocused();
});

test('같은 세대의 판정과 입력을 따로 반영하고 늦은 목록은 버린다', async ({ page }) => {
	await mockEvents(page);
	const asked: string[] = [];
	const held = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const late = Promise.withResolvers<void>();
	let data = list('a', deck('demo', 'checking'), deck('pages', 'ready'));
	let count = 0;
	await page.route('**/decks.json', async (route) => {
		count += 1;
		const json = data;
		if (json.revision === 'b') {
			held.resolve();
			await release.promise;
		}
		await route.fulfill({ json });
		if (json.revision === 'b') late.resolve();
	});
	await page.route('**/thumbnails/0*', (route) => {
		asked.push(new URL(route.request().url()).pathname);
		return route.fulfill({ path: png });
	});
	await page.goto('/decks');
	const demo = page.locator('[data-deck-id="demo"]');
	const link = demo.getByTestId('deck-edit');
	const status = demo.getByRole('status');
	await expect(page.locator('[data-picture="drawn"]')).toHaveCount(2);
	await expect(link).toHaveAccessibleDescription('검사 중');
	await link.focus();
	await notify(page, 'a');
	try {
		data = list('b', deck('demo', 'ready', 'obsolete'));
		await notify(page, 'b');
		await held.promise;
		await notify(page, 'b');
		data = list('c', deck('demo', 'failed', 'demo', [3, 8]), deck('pages', 'ready'));
		await notify(page, 'c');
		await expect(link).toHaveAccessibleDescription('검사 실패 다르게 그려진 장면 3, 8번');
	} finally {
		release.resolve();
	}
	await late.promise;
	await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
	await notify(page, 'c');
	expect(count).toBe(3);
	await expect(status).toHaveAttribute('data-bake', 'failed');
	await expect(link).toBeFocused();
	// 두 덱의 입력과 판정이 모두 그대로인 새 판. 빈 덱 하나만 더해졌다.
	data = list('same', ...data.decks, deck('blank', 'empty'));
	await notify(page, 'same');
	await expect(page.locator('[data-deck-id="blank"]')).toBeVisible();
	expect(asked).toHaveLength(2);
	data = list('d', deck('demo', 'failed', 'demo', [3, 8]), deck('pages', 'ready', 'new pages'));
	await notify(page, 'd');
	await expect(page.locator('[data-deck-id="pages"] img')).toHaveAttribute('src', /input=new%20pages$/);
	await expect(page.locator('[data-picture="drawn"]')).toHaveCount(2);
	data = list('e', deck('demo', 'ready'), deck('pages', 'ready', 'new pages'));
	await notify(page, 'e');
	await expect(link).toHaveAccessibleDescription('발표 가능');
	await expect(link).toBeFocused();
	expect(asked.sort()).toEqual(['/decks/demo/thumbnails/0', '/decks/pages/thumbnails/0', '/decks/pages/thumbnails/0']);
	expect(count).toBe(6);
	await page.getByRole('radio', { name: '표로 보기' }).click();
	await expect(link).toHaveAccessibleDescription('발표 가능');
	await link.focus();
	data = list('f', deck('demo', 'failed'));
	await notify(page, 'f');
	await expect(link).toHaveAccessibleDescription('검사 실패');
	await expect(link).toBeFocused();
	expect(asked).toHaveLength(3);
});

for (const colorScheme of ['light', 'dark'] as const) {
	test(`좁은 화면의 카드와 표에서 판정과 긴 자리 목록을 읽는다 (${colorScheme})`, async ({ page }) => {
		await mockEvents(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await page.emulateMedia({ colorScheme });
		const different = Array.from({ length: 45 }, (_, i) => i + 1);
		const json = list(
			'a',
			deck('demo', 'failed', 'a', different),
			deck('pages', 'ready'),
			deck('waiting', 'checking'),
			deck('blank', 'empty'),
			deck('missing', 'placeholder')
		);
		await page.route('**/decks.json', (route) => route.fulfill({ json }));
		await page.route('**/thumbnails/0*', (route) => route.fulfill({ path: png }));
		await page.goto('/decks');
		for (const view of ['deck-card', 'deck-row']) {
			if (view === 'deck-row') await page.getByRole('radio', { name: '표로 보기' }).click();
			const items = page.getByTestId(view);
			const statuses = items.getByRole('status');
			await expect(statuses).toHaveText([/다르게 그려진 장면 1, 2, .*45번/, '발표 가능', '검사 중', '비워 둔 칸이 남아 있습니다']);
			await expect(items.first().getByTestId('deck-edit')).toHaveAccessibleDescription(/검사 실패 다르게 그려진 장면 .*45번/);
			// 카드의 「발표 가능」은 읽기 프로그램에만 있어 1px 자리에 접혀 있다
			expect(await statuses.evaluateAll((nodes) => nodes.every((node) => node.clientWidth <= 1 || node.scrollWidth <= node.clientWidth))).toBe(true);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
			expect((await axe(page)).filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
		}
	});
}

test('접속 인사로 라이브 뼈대의 높이를 맞추고 같은 판은 한 번만 받는다', async ({ page }) => {
	await mockEvents(page);
	await page.route('**/thumbnails/0*', (route) => route.fulfill({ path: png }));
	for (const view of ['grid', 'table']) {
		const release = Promise.withResolvers<void>();
		let count = 0;
		await page.route('**/decks.json', async (route) => {
			count += 1;
			await release.promise;
			await route.fulfill({ json: list('a', deck('demo', 'checking')) });
		});
		try {
			await page.goto('/decks?view=' + view);
			const skeleton = page.getByTestId('deck-skeleton');
			await expect(skeleton).toBeVisible();
			await notify(page, 'a');
			await notify(page, 'a');
			const place = skeleton.locator(view === 'grid' ? 'li' : 'tbody tr').first();
			const height = await place.evaluate((el) => el.getBoundingClientRect().height);
			release.resolve();
			await expect(page.locator('[data-bake="checking"]')).toBeVisible();
			const actual = await page.locator('[data-deck-id="demo"]').evaluate((el) => el.getBoundingClientRect().height);
			// 기존 목록의 뼈대와 같은 기준으로 격자 폭의 소수점 반올림을 허용한다.
			expect(Math.abs(actual - height)).toBeLessThanOrEqual(1);
			expect(count).toBe(1);
		} finally {
			release.resolve();
			await page.unroute('**/decks.json');
		}
	}
});

test('앞 세대의 목록이 늦어도 돌아온 세대의 목록은 한 번만 청하고 재접속과 별도 판을 구분한다', async ({ page }) => {
	await mockEvents(page);
	const release = Promise.withResolvers<void>();
	const held = Promise.withResolvers<void>();
	const asked: string[] = [];
	let data = list('a', deck('demo', 'checking'));
	await page.route('**/decks.json', async (route) => {
		const json = data;
		asked.push(json.revision);
		if (json.revision === 'b') {
			held.resolve();
			await release.promise;
		}
		await route.fulfill({ json });
	});
	await page.goto('/decks?view=table');
	const status = page.locator('[data-deck-id="demo"] [data-bake]');
	await expect(status).toHaveAttribute('data-bake', 'checking');
	const original = await page.getByTestId('deck-list').getAttribute('data-generation');
	if (!original) throw new Error('첫 세대가 없다');
	await notify(page, 'a', original);
	try {
		data = { ...list('b', deck('demo', 'empty')), generation: 'other' };
		const firstLayout = page.waitForResponse('**/__data.json*');
		// build 직후 연결이 끊겨 b의 decks 알림은 못 받았다. 다음 접속은 원래 세대와 새 판 c를 알린다.
		await notify(page, undefined, 'other');
		await held.promise;
		await firstLayout;

		// 첫 요청을 풀기 전에 두 번째 세대의 목록과 레이아웃이 모두 도착해야 한다.
		data = { ...list('c', deck('demo', 'ready')), generation: original };
		const nextLayout = page.waitForResponse('**/__data.json*');
		await notify(page, 'c', original);
		await Promise.all([nextLayout, expect(status).toHaveAttribute('data-bake', 'ready')]);
	} finally {
		release.resolve();
	}
	await notify(page, 'c', original);
	data = { ...list('d', deck('demo', 'failed')), generation: original };
	await notify(page, 'd');
	await expect(status).toHaveAttribute('data-bake', 'failed');
	expect(asked).toEqual(['a', 'b', 'c', 'd']);
});

// 세대와 덱 입력이 각각 바뀔 수 있다. 뒤늦은 응답은 같은 값으로 돌아온 뒤에도 앞 요청의 것이다.
for (const change of ['세대', '입력']) {
	test(`${change} 값이 A에서 B를 거쳐 A로 돌아와도 앞 그림의 늦은 실패를 버린다`, async ({ page }) => {
		await mockEvents(page);
		const snapshot = (revision: string, value: string) => ({
			...list(revision, deck('demo', 'ready', change === '입력' ? value : 'fixed'), deck('pages', 'ready')),
			generation: change === '세대' ? value : 'fixed'
		});
		let data = snapshot('first', 'A');
		await page.route('**/decks.json', (route) => route.fulfill({ json: data }));
		const release = Promise.withResolvers<void>();
		const requests: string[] = [];
		let completed = 0;
		await page.route('**/decks/pages/thumbnails/0*', (route) => {
			completed++;
			return route.fulfill({ path: png });
		});
		await page.route('**/decks/demo/thumbnails/0*', async (route) => {
			requests.push(route.request().url());
			if (requests.length <= 2) {
				await release.promise;
				await route.fulfill({ status: 409, body: '' });
			} else await route.fulfill({ path: png });
		});
		await page.goto('/decks');
		const picture = page.locator('[data-deck-picture="demo"] [data-picture]');
		const stable = page.locator('[data-deck-picture="pages"] [data-picture]');
		await expect(stable).toHaveAttribute('data-picture', 'drawn');
		// 완성된 그림을 잠깐이라도 내리거나 상태를 바꾸면 기록한다.
		await stable.evaluate((el) => {
			const changes: string[] = [];
			Reflect.set(window, 'pictureChanges', changes);
			new MutationObserver((records) => changes.push(...records.map((record) => record.type)))
				.observe(el.parentElement ?? el, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'data-picture'] });
		});
		const title = page.locator('[data-deck-id="demo"]').getByTestId('deck-edit');
		await title.focus();
		try {
			await expect.poll(() => requests.length).toBe(1);
			const first = await picture.locator('img').elementHandle();
			data = snapshot('second', 'B');
			await notify(page, 'second');
			await expect.poll(() => requests.length).toBe(2);
			const second = await picture.locator('img').elementHandle();
			data = snapshot('third', 'A');
			await notify(page, 'third');
			await expect(picture).toHaveAttribute('data-picture', 'drawn');
			// 엔진이 앞 요청을 취소해도 떠난 요소에 늦은 사건을 직접 일으킨다.
			await first.dispatchEvent('error');
			await second.dispatchEvent('error');
		} finally {
			release.resolve();
		}
		await expect(title).toBeFocused();
		await expect(picture).toHaveAttribute('data-picture', 'drawn');
		expect(requests).toHaveLength(3);
		expect(new Set(requests).size).toBe(3);
		expect(completed).toBe(1);
		expect(await page.evaluate(() => Reflect.get(window, 'pictureChanges'))).toEqual([]);
	});
}

test('실패한 그림은 새 세대에서 한 번만 다시 받고 같은 세대의 재접속과 판정 알림에는 멈춘다', async ({ page }) => {
	await mockEvents(page);
	let data = list('a', deck('demo', 'checking'));
	let calls = 0;
	await page.route('**/decks.json', (route) => route.fulfill({ json: data }));
	await page.route('**/decks/demo/thumbnails/0*', (route) => {
		calls++;
		return calls <= 2 ? route.fulfill({ status: 503, body: '' }) : route.fulfill({ path: png });
	});
	await page.goto('/decks');
	const picture = page.locator('[data-deck-picture="demo"] [data-picture]');
	await expect(picture).toHaveAttribute('data-picture', 'failed');
	await notify(page, 'a');
	data = { ...list('b', deck('demo', 'ready')), generation: 'two' };
	await notify(page, 'b');
	await expect(page.locator('[data-bake="ready"]')).toBeVisible();
	await expect.poll(() => calls).toBe(2);
	await expect(picture).toHaveAttribute('data-picture', 'failed');
	await notify(page, 'b');
	data = { ...list('c', deck('demo', 'failed')), generation: 'two' };
	await notify(page, 'c');
	await expect(page.locator('[data-bake="failed"]')).toBeVisible();
	await expect(picture).toHaveText('미리보기를 만들지 못했습니다.');
	expect(calls).toBe(2);
	data = { ...list('d', deck('demo', 'ready')), generation: 'three' };
	await notify(page, 'd');
	await expect(picture).toHaveAttribute('data-picture', 'drawn');
	expect(calls).toBe(3);
});
