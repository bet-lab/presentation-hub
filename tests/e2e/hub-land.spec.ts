import { cp, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { HUB } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, gitIn } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';
import { deviceMedia } from '../helpers/media-add.ts';

const book = (title: string) => deckJson({
	id: 'book', title, segments: [{ id: 'card', scene: 'sample-card', sceneVersion: 1, seed: 1, props: { title }, beats: [] }]
});

const generation = (page: Page) => page.evaluate(() => JSON.parse(document.getElementById('ph-boot')?.textContent ?? '{}').generation);

test('hub land 뒤 목록은 새 세대를 한 번 읽고 열린 발표는 원래 장면과 덱을 유지한다', async ({ page, context }, info) => {
	info.setTimeout(150_000);
	const repo = await contentRepo();
	let hub: Hub | undefined;
	try {
		await putDeck(repo.root, 'book', book('앞 제목'));
		await repo.git('add', '-A');
		await repo.git('commit', '-qm', '첫 장면');
		const draft = await repo.addWorktree('draft', 'draft');
		await putDeck(draft, 'book', book('뒤 제목'));
		const scene = join(draft, 'scenes/sample-card/Scene.svelte');
		await writeFile(scene, (await readFile(scene, 'utf8')).replace('<h2>{title}', '<h2>새 장면 {title}'));
		await gitIn(draft)('add', '-A');
		await gitIn(draft)('commit', '-qm', '제목과 장면');
		const home = dirname(repo.root);
		hub = await startHub({ content: repo.root, env: { HOME: home, XDG_CONFIG_HOME: home, pnpm_config_offline: 'true' } });
		const present = hub.url + '/decks/book/present';
		const opened = await context.newPage();
		await opened.goto(present);
		await expect(opened.getByRole('heading', { name: '앞 제목' })).toBeVisible();
		const first = await generation(opened);
		expect(first).toMatch(/^[a-f0-9]{16}$/);

		await page.goto(hub.url + '/decks?view=table');
		const list = page.getByTestId('deck-list');
		const row = page.locator('[data-deck-id="book"]');
		await expect(list).toHaveAttribute('data-generation', first);
		await expect(row).toContainText('앞 제목');
		let requests = 0;
		page.on('request', (r) => {
			if (new URL(r.url()).pathname === '/decks.json') requests++;
		});
		const landed = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, 'land'], draft);
		expect(landed.code, landed.output + hub.output()).toBe(0);
		await expect(row).toContainText('뒤 제목');
		await expect(list).not.toHaveAttribute('data-generation', first);
		const next = await context.newPage();
		await next.goto(present);
		await expect(next.getByRole('heading', { name: '새 장면 뒤 제목' })).toBeVisible();
		await expect(list).toHaveAttribute('data-generation', await generation(next));
		expect(await generation(opened)).toBe(first);
		await expect(opened.getByRole('heading', { name: '앞 제목' })).toBeVisible();
		expect(requests).toBe(1);
	} finally {
		await cleanAll([async () => { await hub?.close(); }, repo.cleanup]);
	}
});

