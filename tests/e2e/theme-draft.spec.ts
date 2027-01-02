import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { button, test } from '../helpers/library-e2e.ts';
import { deck, NIGHT, PAPER, readyStage, review, stop, unfoldReview, WAIT } from '../helpers/theme-e2e.ts';
import { worktreeChanges, worktreeSnapshot } from '../helpers/worktree.ts';

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const draft = (page: Page) => page.locator('[data-theme-draft]');
const edit = (page: Page) => button(page, '초안 편집');
const cancel = (page: Page) => button(page, '초안 취소');
const variable = async (page: Page, name: string) => page.locator('[data-stage="ready"] iframe').contentFrame()
	.locator('.ph-stage:not([inert]) .ph-theme').evaluate((el, key) => getComputedStyle(el).getPropertyValue(key).trim(), name);

test.use({ viewport: { width: 1440, height: 900 } });

test('스펙의 표에서 초안을 열어 검사 중에 바꾸고, 장면과 테마를 오가며 초기화하고 취소한다', async ({ page, library }) => {
	test.setTimeout(120_000);
	const hub = await library.start();
	await page.goto(hub.url + '/themes?theme=' + PAPER + '&view=detail&spec=1&stop=11');
	await expect(page.locator('[data-spec]')).toBeVisible({ timeout: WAIT });
	await edit(page).click();
	const root = await readyStage(page, PAPER, 11);
	await expect(root.locator('h2')).toHaveText('줄 수와 점의 수');
	await expect(field(page, '왼쪽 여백')).toHaveValue('64');
	await field(page, '왼쪽 여백').fill('100');
	await field(page, '강조색').fill('#446688');
	await field(page, '제목 글꼴').selectOption({ label: '고정폭 · ui-monospace' });
	await expect(root.locator('h2')).toHaveCSS('font-family', /ui-monospace/);
	await expect.poll(() => variable(page, '--color-accent')).toBe('#446688');
	await button(page, '여백·글꼴 검사').click();
	const inspector = page.locator('[data-inspect-panel="ready"]');
	await expect(inspector).toContainText('100px', { timeout: WAIT });
	const element = field(page, '검사할 요소');
	await element.selectOption({ label: await element.locator('option', { hasText: '줄 수와 점의 수' }).innerText() });
	const measured = inspector.locator('[data-inspect-value="size"] [data-value]');
	await expect(measured).toHaveText('36px');
	await field(page, '슬라이드 제목 크기').fill('44');
	await expect(root.locator('h2')).toHaveCSS('font-size', '44px');
	await expect(measured).toHaveText('44px');
	await page.getByRole('combobox', { name: '견본 언어' }).selectOption('en');
	await readyStage(page, PAPER, 11);
	await expect(root.locator('h2')).toHaveText('Rows and dots');
	await expect(root.locator('h2')).toHaveCSS('font-size', '44px');
	await field(page, '왼쪽 여백').fill('-2');
	await expect(field(page, '왼쪽 여백')).toHaveValue('-2');
	await expect(field(page, '왼쪽 여백')).toHaveAttribute('aria-invalid', 'true');
	await expect.poll(() => variable(page, '--layout-margin-left')).toBe('64px');
	await field(page, '왼쪽 여백').fill('90');
	await expect(inspector).toContainText('90px');
	await button(page, '왼쪽 여백 초기화').click();
	await expect(field(page, '왼쪽 여백')).toHaveValue('64');
	await expect(root.locator('h2')).toHaveCSS('font-size', '44px');
	await stop(page).selectOption('1');
	await readyStage(page, PAPER, 1);
	await expect.poll(() => variable(page, '--font-size-xl')).toBe('44px');
	await field(page, '테마 선택').selectOption(NIGHT);
	await readyStage(page, NIGHT, 1);
	await expect(draft(page)).toHaveCount(0);
	await expect.poll(() => variable(page, '--color-accent')).not.toBe('#446688');
	await field(page, '테마 선택').selectOption(PAPER);
	await readyStage(page, PAPER, 1);
	await expect(field(page, '강조색')).toHaveValue('#446688');
	await cancel(page).click();
	await expect(draft(page)).toHaveCount(0);
	await expect.poll(() => variable(page, '--color-accent')).toBe('#953427');
	await expect(stop(page)).toHaveValue('1');
	await expect(inspector).toBeVisible();
});

