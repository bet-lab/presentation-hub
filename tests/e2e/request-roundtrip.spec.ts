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
	return { request, file: folder + '/requests/' + request.id + '.json' };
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
		const out = await command(cwd, 'request', 'reply', scope, request.id, '--reply', text);
		expect(out).toContain(file + ' · done · HEAD ' + (await local('rev-parse', 'HEAD')).trim());
		expect(await local('rev-parse', 'HEAD^')).toBe(before);
		expect(await local('diff', '--name-only', 'HEAD^', 'HEAD')).toBe(file + '\n');
		const raw = await disk(cwd, file);
		expect(await local('show', 'HEAD:' + file)).toBe(raw);
		expect(JSON.parse(raw)).toEqual({ ...request, status: 'done', reply: text });
	};

	const initial = await version(url);
	const start = await git('rev-parse', 'HEAD');
	await page.goto(url + '/decks/demo/edit?segment=board-rules&beat=2');
	await page.locator('[data-pin-entry]').click();
	await page.locator('[data-pin-input]').press('Enter');
	await page.getByLabel('요청 내용').fill('여기서 제목을 줄여 주세요.');
	const pin = await create(page, page.locator('[data-pin-composer] button[type=submit]'), 'decks/demo');
	expect(pin.request.target).toMatchObject({ segment: 'board-rules', beat: 0.4, region: expect.any(Object) });
	await expect(page.locator(`[data-pin-request="${pin.request.id}"]`)).toContainText(pin.request.text);

	// 각 화면의 장기 SSE 구독이 다른 화면의 HTTP 연결 한도를 차지하지 않게 한다.
	const theme = await browser.newPage();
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
