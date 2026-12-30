/** 공개 예제의 참조 글, 요청 화면과 임시 Git에 실제로 남는 파일을 대조한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page, type Request } from '@playwright/test';
import { gitIn } from '../helpers/content-repo.ts';
import { axe, readsOf } from '../helpers/hub-screen.ts';
import { cli, restore, saveRequest } from '../helpers/library-requests.ts';
import { button, clipboard, DECK, detail, FOURTH, judgment, SET, SITE, tabTo, test } from '../helpers/library-e2e.ts';
import { NIGHT, openReview, PAPER, review, row, unfoldReview, WAIT } from '../helpers/theme-e2e.ts';

const ASSET = 'asset-rule-90';
const make = '이런 슬라이드 만들기';
const absorb = '이 참고로 테마 만들기';
/** 고른 일이 요청 글의 첫 줄로 함께 남는다. */
const scene = '이런 슬라이드를 만들어 주세요.';
const change = '이 테마 고쳐 줘';
const theme = '/themes?theme=' + NIGHT;
const assets = '/assets?item=' + ASSET;
const set = '/library?set=' + SET;
const wide = { width: 1440, height: 900 };
test.use({ viewport: wide });
// 참고 쓰기와 같은 실행 예산 안에서 매번 예제의 장면과 실제 저장 후보까지 검사한다.
test.describe.configure({ timeout: 180_000 });
if (process.env.PH_LIBRARY_REQUEST_VIDEO === '1') test.use({ video: { mode: 'on', size: wide } });

/** 판정 메모와 진술을 요청 입력으로 오인하지 않는다. */
const field = (page: Page) => page.getByRole('textbox', { name: '요청 글', exact: true });

