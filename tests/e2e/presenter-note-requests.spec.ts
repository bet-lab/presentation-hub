/** 발표자 창에서 보낸 비공개 요청에 같은 내용 저장소의 CLI로 답하고, 선택한 변경만 커밋되는지 본다. */
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page } from '@playwright/test';
import { HUB } from '../helpers/build.ts';
import { type Site, tag, test } from '../helpers/editor-save.ts';

test.describe.configure({ timeout: 150_000 });

const saved = { timeout: 60_000 };
const path = '/api/decks/demo/note-requests';
const note = '한 칸이 이웃만 본다면 전체 무늬는 누가 정할까요?';
const title = '이웃만 보고도 무늬가 생길까요?';
const reason = '다음 장의 무늬를 보여 주기 전에 먼저 예측하게 합니다.';
const prompts = {
	both: '대본을 질문으로 바꾸고 제목도 함께 제안해 줘.',
	note: '대본만 질문 한 문장으로 바꿔 줘.',
	screen: '지금 대본에 맞춰 화면 제목만 질문으로 바꿔 줘.'
};
type Scope = keyof typeof prompts;

/** 허브와 같은 격리된 홈에서 실행하고, 답변은 명령 인자에 넣지 않고 표준 입력으로 보낸다. */
async function command(site: Site, args: string[], input?: string) {
	const { PATH, HOME, XDG_CONFIG_HOME } = process.env;
	const result = promisify(execFile)(process.execPath, [join(HUB, 'build/hub.js'), 'request', ...args, '--server', site.url], {
		cwd: site.root, env: { PATH, HOME, XDG_CONFIG_HOME, GIT_CONFIG_NOSYSTEM: '1' }, timeout: 30_000
	});
	result.child.stdin?.end(input);
	return (await result).stdout;
}

/** 공동 요청 목록·상세와 청중의 현재 문서·새 문서 어디에도 검토 중인 글이 없어야 한다. */
async function checkPrivacy(stage: Page, site: Site, id: string, prompt: string) {
	const list = await stage.request.get(site.url + '/api/requests');
	await expect(list).toBeOK();
	expect(await list.json()).toMatchObject({ requests: [] });
	const detail = await stage.request.get(site.url + '/api/requests/decks/demo/' + id);
	expect(detail.status()).toBe(404);
	const audience = await stage.request.get(site.url + '/decks/demo/present');
	await expect(audience).toBeOK();
	const publicText = [await stage.content(), await audience.text(), await list.text(), await detail.text()].join('\n');
	for (const text of [prompt, reason, note, title]) expect(publicText).not.toContain(text);
}

/** 발표자 본인의 목록으로 전송과 반영 결과를 확인한다. */
async function requests(view: Page, site: Site) {
	const response = await view.request.get(site.url + path, { headers: { origin: site.url } });
	await expect(response).toBeOK();
	const { items }: { items: { id: string }[] } = await response.json();
	return items;
}

/** 전송·복사 뒤의 스페이스는 다음 장으로 넘긴다. 청중 창에서 원래 장으로 돌아와 검토를 잇는다. */
async function checkSpace(stage: Page, view: Page) {
	const place = view.locator('.ph-presenter-place-now');
	await view.keyboard.press('Space');
	await expect(place).toHaveText('3');
	await expect(view.locator('#nr-panel')).toBeHidden();
	await stage.keyboard.press('ArrowLeft');
	await expect(place).toHaveText('2');
	await expect(stage).toHaveURL(/&at=4$/);
}

