/** 실제 저장과 문서 재연결을 겹쳐도 목록의 최신 판이 열린 두 문서의 차이를 가리지 않아야 한다. */
import { expect, test, type Page } from '@playwright/test';
import { copyExampleContent } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub } from '../helpers/hub.ts';

const token = '0123456789abcdef0123456789abcdef';
const mismatch = '발표 화면과 이 창이 서로 다른 버전입니다. 두 창을 다시 열어 주세요.';

/** 첫 자리의 노트·화면·전체 자리 수를 독립적으로 바꿀 수 있는 덱이다. */
function deck(notes: string, title = '첫 화면', count = 3) {
	return deckJson({
		id: 'versions', title: '저장과 발표',
		segments: Array.from({ length: count }, (_, i) => ({
			id: 'page-' + i, scene: 'title', sceneVersion: 1, seed: 1, beats: [], notes,
			props: { title: i === 0 ? title : String(i + 1) }
		}))
	});
}

/** 자리 수가 같아도 다른 판이면 이 창의 번호로 발표를 조작할 수 없다. */
async function expectMismatch(view: Page) {
	await expect(view.getByRole('status')).toHaveText(mismatch);
	await expect(view.locator('main')).toHaveAttribute('data-link', 'stale');
	await expect(view.getByRole('button', { name: '다시 재기' })).toBeDisabled();
	await expect(view.getByRole('button', { name: '다음', exact: true })).toBeDisabled();
}

test('저장 후 어느 창부터 갱신해도 판이 다르면 알리고 두 창이 맞으면 조작을 되살린다', async ({ page, context }) => {
	test.setTimeout(90_000);
	const content = await copyExampleContent();
	const save = (text: string) => putDeck(content.root, 'versions', text);
	try {
		await save(deck('처음'));
		const hub = await startHub({ content: content.root });
		try {
			const base = hub.url + '/decks/versions/';
			await page.goto(base + 'present#s=' + token + '&at=0');
			await page.evaluate(() => window.__deck.ready());
			const view = await context.newPage();
			const address = base + 'presenter#presenter&s=' + token;
			const status = view.getByRole('status');
			const notes = view.locator('.ph-presenter-notes-body');
			const heading = '.ph-stage:not([inert]) h1';
			const current = view.frameLocator('.ph-presenter-now iframe').locator(heading);
			const matched = async () => {
				await expect(view.locator('main')).toHaveAttribute('data-link', 'linked');
				await expect(status).toBeEmpty();
				await expect(view.getByRole('button', { name: '다시 재기' })).toBeEnabled();
			};
			await view.goto(address);
			await matched();
			await save(deck('고침'));
			await expect(status).toContainText('발표 화면과 이 창을 다시 열면');
			await expect(notes).toHaveText('처음');
			// 옛 판이 같은 동안에는 양쪽의 입력을 한 번씩 처리한다.
			await Promise.all([page.keyboard.press('ArrowRight'), view.keyboard.press('ArrowRight')]);
			await expect(page).toHaveURL(/&at=2$/);
			await expect(view.locator('.ph-presenter-place-now')).toHaveText('3');
			await view.keyboard.press('Home');
			await expect(page).toHaveURL(/&at=0$/);

			// 발표자만 새 판이다. 첫 목록도 새 판이지만 청중은 옛 판이다.
			await Promise.all([view.waitForResponse('**/decks.json').then((r) => r.finished()), view.reload()]);
			await expect(notes).toHaveText('고침');
			await expectMismatch(view);
			await view.keyboard.press('ArrowRight');
			await page.reload();
			await matched();
			await expect(page).toHaveURL(/&at=0$/);

			// 이번에는 그림만 고치고 발표 화면을 먼저 갱신한다.
			await save(deck('고침', '새 화면'));
			await expect(status).toContainText('다시 열면');
			await page.reload();
			await expect(page.locator(heading)).toHaveText('새 화면');
			await expect(current).toHaveText('첫 화면');
			await expectMismatch(view);
			await view.reload();
			await matched();
			await expect(current).toHaveText('새 화면');

			// 저장 당시 닫혀 있던 발표자 보기를 늦게 열어도 판을 비교한다.
			await view.close();
			await save(deck('추가', '새 화면'));
			const late = await context.newPage();
			await late.goto(address);
			await expect(late.locator('.ph-presenter-notes-body')).toHaveText('추가');
			await expectMismatch(late);
			await save(deck('추가', '새 화면', 4));
			await late.reload();
			await expect(late.locator('.ph-presenter-stop')).toHaveCount(4);
			await expectMismatch(late);
			await page.reload();
			await expect(late.locator('main')).toHaveAttribute('data-link', 'linked');
			await expect(late.getByRole('status')).toBeEmpty();
			await late.keyboard.press('End');
			await expect(page).toHaveURL(/&at=3$/);
			await late.close();
		} finally {
			await hub.close();
		}
	} finally {
		await content.cleanup();
	}
});