for (const colorScheme of ['light', 'dark'] as const) {
	test.describe(colorScheme, () => {
		test.use({ colorScheme });
		test('참고·묶음·애셋·테마 작성기를 열어도 심각한 접근성 위반이 없다', async ({ page, library }, info) => {
			const hub = await library.start();
			for (const [name, path] of [['page', FOURTH], ['set', set], ['asset', assets], ['theme', theme]]) {
				await (path === theme ? openReview(page, hub.url + path, NIGHT) : page.goto(hub.url + path));
				const start = button(page, path === theme ? change : make);
				await expect(start).toBeEnabled({ timeout: WAIT });
				await start.click();
				await expect(field(page)).toBeFocused();
				await expect(page.locator('html')).toHaveClass(colorScheme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
				const violations = await axe(page);
				await info.attach('axe-' + name, { body: JSON.stringify(violations), contentType: 'application/json' });
				expect.soft(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
					.map((v) => [v.id, v.nodes.map((node) => node.target)]), name).toEqual([]);
			}
		});
	});
}

/** 복사한 주소가 작성기에 표시되고 화면의 대상이 될 때까지 기다린다. */
async function address(page: Page, calls: string[], reference: string) {
	await expect.poll(() => calls.at(-1)).toBe(reference);
	await expect(page.getByRole('region', { name: reference + ' 요청', exact: true })).toContainText(reference, { timeout: WAIT });
}

test('키보드로 묶음을 복사하고 취소한 글을 되살린 뒤, 만들 것을 골라 한 번만 저장한다', async ({ page, library }) => {
	const { repo } = library;
	const before = await repo.git('rev-parse', 'HEAD');
	const hub = await library.start();
	const calls = await clipboard(page);
	await page.goto(hub.url + set);
	const start = button(page, make);
	await expect(start).toBeEnabled({ timeout: WAIT });
	await tabTo(page, button(page, '에이전트용 주소 복사'));
	await page.keyboard.press('Enter');
	await address(page, calls, 'set:' + SET);
	await tabTo(page, start);
	await page.keyboard.press('Enter');
	await expect(field(page)).toBeFocused();
	const text = '  규칙을 나란히 비교해 줘.\n두 번째 그림부터 보여 줘.';
	await page.keyboard.insertText(text);
	await page.keyboard.press('Escape');
	await expect(field(page)).toBeHidden();
	await expect(start).toBeFocused();
	expect(await repo.git('rev-parse', 'HEAD')).toBe(before);
	await page.keyboard.press('Enter');
	await expect(field(page)).toHaveValue(text);
	await expect(field(page)).toHaveAccessibleDescription(scene);
	// 쓰던 글은 두고 부탁할 일만 바꾼다.
	const theme = button(page, absorb);
	await tabTo(page, theme, 3, true);
	await page.keyboard.press('Enter');
	await expect(field(page)).toBeFocused();
	await expect(field(page)).toHaveValue(text);
	await expect(start).toHaveAttribute('aria-expanded', 'false');
	const line = '이 참고로 테마를 만들어 주세요.';
	await expect(field(page)).toHaveAccessibleDescription(line);
	const saved = await saveRequest(page, repo.root, { set: SET }, line + '\n' + text);
	await expect(theme).toBeFocused();
	// 더 바라는 점이 없으면 첫 줄만으로 남긴다.
	await start.click();
	await saveRequest(page, repo.root, { set: SET }, scene);
	await tabTo(page, saved.link);
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(hub.url + '/requests?request=' + saved.id);
	await expect(page.getByRole('region', { name: '요청 내용' })).toContainText(text, { timeout: WAIT });
	expect(page.context().pages()).toHaveLength(1);
});

test('같은 참고의 쪽·조각·항목 전체를 구별하고 판정과 진술 초안은 그대로 둔다', async ({ page, library }) => {
	const hub = await library.start();
	const calls = await clipboard(page);
	await page.goto(hub.url + FOURTH);
	const mark = judgment(page);
	const memo = mark.getByRole('textbox', { name: '메모' });
	await memo.fill('그림 크기는 충분하다.');
	await button(mark, '좋아요').click();
	const guess = page.getByRole('article').filter({ hasText: '추정한 취향' });
	await button(guess, '수정').click();
	const statement = guess.getByRole('textbox', { name: '취향 메모' });
	await statement.fill('먼저 읽을 계열을 제목에 쓴다.');
	const ids: string[] = [];
	for (const [piece, text] of [
		['page-4', '네 번째 쪽처럼 대비를 높여 줘.'],
		['chart', '차트의 범례를 위로 올려 줘.'],
		['', '전체 구성을 따라가 줘.']
	]) {
		const target = detail(page).getByRole('combobox', { name: '대상' });
		if (piece !== 'page-4') await target.selectOption(piece);
		await expect(target).toHaveValue(piece);
		await button(detail(page), '에이전트용 주소 복사').click();
		await address(page, calls, 'item:' + DECK + (piece ? '/' + piece : ''));
		await button(page, make).click();
		await expect(field(page)).toHaveValue('');
		await field(page).fill(text);
		const saved = await saveRequest(page, library.repo.root, piece ? { item: DECK, piece } : { item: DECK }, scene + '\n' + text);
		for (const id of ids) await expect(page.locator('#request-' + id)).toHaveCount(0);
		ids.push(saved.id);
		await expect(memo).toHaveValue('그림 크기는 충분하다.');
		await expect(button(mark, '좋아요')).toHaveAttribute('aria-pressed', 'true');
		await expect(statement).toHaveValue('먼저 읽을 계열을 제목에 쓴다.');
	}
});

test('모바일에서 애셋 참조를 복사해 요청하고, 요청 화면에 갔다가 같은 애셋의 그 요청으로 돌아온다', async ({ page, library }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const hub = await library.start();
	const calls = await clipboard(page);
	await page.goto(hub.url + '/library?item=' + ASSET);
	await button(detail(page), '에이전트용 주소 복사').click();
	await page.getByRole('link', { name: '애셋에서 보기' }).click();
	await expect(page).toHaveURL(hub.url + assets);
	await address(page, calls, 'item:' + ASSET);
	await button(page, make).click();
	const text = '이 무늬가 한 줄씩 자라게 해 줘.';
	await field(page).fill(text);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	const saved = await saveRequest(page, library.repo.root, { item: ASSET }, scene + '\n' + text);
	await saved.link.click();
	await expect(page).toHaveURL(hub.url + '/requests?request=' + saved.id);
	await page.getByRole('link', { name: '대상 열기' }).click({ timeout: WAIT });
	await expect(page).toHaveURL(hub.url + assets + '&request=' + saved.id);
	await expect(page.locator('#request-' + saved.id)).toContainText(text, { timeout: WAIT });
});

test('두 탭에서 테마 요청과 CLI 답변을 새로고침 없이 읽고 다른 테마의 직접 링크는 거절한다', async ({ page, library }) => {
	const { repo } = library;
	const hub = await library.start();
	const calls = await clipboard(page);
	await openReview(page, hub.url + theme, NIGHT);
	await row(page, NIGHT).getByRole('button', { name: /에이전트용 주소 복사$/ }).click();
	await address(page, calls, 'theme:' + NIGHT);
	const memo = review(page, NIGHT).getByRole('textbox', { name: '메모' });
	await memo.fill('그림자와 여백 확인');
	await button(page, change).click();
	const text = '표의 행간을 늘려 줘.';
	await field(page).fill('  ');
	await expect(button(page, '요청 남기기')).toBeDisabled();
	await field(page).fill(text);
	const saved = await saveRequest(page, repo.root, { theme: NIGHT }, text);
	const other = await page.context().newPage();
	await other.goto(hub.url + theme + '&request=' + saved.id);
	const linked = other.locator('#request-' + saved.id);
	await expect(linked).toContainText(text, { timeout: WAIT });
	await button(page, change).click();
	await field(page).fill('다음에는 표지도');
	const before = await repo.git('rev-parse', 'HEAD');
	const reply = '표의 줄 간격을 넓혔어요.\n두 번째 표도 확인하세요.';
	await cli(hub.url, repo.root, 'request', 'reply', '--library', saved.id, '--revision', JSON.parse(await cli(hub.url, repo.root, 'request', 'show', saved.id, '--json')).revision, '--reply', reply);
	for (const request of [saved.row, linked]) {
		await expect(request).toContainText(reply, { timeout: WAIT });
		await expect(request).toContainText('완료');
		await expect(request).toContainText(text);
	}
	expect(await repo.git('show', '-s', '--format=%P', 'HEAD')).toBe(before);
	expect(await repo.git('status', '--porcelain')).toBe('');
	expect((await repo.git('diff', '--name-status', 'HEAD^', 'HEAD')).trim()).toBe('M\t' + saved.file);
	const raw = await repo.git('show', 'HEAD:' + saved.file);
	expect(JSON.parse(raw)).toMatchObject({ id: saved.id, target: { theme: NIGHT }, text, reply, status: 'done' });
	await test.info().attach('theme-reply', {
		contentType: 'application/json',
		body: JSON.stringify({ before: before.trim(), after: (await repo.git('rev-parse', 'HEAD')).trim(), raw })
	});
	await expect(field(page)).toHaveValue('다음에는 표지도');
	await expect(memo).toHaveValue('그림자와 여백 확인');
	await other.goto(hub.url + '/themes?theme=' + PAPER + '&request=' + saved.id);
	await expect(other.getByText('이 요청은 다른 대상을 가리킵니다.')).toBeVisible({ timeout: WAIT });
	await expect(linked).toHaveCount(0);
	await other.close();
});

test('크기 제한으로 거절된 글은 그 쪽에만 남고 고쳐서 다시 보낼 수 있다', async ({ page, library }) => {
	const { repo } = library;
	const hub = await library.start();
	const before = await repo.git('rev-parse', 'HEAD');
	await page.goto(hub.url + FOURTH);
	await button(page, make).click();
	const long = '요청'.repeat(11_000);
	await field(page).fill(long);
	const post = page.waitForResponse((r) => r.request().method() === 'POST' && r.url() === hub.url + '/api/requests');
	await button(page, '요청 남기기').click();
	expect((await post).status()).toBe(413);
	await expect(page.locator('[data-reference-request]').getByRole('alert')).toContainText('요청 본문이 너무 큽니다.');
	await expect(field(page)).toHaveValue(long);
	const target = detail(page).getByRole('combobox', { name: '대상' });
	await target.selectOption('chart');
	await expect(target).toHaveValue('chart');
	await expect(field(page)).toBeHidden();
	await button(page, make).click();
	await expect(field(page)).toHaveValue('');
	await field(page).fill('이 글은 차트에만 남긴다.');
	await target.selectOption('page-4');
	await expect(target).toHaveValue('page-4');
	await expect(field(page)).toBeHidden();
	await button(page, make).click();
	await expect(field(page)).toHaveValue(long);
	expect(await repo.git('rev-parse', 'HEAD')).toBe(before);
	const text = '네 번째 쪽의 제목을 줄여 줘.';
	await field(page).fill(text);
	await saveRequest(page, repo.root, { item: DECK, piece: 'page-4' }, scene + '\n' + text);
	await target.selectOption('chart');
	await expect(target).toHaveValue('chart');
	await expect(field(page)).toBeHidden();
	await button(page, make).click();
	await expect(field(page)).toHaveValue('이 글은 차트에만 남긴다.');
});

test('실험과 라이브를 함께 열어도 저장이 섞이지 않고, 쓰는 사이에 파일 편집자가 맡은 실험에도 요청이 남는다', async ({ page, library }) => {
	// 실험을 만들고 버렸다가 되살린 뒤에 저장하고, 편집권을 넘기는 명령까지 기다린다.
	test.setTimeout(300_000);
	const { repo } = library;
	const initial = await repo.git('rev-parse', 'HEAD');
	const hub = await library.start();
	const work = await restore(hub.url, repo.root, 'paper');
	const git = gitIn(work);
	const live = await page.context().newPage();
	const path = '/library?item=' + SITE;
	await live.goto(hub.url + path);
	await expect(button(live, make)).toBeEnabled({ timeout: WAIT });
	await page.goto(hub.url + '/w/paper' + path);
	await button(page, make).click();
	const text = '이 사이트의 첫 장면을 실험에만 남겨 줘.';
	await field(page).fill(text);
	const saved = await saveRequest(page, work, { item: SITE }, scene + '\n' + text, 'paper');
	const head = await git('rev-parse', 'HEAD');
	await live.reload();
	await expect(button(live, make)).toBeEnabled({ timeout: WAIT });
	await expect(live.locator('#request-' + saved.id)).toHaveCount(0);
	await button(page, make).click();
	const draft = '파일 편집자가 인수하기 전에 쓴 글';
	await field(page).fill(draft);
	// 사용자에게 쓰기가 열려 있던 화면에서 전송할 때 편집권을 넘긴다. 실제 서버의 답은 그대로 받는다.
	const endpoint = hub.url + '/api/w/paper/requests';
	await page.route(endpoint, async (route) => {
		if (route.request().method() === 'POST') await cli(hub.url, repo.root, 'try', 'paper');
		await route.continue();
	});
	const post = page.waitForResponse((r) => r.url() === endpoint && r.request().method() === 'POST', { timeout: WAIT });
	await button(page, '요청 남기기').click();
	const response = await post;
	await page.unroute(endpoint);
	expect(response.status(), await response.text()).toBe(201);
	const { id } = await response.json();
	await page.reload();
	await expect(saved.row).toContainText(text, { timeout: WAIT });
	await expect(page.locator('#request-' + id)).toContainText(draft);
	await expect(button(page, make)).toBeEnabled();
	await expect(button(live, make)).toBeEnabled();
	expect(await git('rev-parse', 'HEAD^')).toBe(head);
	expect(await git('diff', '--name-status', 'HEAD^', 'HEAD')).toBe('A\tlibrary/requests/' + id + '.json\n');
	expect(await git('status', '--porcelain')).toBe('');
	expect(await repo.git('rev-parse', 'HEAD')).toBe(initial);
	expect(await repo.git('status', '--porcelain')).toBe('');

	// 인계한 뒤 새로 연 화면에서도 요청을 추가할 수 있다. 참고의 평가와 기존 요청은 고칠 수 없다.
	const handed = (await git('rev-parse', 'HEAD')).trim();
	const mark = judgment(page);
	await expect(button(mark, '좋아요')).toBeDisabled();
	await expect(mark.getByRole('textbox', { name: '메모' })).toBeDisabled();
	await expect(button(mark, '평가 저장')).toBeDisabled();
	await button(page, make).click();
	const more = '두 번째 장면도 같은 색으로 맞춰 줘.';
	await field(page).fill(more);
	const added = await saveRequest(page, work, { item: SITE }, scene + '\n' + more, 'paper');
	expect(await git('diff', '--name-status', handed, 'HEAD')).toBe('A\t' + added.file + '\n');
	await saved.link.click();
	const original = page.locator('[data-request-detail]');
	await expect(original.locator('[data-request-text]')).toHaveText(scene + '\n' + text, { timeout: WAIT });
	await expect(button(original, '상태 변경')).toHaveCount(0);
	await expect(button(original, '요청 삭제')).toHaveCount(0);
	await live.reload();
	await expect(button(live, make)).toBeEnabled({ timeout: WAIT });
	for (const key of [saved.id, id, added.id]) await expect(live.locator('#request-' + key)).toHaveCount(0);
	expect(await repo.git('rev-parse', 'HEAD')).toBe(initial);
	expect(await repo.git('status', '--porcelain')).toBe('');
	await live.close();
});

test('새 참고의 주소를 묶음의 요청으로 남기고, 닫거나 틀리게 적어도 쓰던 글을 지킨다', async ({ page, library }) => {
	const { repo } = library;
	const hub = await library.start();
	await page.goto(hub.url + set);
	const start = button(page, '참고 추가');
	const dialog = page.getByRole('dialog', { name: '참고 추가' });
	const address = dialog.getByRole('textbox', { name: '주소' });
	const note = dialog.getByRole('textbox', { name: '한 줄 설명' });
	await start.click();
	await expect(address).toBeFocused();
	await expect(button(dialog, '요청 남기기')).toBeDisabled();
	await address.fill('첫 화면이 좋은 곳');
	await note.fill('첫 화면의 여백이 좋습니다.');
	await expect(button(dialog, '요청 남기기')).toBeEnabled({ timeout: WAIT });
	await note.press('Enter');
	await expect(address).toBeFocused();
	await expect(address).toHaveAccessibleDescription('https://로 시작하는 웹 주소를 적어 주세요.');
	expect((await axe(page)).filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await expect(start).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(note).toHaveValue('첫 화면의 여백이 좋습니다.');
	await address.fill('example.com/work');
	const text = '새 참고를 추가해 주세요.\nhttps://example.com/work\n첫 화면의 여백이 좋습니다.';
	const posted = page.waitForResponse((response) => response.request().method() === 'POST' && response.url() === hub.url + '/api/requests', { timeout: 90_000 });
	await address.press('Enter');
	const response = await posted;
	expect(response.request().postDataJSON()).toEqual({ deck: null, target: { set: SET }, text });
	const { id } = await response.json();
	expect(JSON.parse(await repo.git('show', 'HEAD:library/requests/' + id + '.json'))).toMatchObject({ id, target: { set: SET }, text, status: 'open' });
	await expect(dialog).toBeHidden();
	await expect(page.locator('#request-' + id)).toContainText('https://example.com/work', { timeout: WAIT });
	await page.getByRole('button', { name: '요청 보기' }).click();
	await expect(page).toHaveURL(hub.url + '/requests?request=' + id);
	await expect(page.getByRole('main')).toContainText('첫 화면의 여백이 좋습니다.', { timeout: WAIT });

	// 묶음을 보고 있지 않으면 넣지 않는 것이 첫 값이다. 요청은 참고 화면 전체에 남는다.
	await page.goto(hub.url + '/library');
	await start.click();
	const into = dialog.getByRole('combobox', { name: '넣을 묶음' });
	await expect(into.locator('option:checked')).toHaveText('묶음에 넣지 않음');
	await expect(into.locator('option').first()).toHaveText('묶음에 넣지 않음');
	await address.fill('https://example.com/other');
	await expect(button(dialog, '요청 남기기')).toBeEnabled({ timeout: WAIT });
	const again = page.waitForResponse((answer) => answer.request().method() === 'POST' && answer.url() === hub.url + '/api/requests', { timeout: 90_000 });
	await address.press('Enter');
	const loose = await (await again).json();
	expect(JSON.parse(await repo.git('show', 'HEAD:library/requests/' + loose.id + '.json'))).toMatchObject({
		target: { library: true }, text: '새 참고를 추가해 주세요.\nhttps://example.com/other', status: 'open'
	});
	await page.getByRole('button', { name: '요청 보기' }).click();
	const kept = page.getByRole('region', { name: '요청 내용' });
	await expect(kept).toContainText('https://example.com/other', { timeout: WAIT });
	await expect(kept.getByRole('heading', { name: '참고 전체' })).toBeVisible();
	await kept.getByRole('link', { name: '대상 열기' }).click();
	await expect(page).toHaveURL(hub.url + '/library');
});

test('읽기 전용인 화면에서는 새 참고를 부탁하는 글을 복사한다', async ({ page }) => {
	const calls = await clipboard(page);
	await page.route('**/api/requests', async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, json: { ...await response.json(), writable: false } });
	});
	await page.goto('/library');
	await button(page, '참고 추가').click();
	const dialog = page.getByRole('dialog', { name: '참고 추가' });
	await expect(dialog.getByRole('status')).toContainText('읽기 전용이라 요청을 남길 수 없습니다.', { timeout: WAIT });
	await dialog.getByRole('textbox', { name: '주소' }).fill('https://example.com/work');
	await button(dialog, '글 복사').click();
	await expect(dialog.locator('[data-request-text]')).toHaveText('새 참고를 추가해 주세요.\nhttps://example.com/work', { useInnerText: true });
	expect(calls.at(-1)).toBe('새 참고를 추가해 주세요.\nhttps://example.com/work');
});