/** 원래 장을 떠나도 요청 대상은 고정되고, 답을 읽기만 해서는 공개 요청이나 덱이 바뀌지 않는다. */
async function review(stage: Page, site: Site, scope: Scope) {
	const audienceReads: string[] = [];
	stage.on('request', (request) => {
		const pathname = new URL(request.url()).pathname;
		if (pathname.startsWith(path)) audienceReads.push(pathname);
	});
	await stage.goto(site.url + '/decks/demo/present#s=0123456789abcdef0123456789abcdef&at=4');
	await stage.evaluate(() => window.__deck.ready());
	const [view] = await Promise.all([stage.waitForEvent('popup'), stage.keyboard.press('p')]);
	await expect(view.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', { timeout: 10_000 });
	await expect(view.locator('.ph-presenter-place-now')).toHaveText('2');
	const open = view.locator('#nr-open');
	await expect(open).toBeVisible();
	await expect(open).toHaveAccessibleName('에이전트 요청');
	const panel = view.locator('#nr-panel');
	const inbox = view.locator('#nr-inbox');
	const quickCopy = view.locator('#nr-quick-copy');
	await expect(quickCopy).toBeHidden();
	await open.click();
	const sentences = panel.locator('button.nr-sentence');
	await expect(sentences).toHaveCount(2);
	const second = await sentences.nth(1).innerText();
	await sentences.nth(1).click();
	await expect(panel.locator('mark')).toHaveText(second);
	await panel.locator('#nr-clear').click();
	await expect(panel.locator('mark')).toHaveCount(0);
	await expect(sentences).toHaveCount(2);
	const choice = view.locator('#nr-scope');
	await expect(choice).toHaveValue('both');
	if (scope !== 'both') await choice.selectOption(scope);
	const prompt = prompts[scope];
	await view.locator('#nr-prompt').fill(prompt);
	if (scope === 'both') {
		await stage.keyboard.press('ArrowRight');
		await expect(view.locator('.ph-presenter-place-now')).toHaveText('3');
		await expect(view.locator('#nr-prompt')).toHaveValue(prompt);
	}
	await view.locator('#nr-send').click();
	await expect(panel).toBeHidden(saved);
	if (scope === 'note') await checkSpace(stage, view);
	const script = view.locator('.ph-presenter-note');
	await expect(script).toBeVisible();
	await expect(script).toHaveText(site.original.segments[scope === 'both' ? 2 : 1].notes ?? '');
	await expect(inbox).toBeVisible(saved);
	const pending = await requests(view, site);
	const target = { segment: 1, beat: 0, field: 'notes', start: 0, end: 0, scope, prompt, source: site.original.segments[1].notes };
	expect(pending).toMatchObject([{ ...target, state: 'pending', id: expect.any(String) }]);

	// 실제 클립보드를 덮어쓰지 않고 발표자 창이 복사한 명령의 덱과 요청 번호를 대조한다.
	await view.evaluate(() => {
		let text = '';
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: { writeText: async (value: string) => { text = value; }, readText: async () => text }
		});
	});
	await expect(quickCopy).toBeVisible();
	await expect(quickCopy).toHaveAccessibleName('보낼 말 복사');
	await quickCopy.click();
	await expect(quickCopy).toHaveAccessibleName('복사 완료');
	if (scope === 'note') await checkSpace(stage, view);
	const copied = await view.evaluate(() => navigator.clipboard.readText());
	expect(copied).toContain(`hub request show ${pending[0].id} --deck demo --notes --json`);
	expect(copied).toContain(`hub request wait --notes --take --deck demo --id ${pending[0].id} --json`);
	expect(copied).not.toContain(prompt);
	await expect(panel).toBeHidden();
	await expect(script).toBeVisible();

	const output = await command(site, ['wait', '--notes', '--take', '--deck', 'demo', '--timeout', '1', '--json']);
	const taken: { request: { id: string; revision: number }; taken: boolean } = JSON.parse(output);
	expect(taken).toMatchObject({ taken: true, request: { ...target, id: pending[0].id, state: 'doing', revision: expect.any(Number) } });
	const { id, revision } = taken.request;
	const proposal = { reason, ...(scope === 'screen' ? {} : { note }), ...(scope === 'note' ? {} : { props: { title } }) };
	await command(site, ['reply', 'demo', id, '--notes', '--revision', String(revision), '--stdin'], JSON.stringify(proposal));
	await expect(inbox).toContainText('답변', saved);
	await expect(quickCopy).toBeHidden();
	await expect(panel).toBeHidden();
	await inbox.click();
	await expect(panel).toContainText(prompt);
	await expect(panel).toContainText(reason);
	if (scope !== 'screen') await expect(panel).toContainText(note);
	if (scope !== 'note') await expect(panel).toContainText(title);
	if (scope === 'both') await expect(panel.locator('.nr-diff-field')).toHaveText(['슬라이드 노트', '화면 · 제목']);

	await checkPrivacy(stage, site, id, prompt);
	expect(audienceReads).toEqual([]);
	await site.check(site.original);
	return view;
}

