/** 공개 예제를 독립 Git에 담고 화면에서 등록한 요청에 실제 hub 명령으로 답한다. */
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Locator, type Page } from '@playwright/test';
import type { RequestJson } from '../../src/slices/requests/index.ts';
import { HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { button, test } from '../helpers/library-e2e.ts';
import { NIGHT, openReview } from '../helpers/theme-e2e.ts';

/** 답을 알린 뒤 화면마다 목록을 다시 읽는다. 허브는 Git과 요청의 대상을 모두 확인한 뒤에야 답한다. */
const READ = { timeout: 45_000 };
const disk = (root: string, file: string) => readFile(join(root, file), 'utf8');
const row = (page: Page, id: string) => page.locator(`[data-request-select="${id}"]`);
const answer = (page: Page, id: string) => page.locator(`[data-request-detail="${id}"] [data-request-reply]`);

async function create(page: Page, submit: Locator, folder: string) {
	const saved = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/requests');
	await submit.click();
	const response = await saved;
	expect(response.status(), await response.text()).toBe(201);
	const request: RequestJson = await response.json();
	expect(request.status).toBe('open');
	return { request, revision: response.headers().etag.slice(1, -1), file: folder + '/requests/' + request.id + '.json' };
}

async function version(url: string) {
	const response = await fetch(url + '/decks.json');
	expect(response.status).toBe(200);
	const { generation, revision } = await response.json();
	expect(generation).toMatch(/^[a-f0-9]{16}$/);
	expect(revision).toBeTruthy();
	return { generation, revision };
}

test('핀과 테마에 명령으로 답하면 열린 화면과 목록이 초안과 발표 판을 유지하며 사본별로 갱신된다', async ({ library, page, browser }) => {
	// 요청 둘을 남기고 세 번 답한다. 저장마다 허브가 바뀐 판을 빌드하고 모든 장면을 그려 본다.
	test.setTimeout(420_000);
	const { root, git } = library.repo;
	const home = dirname(root);
	const { url } = await library.start();
	const command = async (cwd: string, ...args: string[]) => {
		const { stdout } = await promisify(execFile)(process.execPath, [join(HUB, 'build/hub.js'), '--server', url, ...args], {
			cwd, env: { ...process.env, HOME: home, XDG_CONFIG_HOME: home }
		});
		return stdout;
	};
	const reply = async (cwd: string, pin: Awaited<ReturnType<typeof create>>, text: string) => {
		const local = gitIn(cwd);
		const before = await local('rev-parse', 'HEAD');
		const { request, file } = pin;
		expect(JSON.parse(await disk(cwd, file))).toEqual(request);
		const scope = file.startsWith('library/') ? '--library' : 'demo';
		const out = await command(cwd, 'request', 'reply', scope, request.id, '--revision', pin.revision, '--reply', text);
		expect(out).toContain(file + ' · done · HEAD ' + (await local('rev-parse', 'HEAD')).trim());
		expect(await local('rev-parse', 'HEAD^')).toBe(before);
		expect(await local('diff', '--name-only', 'HEAD^', 'HEAD')).toBe(file + '\n');
		const raw = await disk(cwd, file);
		expect(await local('show', 'HEAD:' + file)).toBe(raw);
		expect(JSON.parse(raw)).toEqual({ ...request, status: 'done', reply: text });
	};

	const initial = await version(url);
	const start = await git('rev-parse', 'HEAD');
	const author = { 'x-forwarded-for': '100.64.0.7', 'tailscale-user-name': 'Writer', 'tailscale-user-login': 'writer@example.invalid' };
	await page.setExtraHTTPHeaders(author);
	await page.goto(url + '/decks/demo/edit?segment=board-rules&beat=2');
	await page.locator('[data-pin-entry]').click();
	await page.locator('[data-pin-input]').press('Enter');
	await page.getByLabel('요청 내용').fill('여기서 제목을 줄여 주세요.');
	const pin = await create(page, page.locator('[data-pin-composer] button[type=submit]'), 'decks/demo');
	expect(pin.request.target).toMatchObject({ segment: 'board-rules', beat: 0.4, region: expect.any(Object) });
	await expect(page.locator(`[data-pin-request="${pin.request.id}"]`)).toContainText(pin.request.text);

	// 각 화면의 장기 SSE 구독이 다른 화면의 HTTP 연결 한도를 차지하지 않게 한다.
	const theme = await browser.newPage({ extraHTTPHeaders: author });
	const list = await browser.newPage();
	const branch = await browser.newPage();
	try {
		await openReview(theme, url + '/themes?theme=' + NIGHT, NIGHT);
		const panel = theme.locator('[data-reference-request="theme:night-field"]');
		const compose = button(panel, '이 테마 고쳐 줘');
		await compose.click();
		const draft = panel.getByLabel('요청 글');
		await draft.fill('줄 간격을 넓혀 주세요.');
		const ref = await create(theme, button(panel, '요청 남기기'), 'library');
		expect(ref.request.target).toEqual({ theme: 'night-field' });
		const article = panel.locator('#request-' + ref.request.id);
		await expect(article).toContainText(ref.request.text, READ);
		await expect(draft).toHaveCount(0);
		await compose.click();
		const unsent = '다음 화면의 여백도 확인하고 있습니다.';
		await draft.fill(unsent);

		await list.goto(url + '/requests');
		await row(list, pin.request.id).click();
		const detail = list.locator(`[data-request-detail="${pin.request.id}"]`);
		await expect(row(list, pin.request.id)).toContainText('Writer');
		await expect(detail).toContainText('요청자 Writer');
		await expect(detail).not.toContainText('마지막 수정');
		await button(detail, '상태 변경').click();
		await detail.getByRole('combobox').selectOption('done');
		const pending = detail.getByLabel('답변');
		await pending.fill('편집 중인 답');
		const documents = await Promise.all([page, theme, list].map((tab) => tab.evaluateHandle(() => document)));
		const work = root + '.workspaces/pins';
		expect(await command(root, 'try', 'pins')).toContain(work);

		const first = '제목을 한 줄로 줄였습니다.';
		await reply(root, pin, first);
		await expect(page.locator('[data-pin-reply]')).toHaveText(first, READ);
		await expect(answer(list, pin.request.id)).toHaveText(first, READ);
		await expect(pending).toHaveValue('편집 중인 답');
		await expect(button(detail, '저장')).toBeDisabled();
		await expect(row(list, ref.request.id)).toContainText('열림');
		await button(detail, '취소').click();
		await row(list, ref.request.id).click();
		const second = '제목과 본문 사이를 넓혔습니다.';
		await reply(root, ref, second);
		await expect(article).toContainText(second, READ);
		await expect(answer(list, ref.request.id)).toHaveText(second, READ);
		await expect(list.locator('[data-request-detail]')).toContainText('요청자 Writer');
		await expect(draft).toHaveValue(unsent);
		await expect(page.locator('[data-pin-reply]')).toHaveText(first);

		// 초기 목록은 실제 서버에서 읽되 실험의 알림 연결만 끊는다. 놓친 답은 재접속의 GET으로 받아야 한다.
		let offline = true;
		await branch.route('**/w/pins/events', (route) => offline ? route.abort() : route.continue());
		await branch.goto(url + '/w/pins/requests');
		await row(branch, pin.request.id).click();
		await expect(branch.locator('[data-request-offline]')).toBeVisible();
		await expect(row(branch, pin.request.id)).toContainText('열림');
		const original = await branch.evaluateHandle(() => document);
		const isolated = '실험 안의 제목만 바꿨습니다.';
		const live = await git('rev-parse', 'HEAD');
		await reply(work, pin, isolated);
		await expect(row(branch, pin.request.id)).toContainText('열림');
		offline = false;
		await expect(answer(branch, pin.request.id)).toHaveText(isolated, READ);
		await expect(row(branch, pin.request.id)).toContainText('Writer');
		await expect(branch.locator('[data-request-detail]')).toContainText('요청자 Writer');
		await expect(branch.locator('[data-request-offline]')).toHaveCount(0);
		await expect(row(branch, ref.request.id)).toContainText('열림');
		await expect(page.locator('[data-pin-reply]')).toHaveText(first);
		expect(await git('rev-parse', 'HEAD')).toBe(live);
		expect(JSON.parse(await disk(root, pin.file)).reply).toBe(first);
		expect((await git('diff', '--name-only', start.trim(), 'HEAD')).trim().split('\n')).toEqual([pin.file, ref.file]);
		expect(await git('status', '--porcelain')).toBe('');
		expect(await version(url)).toEqual(initial);
		for (const doc of [...documents, original]) expect(await doc.evaluate((d) => d === document)).toBe(true);
	} finally {
		await Promise.all([theme, list, branch].map((tab) => tab.close()));
	}
});

/** 발표에서 요청을 보내고, 다른 탭의 목록에서 같은 요청을 연다. */
async function fromStage(stage: Page, list: Page, url: string) {
	await stage.goto(url + '/decks/demo/present#s=0123456789abcdef0123456789abcdef&at=2');
	await stage.evaluate(() => window.__deck.ready());
	await stage.keyboard.press('r');
	await stage.getByRole('textbox', { name: '요청 내용' }).fill('여백을 확인해 주세요.');
	const { request } = await create(stage, button(stage, '남기기'), 'decks/demo');
	const notice = stage.locator('.ph-request-status');
	// 탭이 열려 있는 동안에는 목록이 말하므로 알림을 되풀이하지 않는다
	await stage.keyboard.press('Escape');
	await expect(notice).toContainText('1번 슬라이드에 요청을 남겼습니다');
	await list.goto(url + '/requests');
	await list.getByRole('button', { name: /^전체 \d/ }).click();
	await row(list, request.id).click(READ);
	return { id: request.id, notice, detail: list.locator(`[data-request-detail="${request.id}"]`) };
}

/** 목록에서 상태를 바꾸고 저장한 답이 상세에 나타날 때까지 기다린다. */
async function changeStatus(detail: Locator, reply?: string) {
	await button(detail, '상태 변경').click();
	await detail.getByRole('combobox', { name: '상태' }).selectOption(reply ? 'done' : 'doing');
	if (reply) await detail.getByRole('textbox', { name: '답변' }).fill(reply);
	await button(detail, '저장').click();
	if (reply) await expect(detail.locator('[data-request-reply]')).toHaveText(reply, READ);
}

test('발표 창에 404가 오기 전이나 삭제 알림이 멈춘 동안에 되돌려도 원래 창에 답을 한 번 알린다', async ({ library, page, browser }) => {
	test.setTimeout(180_000);
	const { url } = await library.start();
	const list = await browser.newPage();
	await page.clock.install();
	await list.clock.install();
	const release = Promise.withResolvers<void>();
	try {
		for (const early of [true, false]) {
			const { id, notice, detail } = await fromStage(page, list, url);
			const path = url + '/api/requests/decks/demo/' + id;
			const toast = list.locator('[data-sonner-toast]').filter({ hasText: '요청을 삭제했습니다.' });
			const replies = await notice.evaluateHandle((node) => {
				const values: string[] = [];
				new MutationObserver((changes) => {
					for (const change of changes) for (const part of change.addedNodes) {
						if (part instanceof HTMLElement && part.matches('.ph-request-detail')) values.push(part.innerText);
					}
				}).observe(node, { childList: true });
				return values;
			});
			if (early) {
				// 실제 404의 전송만 늦춘다. 같은 id로 되돌린 뒤 발표 창이 새 조회를 마치고 나서 놓는다.
				let held = false;
				await page.route(path, async (route) => {
					const response = await route.fetch();
					if (response.status() === 404) {
						held = true;
						await release.promise;
					}
					await route.fulfill({ response });
				});
				await button(detail, '요청 삭제').click();
				await expect.poll(() => held, READ).toBe(true);
				await expect(notice).toContainText('요청을 남겼습니다');
			} else {
				await button(detail, '요청 삭제').click();
				await expect(notice).toBeHidden(READ);
				await expect(toast).toBeVisible(READ);
				// 다른 창을 보느라 알림 시간이 멈추어도 발표 창의 30초와 삭제 창의 대기 갱신은 지난다.
				await list.evaluate(() => {
					Object.defineProperty(document, 'hidden', { configurable: true, value: true });
					document.dispatchEvent(new Event('visibilitychange'));
				});
				const kept = list.waitForResponse((r) => r.url() === path && r.status() === 204, READ);
				await list.clock.fastForward(60_000);
				await kept;
				const missing = page.waitForResponse((r) => r.url() === path && r.status() === 404, READ);
				await page.clock.fastForward(31_000);
				expect((await missing).headers()['x-hub-request-undo']).toBe('open');
				await list.evaluate(() => {
					Reflect.deleteProperty(document, 'hidden');
					document.dispatchEvent(new Event('visibilitychange'));
				});
			}
			const restored = page.waitForResponse((r) => r.url() === path && r.status() === 200, READ);
			await button(toast, '되돌리기').click(READ);
			await restored;
			release.resolve();
			await row(list, id).click(READ);
			await changeStatus(detail);
			await expect(notice).toContainText('1번 슬라이드 고치는 중', READ);
			const reply = '첫 슬라이드 여백을 확인했습니다.';
			await changeStatus(detail, reply);
			await expect(notice).toContainText('1번 슬라이드 답변', READ);
			await expect(notice.locator('.ph-request-detail')).toHaveText(reply);
			await expect(page).toHaveURL(/&at=2$/);
			await button(notice, '닫기').click();
			expect(await replies.jsonValue()).toEqual([reply]);
		}
	} finally {
		release.resolve();
		await list.close();
	}
});

test('답변 뒤 테마를 되돌리면 답변이 남고, 본문도 고쳤을 때만 U로 새 내용을 연다', async ({ library, page, browser }) => {
	test.setTimeout(180_000);
	const { url } = await library.start();
	const other = await browser.newPage();
	try {
		const { notice, detail } = await fromStage(page, other, url);
		const reply = '현재 여백은 그대로입니다.';
		await changeStatus(detail, reply);
		await expect(notice).toContainText('1번 슬라이드 답변', READ);
		await other.goto(url + '/themes?deck=demo');
		const using = other.locator('[data-using]');
		await expect(using).toHaveAttribute('data-using', 'default', READ);
		await other.locator(`[data-use="${NIGHT}"]`).click();
		await expect(using).toHaveAttribute('data-using', NIGHT, READ);
		await expect(notice).toContainText('1번 슬라이드 수정됨', READ);
		const renew = notice.getByRole('button', { name: /새 내용 보기/ });
		await expect(renew).toBeVisible();
		await button(other, '되돌리기').click();
		await expect(using).toHaveAttribute('data-using', 'default', READ);
		await expect(notice).toContainText('1번 슬라이드 답변', READ);
		await expect(renew).toHaveCount(0);
		await expect(notice.locator('.ph-request-detail')).toHaveText(reply);
		// 이번에는 본문을 고친 뒤 테마만 바꿨다가 되돌린다. 발표의 첫 구간, 진행도 0.4를 지킨다.
		const api = url + '/api/decks/demo';
		const current = await other.request.get(api);
		const deck = await current.json();
		const title = page.locator('.ph-stage:not([inert]) h2').first();
		const before = deck.segments[0].props.title;
		const after = '작은 규칙과 무늬';
		deck.segments[0].props.title = after;
		const saved = await other.request.put(api, {
			headers: { origin: url, 'if-match': current.headers().etag, 'x-deck-operations': 'setProps' }, data: deck, ...READ
		});
		expect(saved.status(), await saved.text()).toBe(204);
		await expect(renew).toBeVisible(READ);
		await other.locator(`[data-use="${NIGHT}"]`).click();
		await expect(using).toHaveAttribute('data-using', NIGHT, READ);
		await button(other, '되돌리기').click();
		await expect(using).toHaveAttribute('data-using', 'default', READ);
		await expect(renew).toBeVisible();
		await expect(title).toHaveText(before);
		await button(notice, '닫기').click();
		await expect(notice).toBeHidden();
		await page.keyboard.press('u');
		await expect(title).toHaveText(after, READ);
		await expect(notice).toBeHidden();
		await expect(page).toHaveURL(/&at=2$/);
	} finally {
		await other.close();
	}
});
