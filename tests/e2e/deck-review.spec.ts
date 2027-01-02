/** 실험의 비교 화면. 공개 예제의 사본에서 만든 실험을 빌드한 허브로 열어, 견주고 돌려보내고 합친다. */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import type { DeckJson, SegmentJson } from '../../src/slices/deck-editing/index.ts';
import type { ChangesJson } from '../../src/slices/deck-review/changes.wire.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { hydrated } from '../helpers/hub-screen.ts';
import { clipboard } from '../helpers/library-e2e.ts';
import { cards, editPages, editScene, open, SCENE, test, type Trial } from './deck-review-fixture.ts';

test.setTimeout(240_000);
const SLOW = { timeout: 60_000 };

const shown = (page: Page) => page.locator(':visible');
const notice = (page: Page) => page.locator('[data-notice]');
const approve = (page: Page) => page.locator('[data-approve]:visible');
const row = (page: Page, id: string) => page.locator(`[data-change="${id}"]`);
const field = (page: Page) => page.getByRole('textbox', { name: '고칠 점' });
const back = (page: Page, count: number) => page.getByRole('button', { name: `고칠 점 ${count}개 요청으로 저장` }).and(shown(page));
const again = (page: Page) => notice(page).getByRole('button', { name: '다시 읽기' }).click();
const ask = (page: Page) => page.getByRole('button', { name: '부탁할 글 복사' }).and(shown(page));
const copy = (page: Page) => ask(page).click();
const leave = async (page: Page, text: string) => {
	await field(page).fill(text);
	await page.getByRole('button', { name: '남기기' }).click();
};
async function drawn(page: Page, sides = ['now', 'next']) {
	for (const side of sides) await expect(page.locator(`[data-side=${side}] [data-picture]`)).toHaveAttribute('data-picture', 'ready', SLOW);
}
const changed = (deck: DeckJson, more: Record<string, Partial<SegmentJson>>): DeckJson =>
	({ ...deck, segments: deck.segments.map((item) => ({ ...item, ...more[item.id] })) });
async function compareAt(page: Page, url: string): Promise<ChangesJson> {
	const response = await page.request.get(url);
	await expect(response).toBeOK();
	return response.json();
}
async function retitle(trial: Trial, id: string, title: string) {
	await trial.write('cards', changed(await trial.read('cards'), { [id]: { props: { title } } }));
}
async function requests(root: string, deck: string) {
	const folder = join(root, 'decks', deck, 'requests');
	const files = (await readdir(folder)).filter((name) => name.endsWith('.json'));
	return Promise.all(files.map(async (name): Promise<unknown> => JSON.parse(await readFile(join(folder, name), 'utf8'))));
}

test('실험의 메뉴와 창에서 열어 구간을 넘기며 그림과 바뀐 값을 견준다', async ({ page, context, site }) => {
	const trial = await site.take('tour');
	await editPages(trial);
	await trial.save();
	await page.goto(site.url + '/w/tour/decks');
	await hydrated(page);
	await expect(page.getByRole('link', { name: '변경 비교', exact: true })).toHaveAttribute('href', '/w/tour/changes');
	await expect(page.getByRole('link', { name: '라이브로 이동', exact: true })).toHaveAttribute('href', '/decks');
	await page.getByTestId('workspace-menu').click();
	await page.getByRole('menuitem', { name: '바뀐 슬라이드 보기' }).click();
	await expect(page).toHaveURL(site.url + '/w/tour/changes');
	await expect(page.locator('[data-summary]')).toHaveText('슬라이드 6장이 바뀌었습니다.', SLOW);
	await expect(page.locator('[data-change]')).toHaveCount(6);
	for (const [id, text] of Object.entries({
		cover: '바뀐 슬라이드 · 내용', life: '바뀐 슬라이드 · 내용, 노트', 'rule-30': '바뀐 슬라이드 · 순서 바뀜 · 내용, 글자·위치', 'rule-90': '삭제한 슬라이드', four: '새 슬라이드',
		closing: '바뀐 슬라이드 · 노트'
	})) await expect(row(page, id)).toContainText(text);
	// 라이브의 마지막 커밋은 다른 덱의 저장이다. 그래도 두 쪽의 그림이 모두 나온다.
	await drawn(page);
	await expect(page.locator('[data-review=cover]')).toBeVisible();

	await page.getByTestId('workspace-menu').click();
	await page.getByRole('menuitem', { name: '실험 관리' }).click();
	const manage = page.getByRole('dialog', { name: '실험 관리' });
	await manage.getByRole('button', { name: '변경 비교로 돌아가기' }).click(SLOW);
	await expect(manage).toHaveCount(0);

	// 창을 닫으면 초점이 메뉴 단추로 돌아가고, 거기서는 방향키가 메뉴를 연다.
	await page.getByRole('heading', { name: '세포 자동자를 알린 글 세 편' }).click();
	await page.keyboard.press('ArrowDown');
	await expect(page.locator('[data-review=life]')).toBeVisible();
	const stops = page.getByRole('group', { name: '장면', exact: true });
	await expect(stops).toContainText('장면 1 / 3');
	await page.keyboard.press('ArrowRight');
	await expect(stops).toContainText('장면 2 / 3');
	const path = page.getByRole('navigation', { name: '현재 경로' });
	await expect(path.getByRole('link', { name: '덱', exact: true })).toHaveAttribute('href', '/w/tour/decks');
	await expect(path.getByRole('link', { name: /3번 편집/ })).toHaveAttribute('href', '/w/tour/decks/pages/edit?segment=life&beat=1');
	await expect(page).toHaveURL(/\?deck=pages&segment=life&beat=1$/);
	await drawn(page);
	const [popup] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: '실험 발표로 열기' }).click()]);
	await expect(popup).toHaveURL(/\/w\/tour\/decks\/pages\/present#s=[0-9a-f]{32}&at=3$/);
	await expect(popup.getByText('산 칸은 이웃이 둘이나 셋이면 살아남는다')).toBeAttached(SLOW);
	await popup.close();

	// 이 화면을 여는 링크를 이 화면에서 다시 눌러도 보던 자리가 주소에 남는다.
	const cleared = page.waitForEvent('framenavigated', (frame) => frame === page.mainFrame() && new URL(frame.url()).search === '');
	await page.getByTestId('workspace-menu').click();
	await page.getByRole('menuitem', { name: '바뀐 슬라이드 보기' }).click();
	await cleared;
	await expect(page).toHaveURL(/\?deck=pages&segment=life&beat=1$/);
	await expect(stops).toContainText('장면 2 / 3');

	await row(page, 'rule-30').click();
	const values = page.locator('[data-values]');
	await expect(values).toContainText('요점 2');
	await expect(values.locator('[data-value=old] mark')).toHaveText(['곧', '손대지 않음', '4번째']);
	await expect(values.locator('[data-value=new] mark')).toHaveText(['그대로', '단 비율 40:60', '5번째']);
	await drawn(page);
	const side = page.getByRole('radio', { name: '나란히' });
	const over = page.getByRole('radio', { name: '겹쳐 보기' });
	const fill = (button: typeof over) => button.evaluate((node) => getComputedStyle(node).backgroundColor);
	const selected = await fill(side);
	expect(await fill(over)).not.toBe(selected);
	await over.click();
	await expect(over).toBeChecked();
	await expect(over.locator('svg')).toBeVisible();
	await expect.poll(() => fill(over)).toBe(selected);
	const [now, next] = ['now', 'next'].map((side) => page.locator(`[data-side=${side}] img`));
	await expect(now).toBeHidden();
	await expect(next).toBeVisible();
	await page.getByRole('button', { name: '라이브 보기' }).click();
	await expect(now).toBeVisible();
	await expect(next).toBeHidden();
	await page.getByRole('radio', { name: '나란히' }).click();

	await row(page, 'rule-90').click();
	await expect(path.getByRole('link', { name: /덱 편집/ })).toHaveAttribute('href', '/w/tour/decks/pages/edit');
	await expect(page.locator('[data-side=next] [data-missing]')).toHaveText('실험에 없는 슬라이드입니다.');
	await drawn(page, ['now']);
	await row(page, 'four').click();
	await expect(page.locator('[data-side=now] [data-missing]')).toHaveText('라이브에 없는 슬라이드입니다.');
	await drawn(page, ['next']);
	await page.reload();
	await expect(page.locator('[data-review=four]')).toBeVisible(SLOW);
});