test('합치기를 취소하고 삭제한 탭에서 컴포넌트를 복원한 뒤에는 경고 없이 두 장을 반영한다', async ({ page, context }, info) => {
	info.setTimeout(240_000);
	const repo = await contentRepo();
	let hub: Hub | undefined;
	try {
		const home = dirname(repo.root);
		// 보관한 실험을 되살릴 때 예제의 기기 매체도 확인한다.
		await cp(join(repo.root, 'media/objects'), join(deviceMedia(repo.root), 'objects'), { recursive: true });
		const first = { id: 'a', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '처음' }, beats: [] };
		const deck = { id: 'book', title: '책', segments: [first] };
		await putDeck(repo.root, 'book', deckJson(deck));
		await repo.git('add', '-A');
		await repo.git('commit', '-qm', '한 장');
		hub = await startHub({ content: repo.root, env: { HOME: home, XDG_CONFIG_HOME: home, pnpm_config_offline: 'true' } });
		const { url } = hub;
		const cli = (root: string, ...args: string[]) => run(process.execPath, [join(HUB, 'build/hub.js'), '--server', url, ...args], root);
		const made = await cli(repo.root, 'try', 'draft');
		expect(made.code, made.output).toBe(0);
		const draft = repo.root + '.workspaces/draft';
		deck.segments.push({ ...first, id: 'b', scene: 'sample-card', props: { title: '실험에서만 쓰는 카드' } });
		await putDeck(draft, 'book', deckJson(deck));
		const saved = await cli(draft, 'save');
		expect(saved.code, saved.output).toBe(0);
		const wait = { timeout: 60_000 };
		await page.goto(url + '/slides');
		await page.getByRole('button', { name: '「카드」 고르기' }).click(wait);
		await page.getByRole('region', { name: '덱에 없는 슬라이드에서 고른 것' }).getByRole('button', { name: '삭제', exact: true }).click();
		await expect(page.getByText('「카드」 슬라이드를 삭제했습니다.', { exact: true }).first()).toBeVisible(wait);
		const before = await repo.git('rev-parse', 'HEAD');
		const file = join(repo.root, 'decks/book/deck.json');
		const bytes = await readFile(file);
		const review = await context.newPage();
		let attempts = 0;
		review.on('request', (request) => {
			if (request.method() === 'POST' && request.url().endsWith('/api/experiments') && request.postDataJSON().action === 'land') attempts++;
		});
		const cancelWarning = async (dialog: Locator) => {
			const title = dialog.getByRole('heading', { name: '컴포넌트가 빠집니다' });
			await expect(title).toBeVisible(wait);
			await expect(title).toBeFocused();
			await expect(dialog).toContainText('덱 book · 2번 · sample-card');
			await expect(dialog).toContainText('최근 삭제');
			const cancel = dialog.getByRole('button', { name: '취소' });
			const proceed = dialog.getByRole('button', { name: '그래도 합치기' });
			await expect(cancel).toHaveClass(/\bbg-primary\b/);
			await expect(proceed).toHaveClass(/\bborder-border\b/);
			const count = attempts;
			// 직전에 누른 Enter가 반복돼도 누락을 수락하거나 경고를 닫지 않는다.
			await review.keyboard.press('Enter');
			await review.keyboard.press('Enter');
			await expect(title).toBeFocused();
			await review.keyboard.press('Tab');
			await expect(cancel).toBeFocused();
			await review.keyboard.press('Enter');
			await expect(proceed).toBeHidden();
			expect(attempts).toBe(count);
			expect(await repo.git('rev-parse', 'HEAD')).toBe(before);
			expect(await readFile(file)).toEqual(bytes);
		};
		const changes = url + '/w/draft/changes';
		const approve = review.locator('[data-approve]:visible');
		const scope = review.getByRole('dialog', { name: '라이브에 합치기', exact: true });
		const dialog = review.getByRole('dialog', { name: '컴포넌트가 빠집니다' });
		const approveReview = async (count: number, keyboard = false) => {
			await expect(approve).toBeEnabled(wait);
			await expect(approve).toHaveText('합칠 범위 확인');
			if (keyboard) await approve.press('Enter');
			else await approve.click(wait);
			await expect(scope).toBeVisible(wait);
			await expect(scope.getByRole('list', { name: '반영할 덱' })).toContainText('책');
			await expect(scope).toContainText('슬라이드 2번');
			await expect(scope).toContainText('decks/book/deck.json');
			await expect(dialog).toHaveCount(0);
			const confirm = scope.getByRole('button', { name: '실험 전체 합치기' });
			await expect(confirm).toBeEnabled();
			expect(attempts).toBe(count);
			if (keyboard) await confirm.press('Enter');
			else await confirm.click();
			await expect(scope).toBeHidden(wait);
		};
		await review.goto(changes);
		await approveReview(0, true);
		await cancelWarning(dialog);
		await expect(dialog).toBeHidden();
		await expect(approve).toBeFocused();
		expect(attempts).toBe(1);

		// 비교 화면의 관리 창은 그 화면의 승인 절차를 쓴다. 덱 목록에서 독립 관리 창을 연다.
		await review.goto(url + '/w/draft/decks');
		await review.getByTestId('workspace-menu').click();
		await review.getByRole('menuitem', { name: '실험 관리' }).click();
		const manage = review.getByRole('dialog', { name: '실험 관리' });
		const button = (name: string) => manage.getByRole('button', { name, exact: true });
		await button('허브에서 편집하기').click();
		await button('허브에서 편집하기 확인').click();
		await button('라이브에 합치기').click();
		await expect(button('닫기')).toHaveCount(0);
		await expect(button('취소')).toHaveClass(/\bborder-border\b/);
		expect(attempts).toBe(1);
		await button('라이브에 합치기 확인').press('Enter');
		await cancelWarning(manage);
		await expect(button('라이브에 합치기')).toBeVisible();
		await review.keyboard.press('Escape');
		await expect(manage).toBeHidden();
		expect(attempts).toBe(2);

		// 다른 곳에서 실험을 보관하면 확인창을 닫고, 실험이 없다는 안내에서 다시 읽을 수 있다.
		await review.goto(changes);
		await approveReview(2);
		await expect(dialog).toBeVisible(wait);
		expect(attempts).toBe(3);
		const preview = await cli(repo.root, 'drop', 'draft', '--preview');
		const token = /--confirm ([a-f0-9]{64})/.exec(preview.output)?.[1];
		if (!token) throw new Error(preview.output);
		const kept = await cli(repo.root, 'drop', 'draft', '--confirm', token);
		const restore = /restore (refs\/hub\/trash\/\S+) ([a-f0-9]+)/.exec(kept.output);
		if (!restore) throw new Error(kept.output);
		await expect(dialog).toBeHidden(wait);
		const notice = review.locator('[data-notice]');
		await expect(notice).toContainText('실험을 찾지 못했습니다.');
		await expect(notice.getByRole('button', { name: '다시 읽기' })).toBeFocused();
		await expect(approve).toBeDisabled();
		const restored = await cli(repo.root, 'restore', restore[1], restore[2]);
		expect(restored.code, restored.output).toBe(0);
		await review.keyboard.press('Enter');
		await expect(approve).toBeEnabled(wait);
		await expect(dialog).toBeHidden();
		expect(attempts).toBe(3);

		await page.bringToFront();
		await page.getByRole('button', { name: /최근 삭제/ }).click();
		await page.getByRole('button', { name: '복원', exact: true }).click();
		await expect(page.getByText('「카드」 슬라이드를 되돌렸습니다.', { exact: true }).first()).toBeVisible(wait);
		const beforeLand = await repo.git('rev-parse', 'HEAD');
		await review.reload();
		await approveReview(3);
		await expect(review.locator('[data-landed]')).toBeVisible(wait);
		expect(attempts).toBe(4);
		expect(await repo.git('rev-parse', 'HEAD')).not.toBe(beforeLand);
		expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject(deck);
		await expect(dialog).toHaveCount(0);
		await review.goto(url + '/decks/book/present');
		await expect(review.getByRole('heading', { name: '처음' })).toBeVisible(wait);
		await expect(review.locator('[data-component-warning]')).toHaveCount(0);
		await review.keyboard.press('ArrowRight');
		await expect(review.locator('.ph-stage:not([inert])')).toContainText('실험에서만 쓰는 카드', wait);
	} finally {
		await cleanAll([async () => { await hub?.close(); }, repo.cleanup]);
	}
});
