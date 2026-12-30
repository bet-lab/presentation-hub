/** 최초 설정과 설정의 직접 수정, 덱과 파일을 함께 합치는 범위를 실제 작업 사본에서 확인한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { DECK, DECK_FILE, ORIGINAL_TITLE, deck, test } from '../helpers/working-copy-e2e.ts';

const wait = { timeout: 60_000 };
test.use({ hasTouch: true });
test.setTimeout(240_000);

test('설정만 남은 실험은 두 화면에서 승인하지 않고, 직접 수정한 설정과 슬라이드는 함께 확인한다', async ({ page, site }) => {
	await site.start(600_000);
	const work = await site.take('scope');
	const initial = await site.head();
	let lands = 0;
	page.on('request', (request) => {
		if (request.method() === 'POST' && request.url().endsWith('/api/experiments') && request.postDataJSON().action === 'land') lands++;
	});
	await page.goto(work.url + 'changes');
	const card = page.locator('[data-scope-card]');
	const dialog = page.getByRole('dialog');
	const manage = card.getByRole('button', { name: '실험 관리' });
	const approve = page.locator('[data-approve]:visible');
	for (const width of [1440, 390, 320]) {
		await page.setViewportSize({ width, height: 844 });
		await expect(card).toContainText('자동 설정만 추가되었습니다', wait);
		await expect(approve).toHaveCount(0);
		const settings = card.locator('[data-setup] summary');
		await expect(settings).toHaveText('자동 설정 파일 2개 보기');
		await settings.tap();
		await expect(card.getByText('.gitignore')).toBeVisible();
		await expect(card.getByText('tsconfig.json')).toBeVisible();
		await expect(card.getByText(/타입 검사/)).toBeVisible();
		await settings.tap();
		await expect(card.getByRole('link', { name: '편집으로 돌아가기' })).toHaveAttribute('href', '/w/scope/decks');
		expect(await card.evaluate((node) => [node.scrollWidth <= node.clientWidth, ...[...node.querySelectorAll('button, a, summary')]
			.map((item) => item.getBoundingClientRect().height >= 44)])).not.toContain(false);
		await manage.press('Enter');
		await expect(dialog).toContainText('자동 설정만 추가되었습니다', wait);
		await expect(dialog.getByRole('button', { name: '라이브에 합치기' })).toHaveCount(0);
		await dialog.getByRole('button', { name: '변경 비교로 돌아가기' }).click();
		await expect(manage).toBeFocused();
	}
	expect(lands).toBe(0);
	const ts = join(work.root, 'tsconfig.json');
	await writeFile(ts, await readFile(ts, 'utf8') + '\n');
	await site.command(work.root, 0, 'save');
	await page.reload();
	await expect(approve).toBeEnabled(wait);
	await approve.press('Enter');
	await expect(dialog).toContainText('반영할 파일 2개');
	await expect(dialog).toContainText('자동 설정 1개 포함');
	await expect(dialog.locator('ul[aria-label="자동 설정 파일"]')).not.toContainText('tsconfig.json');
	await expect(dialog.getByText('tsconfig.json')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(approve).toBeFocused();
	await writeFile(join(work.root, DECK_FILE), deck('실험 덱'));
	await site.command(work.root, 0, 'save');
	await page.reload();
	await expect(approve).toBeEnabled(wait);
	await expect(approve).toHaveText('합칠 범위 확인');
	await approve.tap();
	for (const text of ['실험 덱', '슬라이드 1번', '반영할 파일 3개', '자동 설정 1개 포함', DECK_FILE, 'tsconfig.json', '.gitignore']) {
		await expect(dialog).toContainText(text);
	}
	await expect(dialog.getByRole('button', { name: '실험 전체 합치기' })).toBeEnabled();
	expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
	// 검토한 판을 확인하는 사이 다른 저장이 오면 앞의 동의로 반영하지 않는다.
	await writeFile(join(work.root, DECK_FILE), deck('다시 고친 실험 덱'));
	await site.command(work.root, 0, 'save');
	await expect(dialog).toHaveCount(0, wait);
	await expect(approve).toBeDisabled();
	await expect(page.locator('[data-notice]').getByRole('button', { name: '다시 읽기' })).toBeFocused();
	expect(await site.head()).toBe(initial);
	expect(lands).toBe(0);
});

test('합칠 범위를 본 채로 편집권이 바뀌거나 실험이 보관되면 이유를 알리고 다시 읽기로 돌아온다', async ({ page, site }) => {
	await site.start(600_000);
	const work = await site.take('handoff');
	await writeFile(join(work.root, DECK_FILE), deck('실험 덱'));
	await site.command(work.root, 0, 'save');
	const initial = await site.head();
	let lands = 0;
	page.on('request', (request) => {
		if (request.method() === 'POST' && request.url().endsWith('/api/experiments') && request.postDataJSON().action === 'land') lands++;
	});
	await page.goto(work.url + 'changes');
	const dialog = page.getByRole('dialog', { name: '라이브에 합치기', exact: true });
	const notice = page.locator('[data-notice]');
	const retry = notice.getByRole('button', { name: '다시 읽기' });
	const approve = page.locator('[data-approve]:visible');
	const open = async () => {
		await expect(approve).toBeEnabled(wait);
		await approve.press('Enter');
		await expect(dialog.getByRole('button', { name: '실험 전체 합치기' })).toBeEnabled();
	};
	await open();
	const endpoint = site.url + '/api/experiments';
	const tag = (await fetch(endpoint + '?name=handoff')).headers.get('etag');
	const taken = await fetch(endpoint, {
		method: 'POST', headers: { origin: site.url, 'if-match': tag ?? '', 'content-type': 'application/json' },
		body: JSON.stringify({ action: 'take', name: 'handoff' })
	});
	expect(taken.ok, await taken.text()).toBe(true);
	await expect(dialog).toBeHidden(wait);
	await expect(notice).toContainText('편집권이 바뀌었습니다. 다시 읽어 주세요.');
	await expect(retry).toBeFocused();
	await expect(approve).toBeDisabled();
	await page.keyboard.press('Enter');
	await open();
	const preview = await site.command(site.root, 0, 'drop', 'handoff', '--preview');
	const token = /--confirm ([a-f0-9]{64})/.exec(preview)?.[1];
	if (!token) throw new Error(preview);
	await site.command(site.root, 0, 'drop', 'handoff', '--confirm', token);
	await expect(dialog).toBeHidden(wait);
	await expect(notice).toContainText('실험을 찾지 못했습니다.');
	await expect(retry).toBeFocused();
	await expect(approve).toBeDisabled();
	expect(lands).toBe(0);
	expect(await site.head()).toBe(initial);
});

test('범위 승인 뒤 서버가 이전 판을 거절하면 다시 읽기로 돌아오되 이미 옮긴 초점을 지킨다', async ({ page, site }) => {
	await site.start(600_000);
	const work = await site.take('late');
	const file = join(work.root, DECK_FILE);
	await writeFile(file, deck('실험 덱'));
	await site.command(work.root, 0, 'save');
	const initial = await site.head();
	const approve = page.locator('[data-approve]:visible');
	const dialog = page.getByRole('dialog', { name: '라이브에 합치기', exact: true });
	const notice = page.locator('[data-notice]');
	const retry = notice.getByRole('button', { name: '다시 읽기' });
	const copy = page.getByRole('button', { name: '부탁할 글 복사' });
	let lands = 0;
	page.on('request', (request) => {
		if (request.method() === 'POST' && request.url().endsWith('/api/experiments') && request.postDataJSON().action === 'land') lands++;
	});
	await page.goto(work.url + 'changes');
	for (const moved of [false, true]) {
		await expect(approve).toBeEnabled(wait);
		await approve.press('Enter');
		// 확인창이 닫힌 뒤 서버가 승인을 받기 전에 실험을 저장해 실제 412를 일으킨다.
		await page.route('**/api/experiments', async (route) => {
			await expect(dialog).toHaveCount(0);
			if (moved) await copy.focus();
			await writeFile(file, deck(moved ? '세 번째 판' : '두 번째 판'));
			await site.command(work.root, 0, 'save');
			await route.continue();
		}, { times: 1 });
		const denied = page.waitForResponse((r) => r.url().endsWith('/api/experiments') && r.request().method() === 'POST');
		await dialog.getByRole('button', { name: '실험 전체 합치기' }).press('Enter');
		expect((await denied).status()).toBe(412);
		await expect(notice).toContainText('내용이 바뀌었습니다. 다시 보세요.', wait);
		await expect(moved ? copy : retry).toBeFocused();
		await expect(approve).toBeDisabled();
		await retry.click();
		await expect(notice).toHaveCount(0, wait);
	}
	expect(lands).toBe(2);
	expect(await site.head()).toBe(initial);
});

