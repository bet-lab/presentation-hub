/** 실물 Git·빌드한 허브·두 번째 탭을 통해 테마 판정과 권한, 파일별 충돌을 확인한다. */
import { cp, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { repaintInPage } from '../../src/platform/capture-browser.server.ts';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { createExperimentOwner, prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { onNextWrite, readsOf } from '../helpers/hub-screen.ts';
import { button, test } from '../helpers/library-e2e.ts';
import { differingPixels } from '../helpers/png.ts';
import { choose, NIGHT, openReview, PAPER, review, row, unfoldReview, WAIT } from '../helpers/theme-e2e.ts';

const path = 'themes/' + PAPER + '/theme.json';
const api = '/api/themes/' + PAPER;
const screen = '/themes?theme=' + PAPER;

/** 서버 응답과 무관하게 작업 트리에 실제로 적힌 내용을 읽는다. */
const disk = (root: string) => readFile(join(root, path), 'utf8');
const note = (page: Page) => review(page).getByRole('textbox', { name: '메모' });
const state = (page: Page) => review(page).getByRole('combobox', { name: '상태' });
const save = (page: Page) => button(review(page), '저장');

/** 최신 태그를 독립적으로 읽은 다른 편집자의 실제 커밋. */
async function otherWriter(page: Page, value: string) {
	const origin = new URL(page.url()).origin;
	const current = await page.request.get(origin + api);
	const tag = current.headers().etag;
	expect(tag).toMatch(/^"[0-9a-f]{64}"$/);
	const saved = await page.request.put(origin + api, {
		headers: { origin, 'if-match': tag }, data: { status: 'adopted', marks: { note: value } }
	});
	expect(saved.status(), await saved.text()).toBe(204);
	return tag;
}

const deckApi = '/api/decks/pages';
const use = (page: Page, id: string) => page.locator(`[data-use="${id}"]`);

/** 편집기를 열어 둔 다른 탭의 저장과 같은 요청으로 덱의 제목을 고친다. */
async function retitle(page: Page, title: string) {
	const { origin } = new URL(page.url());
	const current = await page.request.get(origin + deckApi);
	const saved = await page.request.put(origin + deckApi, {
		headers: { origin, 'if-match': current.headers().etag, 'x-deck-operations': 'setDeck' }, data: { ...await current.json(), title }
	});
	expect(saved.status(), await saved.text()).toBe(204);
}

/** PUT 응답과 저장 뒤 새로 읽은 판정을 모두 확인한다. */
async function submit(page: Page, endpoint = api) {
	await expect(save(page)).toBeEnabled();
	const written = page.waitForResponse((r) => new URL(r.url()).pathname === endpoint && r.request().method() === 'PUT');
	await save(page).click();
	const result = await written;
	expect(result.status()).toBe(204);
	expect(result.request().headers()['if-match']).toMatch(/^"[0-9a-f]{64}"$/);
	await expect(review(page)).toContainText('저장됨', { timeout: WAIT });
	await expect(save(page)).toBeDisabled();
}

/** 판정·상태 이외의 파일이 묶이거나 한 저장이 여러 커밋이 되는지 확인한다. */
async function committed(root: string, parent: string) {
	const git = gitIn(root);
	expect(await git('rev-parse', 'HEAD^')).toBe(parent);
	expect((await git('diff', '--name-only', 'HEAD^', 'HEAD')).trim()).toBe(path);
	expect(await disk(root)).toBe(await git('show', 'HEAD:' + path));
	expect(await git('status', '--porcelain')).toBe('');
	return git('rev-parse', 'HEAD');
}

/** 덱 파일에 지정한 테마를 그대로 발표한다. 견주기용 덮어쓰기를 넣지 않는다. */
async function present(page: Page, origin: string) {
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.goto(origin + '/decks/pages/present');
	const theme = page.locator('.ph-stage:not([inert]) .ph-theme');
	await expect(theme).toHaveAttribute('data-theme', PAPER);
	await expect(theme.locator('h1')).toHaveText('세포 자동자를 알린 세 편의 글');
	await page.evaluate(() => window.__deck.ready());
	await page.evaluate(repaintInPage);
	return page.screenshot();
}

test('좋아요와 채택·은퇴가 각각 한 커밋에 남고 새 탭과 기존 덱의 발표가 맞는다', async ({ page, context, library }) => {
	test.setTimeout(150_000);
	const { root, git } = library.repo;
	const deck = join(root, 'decks/pages/deck.json');
	const bytes = (await readFile(deck, 'utf8')).replace('"theme": "default"', '"theme": "' + PAPER + '"');
	await writeFile(deck, bytes);
	await git('add', deck);
	await git('commit', '-qm', '기존 덱에 후보 테마 지정');
	const before = await git('rev-parse', 'HEAD');
	const original = JSON.parse(await disk(root));
	const hub = await library.start();
	const old = await present(await context.newPage(), hub.url);
	await openReview(page, hub.url + screen);
	const form = review(page);
	await button(form, '좋아요').click();
	await button(form, '여백').click();
	await note(page).fill('눈금 숫자의 간격');
	await state(page).selectOption('adopted');
	await submit(page);
	const adopted = await committed(root, before);
	const marks = { like: true, reasons: ['여백'], note: '눈금 숫자의 간격' };
	expect(JSON.parse(await disk(root))).toEqual({ ...original, status: 'adopted', marks });

	const fresh = await context.newPage();
	await openReview(fresh, hub.url + screen + '&large=1');
	await expect(state(fresh)).toHaveValue('adopted', { timeout: WAIT });
	await expect(note(fresh)).toHaveValue(marks.note);
	await expect(button(review(fresh), '좋아요')).toHaveAttribute('aria-pressed', 'true');
	await expect(button(review(fresh), '여백')).toHaveAttribute('aria-pressed', 'true');
	await expect(fresh.locator('[data-usage]')).toContainText('세포 자동자를 알린 세 편의 글');
	await state(fresh).selectOption('retired');
	await submit(fresh);
	await committed(root, adopted);
	expect(JSON.parse(await disk(root))).toEqual({ ...original, status: 'retired', marks });
	await expect(state(page)).toHaveValue('retired', { timeout: WAIT });
	const retired = await context.newPage();
	await retired.goto(hub.url + screen);
	await unfoldReview(retired);
	await expect(state(retired)).toHaveValue('retired', { timeout: WAIT });
	await expect(note(retired)).toHaveValue(marks.note);
	expect(await readFile(deck, 'utf8')).toBe(bytes);
	expect(differingPixels(old, await present(retired, hub.url))).toBe(0);
});

test('저장 중 다른 편집자가 먼저 쓴 경우 412 뒤 초안과 초점을 남기고 자동 덮어쓰기를 막는다', async ({ page, library }) => {
	test.setTimeout(120_000);
	const hub = await library.start();
	const { root, git } = library.repo;
	const start = await git('rev-parse', 'HEAD');
	await openReview(page, hub.url + screen);
	await note(page).fill('보존할 내 초안');
	await note(page).press('Shift+ArrowLeft');
	const selection = () => note(page).evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]);
	const before = await selection();
	expect(before[1] - before[0]).toBe(1);
	const sent: string[] = [];
	const held = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	await page.route(hub.url + api, async (route) => {
		if (route.request().method() === 'PUT') {
			sent.push(route.request().headers()['if-match']);
			held.resolve();
			await release.promise;
		}
		await route.continue();
	});
	try {
		await expect(save(page)).toBeEnabled();
		const collision = page.waitForResponse((r) => r.url() === hub.url + api && r.request().method() === 'PUT');
		await save(page).click();
		await held.promise;
		const previous = await otherWriter(page, '먼저 저장된 글');
		release.resolve();
		expect((await collision).status()).toBe(412);
		const form = review(page);
		await expect(form).toContainText('다른 곳에서 변경했습니다', { timeout: WAIT });
		await expect(note(page)).toHaveValue('보존할 내 초안');
		await expect(note(page)).toBeFocused();
		expect(await selection()).toEqual(before);
		await expect(button(form, '내가 쓴 값 저장')).toBeEnabled();
		const other = await committed(root, start);
		expect(JSON.parse(await disk(root)).marks.note).toBe('먼저 저장된 글');
		await button(form, '저장된 값 쓰기').click();
		await expect(note(page)).toHaveValue('먼저 저장된 글');
		expect(sent).toEqual([previous]);
		expect(await git('rev-parse', 'HEAD')).toBe(other);
	} finally {
		release.resolve();
	}
});

