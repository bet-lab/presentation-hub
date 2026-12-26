import { readFile } from 'node:fs/promises';
import { expect, test, type Frame, type Page, type Route } from '@playwright/test';
import { drawn } from '../helpers/hub-editing.ts';
import { unlessNavigating } from '../helpers/navigating.ts';

// 플레이어를 덮개 아래 넣은 시험용 페이지(/test-pages/embed). 공유 서버(예제 내용)의 demo 덱을 편다.
// 공유 서버는 HUB_TEST_PAGES=1 로 뜬다(tests/helpers/e2e-server.ts). 이 시험은 내용을 고치지 않는다.
// 덮개 위의 입력은 허브 문서가 받는다. 덮개를 걷으면(무대 안에서 조작) 단축키·끌기·메뉴·떨어뜨리기 시험이 모두 실패한다.
// 시험용 페이지의 메뉴는 비모달이라(preventScroll={false}) 열린 동안에도 body 의 포인터를 잠그지 않는다. 그래서 메뉴를 연 채
// 무대를 누르면 덮개가 없을 때는 누르기가 iframe 으로 가 메뉴가 열린 채 남고, 덮개가 있으면 허브 문서의 바깥 누르기로 닫힌다.

const PAGE = '/test-pages/embed?deck=demo';

const stage = (page: Page) => page.locator('[data-slot="covered-frame-document"]');

/** 시험용 페이지를 열고 demo 덱의 첫 정지 자리가 그려질(stop) 때까지 기다린다 */
async function open(page: Page): Promise<void> {
	await page.goto(PAGE);
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '0');
}

/** 사람이 무대의 한가운데를 누르듯 그 점을 누른다(그 점에 무엇이 있는지 가리지 않는다) */
async function clickStage(page: Page): Promise<void> {
	const box = await stage(page).boundingBox();
	if (box === null) throw new Error('무대의 자리를 얻지 못했다');
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** 넣은 플레이어 문서의 Frame */
async function playerFrame(page: Page): Promise<Frame> {
	const frame = await (await stage(page).elementHandle())?.contentFrame();
	if (frame === null || frame === undefined) throw new Error('플레이어 iframe 의 문서를 찾지 못했다');
	return frame;
}

/** 플레이어 문서가 지금까지 받은 deck 의 수. 아직 세지 않은 문서면 NaN 이다 */
function decksReceived(player: Frame): Promise<number> {
	return player.evaluate(() => {
		const value: unknown = Reflect.get(window, '__received');
		return typeof value === 'object' && value !== null ? Number(Reflect.get(value, 'decks')) : Number.NaN;
	});
}

/** 화면 모드를 메뉴로 고르고, 메뉴가 닫힐 때까지 기다린다 */
async function chooseMode(page: Page, label: '밝게' | '어둡게'): Promise<void> {
	await page.getByTestId('embed-menu').click();
	await page.getByRole('menuitemradio', { name: label }).click();
	await page.keyboard.press('Escape');
	await expect(page.getByRole('menu')).toHaveCount(0);
}

test('무대를 누른 뒤 허브 단축키가 듣는다', async ({ page }) => {
	await open(page);
	await clickStage(page);
	// 무대를 눌러도 초점은 허브 문서에 남는다
	expect(await page.evaluate(() => document.activeElement?.getAttribute('data-slot') ?? null)).toBe('covered-frame-cover');
	await page.keyboard.press('Shift+Slash');
	await expect(page.getByRole('dialog', { name: '단축키' })).toBeVisible();
});

test('무대 위를 지나는 끌기가 끊기지 않는다', async ({ page }) => {
	await open(page);
	await page.evaluate(() => {
		const seen: { type: string; x: number }[] = [];
		Object.assign(window, { __pointer: seen });
		for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
			addEventListener(type, (event) => {
				if (event instanceof PointerEvent) seen.push({ type, x: event.clientX });
			});
		}
	});
	const box = await stage(page).boundingBox();
	if (box === null) throw new Error('무대의 자리를 얻지 못했다');
	const y = box.y + box.height / 2;
	const left = box.x - 12;
	const right = box.x + box.width + 12;
	const inside = (x: number): boolean => x > box.x + 1 && x < box.x + box.width - 1;
	const read = (): Promise<{ type: string; x: number }[]> =>
		page.evaluate(() => {
			const value: unknown = Reflect.get(window, '__pointer');
			return Array.isArray(value) ? value.splice(0) : [];
		});

	// 무대 밖에서 시작해 무대를 가로질러 무대 밖에서 놓는다
	await page.mouse.move(left, y);
	await page.mouse.down();
	await page.mouse.move(right, y, { steps: 12 });
	await page.mouse.up();
	const across = await read();
	expect(across.filter((e) => e.type === 'pointermove' && inside(e.x)).length).toBeGreaterThan(5);
	expect(across.at(-1)).toMatchObject({ type: 'pointerup' });

	// 무대에서 시작해 무대 밖에서 놓아도 허브 문서가 끝까지 받는다
	await page.mouse.move(box.x + box.width / 2, y);
	await page.mouse.down();
	await page.mouse.move(right, y, { steps: 8 });
	await page.mouse.up();
	const fromStage = await read();
	expect(fromStage.filter((e) => e.type === 'pointerdown' && inside(e.x))).toHaveLength(1);
	expect(fromStage.filter((e) => e.type === 'pointermove' && !inside(e.x)).length).toBeGreaterThan(0);
	expect(fromStage.at(-1)).toMatchObject({ type: 'pointerup' });
});