test('컴포넌트를 읽는 동안 비교 화면에서 연 실험 관리도 누르지 않고 합칠 수 있게 된다', async ({ page, site }) => {
	const trial = await site.take('waiting');
	await retitle(trial, 'first', '기다린 뒤 합칠 제목');
	await trial.save();
	let waiting = true;
	let after = 0;
	await page.route('**/api/w/waiting/changes', async (route) => {
		// 관리 창이 풀린 것을 안 뒤, 비교 화면이 따라 읽는 첫 조회는 실패한다.
		if (!waiting && ++after === 2) return route.fulfill({ status: 503, json: { message: '잠시 읽지 못했습니다.' } });
		const response = await route.fetch();
		const body = await response.json();
		await route.fulfill({ response, json: waiting ? { ...body, blocks: [{ code: 'build', waiting: true, message: '아직 읽는 중입니다.' }] } : body });
	});
	await page.goto(site.url + '/w/waiting/changes');
	await expect(notice(page)).toContainText('아직 읽는 중입니다.', SLOW);
	await page.getByTestId('workspace-menu').click();
	await page.getByRole('menuitem', { name: '실험 관리' }).click();
	const manage = page.getByRole('dialog', { name: '실험 관리' });
	await expect(manage).toContainText('자동으로 다시 확인합니다.', SLOW);
	// 빌드가 끝났다는 알림을 놓쳐도 비교 화면까지 따라온다.
	waiting = false;
	await manage.getByRole('button', { name: '라이브에 합치기' }).click(SLOW);
	expect(after).toBeGreaterThan(2);
	await expect(page.getByRole('dialog')).toContainText('실험 전체 합치기');
});

test('기다리던 빌드가 실패하면 비교 화면이 다시 읽지 못해도 실험 관리가 까닭을 바로 알린다', async ({ page, site }) => {
	const trial = await site.take('broken');
	await retitle(trial, 'first', '빌드를 기다리는 제목');
	await trial.save();
	let waiting = true;
	let after = 0;
	await page.route('**/api/w/broken/changes', async (route) => {
		if (!waiting && ++after > 1) return route.fulfill({ status: 503, json: { message: '잠시 읽지 못했습니다.' } });
		const response = await route.fetch();
		const block = waiting ? { code: 'build', waiting: true, message: '아직 읽는 중입니다.' } : { code: 'build', message: '마지막 빌드가 실패했습니다.' };
		await route.fulfill({ response, json: { ...await response.json(), blocks: [block] } });
	});
	await page.goto(site.url + '/w/broken/changes');
	await expect(notice(page)).toContainText('아직 읽는 중입니다.', SLOW);
	await page.getByTestId('workspace-menu').click();
	await page.getByRole('menuitem', { name: '실험 관리' }).click();
	const manage = page.getByRole('dialog', { name: '실험 관리' });
	await expect(manage).toContainText('자동으로 다시 확인합니다.', SLOW);
	waiting = false;
	await expect(manage).toContainText('마지막 빌드가 실패했습니다.', { timeout: 15_000 });
	await expect(manage).not.toContainText('자동으로 다시 확인합니다.');
	await expect(manage.getByRole('button', { name: '라이브에 합치기' })).toHaveCount(0);
});

test('장면 코드만 바뀐 구간은 멈춘 화면이 같으면 접고, 다르면 처음 다른 멈춤점에서 연다', async ({ page, context, site }) => {
	const trial = await site.take('code');
	await editScene(trial);
	await trial.save();
	await open(page, site, 'code');
	await expect(page.locator('[data-summary]')).toHaveText('슬라이드 4장이 바뀌었습니다. 그 가운데 3장은 멈춘 장면이 같습니다.', SLOW);
	const folded = page.locator('[data-folded]');
	await expect(folded.locator('summary')).toHaveText('멈춘 장면이 같은 슬라이드 3장');
	await expect(row(page, 'first')).toBeHidden();
	await expect(page.locator('[data-review=late]')).toContainText('바뀐 슬라이드 · 컴포넌트 · 2번째 장면부터 다름');
	await expect(page.getByRole('group', { name: '장면', exact: true })).toContainText('장면 2 / 3');
	const [popup] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: '실험 발표로 열기' }).click()]);
	await expect(popup.getByText('두 번째 화면에만 있는 글')).toBeVisible(SLOW);
	await popup.close();
	await folded.locator('summary').click();
	await row(page, 'second').click();
	await expect(page.locator('[data-review=second]')).toContainText('멈춘 장면은 같음');
	await drawn(page);

	// 고른 구간은 접히더라도 그 자리에 있고, 접힌 묶음이 펼쳐진다.
	await page.reload();
	await expect(page.locator('[data-summary]')).toContainText('3장은 멈춘 장면이 같습니다.', SLOW);
	await expect(page.locator('[data-review=second]')).toBeVisible();
	await expect(row(page, 'second')).toBeVisible();
});

