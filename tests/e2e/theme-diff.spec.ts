import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator } from '@playwright/test';
import { bake, offline, ready } from '../helpers/baked-deck.ts';
import { tempDir } from '../helpers/build.ts';
import type { ContentRepo } from '../helpers/content-repo.ts';
import { button, test } from '../helpers/library-e2e.ts';
import { PAPER, WAIT } from '../helpers/theme-e2e.ts';

const query = '/themes?deck=pages&theme=' + PAPER + '&view=detail';
const file = (repo: ContentRepo) => join(repo.root, 'decks/pages/deck.json');

async function prepare(repo: ContentRepo, height: number) {
	const deck = JSON.parse(await readFile(file(repo), 'utf8'));
	deck.canvas.h = height;
	deck.type = { scale: 1.25, title: { weight: 600, font: 'sans' } };
	const [cover, part, , columns, count, image] = deck.segments;
	cover.props.title = 'Cellular automata and the surprising patterns that emerge from simple rules';
	part.props.subtitle = '한 칸에서 시작한 무늬를 따라갑니다.\n규칙이 바뀌면 무늬도 달라집니다.';
	columns.adjust = [{ at: '/points/1', text: columns.props.points[1], size: 40, weight: 700 }];
	const card = { ...cover, scene: 'sample-card', id: 'middle', props: { title: '한 칸에서 시작하는 무늬' }, beats: [{ at: 0.5 }, { at: 1 }] };
	const table = { ...cover, scene: 'table', id: 'table', props: JSON.parse(await readFile('src/scenes/table/preview.json', 'utf8')) };
	deck.segments = [cover, part, card, columns, count, image, table, { ...card, id: 'hidden', skip: true }];
	const scene = join(repo.root, 'scenes/sample-card/Scene.svelte');
	await writeFile(scene, (await readFile(scene, 'utf8')).replace('props, canvas', 'props, canvas, progress')
		.replace('</article>', '{#if progress === 0.5}<p>{title}</p><div>작은 규칙 하나를 되풀이하면 멀리서도 보이는 커다란 무늬가 생깁니다.</div>{/if}</article>')
		.replace('</style>', 'div { width: var(--layout-title-max-width); height: 40px; overflow: hidden; word-break: keep-all; font-size: 30px; line-height: 36px; } p { margin: 0; width: 60px; white-space: nowrap; }</style>'));
	await writeFile(file(repo), JSON.stringify(deck, null, 2) + '\n');
	await repo.git('commit', '--quiet', '-am', 'compare');
}

const layout = (root: Locator) => root.evaluate((theme) => {
	const box = theme.getBoundingClientRect();
	return [...theme.querySelectorAll('h2, p, article div')].map((element) => {
		const range = document.createRange();
		range.selectNodeContents(element);
		const css = getComputedStyle(element);
		return {
			text: element.textContent, size: css.fontSize, family: css.fontFamily, weight: css.fontWeight,
			lines: [...range.getClientRects()].map((rect) => Math.round((rect.y - box.y) * 1280 / box.width)),
			overflow: element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight
		};
	});
});

for (const height of [720, 800]) test('발표 대상과 제외한 장의 중간 장면을 따로 보고, 확대 검사를 닫으면 목록으로 돌아온다 · ' + height, async ({ page, library }) => {
	test.setTimeout(240_000);
	await prepare(library.repo, height);
	const hub = await library.start();
	const captures: string[] = [];
	const writes: string[] = [];
	page.on('request', (request) => {
		if (request.method() !== 'GET') writes.push(request.method());
		if (request.url().includes('/capture?')) captures.push(request.url());
	});
	await page.goto(hub.url + query);
	await expect(page.locator('[data-detail]')).toBeVisible({ timeout: WAIT });
	await expect(button(page, '덱 전체 비교')).toBeEnabled();
	await button(page, '덱 전체 비교').click();
	await expect(page.locator('[data-diff="done"]')).toBeVisible({ timeout: WAIT });
	expect(captures).toHaveLength(4);
	expect(captures.every((url) => url.includes('applied=1'))).toBe(true);
	const middle = page.locator('[data-diff-stop="3"]');
	await expect(middle).toContainText('전부터 있음');
	await expect(middle).toContainText('새로 생김');
	await expect(middle).toContainText('달라짐');
	await expect(page.locator('[data-diff-stop="2"],[data-diff-stop="4"]')).toHaveCount(0);
	await expect(page.locator('[data-diff-skip]')).toContainText('슬라이드 8 · 장면 2');
	await page.locator('[data-diff-stop="3"]').click();
	await expect(page.locator('[data-inspect-panel="ready"]')).toBeVisible({ timeout: WAIT });
	const stage = page.locator('[data-diff-picture] iframe').contentFrame().locator('.ph-stage:not([inert]) .ph-theme');
	await expect(stage).toHaveAttribute('data-theme', PAPER);
	const shown = await layout(stage);
	await expect(page.locator('[data-inspect-element]')).toBeVisible();
	await button(page, '현재 · default').click();
	await expect(stage).toHaveAttribute('data-theme', 'default');
	await page.keyboard.press('Escape');
	await expect(page.locator('[data-diff-stop="3"]')).toBeFocused();
	expect(writes).toEqual([]);
	await page.locator(`[data-use="${PAPER}"]`).click();
	await expect.poll(async () => JSON.parse(await readFile(file(library.repo), 'utf8')).theme, { timeout: WAIT }).toBe(PAPER);
	const root = page.locator('.ph-stage:not([inert]) .ph-theme');
	await page.goto(hub.url + '/decks/pages/present#s=0123456789abcdef0123456789abcdef&at=3');
	await expect(root.locator('article p')).toBeVisible({ timeout: WAIT });
	await ready(page);
	expect(await layout(root)).toEqual(shown);
	const out = await tempDir('ph-diff-');
	try {
		const exported = await bake(out.dir, 'pages', 'inline', library.repo.root);
		const check = await offline(page, exported);
		await page.evaluate(() => window.__deck.seek(3));
		await ready(page);
		expect(await layout(root)).toEqual(shown);
		check();
	} finally {
		await out.cleanup();
	}
});

