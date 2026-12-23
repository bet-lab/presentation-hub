/** 두 창의 판정이 엇갈릴 때 서버가 지우는 까닭을 두 번째 저장까지 보존한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { button, test } from '../helpers/library-e2e.ts';
import { choose, NIGHT, PAPER, review, WAIT } from '../helpers/theme-e2e.ts';

const file = 'themes/' + PAPER + '/theme.json';
const note = (page: Page) => review(page).getByRole('textbox', { name: '메모' });
const vote = (page: Page, label: string) => button(review(page), label);
const state = (page: Page) => review(page).getByRole('combobox', { name: '상태' });

async function open(page: Page, url: string) {
	await page.goto(url + '/themes?view=pair&theme=' + PAPER);
	await expect(note(page)).toBeEditable({ timeout: WAIT });
}

async function saveOther(page: Page, memo: string) {
	await note(page).fill(memo);
	await vote(page, '저장').click();
	await expect(review(page).getByRole('status')).toHaveText('저장됨', { timeout: WAIT });
}

/** 204는 전송한 한 단계의 답이다. 마지막 까닭이 확인되기 전에는 저장 완료를 표시하면 안 된다. */
async function pending(page: Page) {
	await expect(vote(page, '좋아요')).toHaveAttribute('aria-pressed', 'true');
	await expect(vote(page, '여백')).toHaveAttribute('aria-pressed', 'true');
	await expect(review(page).getByRole('status')).not.toHaveText('저장됨');
}

test('412 뒤 판정부터 저장하고 다른 창의 은퇴와 메모를 살린 채 직접 까닭을 저장한다', async ({ page, context, library }) => {
	test.setTimeout(150_000);
	const { git, root } = library.repo;
	const initial = await git('rev-parse', 'HEAD');
	const hub = await library.start();
	const other = await context.newPage();
	await open(page, hub.url);
	await open(other, hub.url);
	const url = hub.url + '/api/themes/' + PAPER;
	const held = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const writes: unknown[] = [];
	await page.route(url, async (route) => {
		if (route.request().method() === 'PUT') {
			writes.push(route.request().postDataJSON());
			held.resolve();
			await release.promise;
		}
		await route.continue();
	});
	try {
		await vote(page, '좋아요').click();
		await vote(page, '여백').click();
		const first = page.waitForResponse((r) => r.url() === url && r.request().method() === 'PUT');
		await vote(page, '저장').click();
		await held.promise;
		await vote(other, '싫어요').click();
		await vote(other, '가독성').click();
		await state(other).selectOption('retired');
		await saveOther(other, '다른 창의 메모');
		release.resolve();
		expect((await first).status()).toBe(412);
		const retry = vote(page, '내 초안 저장');
		await expect(retry).toHaveAccessibleDescription(/먼저.*좋아요.*여백.*초안/);
		await pending(page);
		await expect(note(page)).toBeFocused();
		await retry.click();
		const save = vote(page, '저장');
		await expect(save).toBeEnabled({ timeout: WAIT });
		await expect(save).toHaveAccessibleDescription(/좋아요.*여백.*초안/);
		await pending(page);
		await expect(note(page)).toBeFocused();
		await expect(note(page)).toHaveValue('다른 창의 메모');
		await expect(state(page)).toHaveValue('retired');
		expect(writes).toEqual([{ marks: { like: true, reasons: ['여백'] } }, { marks: { like: true, reasons: [] } }]);
		const disk = async () => JSON.parse(await readFile(join(root, file), 'utf8'));
		expect((await disk()).marks).toEqual({ like: true, reasons: [], note: '다른 창의 메모' });
		await choose(page, NIGHT).click();
		await choose(page, PAPER).click();
		await pending(page);
		await save.click();
		await expect(review(page).getByRole('status')).toHaveText('저장됨', { timeout: WAIT });
		await expect(vote(other, '여백')).toHaveAttribute('aria-pressed', 'true', { timeout: WAIT });
		expect(writes).toHaveLength(3);
		expect(writes[2]).toEqual({ marks: { reasons: ['여백'] } });
		expect((await disk()).marks).toEqual({ like: true, reasons: ['여백'], note: '다른 창의 메모' });
		expect((await disk()).status).toBe('retired');
		expect(await disk()).toEqual(JSON.parse(await git('show', 'HEAD:' + file)));
		expect(await git('rev-parse', 'HEAD~3')).toBe(initial);
		expect((await git('diff', '--name-only', initial.trim(), 'HEAD')).trim()).toBe(file);
	} finally {
		release.resolve();
	}
});