test('장면을 새로 짓는 동안에는 앞 세대의 그림으로 견주거나 접지 않고, 다 지으면 새 그림으로 견준다', async ({ page, site }) => {
	const trial = await site.take('building');
	await open(page, site, 'building');
	const release = site.holdBuilds();
	try {
		// 장면 파일만 저장해도 보던 화면에 알린다.
		await editScene(trial);
		await trial.save();
		await expect(notice(page)).toContainText('내용이 바뀌었습니다. 다시 보세요.', SLOW);
		await again(page);
		await expect(page.locator('[data-block=build]')).toBeVisible(SLOW);
		await expect(page.locator('[data-change]')).toHaveCount(4);
		await drawn(page);
		await expect(page.locator('[data-summary]')).toHaveText('슬라이드 4장이 바뀌었습니다.');
		await expect(page.locator('[data-folded]')).toHaveCount(0);
		await expect(approve(page)).toBeDisabled();
	} finally {
		await release();
	}
	await expect(page.locator('[data-summary]')).toHaveText('슬라이드 4장이 바뀌었습니다. 그 가운데 3장은 멈춘 장면이 같습니다.', SLOW);
	await expect(page.locator('[data-review=late]')).toContainText('2번째 장면부터 다름');
	await expect(notice(page)).toHaveCount(0);
	await expect(approve(page)).toBeEnabled();
	await page.locator('[data-point-request]').click();
	const picture = page.locator('[data-point-picture=next]');
	await expect(picture.locator('[data-picture-input]')).toBeVisible(SLOW);
	await expect(picture.frameLocator('iframe').getByText('두 번째 화면에만 있는 글')).toBeVisible(SLOW);
});

test('고칠 점을 여러 구간에 적어 두고 한 커밋으로 돌려보낸다', async ({ page, site }) => {
	const copies = await clipboard(page);
	const trial = await site.take('notes');
	await editPages(trial);
	await trial.save();
	const seen = await site.head(trial.root);
	await open(page, site, 'notes', '?deck=pages&segment=life&beat=1');
	await expect(back(page, 1)).toHaveCount(0);
	await leave(page, '첫 줄을 나눠 주세요.\n<b>글자는 그대로 두세요.</b>');
	await expect(row(page, 'life')).toContainText('고칠 점 1개');
	await row(page, 'rule-90').click();
	await leave(page, '이 구간은 남겨 주세요.');
	await row(page, 'four').click();
	await field(page).fill('아직 쓰는 글');

	await page.reload();
	await expect(field(page)).toHaveValue('아직 쓰는 글', SLOW);
	await expect(back(page, 2)).toBeVisible();
	await copy(page);
	await expect.poll(() => copies).toHaveLength(1);
	expect(copies[0]).toContain('고칠 점 2개입니다.\n1. pages 덱 3번 슬라이드 「생명 게임의 규칙은 두 줄이다」(life) 2번째 장면\n   첫 줄을 나눠 주세요.');

	// 적은 글을 두고 합치려 하면 먼저 묻는다.
	await approve(page).click();
	const asking = page.getByRole('dialog', { name: '고칠 점을 보내지 않고 합칠까요?' });
	await expect(asking).toContainText('적어 둔 고칠 점 3개는 사라집니다.');
	await asking.getByRole('button', { name: '취소' }).click();
	await expect(asking).toHaveCount(0);

	await back(page, 2).click();
	const sent = page.getByRole('dialog', { name: '고칠 점을 요청으로 남겼습니다.' });
	await expect(sent.locator('[data-ask]')).toContainText('<b>글자는 그대로 두세요.</b>', SLOW);
	await sent.getByRole('button', { name: '글 복사' }).click();
	await expect.poll(() => copies).toHaveLength(2);
	expect(copies[1]).toMatch(/^실험 notes에서 고칠 점 2개를 요청으로 남겼습니다\./);
	await page.keyboard.press('Escape');
	await expect(sent).toHaveCount(0);

	const git = gitIn(trial.root);
	expect((await git('log', '--format=%s', seen + '..HEAD')).trim()).toBe('요청 2개 등록');
	expect((await git('status', '--porcelain')).trim()).toBe('');
	const written = await requests(trial.root, 'pages');
	expect(written).toHaveLength(2);
	expect(written).toContainEqual(expect.objectContaining({
		target: { segment: 'life', beat: 0.5 }, text: '첫 줄을 나눠 주세요.\n<b>글자는 그대로 두세요.</b>'
	}));
	// 지운 구간의 글은 남아 있는 이웃 구간으로 간다.
	expect(written).toContainEqual(expect.objectContaining({
		text: expect.stringMatching(/^삭제된 슬라이드 [^\n]*\(rule-90\)에 대한 요청입니다\.\n\n이 구간은 남겨 주세요\.$/)
	}));
	// 제가 만든 커밋으로는 다시 보라고 하지 않고, 보내지 않은 글만 남는다.
	await expect(approve(page)).toBeEnabled(SLOW);
	await expect(notice(page)).toHaveCount(0);
	await expect(page.locator('[data-note]')).toHaveCount(0);
	await expect(field(page)).toHaveValue('아직 쓰는 글');
	const outside = page.locator('[data-outside]');
	await outside.locator('summary').first().click();
	const request = outside.getByRole('link').filter({ hasText: '첫 줄을 나눠 주세요.' });
	await expect(request).toContainText('요청 · 열림');
	await expect(request).toHaveAttribute('href', /^\/w\/notes\/requests\?request=[a-f0-9-]+&deck=pages$/);
	await expect(outside.locator('code').first()).toBeHidden();
});

/** 실제로 그린 제목의 글자 영역을 눌러 실험의 첫 표시로 고른다. */
async function markLifeTitle(page: Page) {
	const preview = page.locator('[data-point-picture] iframe');
	const picker = page.locator('[data-picture-input]');
	const heading = preview.contentFrame().getByText('생명 게임의 규칙은 두 줄이다', { exact: true });
	const position = await heading.evaluate((element) => {
		const range = document.createRange();
		range.selectNodeContents(element);
		const bounds = range.getBoundingClientRect();
		return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
	});
	await picker.click({ position });
	const candidates = page.locator('[data-picture-choices]');
	await expect(candidates.or(page.locator('[data-review-mark="1"]'))).toBeVisible();
	if (await candidates.isVisible()) await candidates.locator('[data-picture-candidate]').filter({ hasText: '생명 게임의 규칙은 두 줄이다' }).click();
	await expect(field(page)).toHaveValue('①');
	await expect(page.locator('[data-review-mark="1"]')).toContainText('생명 게임의 규칙은 두 줄이다');
}