test('응답만 잃은 저장을 다시 확인해 중복 커밋을 막고 전송 전 실패는 초안을 살려 재시도한다', async ({ page, library }) => {
	test.setTimeout(120_000);
	const { root, git } = library.repo;
	const hub = await library.start();
	await openReview(page, hub.url + screen);
	const before = await git('rev-parse', 'HEAD');
	const writes: string[] = [];
	await page.route(hub.url + api, async (route) => {
		if (route.request().method() !== 'PUT') return route.continue();
		writes.push(route.request().headers()['if-match']);
		if (writes.length === 1) {
			// 204가 실제로 나온 다음 브라우저로 가는 응답만 잃는다.
			const response = await route.fetch();
			expect(response.status()).toBe(204);
			await route.abort();
		} else if (writes.length === 2) await route.abort();
		else await route.continue();
	});

	await note(page).fill('저장은 끝났지만 응답을 잃음');
	await expect(save(page)).toBeEnabled();
	await save(page).click();
	await expect(review(page)).toContainText('저장됨', { timeout: WAIT });
	await expect(note(page)).toHaveValue('저장은 끝났지만 응답을 잃음');
	const saved = await committed(root, before);
	expect(JSON.parse(await disk(root)).marks.note).toBe('저장은 끝났지만 응답을 잃음');
	expect(writes).toHaveLength(1);

	await note(page).fill('전송 전에 끊긴 초안');
	await expect(save(page)).toBeEnabled();
	await save(page).click();
	const retry = review(page).getByRole('button', { name: '다시 시도' });
	await expect(retry).toBeEnabled();
	await expect(note(page)).toHaveValue('전송 전에 끊긴 초안');
	expect(await git('rev-parse', 'HEAD')).toBe(saved);
	await retry.click();
	await expect(review(page)).toContainText('저장됨', { timeout: WAIT });
	expect(writes).toHaveLength(3);
	expect(writes[0]).not.toBe(writes[1]);
	expect(writes[1]).toBe(writes[2]);
	await committed(root, saved);
	expect(JSON.parse(await disk(root)).marks.note).toBe('전송 전에 끊긴 초안');
});