test('편집기와 참고·애셋·테마 화면은 요청 부품까지 알림 연결 하나로 듣는다', async ({ page, library }) => {
	const hub = await library.start();
	const lines: string[] = [];
	page.on('request', (request) => { if (new URL(request.url()).pathname === '/events') lines.push(request.url()); });
	for (const [path, ready] of [
		['/decks/pages/edit', page.locator('[data-pin-entry]')], [FOURTH, button(page, make)], [assets, button(page, make)], [theme, button(page, change)]
	] as const) {
		lines.length = 0;
		await page.goto(hub.url + path);
		if (path === theme) await unfoldReview(page, NIGHT);
		// 요청을 쓸 수 있으면 요청 부품도 목록을 읽고 알림을 듣기 시작한 뒤다.
		await expect(ready).toBeEnabled({ timeout: WAIT });
		expect(lines, path).toHaveLength(1);
	}
});

test('외부 변경을 되돌리면 참고와 테마의 요청 단추가 켜지고, 쓰던 요청과 메모는 떠나기 전에 한 번만 묻는다', async ({ page, library }) => {
	const outside = join(library.repo.root, 'decks/pages/deck.json');
	const original = await readFile(outside, 'utf8');
	const hub = await library.start();
	const questions: string[] = [];
	let leave = false;
	page.on('dialog', (dialog) => {
		questions.push(dialog.message());
		return leave ? dialog.accept() : dialog.dismiss();
	});
	const reads: Request[] = [];
	page.on('request', (request) => { if (new URL(request.url()).pathname === '/api/requests' && request.method() === 'GET') reads.push(request); });
	const read = readsOf(page, '/api/requests');
	const away = page.locator('[data-slot=sidebar]').getByRole('link', { name: '애셋', exact: true });
	for (const [path, name, panel] of [[FOURTH, make, judgment(page)], [theme, change, review(page, NIGHT)]] as const) {
		leave = false;
		questions.length = reads.length = 0;
		const memo = panel.getByRole('textbox', { name: '메모' });
		await writeFile(outside, original + '\n');
		await page.goto(hub.url + path);
		if (path === theme) await unfoldReview(page, NIGHT);
		await expect(memo).toBeVisible({ timeout: WAIT });
		// 첫 조회와 알림 연결 뒤의 조회까지 잠긴 응답을 받아야 되돌린 것을 우연히 읽지 않는다.
		await expect.poll(async () => reads.length > 1 && (await (await reads.at(-1)?.response())?.json())?.held, { timeout: WAIT }).toBe(true);
		await expect(button(page, name)).toBeDisabled();
		// 되돌린 직후의 조회가 한 번 실패해도 잠금이 풀렸는지 계속 본다.
		await page.route('**/api/requests', (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
		await read();
		await writeFile(outside, original);
		await expect(button(page, name)).toBeEnabled({ timeout: WAIT });
		await button(page, name).click();
		const text = '두 번째 그림도 보여 줘.';
		await field(page).fill(text);
		await away.click();
		await expect.poll(() => questions.length).toBe(1);
		await expect(page).toHaveURL(hub.url + path);
		await expect(field(page)).toHaveValue(text);
		await expect(memo).toBeEditable({ timeout: WAIT });
		await memo.fill('간격을 다시 본다.');
		await away.click();
		await expect.poll(() => questions.length).toBe(2);
		await expect(page).toHaveURL(hub.url + path);
		await expect(memo).toHaveValue('간격을 다시 본다.');
		leave = true;
		await away.click();
		await expect(page).toHaveURL(hub.url + '/assets');
		expect(questions).toHaveLength(3);
	}
});