/** 한 번의 반영이 끝난 뒤 커밋과 작업 사본 모두 고른 칸만 달라야 한다. */
async function applied(view: Page, site: Site, field: Scope) {
	await expect.poll(() => requests(view, site), saved).toMatchObject([{ state: 'applied', applied: field }]);
	const expected = structuredClone(site.original);
	if (field !== 'screen') expected.segments[1].notes = note;
	if (field !== 'note') expected.segments[1].props.title = title;
	await site.check(expected, { note: 'setNotes', screen: 'setProps', both: 'setNotes, setProps' }[field]);
}

test('노트와 제목을 함께 제안해도 노트만 반영하고 앞 슬라이드부터 두 창에서 다시 연습한다', async ({ page, site }) => {
	const view = await review(page, site, 'both');
	await view.setViewportSize({ width: 1440, height: 900 });
	await expect(view.locator('#nr-both')).toBeEnabled();
	await view.locator('#nr-note').click();
	await applied(view, site, 'note');
	await view.locator('#nr-rehearse').click();
	await expect(page).toHaveURL(/&at=[0-3]$/);
	await expect(view.locator('.ph-presenter-place-now')).toHaveText('1');
	const thumbnails = view.getByRole('navigation', { name: '슬라이드별 이동' });
	await thumbnails.getByRole('button', { name: /^2 / }).click();
	await expect(page).toHaveURL(/&at=4$/);
	await expect(view.locator('.ph-presenter-note')).toHaveText(note);
	await page.evaluate(() => window.__deck.ready());
	await expect(page.locator('.ph-stage:not([inert]) h1')).toHaveText(String(site.original.segments[1].props.title));
});

test('노트만 요청하면 화면 반영 없이 답을 닫았다 다시 열어 대본을 저장한다', async ({ page, site }) => {
	const view = await review(page, site, 'note');
	// 답변을 읽는 동안에도 리모컨과 가리기는 두 창에 한 번씩 전달된다.
	const panel = view.locator('#nr-panel');
	await view.keyboard.press('PageDown');
	await expect(page).toHaveURL(/&at=5$/);
	await expect(view.locator('.ph-presenter-place-now')).toHaveText('3');
	await expect(panel).toContainText(prompts.note);
	await view.keyboard.press('PageUp');
	await expect(page).toHaveURL(/&at=4$/);
	await view.keyboard.press('b');
	await expect(view.locator('main')).toHaveAttribute('data-cover', 'black');
	await view.keyboard.press('b');
	await expect(view.locator('main')).not.toHaveAttribute('data-cover');
	await view.keyboard.press('Escape');
	await expect(view.locator('#nr-inbox')).toBeFocused();
	await view.keyboard.press('Enter');
	await view.locator('#nr-close').click();
	await checkSpace(page, view);
	await view.locator('#nr-inbox').click();
	await expect(view.locator('#nr-both')).toBeHidden();
	await view.locator('#nr-note').click();
	await applied(view, site, 'note');
});