test('204 뒤에 파일과 목록을 읽지 못하면 쓰기는 잠그고 한 번 다시 읽어서 저장을 확인한다', async ({ page, library }) => {
	test.setTimeout(90_000);
	const { root, git } = library.repo;
	const hub = await library.start();
	await openReview(page, hub.url + screen);
	const parent = await git('rev-parse', 'HEAD');
	let writes = 0;
	let interrupt = true;
	await page.route(hub.url + api, (route) => {
		if (route.request().method() === 'PUT') writes++;
		else if (writes && interrupt) return route.abort();
		return route.continue();
	});
	await page.route(hub.url + '/api/themes', (route) => writes && interrupt ? route.abort() : route.continue());
	await note(page).fill('다시 읽어 확인할 평가');
	const response = page.waitForResponse((r) => r.url() === hub.url + api && r.request().method() === 'PUT');
	await save(page).click();
	expect((await response).status()).toBe(204);
	const refresh = button(review(page), '다시 불러오기');
	const banner = page.getByRole('alert').filter({ hasText: '테마 목록을 불러오지 못했습니다.' });
	await expect(refresh).toBeEnabled();
	await expect(banner).toHaveCount(1, { timeout: WAIT });
	await expect(save(page)).toBeDisabled();
	await expect(note(page)).not.toBeEditable();
	await expect(note(page)).toHaveValue('다시 읽어 확인할 평가');
	const saved = await committed(root, parent);
	expect(JSON.parse(await disk(root)).marks.note).toBe('다시 읽어 확인할 평가');

	interrupt = false;
	await refresh.click();
	await expect(review(page)).toContainText('저장됨', { timeout: WAIT });
	await expect(banner).toHaveCount(0);
	await expect(note(page)).toBeEditable();
	await expect(note(page)).toHaveValue('다시 읽어 확인할 평가');
	await expect(save(page)).toBeDisabled();
	expect(writes).toBe(1);
	expect(await git('rev-parse', 'HEAD')).toBe(saved);
});

