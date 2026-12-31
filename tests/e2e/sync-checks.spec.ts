import { expect } from '@playwright/test';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { test } from '../helpers/synced-hubs.ts';

test('다른 기기의 덱 검사에서 걸린 슬라이드와 마지막 편집자를 다시 켜도 확인한다', async ({ pair, page }) => {
	test.setTimeout(120_000);
	const { a, b } = pair;
	const slide = { id: 'first', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '처음' }, beats: [] };
	await putDeck(a.root, 'book', deckJson({
		id: 'book', title: '책과 글', segments: [slide, { ...slide, id: 'last', beats: [{ at: 0.7 }, { at: 0.5 }] }]
	}));
	await a.git(a.root, 'add', 'decks');
	await a.git(a.root, '-c', 'user.name=민지 (min@example.invalid)', '-c', 'user.email=test@example.invalid', 'commit', '-m', '책 수정');
	await a.git(a.root, 'push', 'origin', 'main');
	await b.start();
	await b.cli(b.home, 1, 'sync');
	for (const restart of [false, true]) {
		if (restart) {
			await page.goto('about:blank');
			await b.close();
			await b.start();
		}
		const reply = await page.request.get(b.url + '/api/hub/sync');
		expect(await reply.text()).not.toMatch(/@|example\.invalid|deck\.json|\/segments|Error:/);
		expect((await reply.json()).sync.report.checks).toEqual({
			decks: [{ deck: 'book', title: '책과 글', slide: 2, rule: 'beat-order', by: '민지 (min)' }], more: 0
		});
		await page.goto(b.url + '/decks');
		await page.getByRole('button', { name: '동기화 멈춤, 동기화 상태' }).click();
		const dialog = page.getByRole('dialog', { name: '동기화 상태' });
		await expect(dialog.getByText('책과 글')).toBeVisible();
		await expect(dialog.getByText(/2번 슬라이드.*멈춤점/)).toBeVisible();
		await expect(dialog.getByText(/민지 \(min\)/)).toBeVisible();
	}
});

test('열린 목록이 라이브 저장 알림으로 전송 대기를 보이고 해당 커밋을 보낸 뒤 성공으로 돌아온다', async ({ pair, page }) => {
	test.setTimeout(120_000);
	const { a, remote } = pair;
	const deck = { id: 'book', title: '책' };
	await putDeck(a.root, deck.id, deckJson(deck));
	await a.git(a.root, 'add', 'decks');
	await a.git(a.root, '-c', 'user.name=writer', '-c', 'user.email=test@example.invalid', 'commit', '-m', '책');
	await a.start();
	await a.cli(a.home, 0, 'sync');
	await page.goto(a.url + '/decks');
	const done = page.getByRole('button', { name: '동기화됨, 동기화 상태' });
	await expect(done).toBeVisible();
	const url = a.url + '/api/decks/book';
	const tag = (await fetch(url)).headers.get('etag') ?? '';
	const reply = await fetch(url, {
		method: 'PUT', body: deckJson({ ...deck, title: '고친 책' }),
		headers: { origin: a.url, 'content-type': 'application/json', 'if-match': tag }
	});
	expect(reply.status, await reply.text()).toBe(204);
	await expect(page.getByRole('button', { name: '전송 대기, 동기화 상태' })).toBeVisible({ timeout: 3000 });
	const saved = await a.head();
	expect(await a.head(remote)).not.toBe(saved);
	await expect(done).toBeVisible({ timeout: 30_000 });
	expect(await a.head(remote)).toBe(saved);
});