test('덱 배율과 요소 설정을 지키고 초안을 취소한 뒤 같은 테마의 두 덱과 저장소가 그대로다', async ({ page, library }) => {
	test.setTimeout(120_000);
	const { root, git } = library.repo;
	const path = join(root, 'decks/pages/deck.json');
	const data = JSON.parse(await readFile(path, 'utf8'));
	data.type = { scale: 1.25, title: { weight: 600 } };
	const slide = data.segments.find(({ id }: { id: string }) => id === 'rule-30');
	slide.props.title = '한 줄 규칙 256개에 번호가 붙는 과정과 한 칸에서 시작하는 무늬의 변화';
	slide.props.points[0] = 'Eight patterns give 256 possible rules.';
	slide.adjust = [{ at: '/points/1', text: slide.props.points[1], size: 40 }];
	await writeFile(path, JSON.stringify(data, null, 2) + '\n');
	await git('commit', '-qam', '글자 설정');
	const before = await worktreeSnapshot(root);
	const head = await git('rev-parse', 'HEAD');
	const hub = await library.start();
	const writes: string[] = [];
	page.on('request', (request) => { if (!['GET', 'HEAD'].includes(request.method())) writes.push(request.method()); });
	await page.goto(hub.url + '/themes?theme=default&deck=pages&large=1&stop=5&inspect=1');
	const stage = await readyStage(page, 'default', 5);
	await expect(stage.locator('h2')).toHaveCSS('font-size', '45px');
	await edit(page).click();
	await field(page, '슬라이드 제목 크기').fill('40');
	await expect(stage.locator('h2')).toHaveCSS('font-size', '50px');
	await expect(stage.locator('h2')).toHaveCSS('font-weight', '600');
	await field(page, '요점 크기').fill('20');
	await expect(stage.locator('li').first()).toHaveCSS('font-size', '25px');
	await expect(stage.locator('li > span').nth(1)).toHaveCSS('font-size', '40px');
	await button(page, '테마 자체').click();
	await readyStage(page, 'default', 5);
	await expect(stage.locator('h2')).toHaveCSS('font-size', '40px');
	await button(page, '내 덱에 적용한 결과').click();
	await readyStage(page, 'default', 5);
	await expect(stage.locator('h2')).toHaveCSS('font-size', '50px');
	await cancel(page).click();
	await expect(stage.locator('h2')).toHaveCSS('font-size', '45px');
	for (const id of ['pages', 'demo']) {
		await page.goto(hub.url + '/themes?theme=default&deck=' + id + '&large=1');
		await readyStage(page, 'default', 0);
		await expect.poll(() => variable(page, '--font-size-xl')).toBe(id === 'pages' ? '45px' : '36px');
	}
	expect(writes).toEqual([]);
	expect(await git('rev-parse', 'HEAD')).toBe(head);
	expect(worktreeChanges(before, await worktreeSnapshot(root))).toEqual([]);
});