test('겹쳐 보기에서 가리킨 실험과 라이브 참고를 넘기고 새로 고쳐도 원래 멈춤점에 함께 남긴다', async ({ page, site }) => {
	const copies = await clipboard(page);
	const trial = await site.take('pointing');
	await editPages(trial);
	await trial.save();
	const revision = await site.head(site.repo.root);
	await open(page, site, 'pointing', '?deck=pages&segment=life&beat=1');
	await drawn(page);
	const preview = page.locator('[data-point-picture] iframe');
	const picker = page.locator('[data-picture-input]');
	await field(page).press('r');
	await expect(preview).toHaveCount(0);
	await field(page).fill('');
	await page.getByRole('radio', { name: '겹쳐 보기' }).click();
	await page.keyboard.press('Shift+r');
	await expect(preview).toHaveCount(0);
	await page.keyboard.press('r');
	await expect(picker).toBeVisible(SLOW);
	await expect(preview).toHaveAttribute('data-drawn-stop', '3');
	await expect(page.getByRole('button', { name: '라이브 보기' })).toHaveCount(0);
	await markLifeTitle(page);
	await page.getByRole('radio', { name: '라이브 참고' }).click();
	await expect(page.locator('[data-point-picture=now] [data-picture-input]')).toBeVisible(SLOW);
	await expect(preview).toHaveCount(1);
	await picker.hover({ position: { x: 30, y: 25 } });
	await page.mouse.down();
	await expect(page.getByRole('radio', { name: '실험', exact: true })).toBeDisabled();
	await expect(page.getByRole('button', { name: '남기기' })).toBeDisabled();
	await expect(page.getByRole('button', { name: '다음 장면' })).toBeDisabled();
	await picker.hover({ position: { x: 120, y: 85 } });
	await page.mouse.up();
	await expect(page.getByRole('button', { name: '남기기' })).toBeEnabled();
	await expect(page.locator('[data-review-mark="2"]')).toContainText('라이브 참고 · ② 영역만 표시');
	await field(page).fill('①을 ②처럼 줄여 주세요.');
	await page.keyboard.press('Escape');
	await expect(preview).toHaveCount(0);
	await expect(page.getByRole('radio', { name: '겹쳐 보기' })).toBeChecked();
	await page.getByRole('button', { name: '다음 장면' }).click();
	await expect(page).toHaveURL(/beat=2$/);
	// 라이브에서 다른 구간을 고쳤다. 비교와 탭을 다시 읽어도 같은 그림의 번호를 열고 처음 고른 커밋을 보낸다.
	await site.edit(null, 'pages', (deck) => changed(deck, { density: { notes: '라이브에서만 고친 다른 구간' } }));
	await expect(notice(page)).toContainText('내용이 바뀌었습니다. 다시 보세요.', SLOW);
	await again(page);
	await expect(page.locator('[data-point-draft] [data-review-mark="2"] button[title="그림에서 다시 고르기"]')).toBeVisible(SLOW);
	await page.reload();
	await expect(page.locator('[data-point-draft]')).toContainText('실험 2번째 장면에 남길 메모', SLOW);
	await expect(field(page)).toHaveValue('①을 ②처럼 줄여 주세요.');
	await page.getByRole('button', { name: '남기기' }).click();
	await expect(page.locator('[data-note]')).toContainText('2번째 장면');
	await page.locator('[data-note] [data-review-mark="1"] button').click();
	await expect(page.locator('[data-picture-mark="1"]')).toBeVisible(SLOW);
	await expect(picker).toHaveCount(0);
	await expect(page).toHaveURL(/beat=1$/);
	await page.keyboard.press('Escape');
	await page.locator('[data-note] [data-review-mark="2"] button').click();
	await expect(page.locator('[data-point-picture=now] [data-picture-mark="2"]')).toBeVisible(SLOW);
	await page.keyboard.press('Escape');
	await row(page, 'rule-90').click();
	await expect(page.locator('[data-point-request]')).toHaveCount(0);
	await copy(page);
	await expect.poll(() => copies[0]).toContain('props/title');
	await back(page, 1).click();
	await expect(page.locator('[data-ask]')).toContainText('라이브 참고 · ② 영역만 표시', SLOW);
	await expect(page.locator('[data-ask]')).toContainText('props/title');
	expect(await requests(trial.root, 'pages')).toMatchObject([{
		text: '①을 ②처럼 줄여 주세요.', target: {
			segment: 'life', beat: 0.5, marks: [{ n: 1, object: { from: '/title' } }],
			reference: { segment: 'life', beat: 0.5, revision, marks: [{ n: 2, region: { w: expect.any(Number) } }] }
		}
	}]);
});

test('돌려보낼 때 함께 저장된 장면 수정은 다시 본 뒤에 승인하게 한다', async ({ page, site }) => {
	const trial = await site.take('along');
	await editScene(trial);
	await trial.save();
	// 알림이 끊겨 파일이 다시 바뀐 것을 모르는 화면이다. 바뀐 구간의 목록도 그대로다.
	await page.route('**/events', (route) => route.abort());
	await open(page, site, 'along', '?deck=cards&segment=late');
	await leave(page, '글을 줄여 주세요.');
	const file = join(trial.root, SCENE);
	await writeFile(file, (await readFile(file, 'utf8')).replace('두 번째 화면에만 있는 글', '아직 보지 못한 글'));
	await back(page, 1).click();
	const sent = page.getByRole('dialog', { name: '고칠 점을 요청으로 남겼습니다.' });
	await expect(sent).toBeVisible(SLOW);
	await expect(notice(page)).toContainText('내용이 바뀌었습니다. 다시 보세요.', SLOW);
	await expect(approve(page)).toBeDisabled();
	// 돌려보내는 단추는 사라졌으므로 늘 있는 단추로 초점이 간다.
	await page.keyboard.press('Escape');
	await expect(sent).toHaveCount(0);
	await expect(ask(page)).toBeFocused();
	expect(await gitIn(trial.root)('log', '-2', '--format=%s')).toBe('요청 1개 등록\n실험 작업 사본 저장\n');
});

test('다시 읽어도 보던 덱과 구간에 머물고, 목록에서 빠진 구간에 쓰던 글도 보고 지운다', async ({ page, site }) => {
	const trial = await site.take('stay');
	const pages = await trial.read('pages');
	await trial.write('pages', changed(pages, { life: { notes: '고친 노트' }, closing: { notes: '고친 노트' } }));
	await trial.save();
	await open(page, site, 'stay');
	await row(page, 'closing').click();
	await field(page).fill('맺는 말에 쓰던 글');

	// 이름이 앞서는 덱과, 구간의 이름이 그 덱과 같은 사본이 함께 바뀐다.
	await retitle(trial, 'first', '원래 덱에서 고친 제목');
	await mkdir(join(trial.root, 'decks/cards-copy'));
	await trial.write('cards-copy', { ...cards, id: 'cards-copy', title: '카드 묶음 사본' });
	await trial.save();
	await expect(notice(page)).toContainText('내용이 바뀌었습니다. 다시 보세요.', SLOW);
	await again(page);
	const decks = page.getByRole('combobox', { name: '바뀐 덱' });
	await expect(decks).toHaveValue('pages', SLOW);
	await expect(page.locator('[data-review=closing]')).toBeVisible();
	await expect(field(page)).toHaveValue('맺는 말에 쓰던 글');

	// 덱을 바꾸면 이름이 같은 구간의 줄에 앞 덱의 그림이 남지 않는다.
	const picture = row(page, 'first').locator('img');
	await page.route('**/decks/cards-copy/thumbnails/**', (route) => route.fulfill({ status: 404 }));
	await decks.selectOption('cards');
	await expect(picture).toBeVisible(SLOW);
	await decks.selectOption('cards-copy');
	await expect(page.locator('[data-change]')).toHaveCount(4);
	await expect(picture).toHaveCount(0);

	await trial.write('pages', pages);
	await trial.save();
	await expect(notice(page)).toContainText('내용이 바뀌었습니다. 다시 보세요.', SLOW);
	await again(page);
	await expect(decks).toHaveValue('cards-copy', SLOW);
	const strays = page.locator('[data-strays]');
	await expect(strays).toContainText(/남기지 않은 글\s*맺는 말에 쓰던 글/);
	await strays.getByRole('button', { name: '고칠 점 삭제' }).click();
	await expect(strays).toHaveCount(0);
});