test('다른 장이 저장되어도 쓰던 요청을 읽고 같은 창에서 새로고침한 뒤 이어 쓴다', async ({ page, site }) => {
	await page.goto(site.url + '/decks/demo/present#s=0123456789abcdef0123456789abcdef&at=4');
	await page.evaluate(() => window.__deck.ready());
	const [view] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	const open = view.locator('#nr-open');
	const prompt = view.locator('#nr-prompt');
	const send = view.locator('#nr-send');
	await open.click();
	await view.locator('#nr-scope').selectOption('note');
	await prompt.fill(prompts.note);
	await prompt.press('PageDown');
	await prompt.press('w');
	await expect(prompt).toHaveValue(prompts.note + 'w');
	await expect(page).toHaveURL(/&at=4$/);
	await expect(view.locator('main')).not.toHaveAttribute('data-cover');
	await prompt.fill(prompts.note);
	await expect(send).toBeEnabled();
	const changed = structuredClone(site.original);
	changed.segments[0].notes = '앞 장에서 먼저 그림을 소개한다.';
	const response = await page.request.put(site.url + '/api/decks/demo', {
		headers: { origin: site.url, 'if-match': tag(site.original), 'x-deck-operations': 'setNotes' },
		data: changed
	});
	expect(response.status()).toBe(204);
	await expect(send).toBeDisabled(saved);
	await expect(view.locator('.nr-issue')).toContainText('덱이 바뀌');
	await view.locator('#nr-close').click();
	await open.click();
	await expect(prompt).toHaveValue(prompts.note);
	await expect(send).toBeDisabled();
	await view.locator('#nr-close').click();
	await page.reload();
	await page.evaluate(() => window.__deck.ready());
	await view.reload();
	await open.click();
	await expect(prompt).toHaveValue(prompts.note);
	await expect(view.locator('#nr-scope')).toHaveValue('note');
	await expect(send).toBeEnabled();
	await expect.poll(() => requests(view, site)).toEqual([]);
	expect(await page.content()).not.toContain(prompts.note);
	await view.locator('#nr-cancel').click();
	await view.reload();
	await open.click();
	await expect(prompt).toHaveValue('');
	await site.check(changed, 'setNotes');
});

test('전송 응답을 놓쳐도 두 번 접수하지 않고, 작업이 시작된 뒤 남은 수정 초안은 복사만 허용한다', async ({ page, site }) => {
	await page.goto(site.url + '/decks/demo/present#s=0123456789abcdef0123456789abcdef&at=4');
	await page.evaluate(() => window.__deck.ready());
	const [view] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	const open = view.locator('#nr-open');
	const panel = view.locator('#nr-panel');
	const prompt = view.locator('#nr-prompt');
	const inbox = view.locator('#nr-inbox');
	await open.click();
	await prompt.fill(prompts.both);
	await view.route(site.url + path, async route => {
		if (route.request().method() !== 'POST') return route.continue();
		// 허브가 접수한 뒤에 응답만 끊는다.
		expect((await route.fetch()).ok()).toBe(true);
		await route.abort('failed');
	}, { times: 1 });
	await view.locator('#nr-send').click();
	await expect(view.locator('.nr-issue')).not.toBeEmpty();
	const first = await requests(view, site);
	expect(first).toHaveLength(1);
	await view.reload();
	await open.click();
	await expect(prompt).toHaveValue(prompts.both);
	await view.locator('#nr-send').click();
	await expect(panel).toBeHidden();
	expect(await requests(view, site)).toEqual(first);

	await inbox.click();
	await view.locator('#nr-edit').click();
	await prompt.fill(prompts.note);
	const result = await command(site, ['wait', '--notes', '--take', '--id', first[0].id, '--deck', 'demo', '--timeout', '1', '--json']);
	const { request } = JSON.parse(result);
	await expect(view.locator('#nr-send')).toBeDisabled(saved);
	await view.locator('#nr-close').click();
	await inbox.click();
	await view.locator('.nr-draft').click();
	await expect(view.locator('#nr-saved-draft')).toHaveValue(prompts.note);
	await expect(view.locator('#nr-saved-draft')).not.toBeEditable();
	await expect(view.locator('#nr-send')).toHaveCount(0);
	await view.locator('#nr-discard-draft').click();
	await command(site, ['reply', 'demo', first[0].id, '--notes', '--revision', String(request.revision), '--stdin'], JSON.stringify({ reason, note }));
	await expect(inbox).toContainText('답변', saved);
	await inbox.click();
	await view.locator('#nr-dismiss').click();
	await view.locator('#nr-confirm-dismiss').click();
	await expect(panel).toBeHidden();
	await checkSpace(page, view);
	expect(await requests(view, site)).toEqual([]);
	expect(await page.content()).not.toContain(prompts.note);
	await site.check(site.original);
});