test('반전 204와 확인 사이에 다시 뒤집혀도 초안을 놓지 않고 까닭만 따로 저장한다', async ({ page, context, library }) => {
	// 라이브 저장이 다섯 번 든다. CI의 WebKit에서 174초까지 걸렸다
	test.setTimeout(240_000);
	const hub = await library.start();
	const other = await context.newPage();
	const { git } = library.repo;
	const before = await git('rev-parse', 'HEAD');
	await open(page, hub.url);
	await open(other, hub.url);
	await vote(page, '좋아요').click();
	await vote(page, '여백').click();
	await note(page).fill('직접 쓴 메모');
	await note(page).press('Shift+ArrowLeft');
	const selection = () => note(page).evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd, el.selectionDirection]);
	const range = await selection();
	await vote(other, '싫어요').click();
	await saveOther(other, '첫 경합');
	const retry = vote(page, '내 초안 저장');
	await expect(retry).toBeEnabled({ timeout: WAIT });
	const writes: string[] = [];
	const accepted = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	await page.route(hub.url + '/api/themes/' + PAPER, async (route) => {
		if (route.request().method() !== 'PUT') return route.continue();
		writes.push(route.request().headers()['if-match']);
		if (writes.length !== 1) return route.continue();
		const response = await route.fetch({ timeout: WAIT });
		expect(response.status()).toBe(204);
		accepted.resolve();
		await release.promise;
		await route.fulfill({ response });
	});
	try {
		await retry.click();
		await accepted.promise;
		await expect(vote(other, '좋아요')).toHaveAttribute('aria-pressed', 'true', { timeout: WAIT });
		await vote(other, '싫어요').click();
		await state(other).selectOption('adopted');
		await saveOther(other, '확인 전 다시 바뀐 메모');
		release.resolve();
		await expect(review(page).getByRole('alert')).toContainText('확인 전 다시 바뀐 메모', { timeout: WAIT });
		await pending(page);
		await expect(note(page)).toHaveValue('직접 쓴 메모');
		await expect(note(page)).toBeFocused();
		expect(await selection()).toEqual(range);
		expect(writes).toHaveLength(1);
		await retry.click();
		await expect(vote(page, '저장')).toBeEnabled({ timeout: WAIT });
		await pending(page);
		await expect(note(page)).toBeFocused();
		expect(await selection()).toEqual(range);
		await vote(page, '저장').click();
		await expect(review(page).getByRole('status')).toHaveText('저장됨', { timeout: WAIT });
		expect(writes).toHaveLength(3);
		expect(new Set(writes).size).toBe(3);
		const saved = JSON.parse(await git('show', 'HEAD:' + file));
		expect(saved.marks).toEqual({ like: true, reasons: ['여백'], note: '직접 쓴 메모' });
		expect(saved.status).toBe('adopted');
		expect(await git('rev-parse', 'HEAD~5')).toBe(before);
	} finally {
		release.resolve();
	}
});

test('같은 까닭을 두 방향에 써도 재경합과 응답 유실 뒤에 원래 방향을 확인한다', async ({ page, context, library }) => {
	test.setTimeout(240_000);
	const { root, git } = library.repo;
	const path = join(root, file);
	const theme = JSON.parse(await readFile(path, 'utf8'));
	const source = join(root, 'library/reasons.json');
	const terms = JSON.parse(await readFile(source, 'utf8'));
	terms.dislike.push('여백');
	await writeFile(source, JSON.stringify(terms));
	await writeFile(path, JSON.stringify({ ...theme, marks: { like: true } }));
	await git('add', source, path);
	await git('commit', '-qm', '두 방향에서 고를 수 있는 까닭');
	const hub = await library.start();
	const other = await context.newPage();
	await open(page, hub.url);
	await open(other, hub.url);
	await vote(page, '여백').click();
	await vote(other, '싫어요').click();
	await saveOther(other, '첫 메모');
	const retry = vote(page, '내 초안 저장');
	await expect(retry).toBeEnabled({ timeout: WAIT });
	const api = hub.url + '/api/themes/' + PAPER;
	const writes: string[] = [];
	await page.route(api, async (route) => {
		if (route.request().method() !== 'PUT') return route.continue();
		writes.push(route.request().headers()['if-match']);
		if (writes.length === 1) await saveOther(other, '다시 고친 메모');
		if (writes.length === 2) {
			const result = await route.fetch({ timeout: WAIT });
			expect(result.status()).toBe(204);
			await route.abort();
		} else await route.continue();
	});
	const stale = page.waitForResponse((response) => response.url() === api && response.request().method() === 'PUT');
	await retry.click();
	expect((await stale).status()).toBe(412);
	await expect(review(page).getByRole('alert')).toContainText('다시 고친 메모', { timeout: WAIT });
	await pending(page);
	expect(writes).toHaveLength(1);
	await retry.click();
	await expect(vote(other, '좋아요')).toHaveAttribute('aria-pressed', 'true', { timeout: WAIT });
	await expect(review(page).getByRole('status')).toHaveText('저장 전', { timeout: WAIT });
	await pending(page);
	expect(writes).toHaveLength(2);
	expect(JSON.parse(await git('show', 'HEAD:' + file)).marks).toEqual({ like: true, reasons: [], note: '다시 고친 메모' });
	await vote(other, '싫어요').click();
	await saveOther(other, '마지막 메모');
	await expect(review(page).getByRole('alert')).toContainText('마지막 메모', { timeout: WAIT });
	await expect(retry).toHaveAccessibleDescription(/먼저.*좋아요.*여백.*초안/);
	await retry.click();
	await expect(vote(page, '저장')).toBeEnabled({ timeout: WAIT });
	await pending(page);
	await vote(page, '저장').click();
	await expect(review(page).getByRole('status')).toHaveText('저장됨', { timeout: WAIT });
	expect(writes).toHaveLength(4);
	expect(new Set(writes).size).toBe(4);
	expect(JSON.parse(await git('show', 'HEAD:' + file)).marks).toEqual({ like: true, reasons: ['여백'], note: '마지막 메모' });
});