async function openWarning(page: Page) {
	// 첫 응답만 대신해 키보드로 확인창을 연다. 다음 합치기 요청은 시험마다 따로 확인한다.
	await page.route('**/api/experiments', (route) => route.request().method() === 'POST'
		? route.fulfill({ status: 409, json: { state: 'warning', token: 'a'.repeat(64), message: '덱 cards · 2번 · sample-card' } })
		: route.continue(), { times: 1 });
	await expect(approve(page)).toBeEnabled(SLOW);
	const sent = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/api/experiments'));
	await approve(page).press('Enter');
	const warning = page.getByRole('heading', { name: '컴포넌트가 빠집니다' });
	await expect(warning).toBeFocused();
	return (await sent).headers()['if-match'];
}

test('누락 확인 중 편집권만 바뀌면 그 까닭을 알리고 키보드로 다시 읽을 수 있다', async ({ page, site }) => {
	const trial = await site.take('handoff');
	await retitle(trial, 'second', '두 번째 카드');
	await trial.save();
	await open(page, site, 'handoff');
	const tag = await openWarning(page);
	const warning = page.getByRole('heading', { name: '컴포넌트가 빠집니다' });
	const taken = await site.send('/api/experiments', 'POST', JSON.stringify({ action: 'take', name: 'handoff' }), { 'if-match': tag });
	expect(taken.ok, await taken.text()).toBe(true);
	await expect(warning).toBeHidden(SLOW);
	await expect(notice(page)).toContainText('편집권이 바뀌었습니다. 다시 읽어 주세요.');
	await expect(notice(page)).not.toContainText('내용이 바뀌었습니다.');
	const retry = notice(page).getByRole('button', { name: '다시 읽기' });
	await expect(retry).toBeFocused();
	expect(await retry.evaluate((button) => button.matches(':focus-visible'))).toBe(true);
	await expect(approve(page)).toBeDisabled();
	await page.keyboard.press('Enter');
	await expect(notice(page)).toHaveCount(0, SLOW);
	await expect(approve(page)).toBeEnabled(SLOW);
});

test('편집권이 한 바퀴 돌아온 뒤 확인이 늦게 거절되면 다시 읽기로 돌아온다', async ({ page, site }) => {
	const name = 'returned-owner';
	const trial = await site.take(name);
	await retitle(trial, 'second', '두 번째 카드');
	await trial.save();
	// 확인 요청이 먼저 가게 구독을 보류한다. 두 번의 인계와 거절은 실제 허브에 맡긴다.
	await page.route('**/events', () => {});
	await open(page, site, name);
	const compare = async () => (await fetch(site.url + '/api/w/' + name + '/changes')).json();
	const tag = await openWarning(page);
	const before = await compare();
	expect(before).toMatchObject({ tag, owner: 'files' });
	let after = before;
	for (const action of ['take', 'give']) {
		const sent = await site.send('/api/experiments', 'POST', JSON.stringify({ action, name }), { 'if-match': after.tag });
		expect(sent.ok, await sent.text()).toBe(true);
		after = await compare();
	}
	expect(after.tag).not.toBe(tag);
	expect({ ...after, tag }).toEqual(before);
	const denied = page.waitForResponse((r) => r.url().endsWith('/api/experiments') && r.request().method() === 'POST');
	await page.route('**/api/experiments', async (route) => {
		await expect(page.locator('[role=dialog]')).toHaveCount(0);
		await route.continue();
	}, { times: 1 });
	await page.getByRole('button', { name: '그래도 합치기' }).press('Enter');
	expect((await denied).status()).toBe(412);
	await expect(notice(page)).toBeVisible(SLOW);
	await expect.soft(notice(page).getByRole('status')).toHaveText('다시 읽어 주세요.');
	const retry = notice(page).getByRole('button', { name: '다시 읽기' });
	await expect(retry).toBeFocused();
	expect(await retry.evaluate((button) => button.matches(':focus-visible'))).toBe(true);
	await expect(approve(page)).toBeDisabled();
	await page.keyboard.press('Enter');
	await expect(approve(page)).toBeEnabled(SLOW);
});

test('확인이 늦게 거절되고 비교를 읽지 못하면 초점을 돌려주되 옮긴 초점은 둔다', async ({ page, site }) => {
	const trial = await site.take('late-reply');
	await retitle(trial, 'second', '두 번째 카드');
	await trial.save();
	await page.route('**/events', () => {});
	await open(page, site, 'late-reply');
	for (const moved of [false, true]) {
		await openWarning(page);
		await page.route('**/api/w/late-reply/changes', (route) => route.fulfill({ status: 503, json: { message: '비교 읽기 실패' } }), { times: 1 });
		await page.route('**/api/experiments', async (route) => {
			await expect(page.locator('[role=dialog]')).toHaveCount(0);
			if (moved) await ask(page).focus();
			await route.fulfill({ status: 412, json: {} });
		}, { times: 1 });
		await page.getByRole('button', { name: '그래도 합치기' }).press('Enter');
		await expect(notice(page)).toContainText('비교 읽기 실패');
		await expect.soft(moved ? ask(page) : notice(page).getByRole('button', { name: '다시 읽기' })).toBeFocused();
		await again(page);
		await expect(approve(page)).toBeEnabled(SLOW);
	}
});