test('원본 여백이 바뀌면 입력칸과 그림이 새 원본을 따르고 이전 값도 다시 입력할 수 있다', async ({ page, library }) => {
	test.setTimeout(120_000);
	const { root, git } = library.repo;
	const file = join(root, 'themes', PAPER, 'theme.css');
	const hub = await library.start();
	await page.goto(hub.url + '/themes?view=detail&theme=' + PAPER);
	await edit(page).click({ timeout: WAIT });
	await readyStage(page, PAPER, 0);
	const left = field(page, '왼쪽 여백');
	const reset = button(page, '왼쪽 여백 초기화');
	await expect(left).toHaveValue('64');
	await field(page, '강조색').fill('#446688');
	await writeFile(file, (await readFile(file, 'utf8'))
		.replace('--layout-margin-left: var(--spacing-16)', '--layout-margin-left: 90px')
		.replace('--layout-margin-right: var(--spacing-16)', '--layout-margin-right: 50vw'));
	await git('commit', '-qam', '왼쪽 여백 변경');
	await expect(draft(page)).toContainText('원본이 바뀌었습니다', { timeout: WAIT });
	await expect.poll(() => variable(page, '--layout-margin-left'), { timeout: WAIT }).toBe('90px');
	await expect(left).toHaveValue('90');
	await expect(draft(page).locator('label').filter({ hasText: '왼쪽 여백' })).toContainText('원본 90px');
	await expect(reset).toBeDisabled();
	await expect(field(page, '오른쪽 여백')).toHaveValue('50vw');
	await left.fill('640');
	await expect(draft(page)).toContainText('양쪽 여백 사이에 16px 이상');
	await expect.poll(() => variable(page, '--layout-margin-left')).toBe('90px');
	await left.fill('64');
	await expect.poll(() => variable(page, '--layout-margin-left')).toBe('64px');
	await expect(reset).toBeEnabled();
	await reset.click();
	await expect(left).toHaveValue('90');
	await expect.poll(() => variable(page, '--layout-margin-left')).toBe('90px');
	await left.fill('80');
	await left.fill('90');
	await expect(reset).toBeDisabled();
	await expect(field(page, '강조색')).toHaveValue('#446688');
	await expect.poll(() => variable(page, '--color-accent')).toBe('#446688');
	await expect(draft(page)).toContainText('원본이 바뀌었습니다');
	await field(page, '후보 ID').fill('new-paper');
	await field(page, '후보 이름').fill('바뀐 여백');
	await expect(button(page, '새 후보로 저장')).toBeDisabled();
	await button(page, '새 원본 확인').click();
	await expect(button(page, '새 후보로 저장')).toBeEnabled();
	await expect(left).toHaveValue('90');
	await expect(field(page, '강조색')).toHaveValue('#446688');
});

test('판정 메모만 저장하면 초안에 원본 변경 알림이 뜨지 않는다', async ({ page, library }) => {
	test.setTimeout(120_000);
	const hub = await library.start();
	await page.goto(hub.url + '/themes?view=detail&theme=' + PAPER);
	await edit(page).click({ timeout: WAIT });
	await readyStage(page, PAPER, 0);
	await field(page, '강조색').fill('#446688');
	await page.locator('#close-stage').click();
	await unfoldReview(page);
	await review(page).getByRole('textbox', { name: '메모' }).fill('판정만 바꾼다');
	await button(review(page), '저장').click();
	await expect(review(page)).toContainText('저장됨', { timeout: WAIT });
	await button(page, '초안 이어서 편집').click();
	await readyStage(page, PAPER, 0);
	await expect.poll(() => variable(page, '--color-accent'), { timeout: WAIT }).toBe('#446688');
	await expect(draft(page)).not.toContainText('원본이 바뀌었습니다');
});

test('작업 사본에서 저장 제한을 알리고 원본 글꼴이 달라져도 입력을 남긴다', async ({ page, library }) => {
	test.setTimeout(120_000);
	const copy = await library.repo.addWorktree('draft', 'draft');
	const file = join(copy, 'themes', PAPER, 'theme.css');
	const hub = await library.start();
	await page.goto(hub.url + '/w/draft/themes?view=detail&theme=' + PAPER + '&spec=1');
	await edit(page).click({ timeout: WAIT });
	await readyStage(page, PAPER, 0);
	await expect(draft(page)).toContainText('파일 편집용 작업 사본');
	await expect(button(page, '새 후보로 저장')).toHaveCount(0);
	await field(page, '본문 글꼴').selectOption({ label: '고정폭 · ui-monospace' });
	await field(page, '본문 크기').fill('32');
	await writeFile(file, (await readFile(file, 'utf8')).replace('--font-mono: ui-monospace, monospace;', '--font-mono: monospace;'));
	await expect(draft(page)).toContainText('원본이 바뀌었습니다', { timeout: WAIT });
	await expect(draft(page)).toContainText('현재 테마에 없는 글꼴', { timeout: WAIT });
	await expect(field(page, '본문 글꼴')).toHaveValue('ui-monospace, monospace');
	await expect(field(page, '본문 크기')).toHaveValue('32');
	await rename(join(copy, 'themes', PAPER), join(copy, PAPER));
	const lost = page.getByRole('alert').filter({ hasText: '원본을 찾을 수 없습니다' });
	await expect(lost).toContainText('본문 크기 32', { timeout: WAIT });
	await button(lost, '‘' + PAPER + '’ 초안 취소').click();
	await expect(lost).toHaveCount(0);
});