/** 비활성 안내가 있어도 입력이 살아 있으면 읽기 전용이 아니다. */
async function readOnly(page: Page, id: string) {
	const form = review(page, id);
	await expect(form).toContainText('읽기 전용', { timeout: WAIT });
	await unfoldReview(page, id);
	for (const label of ['좋아요', '싫어요', '저장']) await expect(button(form, label)).toBeDisabled();
	await expect(form.getByRole('textbox', { name: '메모' })).toBeDisabled();
	await expect(form.getByRole('combobox', { name: '상태' })).toBeDisabled();
}

test('덱에 쓸 테마를 바꾸고 되돌린다. 두 탭이 함께 고쳐도 다른 탭의 제목과 테마를 지우지 않는다', async ({ page, context, library }) => {
	test.setTimeout(240_000);
	const { root, git } = library.repo;
	const file = 'decks/pages/deck.json';
	const read = async () => JSON.parse(await readFile(join(root, file), 'utf8'));
	const original = await read();
	const hub = await library.start();
	const url = hub.url + '/themes?deck=pages';
	const using = (tab: Page) => tab.locator('[data-using]');
	// 덱의 테마를 바꿔도 줄의 차례는 화면을 연 때 그대로다. 보던 자리를 잃지 않는다.
	const order = (tab: Page) => tab.locator('[data-theme-row]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-theme-row')));
	await page.goto(url);
	await expect(using(page)).toHaveAttribute('data-using', 'default', { timeout: WAIT });
	const rows = await order(page);
	expect(rows[0]).toBe('default');
	const other = await context.newPage();
	await other.goto(url);
	await expect(use(other, NIGHT)).toBeEnabled({ timeout: WAIT });

	// 다른 탭이 읽고 쓰는 사이에 제목을 고친다. 첫 저장은 412 로 거절되고, 새 제목을 확인한 뒤 다시 적용한다.
	const statuses: number[] = [];
	page.on('response', (r) => { if (r.request().method() === 'PUT') statuses.push(r.status()); });
	await page.route(hub.url + deckApi, async (route) => {
		if (route.request().method() === 'PUT' && !statuses.length) await retitle(page, '다른 탭의 제목');
		await route.continue();
	});
	await use(page, PAPER).focus();
	await page.keyboard.press('Enter');
	await expect(use(page, PAPER)).toHaveText('적용 중');
	await expect(choose(page, PAPER)).toHaveAttribute('aria-pressed', 'true');
	await expect.poll(() => statuses[0], { timeout: WAIT }).toBe(412);
	await expect(page.locator('[data-target-deck]')).toHaveText('다른 탭의 제목', { timeout: WAIT });
	await expect(page.getByText('덱과 슬라이드 수를 다시 확인한 뒤 적용해 주세요.')).toBeVisible();
	expect(statuses).toEqual([412]);
	await use(page, PAPER).click();
	await expect.poll(() => statuses, { timeout: WAIT }).toEqual([412, 204]);
	await expect(using(page)).toHaveAttribute('data-using', PAPER, { timeout: WAIT });
	await expect(choose(page, PAPER)).toBeFocused();
	expect(await order(page)).toEqual(rows);
	expect(await read()).toEqual({ ...original, title: '다른 탭의 제목', theme: PAPER });
	expect((await git('diff', '--name-only', 'HEAD^', 'HEAD')).trim()).toBe(file);
	await page.unroute(hub.url + deckApi);

	// 알림을 받은 다른 탭도 쓰는 테마를 옮겨 보인다. 그 탭이 다시 바꾸면 이 탭의 되돌리기는 덮지 않는다.
	await expect(using(other)).toHaveAttribute('data-using', PAPER, { timeout: WAIT });
	await use(other, NIGHT).click();
	await expect(using(other)).toHaveAttribute('data-using', NIGHT, { timeout: WAIT });
	await expect(using(page)).toHaveAttribute('data-using', NIGHT, { timeout: WAIT });
	await expect(page.locator('[data-theme-application] [role=status]')).toHaveCount(0);
	await expect(button(page, '되돌리기')).toHaveCount(0);
	expect((await read()).theme).toBe(NIGHT);
	await button(other, '되돌리기').click();
	await expect(using(other)).toHaveAttribute('data-using', PAPER, { timeout: WAIT });
	await expect(other.getByText('테마로 되돌렸습니다.')).toBeVisible();
	expect(await read()).toEqual({ ...original, title: '다른 탭의 제목', theme: PAPER });
	expect(await git('status', '--porcelain')).toBe('');
});

