import { expect, test } from '@playwright/test';

// shadcn-svelte 부품이 허브 스택(hub.css 의 토큰과 tw-animate-css)으로 그려지는지 본다. 시험용 페이지(/test-pages/embed)의
// 단축키 대화창을 연다. 움직임은 시간을 맞춘 스크린샷이 아니라 animationstart 와 그때의 getAnimations() 로 본다.

type Seen = { slot: string | null; name: string; playState: string };

test('dialog 를 열면 허브 스타일과 animate-in·animate-out 이 걸린다', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'no-preference' });
	// 대화창 부품에서 움직임이 시작될 때 그 이름과 재생 상태를 적는다
	await page.addInitScript(() => {
		const seen: unknown[] = [];
		Object.assign(window, { __animations: seen });
		document.addEventListener(
			'animationstart',
			(event) => {
				const el = event.target;
				if (!(el instanceof Element)) return;
				const running = el.getAnimations().find((a) => a instanceof CSSAnimation && a.animationName === event.animationName);
				seen.push({ slot: el.getAttribute('data-slot'), name: event.animationName, playState: running?.playState ?? 'none' });
			},
			true
		);
	});
	const read = (): Promise<Seen[]> =>
		page.evaluate(() => {
			const value: unknown = Reflect.get(window, '__animations');
			return Array.isArray(value) ? value.splice(0) : [];
		});

	await page.goto('/test-pages/embed?deck=demo');
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '0');
	await read();

	await page.getByTestId('embed-menu').click();
	await page.getByRole('menuitem', { name: '단축키' }).click();
	const dialog = page.getByRole('dialog', { name: '단축키' });
	await expect(dialog).toBeVisible();
	await expect.poll(async () => (await read()).filter((a) => a.slot === 'dialog-content')).toContainEqual({
		slot: 'dialog-content',
		name: 'enter',
		playState: 'running'
	});

	// 허브 토큰의 색과 허브 글꼴이 걸려 있다
	const style = await dialog.evaluate((el) => {
		const probe = document.createElement('div');
		probe.style.backgroundColor = 'var(--popover)';
		document.body.append(probe);
		const popover = getComputedStyle(probe).backgroundColor;
		probe.remove();
		const own = getComputedStyle(el);
		return { background: own.backgroundColor === popover, transparent: own.backgroundColor === 'rgba(0, 0, 0, 0)', font: own.fontFamily };
	});
	expect(style).toMatchObject({ background: true, transparent: false });
	expect(style.font).toContain('Pretendard');

	await page.keyboard.press('Escape');
	await expect.poll(async () => (await read()).filter((a) => a.slot === 'dialog-content')).toContainEqual({
		slot: 'dialog-content',
		name: 'exit',
		playState: 'running'
	});
	await expect(dialog).toHaveCount(0);
});