test('비교에서 충돌한 실험을 바로 열어 해결하고, 메모와 슬라이드 위치를 지킨 채 새 범위를 확인한다', async ({ page, site }) => {
	await site.start(600_000);
	const work = await site.take('crossed');
	// 덱 제목은 그대로 두고 한 슬라이드의 같은 값을 다르게 고친다.
	const slide = (title: string) => deck(title).replace(JSON.stringify(title), JSON.stringify(ORIGINAL_TITLE));
	await writeFile(join(work.root, DECK_FILE), slide('실험의 선택'));
	await site.command(work.root, 0, 'save');
	await page.goto(work.url);
	expect(await page.evaluate(async ({ path, body }) => {
		const tag = (await fetch(path)).headers.get('etag');
		if (!tag) return null;
		return (await fetch(path, { method: 'PUT', body, headers: { 'if-match': tag, 'content-type': 'application/json' } })).status;
	}, { path: '/api/decks/' + DECK, body: slide('라이브의 선택') })).toBe(204);
	const live = await site.head();

	await page.setViewportSize({ width: 390, height: 844 });
	const url = work.url + 'changes?deck=' + DECK + '&segment=card&beat=0';
	await page.goto(url);
	const draft = page.getByRole('textbox', { name: '고칠 점' });
	const approve = page.locator('[data-approve]:visible');
	const manage = page.getByRole('dialog', { name: '실험 관리' });
	const action = (name: string) => manage.getByRole('button', { name, exact: true });
	const opener = page.locator('[data-notice]').getByRole('button', { name: '실험 관리 열기' });
	await expect(opener).toBeVisible(wait);
	await expect(approve).toBeDisabled();
	await draft.fill('합치기 전에 한 번 더 확인해 주세요.');
	await opener.tap();
	await expect(manage).toContainText('crossed', wait);
	await expect(action('라이브에 합치기')).toHaveCount(0);
	await action('허브에서 편집하기').tap();
	await action('허브에서 편집하기 확인').tap();
	await action('라이브 변경 가져오기').tap(wait);
	await expect(manage).toContainText('남은 충돌 1개', wait);
	await manage.getByRole('combobox', { name: '1번 슬라이드' }).selectOption('ours');
	await action('장별 선택 적용').tap();
	await action('해결 내용 저장').tap(wait);
	await expect(manage).toContainText('처음 두 커밋을 합쳐 저장했습니다.', wait);
	await action('변경 비교로 돌아가기').tap();
	await expect(manage).toHaveCount(0);
	await expect(approve).toBeEnabled(wait);
	await expect(page).toHaveURL(url);
	await expect(draft).toHaveValue('합치기 전에 한 번 더 확인해 주세요.');
	await expect(page.locator('[data-values]')).toContainText('실험의 선택');
	await expect(opener).toHaveCount(0);
	await approve.tap();
	const confirm = page.getByRole('dialog', { name: '고칠 점을 보내지 않고 합칠까요?' });
	await expect(confirm).toContainText('적어 둔 고칠 점 1개는 사라집니다.');
	await expect(confirm).toContainText('반영할 파일 3개');
	await confirm.getByRole('button', { name: '취소' }).tap();
	await expect(approve).toBeFocused();
	await expect(draft).toHaveValue('합치기 전에 한 번 더 확인해 주세요.');
	expect(await site.head()).toBe(live);
});