test('보이지 않을 만큼 작은 글자와 투명한 배경은 입력만 남기고 강조색의 공백은 무시한다', async ({ page }) => {
	await page.goto('/themes?view=detail&theme=' + PAPER);
	await edit(page).click({ timeout: WAIT });
	await readyStage(page, PAPER, 0);
	const size = field(page, '본문 크기');
	const background = field(page, '슬라이드 배경색');
	const before = await variable(page, '--color-slide-bg');
	await size.fill('0.0000001');
	await expect(draft(page)).toContainText('글자 크기는 8px 이상');
	await expect(size).toHaveValue('0.0000001');
	await expect.poll(() => variable(page, '--font-size-base')).toBe('25px');
	await background.fill('#00000000');
	await expect(draft(page)).toContainText('불투명한 배경색을 입력하세요.');
	await expect(background).toHaveValue('#00000000');
	await expect.poll(() => variable(page, '--color-slide-bg')).toBe(before);
	await field(page, '강조색').fill(' #44668880 ');
	await expect.poll(() => variable(page, '--color-accent')).toBe('#44668880');
});

test('테마의 글꼴 파일을 받지 못한 캡처도 편집한 값을 보존하고 대체 글꼴을 알린다', async ({ page }) => {
	test.setTimeout(90_000);
	await page.route(/\.woff2$/, (route) => route.request().url().includes('/themes/' + PAPER + '/') ? route.abort() : route.continue());
	await page.goto('/themes?view=detail&spec=1&theme=' + PAPER);
	await edit(page).click({ timeout: WAIT });
	await field(page, '왼쪽 여백').fill('84');
	await expect(draft(page)).toContainText('대체 글꼴', { timeout: WAIT });
	await expect(field(page, '왼쪽 여백')).toHaveValue('84');
	await cancel(page).click();
});

test.describe('휴대폰', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	test('후보의 입력칸과 단추는 미리보기 아래에 있고 44px 이상이다', async ({ page, library }) => {
		test.setTimeout(90_000);
		const hub = await library.start();
		await page.goto(hub.url + '/themes?view=detail&theme=default');
		await edit(page).tap({ timeout: WAIT });
		await readyStage(page, 'default', 0);
		const form = draft(page).locator('form');
		await form.evaluate((node) => node.scrollIntoView({ block: 'start' }));
		const stage = await page.locator('[data-stage="ready"]').boundingBox();
		expect((await form.boundingBox())?.y).toBeGreaterThanOrEqual((stage?.y ?? 0) + (stage?.height ?? 0));
		expect(await form.locator('input, button').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height >= 44))).toEqual([true, true, true]);
		await field(page, '후보 ID').fill('wide');
		await field(page, '후보 이름').fill('새 후보');
		await field(page, '왼쪽 여백').fill('84');
		await expect(button(page, '새 후보로 저장')).toBeEnabled();
		await cancel(page).tap();
		await expect(draft(page)).toHaveCount(0);
	});

	test('읽기 전용에서도 견본과 덱에 같은 초안을 열고 44px 이상으로 조작한다', async ({ page }) => {
		test.setTimeout(120_000);
		await page.goto('/themes?view=detail&theme=default&spec=1');
		await edit(page).tap({ timeout: WAIT });
		await readyStage(page, 'default', 0);
		await expect(draft(page)).toContainText('읽기 전용');
		await expect(button(page, '새 후보로 저장')).toHaveCount(0);
		await field(page, '표지 제목 크기').fill('54');
		await page.locator('#close-stage').tap();
		await expect(page.locator('[data-spec]')).toBeVisible();
		await deck(page).selectOption('pages');
		await button(page, '초안 이어서 편집').tap();
		await readyStage(page, 'default', 0);
		await expect.poll(() => variable(page, '--font-size-3xl')).toBe('54px');
		expect(await draft(page).locator('button, input, select').evaluateAll((nodes) =>
			nodes.filter((node) => Math.min(node.getBoundingClientRect().width, node.getBoundingClientRect().height) < 44).map((node) => node.outerHTML))).toEqual([]);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
		await cancel(page).tap();
	});
});