test('취소·글꼴 실패는 확인하지 못한 장면으로 남고 덱이나 후보가 바뀌면 지난 결과가 된다', async ({ page, library }) => {
	test.setTimeout(150_000);
	await prepare(library.repo, 720);
	const hub = await library.start();
	await page.goto(hub.url + query);
	const compare = page.locator('[data-diff-start]');
	const done = page.locator('[data-diff="done"]');
	const stale = page.locator('[data-diff="stale"]');
	const frame = page.locator('iframe[title="덱 전체 비교"]');
	const held = Promise.withResolvers<void>();
	await page.route(/capture\?.*inspect=all.*theme=paper-register/, async (route) => {
		await held.promise;
		await route.abort();
	}, { times: 1 });
	await expect(compare).toBeEnabled({ timeout: WAIT });
	await compare.focus();
	await page.keyboard.press('Enter');
	await expect(page.locator('[data-diff]')).toContainText('후보 테마 · 7 / 8장', { timeout: WAIT });
	await expect(button(page, '비교 취소')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(compare).toBeFocused();
	held.resolve();
	await expect(frame).toHaveCount(0);
	await expect(page.locator('[data-diff="cancelled"]')).toContainText('확인하지 못함 3');
	await expect(page.locator('[data-diff-stop="3"]')).toContainText('전부터 있음');
	await page.route('**/themes/paper-register/fonts/**', (route) => route.abort());
	await compare.click();
	await expect(done).toContainText('확인하지 못함 12', { timeout: WAIT });
	await expect(compare).toBeFocused();
	await expect(done).toContainText('글꼴을 불러오지 못했습니다.');
	await page.unroute('**/themes/paper-register/fonts/**');
	await page.route('**/*fffa7f97b54be645*', (route) => route.abort());
	await compare.click();
	await expect(done).toBeVisible({ timeout: WAIT });
	await expect(page.locator('[data-diff-stop="7"]')).toContainText('확인하지 못함');
	await expect(done).toContainText('확인하지 못함 1개 장면');
	await page.unroute('**/*fffa7f97b54be645*');
	await page.getByRole('combobox', { name: '테마 선택' }).selectOption('night-field');
	await expect(stale).toBeVisible();
	await expect(page.locator('[data-use="night-field"]')).toBeDisabled();
	await compare.click();
	await expect(done).toBeVisible({ timeout: WAIT });
	const deck = JSON.parse(await readFile(file(library.repo), 'utf8'));
	deck.segments[0].props.title = '바뀐 제목';
	await writeFile(file(library.repo), JSON.stringify(deck, null, 2) + '\n');
	await expect(stale).toBeVisible({ timeout: WAIT });
	await expect(page.locator('[data-use="night-field"]')).toBeDisabled();
	await compare.click();
	await expect(frame).toHaveCount(1);
	await page.goto(hub.url + '/');
	await expect(frame).toHaveCount(0);
});

test('글꼴이 없는 후보와 마지막 장면의 본문 쏠림, 부제 아래의 좁은 간격을 함께 알린다', async ({ page, library }) => {
	await prepare(library.repo, 720);
	const deck = JSON.parse(await readFile(file(library.repo), 'utf8'));
	deck.type.title.font = 'pretendard';
	await writeFile(file(library.repo), JSON.stringify(deck));
	const scene = join(library.repo.root, 'scenes/sample-card/Scene.svelte');
	await writeFile(scene, (await readFile(scene, 'utf8'))
		.replace('</article>', '{#if progress === 1}<p class="sub">되풀이하는 규칙</p><aside></aside>{/if}</article>')
		.replace('</style>', '.sub { font-size: 24px; } aside { margin-top: 10px; width: 80px; height: 60px; background: #654321; }</style>'));
	await library.repo.git('commit', '--quiet', '-am', 'body');
	const hub = await library.start();
	await page.goto(hub.url + query);
	await page.locator('[data-diff-start]').click({ timeout: WAIT });
	await expect(page.locator('[data-diff="done"]')).toBeVisible({ timeout: WAIT });
	const last = page.locator('[data-diff-stop="4"]');
	await expect(last).toContainText('글꼴 누락 · pretendard');
	await expect(last).toContainText('쏠렸습니다.');
	await expect(last).toContainText(/부제와 그림 사이가 \d+px로 최소 간격 16px보다 좁습니다\./);
	await expect(page.locator('[data-diff-stop="2"]')).not.toContainText('쏠렸습니다.');
});

test('캔버스 화소와 테마에 따라 달라지는 글을 따로 재고 편집기 순번으로 표시한다', async ({ page, library }) => {
	test.setTimeout(150_000);
	await prepare(library.repo, 720);
	const deck = JSON.parse(await readFile(file(library.repo), 'utf8'));
	deck.segments.splice(1, 0, deck.segments.pop());
	await writeFile(file(library.repo), JSON.stringify(deck));
	const scene = join(library.repo.root, 'scenes/sample-card/Scene.svelte');
	await writeFile(scene, (await readFile(scene, 'utf8'))
		.replace('</script>', `
		const hide = (el: HTMLElement) => { if (el.closest('[data-theme="paper-register"]')) el.remove(); };
		const paint = (el: HTMLCanvasElement) => el.getContext('2d')?.fillRect(0, 0, 100, 60);
	</script>`)
		.replace('<p>{title}', '<span {@attach hide}>첫 설명</span><p>{title}')
		.replace('</article>', '{#if progress === 1}<canvas width="100" height="60" {@attach paint}></canvas>{/if}</article>')
		.replace('</style>', 'canvas { position: absolute; top: 240px; left: 120px; }</style>'));
	await library.repo.git('commit', '--quiet', '-am', 'canvas');
	const hub = await library.start();
	await page.goto(hub.url + query);
	const run = page.locator('[data-diff-start]');
	await run.click({ timeout: WAIT });
	const done = page.locator('[data-diff="done"]');
	await expect(done).toBeVisible({ timeout: WAIT });
	await expect(page.locator('[data-diff-skip]')).toContainText('슬라이드 2 · 장면 2');
	const middle = page.locator('[data-diff-stop="3"]').first();
	await expect(middle).toContainText('슬라이드 4 · 장면 2');
	await expect(middle).toContainText('현재 테마에만 있음');
	await expect(middle).toContainText('1줄에서 2줄로');
	await expect(middle).toContainText('전부터 있음');
	await expect(middle).not.toContainText('풀림');
	if (await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype)) {
		await expect(page.locator('[data-diff-stop="4"]').first()).toContainText('쏠렸습니다.');
	}
	await page.addInitScript(() => Reflect.deleteProperty(CanvasRenderingContext2D.prototype, 'drawElementImage'));
	await page.reload();
	await run.click({ timeout: WAIT });
	await expect(done).toBeVisible({ timeout: WAIT });
	await expect(done).toContainText('본문 쏠림과 부제 간격을 재지 못한 장면 12곳');
	await expect(done).not.toContainText('확인하지 못함');
	await expect(middle).toContainText('글자 넘침');
	await expect(middle).toContainText('1줄에서 2줄로');
});