test('메뉴를 연 채 무대를 누르면 메뉴가 닫힌다', async ({ page }) => {
	await open(page);
	await page.getByTestId('embed-menu').click();
	await expect(page.getByRole('menu')).toBeVisible();
	const box = await stage(page).boundingBox();
	if (box === null) throw new Error('무대의 자리를 얻지 못했다');
	// 메뉴는 오른쪽 위에 열린다. 무대의 왼쪽 아래를 누른다
	await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.8);
	await expect(page.getByRole('menu')).toHaveCount(0);
	// 허브 문서 안의 바깥 누르기로 닫혔다. 초점이 넣은 문서로 넘어가 닫힌 것이 아니다(그러면 허브 단축키가 듣지 않는다)
	expect(await page.evaluate(() => document.activeElement?.tagName ?? null)).not.toBe('IFRAME');
	await page.keyboard.press('Shift+Slash');
	await expect(page.getByRole('dialog', { name: '단축키' })).toBeVisible();
});

test('무대에 떨어뜨린 파일로 플레이어 문서가 바뀌지 않는다', async ({ page }) => {
	await open(page);
	const player = await playerFrame(page);
	const before = player.url();
	await player.evaluate(() => Object.assign(window, { __mark: 'before-drop' }));
	const box = await stage(page).boundingBox();
	if (box === null) throw new Error('무대의 자리를 얻지 못했다');

	// 무대의 한가운데에 파일을 끌어 와 떨어뜨린다. 그 점에서 사람의 끌기를 받는 문서와 요소에 dragenter·dragover·drop 을 보낸다.
	// 브라우저는 drop 의 기본 동작을 막지 않은 문서를 그 파일로 바꾼다. 받은 문서가 기본 동작을 막았는지 본다
	const result = await page.evaluate(
		({ x, y }) => {
			let doc: Document = document;
			let px = x;
			let py = y;
			let target = doc.elementFromPoint(px, py);
			while (target instanceof HTMLIFrameElement && target.contentDocument !== null) {
				const rect = target.getBoundingClientRect();
				doc = target.contentDocument;
				px -= rect.left;
				py -= rect.top;
				target = doc.elementFromPoint(px, py);
			}
			if (target === null) return null;
			const data = new DataTransfer();
			data.items.add(new File(['<p>떨어뜨린 파일</p>'], 'dropped.html', { type: 'text/html' }));
			const fire = (type: string): boolean => {
				const event = new DragEvent(type, { bubbles: true, cancelable: true, clientX: px, clientY: py, dataTransfer: data });
				target.dispatchEvent(event);
				return event.defaultPrevented;
			};
			return { hub: doc === document, over: fire('dragenter') && fire('dragover'), drop: fire('drop') };
		},
		{ x: box.x + box.width / 2, y: box.y + box.height / 2 }
	);
	expect(result).toEqual({ hub: true, over: true, drop: true });
	expect(player.url()).toBe(before);
	expect(await player.evaluate(() => Reflect.get(window, '__mark'))).toBe('before-drop');
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '0');
});

test('허브를 밝게·어둡게로 바꿔도 넣은 플레이어의 화면이 같다', async ({ page }) => {
	await open(page);
	await chooseMode(page, '밝게');
	await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
	const light = await stage(page).screenshot({ animations: 'disabled' });
	await chooseMode(page, '어둡게');
	await expect(page.locator('html')).toHaveClass(/\bdark\b/);
	const dark = await stage(page).screenshot({ animations: 'disabled' });
	expect(dark.equals(light)).toBe(true);
});

/** tokens.css 의 --popover 값. 밝게는 :root, 어둡게는 .dark 의 것이다 */
async function popoverToken(): Promise<{ light: string; dark: string }> {
	const css = await readFile(new URL('../../src/hub-ui/styles/tokens.css', import.meta.url), 'utf8');
	const block = (selector: string): string => {
		const start = css.indexOf(`${selector} {`);
		return css.slice(start, css.indexOf('}', start));
	};
	const value = (text: string): string => {
		const found = /--popover:\s*([^;]+);/.exec(text);
		if (found === null) throw new Error('tokens.css 에 --popover 가 없다');
		return found[1].trim();
	};
	return { light: value(block(':root')), dark: value(block('.dark')) };
}