test('후보 ID가 겹치거나 응답을 잃어도 입력을 남기고, 저장한 후보의 같은 장면을 다시 연다', async ({ page, library }) => {
	test.setTimeout(150_000);
	const hub = await library.start();
	const { git } = library.repo;
	const before = (await git('rev-parse', 'HEAD')).trim();
	await page.goto(hub.url + '/themes?view=detail&theme=' + PAPER + '&stop=11');
	await edit(page).click({ timeout: WAIT });
	await readyStage(page, PAPER, 11);
	await field(page, '왼쪽 여백').fill('84');
	await field(page, '제목 글꼴').selectOption({ label: '고정폭 · ui-monospace' });
	await field(page, '후보 ID').fill(PAPER);
	await field(page, '후보 이름').fill('넓은 여백');
	const save = button(page, '새 후보로 저장');
	await save.click();
	await expect(draft(page)).toContainText('이미 쓰는 테마 ID', { timeout: WAIT });
	await expect(field(page, '왼쪽 여백')).toHaveValue('84');
	await field(page, '후보 ID').fill('paper-wide');
	await field(page, '본문 크기').fill('0');
	await expect(save).toBeDisabled();
	await button(page, '본문 크기 초기화').click();
	const sent: string[] = [];
	await page.route('**/api/themes', async (route) => {
		if (route.request().method() !== 'POST') return route.continue();
		sent.push(route.request().postData() ?? '');
		if (sent.length > 1) return route.continue();
		const response = await route.fetch({ timeout: 90_000 });
		expect(response.status()).toBe(201);
		await route.abort();
	});
	await save.click();
	await expect(draft(page)).toContainText('저장 결과를 확인하지 못했습니다', { timeout: 100_000 });
	await expect(field(page, '후보 이름')).toHaveValue('넓은 여백');
	await button(page, '다시 시도').click();
	await expect(button(page, '후보 열기')).toBeEnabled({ timeout: WAIT });
	expect(sent).toEqual([sent[0], sent[0]]);
	await button(page, '후보 열기').click();
	await readyStage(page, 'paper-wide', 11);
	await page.reload();
	await readyStage(page, 'paper-wide', 11);
	await expect.poll(() => variable(page, '--layout-margin-left')).toBe('84px');
	await expect.poll(() => variable(page, '--font-heading')).toBe('ui-monospace, monospace');
	expect((await git('rev-parse', 'HEAD^')).trim()).toBe(before);
	expect((await git('diff', '--name-only', before, 'HEAD')).trim().split('\n').every((path) => path.startsWith('themes/paper-wide/'))).toBe(true);
});

for (const edited of [false, true]) {
	test(edited ? '후보 저장 후 다시 편집하면 이동 전에 묻는다' : '후보 저장 후 열지 않고 이동해도 묻지 않는다', async ({ page, library }) => {
		test.setTimeout(120_000);
		const hub = await library.start();
		await page.goto(hub.url + '/themes?theme=' + PAPER + '&view=detail');
		await edit(page).click({ timeout: WAIT });
		await readyStage(page, PAPER, 0);
		await field(page, '왼쪽 여백').fill('84');
		await field(page, '후보 ID').fill('saved-wide');
		await field(page, '후보 이름').fill('저장한 여백');
		await button(page, '새 후보로 저장').click();
		await expect(button(page, '후보 열기')).toBeEnabled({ timeout: WAIT });
		if (edited) await field(page, '왼쪽 여백').fill('92');
		await page.locator('#close-stage').click();
		const questions: string[] = [];
		page.on('dialog', (dialog) => {
			questions.push(dialog.message());
			return dialog.accept();
		});
		await page.locator('[data-slot=sidebar]').getByRole('link', { name: '참고', exact: true }).click();
		await expect(page).toHaveURL(hub.url + '/library');
		expect(questions).toEqual(edited ? [expect.stringContaining('저장하지 않은 내용')] : []);
	});
}