test('예제 폴더·쓰기 가능한 리포의 기본 테마·직접 만든 작업 공간에서는 판정과 상태를 잠근다', async ({ page, library }) => {
	test.setTimeout(90_000);
	await page.goto(screen + '&deck=pages');
	await readOnly(page, PAPER);
	await expect(use(page, PAPER)).toBeDisabled();
	const { repo } = library;
	const draft = await repo.addWorktree('viewer', 'viewer');
	const old = await disk(draft);
	const hub = await library.start();
	await page.goto(hub.url + '/themes?theme=default');
	await readOnly(page, 'default');
	await choose(page, PAPER).click();
	await expect(note(page)).toBeEditable({ timeout: WAIT });
	await page.goto(hub.url + '/w/viewer' + screen);
	await readOnly(page, PAPER);
	expect(await disk(draft)).toBe(old);
});

test('허브 체크아웃과 같은 Git의 연결된 워크트리를 내용으로 열면 두 곳 모두 읽기 전용이다', async ({ page, library }) => {
	test.setTimeout(120_000);
	const { repo } = library;
	// 실제 허브 Git에는 작업 공간을 만들지 않는다. 합성 리포에 빌드한 서버만 옮겨 같은 Git 경계를 만든다.
	for (const name of ['build', 'src', 'package.json']) {
		await cp(join(HUB, name), join(repo.root, name), { recursive: true });
	}
	await repo.git('add', 'package.json');
	await repo.git('commit', '-qm', '허브의 패키지 선언');
	const linked = await repo.addWorktree('linked', 'linked');
	// 허브 패키지는 내용 폴더로 빌드할 수 없어도 읽기 전용 판정을 제공한다.
	// 설치 대상인 각 워크트리의 node_modules를 공유하지 않는다.
	await symlink(join(HUB, 'node_modules'), join(repo.root, 'build/node_modules'), 'dir');
	for (const content of [repo.root, linked]) {
		const original = await disk(content);
		const hub = await library.start(content, [join(repo.root, 'build/index.js')]);
		await page.goto(hub.url + screen);
		const response = await page.request.get(hub.url + '/api/hub/write-review');
		expect(await response.json()).toMatchObject({ state: 'disabled', message: expect.stringContaining('같은 Git') });
		await readOnly(page, PAPER);
		expect(await disk(content)).toBe(original);
	}
});