test('옮겨 붙은 대화창에 허브 스타일과 어두운 모드가 걸린다(OS 설정과 반대로 고른 경우 포함)', async ({ browser, baseURL }) => {
	const token = await popoverToken();
	for (const colorScheme of ['light', 'dark'] as const) {
		const context = await browser.newContext({ colorScheme, baseURL });
		try {
			const page = await context.newPage();
			await open(page);
			for (const [label, mode] of [
				['어둡게', 'dark'],
				['밝게', 'light']
			] as const) {
				await chooseMode(page, label);
				await page.getByTestId('embed-menu').click();
				await page.getByRole('menuitem', { name: '단축키' }).click();
				const dialog = page.getByRole('dialog', { name: '단축키' });
				await expect(dialog).toBeVisible();
				const seen = await dialog.evaluate((el, expected) => {
					// 토큰 값을 그대로 칠한 견본의 계산 값과 견준다
					const probe = document.createElement('div');
					probe.style.backgroundColor = expected;
					document.body.append(probe);
					const want = getComputedStyle(probe).backgroundColor;
					probe.remove();
					const style = getComputedStyle(el);
					return {
						portaled: el.parentElement === document.body,
						background: style.backgroundColor === want,
						font: style.fontFamily.includes('Pretendard')
					};
				}, token[mode]);
				expect(seen, `${colorScheme} 의 OS 에서 ${label}`).toEqual({ portaled: true, background: true, font: true });
				await page.keyboard.press('Escape');
				await expect(dialog).toHaveCount(0);
			}
		} finally {
			await context.close();
		}
	}
});

test('한글 입력 상태의 방향키가 플레이어에 한 번만 간다', async ({ page }) => {
	// 플레이어 문서가 받는 메시지를 적는다. 허브가 보낸 표(ph-test-barrier)가 오면 그 앞의 메시지는 모두 온 것이다
	await page.addInitScript(() => {
		if (window === window.top) return;
		const got: unknown[] = [];
		Object.assign(window, { __got: got });
		addEventListener('message', (event) => got.push(event.data));
	});
	await open(page);
	const player = await playerFrame(page);
	await clickStage(page);

	// 한글 입력 상태에서 방향키 하나를 누르면 엔진에 따라 조합 중 표시가 붙은 keydown 이 오고, 이어 보통의 keydown 이 한 번 더 온다
	await page.evaluate(() => {
		const target = document.activeElement ?? document.body;
		const fire = (type: string, init: KeyboardEventInit, keyCode: number): void => {
			const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
			Object.defineProperty(event, 'keyCode', { value: keyCode });
			target.dispatchEvent(event);
		};
		fire('keydown', { key: 'Process', code: 'ArrowRight', isComposing: true }, 229);
		fire('keydown', { key: 'ArrowRight', code: 'ArrowRight' }, 39);
		fire('keyup', { key: 'ArrowRight', code: 'ArrowRight' }, 39);
		const frame = document.querySelector('iframe');
		frame?.contentWindow?.postMessage({ type: 'ph-test-barrier' }, location.origin);
	});
	await expect
		.poll(() => player.evaluate(() => JSON.stringify(Reflect.get(window, '__got'))))
		.toContain('ph-test-barrier');
	const keys = await player.evaluate(() => {
		const got: unknown = Reflect.get(window, '__got');
		return Array.isArray(got) ? got.filter((m) => typeof m === 'object' && m !== null && Reflect.get(m, 'type') === 'key') : [];
	});
	expect(keys).toEqual([{ type: 'key', code: 'ArrowRight', shiftKey: false }]);
});

// ---------- 세대가 바뀔 때 ----------

/** 서버가 알릴 세대. rename 이면 플레이어 파일의 이름이 바뀐 세대다 */
type Announced = { id: string; rename: boolean };