test('화면만 요청하면 노트는 유지하고 새로 연 발표에 바뀐 제목을 보인다', async ({ page, site }) => {
	const view = await review(page, site, 'screen');
	await expect(view.locator('#nr-note')).toBeHidden();
	await view.locator('#nr-screen').click();
	await applied(view, site, 'screen');
	await page.reload();
	await page.evaluate(() => window.__deck.ready());
	await expect(page.locator('.ph-stage:not([inert]) h1')).toHaveText(title);
});

test('함께 반영한 뒤 연습을 눌러야 두 창이 앞 슬라이드의 마지막 장면에서 새 판을 연다', async ({ page, site }) => {
	const view = await review(page, site, 'both');
	await view.setViewportSize({ width: 1440, height: 900 });
	const prior = page.url();
	await expect(view.locator('.ph-presenter-place-now')).toHaveText('3');
	await view.locator('#nr-close').click();
	await view.locator('#nr-open').click();
	await view.locator('#nr-prompt').fill(prompts.note);
	await view.locator('#nr-close').click();
	await view.locator('#nr-inbox').click();
	await view.locator('#nr-both').click();
	await applied(view, site, 'both');
	await expect(page).toHaveURL(prior);
	expect(await page.content()).not.toContain(title);

	await view.locator('#nr-rehearse').click();
	await expect(page).toHaveURL(/&at=3$/, saved);
	await expect(view.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', saved);
	const current = view.locator('.desk-beats').getByRole('button', { name: '4번째 장면' });
	await expect(current).toBeVisible();
	await expect(current).toHaveAttribute('aria-current', 'step');
	await page.keyboard.press('ArrowRight');
	await expect(page).toHaveURL(/&at=4$/);
	await expect(view.locator('.ph-presenter-note')).toHaveText(note);
	await page.evaluate(() => window.__deck.ready());
	await expect(page.locator('.ph-stage:not([inert]) h1')).toHaveText(title);
	// 둘째 장에 답을 반영하는 동안 셋째 장에 따로 적어 둔 초안이다.
	await expect(view.locator('#nr-open')).toHaveAccessibleName('에이전트 요청');
	await page.keyboard.press('ArrowRight');
	await expect(page).toHaveURL(/&at=5$/);
	await expect(view.locator('.ph-presenter-place-now')).toHaveText('3');
	await view.locator('#nr-open').click();
	await expect(view.locator('#nr-prompt')).toHaveValue(prompts.note);
	const html = await page.content();
	for (const text of [prompts.both, prompts.note, reason]) expect(html).not.toContain(text);
});

test('일반 발표 주소에서 수정안을 열고 제목만 저장한 뒤 확인이 끊겨도 반영 기록과 다음 장 요청을 유지한다', async ({ page, site }) => {
	const view = await review(page, site, 'both');
	const [{ id }] = await requests(view, site);
	const audience = page.url();
	let writes = 0;
	view.on('request', request => {
		if (request.method() === 'PUT' && new URL(request.url()).pathname === '/api/decks/demo') writes++;
	});
	await view.locator('#nr-close').click();
	await view.setViewportSize({ width: 1440, height: 900 });
	await view.locator('#nr-inbox').click();
	await view.getByRole('button', { name: '화면 비교와 항목 편집' }).click();

	const studio = view.getByRole('dialog', { name: '화면과 흐름 검토' });
	const brightness = studio.getByRole('combobox', { name: '발표자 창 밝기' });
	await expect(brightness).toBeVisible();
	await expect(brightness).toHaveValue('light');
	await brightness.selectOption({ label: '어둡게' });
	await expect(studio).toHaveCSS('color-scheme', 'dark');
	await expect(view.locator('#desk-mode')).toHaveValue('dark');
	const original = studio.frameLocator('iframe[title="원본"]').locator('.ph-stage:not([inert]) h1');
	const revised = studio.frameLocator('iframe[title="수정안"]').locator('.ph-stage:not([inert]) h1');
	await expect(studio.locator('.ns-canvas[data-status="ready"]')).toHaveCount(2, saved);
	await expect(original).toHaveText(String(site.original.segments[1].props.title));
	await expect(revised).toHaveText(title);

	const edited = '이웃을 보면 무늬를 알 수 있을까요?';
	await studio.getByRole('checkbox', { name: '슬라이드 노트 반영' }).uncheck();
	await expect(studio.getByRole('textbox', { name: '슬라이드 노트 수정안' })).toBeDisabled();
	await studio.getByRole('textbox', { name: '제목 수정안' }).fill(edited);
	await expect(revised).toHaveText(edited, saved);
	await expect(original).toHaveText(String(site.original.segments[1].props.title));

	const prompt = '앞에서 던진 질문에 답하며 무늬의 규칙을 소개해 줘.';
	await studio.getByRole('button', { name: '3장 수정 요청' }).click();
	await studio.getByRole('textbox', { name: '3장 수정 방향' }).fill(prompt);
	await studio.getByRole('combobox', { name: '3장 수정 범위' }).selectOption('note');
	await studio.getByRole('button', { name: '별도 요청 보내기' }).click();
	await expect(studio.getByRole('status').filter({ hasText: '요청을 보냈습니다' })).toBeVisible(saved);
	const pending = { state: 'pending', stale: false, segment: 2, beat: 0, field: 'notes', scope: 'note', prompt };
	const before = await requests(view, site);
	expect(before).toHaveLength(2);
	expect(before).toContainEqual(expect.objectContaining(pending));
	const neighbour = before.find(row => row.id !== id);
	if (!neighbour) throw new Error('다음 장의 별도 요청이 없습니다.');
	expect(neighbour).not.toHaveProperty('parent');
	await site.check(site.original);

	// 첫 확인과 즉시 재시도만 끊는다. 자동 복구가 빨라도 확인 대기 화면을 볼 때까지 그 응답을 보류한다.
	const resume = Promise.withResolvers<void>();
	const confirmations: unknown[] = [];
	await view.route('**/note-requests', async route => {
		const request = route.request();
		const body = request.method() === 'POST' ? request.postDataJSON() : null;
		if (body?.action === 'applied' && body.id === id) {
			confirmations.push(body);
			if (confirmations.length <= 2) return route.abort('failed');
			await resume.promise;
		}
		await route.continue();
	});
	try {
		await studio.getByRole('button', { name: '1개 반영' }).click();
		await expect(studio).toBeHidden(saved);
		await expect(view.locator('#nr-recover')).toBeVisible();
		expect(writes).toBe(1);
	} finally {
		resume.resolve();
	}
	await expect(view.locator('#nr-rehearse')).toBeVisible({ timeout: 20_000 });
	expect(confirmations).toHaveLength(3);
	expect(confirmations[0]).toMatchObject({ applied: 'screen', accepted: { props: { title: edited } } });
	expect(confirmations.slice(1)).toEqual([confirmations[0], confirmations[0]]);
	const after = await requests(view, site);
	expect(after).toHaveLength(2);
	expect(after.find(row => row.id === id)).toMatchObject({
		state: 'applied', applied: 'screen', proposal: { note, props: { title } }
	});
	expect(after.find(row => row.id === neighbour.id)).toMatchObject(pending);
	const expected = structuredClone(site.original);
	expected.segments[1].props.title = edited;
	await site.check(expected, 'setProps');
	expect(writes).toBe(1);
	await expect(page).toHaveURL(audience);
	expect(await page.content()).not.toContain(edited);
});