/** 시험 준비도 서버와 같은 임시 홈에서 한다. 이 프로세스의 환경은 즉시 복원한다. */
async function hubExperiment(root: string) {
	const saved = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
	process.env.HOME = process.env.XDG_CONFIG_HOME = dirname(root);
	try {
		return await inWriteQueue(async () => {
			const live = await prepareWriter({ contentRoot: root, hubRoot: HUB }, { readCheckout });
			if ('message' in live) throw new Error(live.message);
			const owner = createExperimentOwner(HUB, { readCheckout, prepare: async () => true, resolving: async () => false });
			const tree = await owner.take(live, 'paper', 'hub');
			if ('message' in tree) throw new Error(tree.message);
			return tree.root;
		});
	} finally {
		for (const [name, value] of Object.entries(saved)) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
	}
}

test('허브가 소유한 연결 작업 공간은 자체 파일과 커밋에만 저장한다', async ({ page, library }) => {
	test.setTimeout(120_000);
	const { root, git } = library.repo;
	const original = await disk(root);
	const head = await git('rev-parse', 'HEAD');
	const draft = await hubExperiment(root);
	const initial = await gitIn(draft)('rev-parse', 'HEAD');
	const hub = await library.start();
	await openReview(page, hub.url + '/w/paper' + screen);
	await note(page).fill('이 작업 공간의 의견');
	await button(review(page), '좋아요').click();
	await button(review(page), '여백').click();
	await button(review(page), '싫어요').click();
	await expect(button(review(page), '여백')).toHaveCount(0);
	await submit(page, '/api/w/paper/themes/' + PAPER);
	await committed(draft, initial);
	expect(JSON.parse(await disk(draft)).marks).toEqual({ like: false, reasons: [], note: '이 작업 공간의 의견' });
	expect(await disk(root)).toBe(original);
	expect(await git('rev-parse', 'HEAD')).toBe(head);
});

test('알림 재연결 때 놓친 실제 판정을 읽고 다른 테마의 초안은 유지한다', async ({ page, library }) => {
	test.setTimeout(90_000);
	const hub = await library.start();
	const reconnect = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	// 짧은 첫 스트림으로 재연결을 일으킨다. 그 사이 저장은 실제 서버가 받고 알림은 잃는다.
	let initial = true;
	await page.route(hub.url + '/events', async (route) => {
		if (initial) {
			initial = false;
			return route.fulfill({ contentType: 'text/event-stream', body: 'retry: 50\n\n' });
		}
		reconnect.resolve();
		await resume.promise;
		await route.continue();
	});
	try {
		await openReview(page, hub.url + screen);
		await expect(note(page)).toHaveValue('');
		await choose(page, NIGHT).click();
		const draft = review(page, NIGHT).getByRole('textbox', { name: '메모' });
		await draft.fill('이 테마의 초안');
		await expect.poll(() => initial).toBe(false);
		await reconnect.promise;
		await otherWriter(page, '끊긴 사이 저장한 내용');
		await expect(row(page, PAPER)).toContainText('후보');
		resume.resolve();
		await expect(row(page, PAPER)).toContainText('채택', { timeout: WAIT });
		await expect(draft).toHaveValue('이 테마의 초안');
		await expect(draft).toBeFocused();
		await choose(page, PAPER).click();
		await expect(note(page)).toHaveValue('끊긴 사이 저장한 내용');
	} finally {
		resume.resolve();
	}
});