test('본문을 그리다가 시간을 넘기면 다음 장면부터 새 문서에서 잰다', async ({ page, library }) => {
	test.setTimeout(100_000);
	test.skip(!await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype), '본문 화소를 읽는 브라우저에서만 확인한다.');
	await prepare(library.repo, 720);
	const hub = await library.start();
	await page.addInitScript(() => {
		if (window === window.top || !location.search.includes('inspect=show') || !location.search.includes('theme=default')) return;
		const frames = window.requestAnimationFrame.bind(window);
		window.requestAnimationFrame = (callback) => {
			if (document.querySelector('canvas[layoutsubtree]')) return 0;
			return frames(callback);
		};
	});
	const opened: string[] = [];
	page.on('request', (request) => {
		if (request.url().includes('/capture?') && request.url().includes('inspect=show') && request.url().includes('theme=default')) opened.push(request.url());
	});
	await page.goto(hub.url + query);
	await page.locator('[data-diff-start]').click({ timeout: WAIT });
	const done = page.locator('[data-diff="done"]');
	await expect(done).toBeVisible({ timeout: 60_000 });
	expect(opened).toHaveLength(2);
	await expect(done).toContainText('본문 쏠림과 부제 간격을 재지 못한 장면 1곳');
	await expect(done).not.toContainText('확인하지 못함');
	await expect(page.locator('iframe[title="덱 전체 비교"]')).toHaveCount(0);
});