test('보는 동안 실험이 바뀌면 쓰던 글을 남긴 채 다시 보게 하고, 모르고 승인해도 합치지 않는다', async ({ page, site }) => {
	const trial = await site.take('moving');
	await retitle(trial, 'second', '처음 고친 제목');
	await trial.save();
	const live = await site.head(site.repo.root);
	const values = page.locator('[data-values]');
	await open(page, site, 'moving');
	await field(page).fill('쓰던 글');
	await expect(approve(page)).toBeEnabled();
	await retitle(trial, 'second', '다시 고친 제목');
	await trial.save();
	await expect(notice(page)).toContainText('내용이 바뀌었습니다. 다시 보세요.', SLOW);
	await expect(approve(page)).toBeDisabled();
	await expect(values).toContainText('처음 고친 제목');
	await expect(field(page)).toBeFocused();
	await expect(field(page)).toHaveValue('쓰던 글');
	await again(page);
	await expect(values).toContainText('다시 고친 제목', SLOW);
	await expect(field(page)).toHaveValue('쓰던 글');
	await expect(notice(page)).toHaveCount(0);

	// 알림이 끊겨 바뀐 줄 모르고 눌러도 서버가 막는다.
	await field(page).fill('');
	await page.route('**/events', (route) => route.abort());
	await page.reload();
	await expect(values).toContainText('다시 고친 제목', SLOW);
	await retitle(trial, 'second', '화면이 모르는 제목');
	await trial.save();
	await approve(page).click();
	await expect(notice(page)).toContainText('내용이 바뀌었습니다. 다시 보세요.', SLOW);
	await expect(approve(page)).toBeDisabled();
	expect(await site.head(site.repo.root)).toBe(live);
});