test('플레이어 파일이 바뀐 세대가 오면 iframe 을 다시 띄운다', async ({ page }) => {
	// 플레이어 문서가 받는 deck 의 수를 적는다. WebKit 은 iframe 의 빈 첫 문서가 쓰던 window 를 플레이어 문서가 이어 쓰므로, 하이드레이션이
	// 플레이어 문서보다 이르면 한 window 에 이 스크립트가 두 번 돈다. 그때도 한 번 받은 것을 한 번으로 세도록 돈 차례마다 따로 센다
	await page.addInitScript(() => {
		if (window === window.top) return;
		const received = { decks: 0 };
		Object.assign(window, { __received: received });
		addEventListener('message', (event) => {
			const data: unknown = event.data;
			if (typeof data === 'object' && data !== null && Reflect.get(data, 'type') === 'deck') received.decks += 1;
		});
	});

	// /events 는 시험이 알릴 때까지 답을 미룬다. 알리면 build 알림 하나를 보내고 끝내며, EventSource 가 다시 붙는다
	const announcements: Announced[] = [];
	const waiting: ((value: Announced) => void)[] = [];
	const announce = (value: Announced): void => {
		const next = waiting.shift();
		if (next === undefined) announcements.push(value);
		else next(value);
	};
	const nextAnnouncement = (): Promise<Announced> =>
		new Promise((resolve) => {
			const queued = announcements.shift();
			if (queued === undefined) waiting.push(resolve);
			else resolve(queued);
		});
	let served: Announced | null = null;
	await page.route('**/events', async (route: Route) => {
		const value = await nextAnnouncement();
		served = value;
		await route
			.fulfill({
				status: 200,
				headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
				body: `retry: 50\nevent: build\ndata: ${JSON.stringify({ ok: true, generation: value.id, themeErrors: [] })}\n\n`
			})
			.catch(() => {});
	});

	await open(page);
	const first = await page.getByTestId('embed-page').getAttribute('data-generation');
	if (first === null || first === '') throw new Error('지금 세대를 읽지 못했다');
	const playerJs = /assets\/_player-[^"\\]+\.js/;

	// 페이지 데이터는 서버의 것에서 세대 id 를 알린 세대로 바꾸고, rename 이면 플레이어 js 의 이름도 바꾼다
	await page.route('**/__data.json*', async (route) => {
		const response = await route.fetch();
		const now = served;
		if (now === null) return route.fulfill({ response });
		let text = (await response.text()).replaceAll(first, now.id);
		if (now.rename) text = text.replace(playerJs, (name) => name.replace('_player-', '_player-renamed-'));
		return route.fulfill({ response, body: text });
	});
	// 알린 세대의 파일은 처음 세대의 것을 내준다. 이름이 바뀐 플레이어 js 도 처음 것으로 낸다
	await page.route('**/g/**', async (route) => {
		const url = new URL(route.request().url());
		const path = url.pathname.replace(/^\/g\/[0-9a-f]{16}\//, `/g/${first}/`).replace('_player-renamed-', '_player-');
		if (path === url.pathname) return route.fallback();
		return route.fulfill({ response: await route.fetch({ url: `${url.origin}${path}` }) });
	});

	const player = await playerFrame(page);
	await player.evaluate(() => Object.assign(window, { __mark: 'first-document' }));
	const firstSrc = await stage(page).getAttribute('src');
	expect(await decksReceived(player)).toBe(1);

	// 플레이어 파일 이름이 같은 세대: 문서는 그대로 두고 덱만 다시 보낸다
	const same = '0000000000000002';
	announce({ id: same, rename: false });
	await expect(page.getByTestId('embed-page')).toHaveAttribute('data-generation', same);
	await expect.poll(() => decksReceived(player)).toBe(2);
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '0');
	expect(await stage(page).getAttribute('src')).toBe(firstSrc);
	expect(await player.evaluate(() => Reflect.get(window, '__mark'))).toBe('first-document');

	// 플레이어 js 의 이름이 바뀐 세대: 그 세대의 플레이어 문서를 다시 띄우고, 다 읽히면 덱을 보낸다
	const renamed = '0000000000000003';
	announce({ id: renamed, rename: true });
	await expect(page.getByTestId('embed-page')).toHaveAttribute('data-generation', renamed);
	await expect(stage(page)).toHaveAttribute('src', `/g/${renamed}/player.html`);
	// 문서가 넘어가는 순간에 읽으면 던지므로, 그때는 「아직」으로 보고 다시 묻는다. 새 문서가 덱을 한 번 받은 뒤에 표시를 읽는다
	await expect.poll(() => unlessNavigating(() => decksReceived(player))).toBe(1);
	expect(await player.evaluate(() => Reflect.get(window, '__mark') ?? null)).toBeNull();
	await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '0');
});

test('편집 무대를 누른 뒤 단축키 표를 닫으면 허브 덮개에 초점이 돌아온다', async ({ page }) => {
	await page.goto('/decks/demo/edit');
	await drawn(page, 'board-rules');
	await clickStage(page);
	const cover = page.locator('[data-editor-stage] [data-slot="covered-frame-cover"]');
	await expect(cover).toBeFocused();
	await page.keyboard.press('Shift+Slash');
	const dialog = page.getByRole('dialog', { name: '단축키' });
	await expect(dialog).toBeVisible();
	for (const label of ['슬라이드 집기·놓기', '슬라이드 한 칸 옮기기', '슬라이드 복사', '슬라이드 붙여넣기', '선택 삭제', '되돌리기', '다시 실행']) {
		await expect(dialog.getByText(label, { exact: true })).toBeVisible();
	}
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(cover).toBeFocused();
});