test('502로 끝난 알림을 다시 열어 그사이의 판정과 그 뒤의 알림을 읽는다', async ({ page, library }) => {
	test.setTimeout(90_000);
	const hub = await library.start();
	let broken = true;
	await page.route(hub.url + '/events', (route) => broken ? route.fulfill({ status: 502, body: 'Bad Gateway' }) : route.fallback());
	await page.goto(hub.url + screen);
	await unfoldReview(page);
	await expect(note(page)).toBeEditable({ timeout: WAIT });
	await otherWriter(page, '끊긴 사이 저장한 내용');
	await expect(row(page, PAPER)).toContainText('후보');
	broken = false;
	await expect(row(page, PAPER)).toContainText('채택', { timeout: WAIT });
	await expect(note(page)).toHaveValue('끊긴 사이 저장한 내용');
	await otherWriter(page, '다시 이은 뒤 저장한 내용');
	await expect(note(page)).toHaveValue('다시 이은 뒤 저장한 내용', { timeout: WAIT });
});

test('외부 변경으로 막힌 저장은 풀린 뒤 새로고침 없이 이어지고, 저장하지 않은 메모는 이동하기 전에 묻는다', async ({ page, library }) => {
	test.setTimeout(180_000);
	const { root, git } = library.repo;
	const outside = join(root, 'decks/pages/deck.json');
	const original = await readFile(outside, 'utf8');
	const read = readsOf(page, '/api/themes');
	const hub = await library.start();
	await openReview(page, hub.url + screen);
	await note(page).fill('막힌 동안의 메모');
	await onNextWrite(page, () => writeFile(outside, original + '\n'));
	await save(page).click();
	const alert = review(page).getByRole('alert');
	await expect(alert).toContainText('허브 밖에서', { timeout: WAIT });
	await expect(button(alert, '다시 불러오기')).toBeEnabled();
	await expect(button(alert, '다시 시도')).toHaveCount(0);
	await expect(note(page)).not.toBeEditable();
	await button(alert, '다시 불러오기').click();
	await expect(note(page)).not.toBeEditable();
	await writeFile(outside, original);
	await expect(note(page)).toBeEditable({ timeout: WAIT });
	await expect(note(page)).toHaveValue('막힌 동안의 메모');

	// 허브 밖의 커밋은 알림이 없고, 커밋과 겹친 조회는 실패할 수 있다. 실패해도 잠금이 풀렸는지 계속 본다.
	// 조회가 겹치면 화면은 앞의 답을 버린다. 한 번만 실패시키면 그 답이 버려질 수 있어 문구를 볼 때까지 실패시킨다.
	await writeFile(outside, original + '\n');
	await expect(note(page)).not.toBeEditable({ timeout: WAIT });
	await page.route('**/api/themes', (route) => route.fulfill({ status: 503, json: { message: '현재 상태를 확인할 수 없습니다.' } }));
	await read();
	await git('commit', '-qam', '밖에서 커밋');
	await expect(page.getByText('테마 목록을 불러오지 못했습니다.')).toBeVisible({ timeout: WAIT });
	await page.unroute('**/api/themes');
	await expect(note(page)).toBeEditable({ timeout: WAIT });
	await expect(note(page)).toHaveValue('막힌 동안의 메모');
	const before = await git('rev-parse', 'HEAD');

	const questions: string[] = [];
	let leave = false;
	page.on('dialog', (dialog) => {
		questions.push(dialog.message());
		return leave ? dialog.accept() : dialog.dismiss();
	});
	const references = page.locator('[data-slot=sidebar]').getByRole('link', { name: '참고', exact: true });
	await references.click();
	await expect.poll(() => questions.length).toBe(1);
	expect(questions[0]).toContain('저장하지 않은 내용');
	await expect(page).toHaveURL(hub.url + screen);
	await expect(note(page)).toHaveValue('막힌 동안의 메모');

	await submit(page);
	await committed(root, before);
	expect(JSON.parse(await disk(root)).marks.note).toBe('막힌 동안의 메모');
	leave = true;
	await references.click();
	await expect(page).toHaveURL(hub.url + '/library');
	expect(questions).toHaveLength(1);
});