test('승인은 두 번 눌러도 한 번만 합치고, 파일 편집자는 같은 실험에서 이어서 저장한다', async ({ page, site }) => {
	const trial = await site.take('approve');
	await retitle(trial, 'third', '승인한 제목');
	await trial.save();
	await open(page, site, 'approve');
	let lands = 0;
	page.on('request', (request) => { if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/experiments') lands++; });
	await approve(page).dblclick();
	const landed = page.locator('[data-landed]');
	await expect(landed).toContainText('라이브에 합쳤습니다.', SLOW);
	await expect(landed).toContainText('슬라이드 1장이 라이브 덱에 들어갔습니다.');
	expect(lands).toBe(1);
	expect(await readFile(join(site.repo.root, 'decks/cards/deck.json'), 'utf8')).toContain('승인한 제목');
	await landed.getByRole('link', { name: '라이브 덱 열기' }).click();
	await expect(page).toHaveURL(/\/decks\/cards\/edit\?segment=third/);
	await retitle(trial, 'third', '이어서 고친 제목');
	await trial.save();
	expect((await gitIn(trial.root)('status', '--porcelain')).trim()).toBe('');
});

test('승인을 막는 까닭을 서버의 문장으로 보이고, 부탁할 글에 함께 담는다', async ({ page, site }) => {
	const copies = await clipboard(page);
	const blocked = async (name: string, code: string, text: string) => {
		await open(page, site, name);
		const block = page.locator(`[data-block=${code}]`);
		await expect(block).toContainText(text, SLOW);
		await expect(notice(page).getByRole('button', { name: '다시 읽기' })).toBeEnabled();
		await expect(approve(page)).toBeDisabled();
		return block.innerText();
	};
	const dirty = await site.take('dirty');
	await retitle(dirty, 'second', '저장하지 않은 제목');
	const reason = await blocked('dirty', 'dirty', 'hub save');
	await copy(page);
	await expect.poll(() => copies).toHaveLength(1);
	expect(copies[0]).toContain('라이브에 합칠 수 없는 까닭입니다.\n- ' + reason);
	await expect(page.locator('[data-empty]')).toBeVisible();

	const crossed = await site.take('crossed');
	await retitle(crossed, 'second', '실험의 제목');
	await crossed.save();
	await site.create('mixed');
	await site.edit('mixed', 'cards', (deck) => changed(deck, { late: { notes: '실험의 노트' } }));
	const broken = await site.take('broken');
	await writeFile(join(broken.root, 'scenes/sample-card/Scene.svelte'), '{#if}');
	await broken.save();
	await site.edit(null, 'cards', (deck) => changed(deck, { second: { props: { title: '라이브의 제목' } }, late: { props: { title: '늦게 고친 라이브 카드' } } }));
	await blocked('crossed', 'both', '「카드 묶음」 2번');
	await expect(page.locator('[data-block]')).toHaveCount(1);
	await blocked('mixed', 'both', '라이브 변경 가져오기');
	await expect(row(page, 'late')).toContainText('라이브에서도 고침');
	await row(page, 'late').click();
	await field(page).fill('두 쪽의 수정을 모두 살려 주세요.');
	const source = page.url();
	const opener = notice(page).getByRole('button', { name: '실험 관리 열기' });
	await opener.press('Enter');
	const manage = page.getByRole('dialog', { name: '실험 관리' });
	await expect(manage).toContainText('mixed', SLOW);
	await expect(manage).toContainText('라이브와 실험의 변경이 겹칩니다', SLOW);
	await expect(manage.getByRole('button', { name: '라이브 변경 가져오기' })).toBeEnabled();
	await expect(manage.getByRole('button', { name: '라이브에 합치기', exact: true })).toHaveCount(0);
	await manage.getByRole('button', { name: '변경 비교로 돌아가기' }).click();
	await expect(opener).toBeFocused();
	await expect(page).toHaveURL(source);
	await expect(field(page)).toHaveValue('두 쪽의 수정을 모두 살려 주세요.');
	await expect(approve(page)).toBeDisabled();
	await blocked('broken', 'build', 'hub status');

	// 직접 만든 워크트리에서는 요청을 남길 수 없지만 비교와 부탁할 글은 쓸 수 있다.
	const plain = await site.repo.addWorktree('plain', 'plain');
	const file = join(plain, 'decks/cards/deck.json');
	const text = await readFile(file, 'utf8');
	expect(text).toContain('첫째 카드');
	await writeFile(file, text.replace('첫째 카드', '손으로 고친 카드'));
	await gitIn(plain)('commit', '-qam', '손으로 고친 카드');
	await blocked('plain', 'readonly', 'hub land');
	await leave(page, '읽기 전용에서 적은 글');
	await expect(back(page, 1)).toBeDisabled();
	await copy(page);
	await expect.poll(() => copies).toHaveLength(2);
	expect(copies[1]).toContain('읽기 전용에서 적은 글');
});

test('라이브만 고친 내용은 막지 않고 그림에 없다고 적으며, 달라진 것이 없으면 그렇다고 알린다', async ({ page, site }) => {
	const trial = await site.take('behind');
	await editScene(trial);
	await trial.save();
	await site.edit(null, 'cards', (deck) => changed(deck, { first: { props: { title: '라이브에서 고친 카드' } } }));
	await open(page, site, 'behind', '?deck=cards&segment=first');
	await expect(page.locator('[data-behind]')).toHaveText('라이브에서 고친 내용은 이 그림에 없습니다. 합쳐도 그대로 남습니다.', SLOW);
	await expect(page.locator('[data-side=now]')).toContainText('1번째');
	// 라이브의 제목은 남으므로 바뀐 값이 아니다.
	await expect(page.locator('[data-values]')).toHaveCount(0);
	await expect(page.locator('[data-folded] summary')).toHaveText('멈춘 장면이 같은 슬라이드 2장', SLOW);
	await expect(page.locator('[data-folded] [data-change=first]')).toHaveCount(0);
	await expect(approve(page)).toBeEnabled();

	await site.take('quiet');
	await open(page, site, 'quiet');
	await expect(page.locator('[data-empty]')).toContainText('라이브에 반영할 변경이 없습니다');
	await expect(approve(page)).toHaveCount(0);
});

test('거절당하거나 결과를 모르면 까닭을 남기고, 적은 글과 화면을 그대로 둔다', async ({ page, site }) => {
	const trial = await site.take('refused');
	await retitle(trial, 'third', '거절당할 제목');
	await trial.save();
	const answer = async (path: string, status: number, json: object) => {
		await page.unroute('**' + path);
		await page.route('**' + path, (route) => route.fulfill({ status, json }));
	};
	const [LAND, RETURN] = ['/api/experiments', '/api/w/refused/changes/return'];
	await open(page, site, 'refused');
	await answer(LAND, 422, { message: '합칠 수 없습니다.\ndecks/cards/deck.json: 셋째 카드의 글이 넘칩니다.' });
	await approve(page).click();
	await expect(notice(page).getByRole('alert').locator('p')).toHaveText(['합칠 수 없습니다.', 'decks/cards/deck.json: 셋째 카드의 글이 넘칩니다.']);
	await answer(LAND, 403, { message: '이 작업 공간에서는 할 수 없습니다.' });
	await approve(page).click();
	await expect(notice(page)).toContainText('이 작업 공간에서는 할 수 없습니다.');
	await answer(LAND, 503, { message: '확인하지 못했습니다.' });
	await approve(page).click();
	await expect(notice(page)).toContainText('합쳤는지 확인하지 못했습니다.');

	await leave(page, '보내지 못할 글');
	await answer(RETURN, 503, { message: '확인하지 못했습니다.' });
	await back(page, 1).click();
	await expect(notice(page)).toContainText('보낸 고칠 점이 저장됐는지 확인하지 못했습니다.');
	await expect(notice(page).getByRole('link', { name: '요청 목록 열기' })).toHaveAttribute('href', '/w/refused/requests');
	await answer(RETURN, 409, { message: '실험에서 가리킬 슬라이드를 찾지 못했습니다.', gone: [{ deck: 'cards', segment: 'third' }] });
	await back(page, 1).click();
	await expect(notice(page)).toContainText('실험에서 가리킬 슬라이드를 찾지 못했습니다.');
	await expect(notice(page)).toContainText('찾지 못한 슬라이드: 「카드 묶음」 3번 「거절당할 제목」');
	await expect(page.locator('[data-note]')).toContainText('보내지 못할 글');
	await expect(page.locator('[data-note]')).toContainText('실험에 가리킬 슬라이드가 없어 보내지 못했습니다.');
	await expect(back(page, 1)).toBeEnabled();

	// 답을 받기 전에 새로 고치면 저장됐는지 모른다. 그림도 잇달아 받지 못하면 멈추고 다시 시도하게 한다.
	const arrived = Promise.withResolvers<void>();
	await page.unroute('**' + RETURN);
	await page.route('**' + RETURN, async (route) => {
		await route.fetch();
		arrived.resolve();
	});
	await back(page, 1).click();
	await arrived.promise;
	const PICTURES = '**/w/refused/decks/cards/thumbnails/**';
	await page.route(PICTURES, (route) => route.fulfill({ status: 409 }));
	await page.reload();
	await expect(notice(page)).toContainText('보낸 고칠 점이 저장됐는지 확인하지 못했습니다.', SLOW);
	await expect(notice(page).getByRole('link', { name: '요청 목록 열기' })).toBeVisible();
	await expect(page.locator('[data-note]')).toContainText('보내지 못할 글');
	expect(await requests(trial.root, 'cards')).toHaveLength(1);
	const picture = page.locator('[data-side=next] [data-picture]');
	await expect(picture).toHaveAttribute('data-picture', 'error', SLOW);
	await page.unroute(PICTURES);
	await picture.getByRole('button', { name: '다시 시도' }).click();
	await drawn(page);
});

test('390×844에서 실험과 라이브 참고를 고르고 입력할 때 남기기가 아래 막대에 가리지 않는다', async ({ browser, site }) => {
	const trial = await site.take('point-phone');
	await editPages(trial);
	await trial.save();
	const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true });
	const page = await context.newPage();
	try {
		await open(page, site, 'point-phone', '?deck=pages&segment=life&beat=1');
		await drawn(page);
		await page.locator('[data-point-request]').tap();
		const picker = page.locator('[data-picture-input]');
		await expect(picker).toBeVisible(SLOW);
		await markLifeTitle(page);
		await page.getByRole('radio', { name: '라이브 참고' }).tap();
		await expect(page.locator('[data-point-picture=now] [data-picture-input]')).toBeVisible(SLOW);
		await picker.dragTo(picker, { sourcePosition: { x: 104, y: 62 }, targetPosition: { x: 240, y: 111 } });
		await expect(page.locator('[data-review-mark="2"]')).toContainText('라이브 참고 · ② 영역만 표시');
		const button = page.getByRole('button', { name: '남기기' });
		// 버튼을 누르기 전의 위치를 잰다. 자동 스크롤로 가림이 사라지면 시험이 놓친다.
		const fits = async () => {
			await expect.poll(() => button.evaluate((node) => {
				const rect = node.getBoundingClientRect();
				const form = node.closest('form')?.getBoundingClientRect();
				const bar = document.querySelector('[data-review-footer]')?.getBoundingClientRect();
				const target = document.elementFromPoint(rect.x + rect.width / 2, rect.bottom - 1);
				return bar && form && node.contains(target) ? bar.top - Math.max(rect.bottom, form.bottom) : -1;
			})).toBeGreaterThanOrEqual(8);
			await expect(picker).toBeInViewport({ ratio: 1 });
		};
		await fits();
		await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
		await field(page).fill('①을 ②의 위치에 맞춰 주세요.');
		await fits();
		await expect(field(page)).toBeFocused();
		await button.tap();
		await expect(page.locator('[data-note]')).toContainText('①을 ②의 위치에 맞춰 주세요.');
	} finally {
		await context.close();
	}
});

test('좁은 화면에서는 위아래로 놓고, 고르개로 넘기며 아래 막대에서 정한다', async ({ browser, site }) => {
	const trial = await site.take('narrow');
	await editPages(trial);
	await trial.write('pages', { ...await trial.read('pages'), title: '세포 자동자의 역사와 생명 게임의 규칙을 소개한 세 편의 글과 그 뒤에 이어진 연구를 살펴봅니다' });
	await trial.save();
	const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
	const page = await context.newPage();
	try {
		await open(page, site, 'narrow', '?deck=pages&segment=life');
		const path = page.getByRole('navigation', { name: '현재 경로' });
		await expect(path.getByRole('link', { name: '3번 편집' })).toBeInViewport({ ratio: 1 });
		await expect(page.getByTestId('workspace-menu')).toBeInViewport({ ratio: 1 });
		await drawn(page);
		const [now, next] = await Promise.all(['now', 'next'].map((side) => page.locator(`[data-side=${side}]`).boundingBox()));
		expect(next?.y ?? 0).toBeGreaterThan((now?.y ?? 0) + (now?.height ?? 0));
		expect(next?.x).toBe(now?.x);
		await page.getByRole('button', { name: '다음 바뀐 슬라이드' }).tap();
		await expect(page.locator('[data-review=rule-30]')).toBeVisible();
		await page.getByRole('combobox', { name: '바뀐 슬라이드 고르기' }).selectOption('life');
		await page.getByRole('button', { name: '다음 장면' }).tap();
		await expect(page.getByRole('group', { name: '장면', exact: true })).toContainText('장면 2 / 3');
		// 단추가 둘일 때는 글도 보이고, 셋이면 아이콘만 남긴다.
		const label = page.getByText('부탁할 글 복사', { exact: true }).and(shown(page));
		await expect(label).toBeInViewport({ ratio: 1 });
		await leave(page, '휴대폰에서 적은 글');
		await expect(back(page, 1)).toBeInViewport();
		await expect(label).toHaveCount(0);
		await expect(approve(page)).toHaveAttribute('data-approve', 'bottom');
		const small = await page.locator('[data-changes]').evaluate((root) => [...root.querySelectorAll('button, a, select, summary, input')]
			.filter((item) => item.checkVisibility()).map((item) => ({ name: item.textContent?.trim() || item.getAttribute('aria-label'), height: item.getBoundingClientRect().height }))
			.filter(({ height }) => height < 44));
		expect(small).toEqual([]);
		expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);

		// 폴드를 펼치면 긴 덱 제목만 줄이고, 현재 위치와 편집 링크는 온전히 남긴다.
		await page.setViewportSize({ width: 768, height: 920 });
		const heading = path.getByRole('heading', { name: '바뀐 슬라이드' });
		await expect(heading).toBeVisible();
		expect(await heading.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
		await expect(path.getByRole('link', { name: /3번 편집/ })).toBeInViewport({ ratio: 1 });
		expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
	} finally {
		await context.close();
	}
});

test('처음 받은 비교 목록의 빌드가 페이지보다 새로워도 바로 가리킬 수 있다', async ({ page, site }) => {
	const trial = await site.take('new-stage');
	await retitle(trial, 'late', '늦게 갱신한 카드');
	await trial.save();
	const api = site.url + '/api/w/new-stage/changes';
	await expect.poll(async () => (await compareAt(page, api)).built.next, SLOW).not.toBe('');
	const first = (await compareAt(page, api)).built.next;

	const release = Promise.withResolvers<void>();
	await page.route(api, async (route) => {
		await release.promise;
		await route.continue();
	}, { times: 1 });
	try {
		const opening = page.waitForRequest(api, SLOW);
		await page.goto(site.url + '/w/new-stage/changes?deck=cards&segment=late&beat=1');
		await opening;
		await editScene(trial);
		await trial.save();
		await expect.poll(async () => {
			const { blocks, built } = await compareAt(page, api);
			return !!built.next && built.next !== first && !blocks.some(({ code }) => code === 'build');
		}, SLOW).toBe(true);
	} finally {
		release.resolve();
	}

	await page.locator('[data-point-request]').click(SLOW);
	const picture = page.locator('[data-point-picture=next]');
	await expect(picture.locator('[data-picture-input]')).toBeVisible(SLOW);
	await expect(picture.frameLocator('iframe').getByText('두 번째 화면에만 있는 글')).toBeVisible(SLOW);
});

test('관리 창에서 라이브 장면을 가져오면 초안을 지키고 갱신된 그림에서 가리킨다', async ({ page, site }) => {
	const trial = await site.take('caught-up-stage');
	await retitle(trial, 'late', '늦게 갱신한 카드');
	await trial.save();
	await editScene(site.repo);
	await site.repo.git('add', SCENE);
	await site.repo.git('commit', '-qm', '라이브 장면 수정');
	const api = site.url + '/api/w/caught-up-stage/changes';
	await expect.poll(async () => {
		const { blocks, built } = await compareAt(page, api);
		return !!built.now && !!built.next && built.now !== built.next && !blocks.some(({ code }) => code === 'build');
	}, SLOW).toBe(true);
	const before = (await compareAt(page, api)).built;
	await open(page, site, 'caught-up-stage', '?deck=cards&segment=late&beat=1');
	await drawn(page);
	await field(page).fill('돌아와서 계속 적을 글');

	await page.getByTestId('workspace-menu').click();
	await page.getByRole('menuitem', { name: '실험 관리' }).click();
	const manage = page.getByRole('dialog', { name: '실험 관리' });
	const action = (name: string) => manage.getByRole('button', { name, exact: true });
	await action('허브에서 편집하기').click();
	await action('허브에서 편집하기 확인').click();
	await expect(manage.getByText('이제 허브에서 편집할 수 있습니다.')).toBeVisible(SLOW);
	await action('라이브 변경 가져오기').click();
	await expect(manage.getByText('라이브의 변경을 가져왔습니다.')).toBeVisible(SLOW);
	await expect.poll(async () => {
		const { blocks, built } = await compareAt(page, api);
		return !!built.next && built.next !== before.next && !blocks.some(({ code }) => code === 'build');
	}, SLOW).toBe(true);

	const dataPath = '**/w/caught-up-stage/changes/__data.json*';
	const release = Promise.withResolvers<void>();
	await page.route(dataPath, async (route) => {
		const response = await route.fetch();
		await release.promise;
		await route.fulfill({ response });
	}, { times: 1 });
	const point = page.locator('[data-point-request]');
	try {
		const loading = page.waitForRequest(dataPath, SLOW);
		await action('변경 비교로 돌아가기').click();
		await expect(manage).toBeHidden(SLOW);
		await loading;
		await drawn(page);
		await point.click(SLOW);
		await expect(page.getByText('그림의 판을 확인하고 있습니다.')).toBeVisible();
		await expect(page.getByText('그림의 판이 달라졌습니다.', { exact: false })).toHaveCount(0);
		await expect(field(page)).toHaveValue('돌아와서 계속 적을 글');
	} finally {
		release.resolve();
	}
	const picture = page.locator('[data-point-picture=next]');
	await expect(picture.locator('[data-picture-input]')).toBeVisible(SLOW);
	await expect(picture.frameLocator('iframe').getByText('두 번째 화면에만 있는 글')).toBeVisible(SLOW);
	await expect(field(page)).toHaveValue('돌아와서 계속 적을 글');
});
