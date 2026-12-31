/** 시간축·속성·쪽 틀을 편집하고 실제 저장과 새 편집 탭의 그림을 대조한다. */
import { expect, type Locator, type Page } from '@playwright/test';
import { button, select, stage, test } from '../helpers/editor-controls.ts';

test.use({ viewport: { width: 1440, height: 900 }, video: 'on', actionTimeout: 10_000 });
test.setTimeout(210_000);

/** 막대 가운데까지 포인터를 움직이고 정수 눈금에서 반올림된 위치를 보정한다. */
async function middle(page: Page) {
	const axis = page.locator('[data-axis]');
	await axis.scrollIntoViewIfNeeded();
	const box = await axis.boundingBox();
	if (!box) throw new Error('시간축을 찾을 수 없습니다.');
	await page.mouse.move(box.x + 2, box.y + 12);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width / 2, box.y + 12, { steps: 14 });
	await page.mouse.up();
	const slider = page.getByRole('slider');
	const delta = Number(await slider.getAttribute('aria-valuemax')) / 2 - Number(await slider.getAttribute('aria-valuenow'));
	expect(Math.abs(delta)).toBeLessThanOrEqual(2);
	for (let i = 0; i < Math.abs(delta); i++) await slider.press(delta < 0 ? 'ArrowLeft' : 'ArrowRight');
}

/** 손잡이 순서와 무대의 실제 패닝 위치를 구별한다. */
async function beats(page: Page, points: number[]) {
	await expect.poll(() => page.locator('[data-handle-lane] [data-at]').evaluateAll((nodes) =>
		nodes.map((node) => Number(node.getAttribute('data-at'))))).toEqual(points);
}

/** 30%에서 다섯 칸 중 1.5칸을 이동한 그림과 표시를 함께 확인한다. */
async function held(page: Page) {
	await expect(page.locator('[data-scrub]')).toHaveAttribute('data-value', '0.3');
	await expect(stage(page).locator('.board-scene')).toHaveCSS('--scene-pan', '1.5');
}

test('30%를 훑고 멈춤점 추가·이동·삭제와 역순 복원 중 진행도를 지킨다', async ({ page, controls }) => {
	const original = await controls.open();
	await middle(page);
	await held(page);
	const first = page.locator('[data-handle-lane] [data-at="0.2"]');
	await first.press('Space');
	await first.press('ArrowRight');
	await beats(page, [0.21, 0.4, 0.6]);
	await page.keyboard.press('Escape');
	await beats(page, [0.2, 0.4, 0.6]);
	await controls.unchanged();
	const steps = [
		[0.2, 0.4, 0.6], [0.2, 0.3, 0.4, 0.6], [0.2, 0.31, 0.4, 0.6], [0.2, 0.4, 0.6]
	];
	const actions = [
		() => button(page, '멈춤 지점 추가').click(),
		() => page.locator('[data-beat="2"]').press('ArrowRight'),
		() => page.locator('[data-beat="2"]').press('Delete')
	];
	for (const index of [1, 2, 3, 2, 1, 0]) {
		const undo = actions.length === 0;
		await controls.save(undo ? 'undo' : 'setBeats', actions.shift() ?? (() => button(page, '되돌리기').click()), async (tab, deck) => {
			expect(deck.segments[0].beats).toEqual(steps[index].map((at) => ({ at })));
			await beats(tab, steps[index]);
			if (!undo) await held(page);
			if (!index) expect(deck).toEqual(original);
		});
	}
	await controls.unchanged();
});

test('한글 조합과 취소는 저장하지 않고 확정한 제목만 같은 묶음과 발표에 남긴다', async ({ page, controls }) => {
	const original = await controls.open((deck) => {
		deck.segments.push({ id: 'lost', scene: 'lost-scene', sceneVersion: 3, seed: 17, props: { saved: [1, '유지'] }, beats: [] });
	});
	const field = page.locator('[data-field="title"]');
	const before = String(original.segments[0].props.title);
	const after = '이웃이 만드는 무늬';
	await field.fill('입력 취소');
	await expect(stage(page).locator('h2')).toHaveText('입력 취소');
	await field.press('Escape');
	await expect(field).toHaveValue(before);
	await expect(stage(page).locator('h2')).toHaveText(before);
	// 두 엔진에서 공통으로 입력기의 조합 경계를 보낸다. 조합 도중 Enter는 단축키가 아니다.
	await field.dispatchEvent('compositionstart', { data: '' });
	await field.fill('이웃이 만드는 무ㄴ');
	await field.press('Enter');
	await controls.unchanged();
	await field.fill(after);
	await field.dispatchEvent('compositionend', { data: '늬' });
	await expect(stage(page).locator('h2')).toHaveText(after);
	await controls.unchanged();
	await controls.roundTrip('setProps', () => field.press('Enter'), async (tab, deck, changed) => {
		const title = changed ? after : before;
		const expected = structuredClone(original);
		for (const i of [0, 3]) expected.segments[i].props.title = title;
		expect(deck).toEqual(expected);
		await select(tab, 'board-life');
		await expect(tab.locator('[data-field="title"]')).toHaveValue(title);
		await expect(stage(tab).locator('h2')).toHaveText(title);
		const talk = await controls.present(6);
		await expect(talk.locator('.ph-stage:not([inert]) h2')).toHaveText(title);
		await talk.close();
	});
});

test('제목 칸에서 Shift+Enter로 나눈 줄이 무대와 저장된 덱에 그대로 남는다', async ({ page, controls }) => {
	const original = await controls.open();
	const field = page.locator('[data-field="title"]');
	const [first, second] = ['이웃이 만드는', '무늬'];
	await field.fill(first);
	await field.press('Shift+Enter');
	await field.pressSequentially(second);
	const title = first + '\n' + second;
	await expect(field).toHaveValue(title);
	await expect(stage(page).locator('h2')).toHaveText(title, { useInnerText: true });
	// 줄을 나눈 것만으로는 확정하지 않는다
	await controls.unchanged();
	await controls.save('setProps', () => field.press('Enter'), async (tab, deck) => {
		const expected = structuredClone(original);
		for (const i of [0, 3]) expected.segments[i].props.title = title;
		expect(deck).toEqual(expected);
		await expect(tab.locator('[data-field="title"]')).toHaveValue(title);
		await expect(stage(tab).locator('h2')).toHaveText(title, { useInnerText: true });
	});
});

test('쪽 틀 켜기와 묶음 출처 수정, 한 구간만 끄기의 저장 범위가 다르다', async ({ page, controls }) => {
	const source = '규칙의 기록';
	const next = '규칙의 기록 2판';
	await controls.open((deck) => {
		deck.segments[0].source = deck.segments[3].source = source;
	});
	await page.locator('[data-inspector]').getByText('덱 설정', { exact: true }).click();
	await controls.save('setDeck', () => page.getByLabel('쪽 번호와 출처 표시').check(), async (tab, deck) => {
		expect(deck.pageFrame).toBe(true);
		await expect(stage(tab).locator('.ph-page-number')).toHaveText('1');
		await expect(stage(tab).locator('.ph-page-source')).toHaveText(source);
	});
	await page.locator('[data-inspector]').getByText('내용', { exact: true }).click();
	const field = page.getByRole('textbox', { name: '출처', exact: true });
	await controls.roundTrip('setFrame', async () => {
		await field.fill(next);
		await field.press('Enter');
	}, async (tab, deck, changed) => {
		const text = changed ? next : source;
		expect(deck.segments.map((s) => s.source)).toEqual([text, undefined, undefined, text]);
		await expect(stage(tab).locator('.ph-page-source')).toHaveText(text);
		await select(tab, 'board-life');
		await expect(stage(tab).locator('.ph-page-source')).toHaveText(text);
	});
	await controls.roundTrip('setFrame', () => page.getByLabel('이 슬라이드에는 표시하지 않기').check(), async (tab, deck, changed) => {
		expect(deck.segments.map((s) => s.pageFrame)).toEqual([changed ? false : undefined, undefined, undefined, undefined]);
		await expect(stage(tab).locator('.ph-page-number')).toHaveCount(changed ? 0 : 1);
		await select(tab, 'board-life');
		await expect(stage(tab).locator('.ph-page-number')).toHaveText('4');
	});
	await controls.save('undo', () => button(page, '되돌리기').click(), async (tab, deck) => {
		expect(deck.pageFrame).toBeUndefined();
		await expect(stage(tab).locator('.ph-page-frame')).toHaveCount(0);
	});
});

/** 안내의 실제 글자 줄과 추가 단추·레일의 교차 폭을 잰다. */
function beatHintOverlap(refusal: Locator) {
	return refusal.evaluate((text) => {
		const timeline = text.closest('[data-scrub]');
		const button = timeline?.querySelector('[data-add-beat]')?.getBoundingClientRect();
		const rail = timeline?.querySelector('[data-axis] .rail')?.getBoundingClientRect();
		if (!button || !rail) throw new Error('시간축의 추가 단추 또는 레일이 없습니다.');
		const range = document.createRange();
		range.selectNodeContents(text);
		const lines = Array.from(range.getClientRects());
		const overlap = (box: DOMRect) => Math.max(0, ...lines.map((line) =>
			line.top < box.bottom && box.top < line.bottom
				? Math.min(line.right, box.right) - Math.max(line.left, box.left)
				: 0));
		return { button: overlap(button), rail: overlap(rail), lines: new Set(lines.map((line) => line.top)).size };
	});
}

/** 실제 터치 문맥에서 웹글꼴의 성공과 대체 글꼴을 모두 대조한다. */
test('터치 화면에서 웹글꼴이 없어도 멈춤 지점 안내가 단추와 레일을 가리지 않는다', async ({ browser, library }) => {
	const hub = await library.start();
	for (const fallback of [false, true]) {
		const touch = await browser.newContext({ isMobile: true, hasTouch: true, viewport: { width: 392, height: 800 } });
		try {
			let failedFonts = 0;
			if (fallback) await touch.route('**/*', (route) => {
				if (route.request().resourceType() !== 'font') return route.continue();
				failedFonts++;
				return route.abort('failed');
			});
			const page = await touch.newPage();
			for (const segment of ['cover', 'part', 'rule-30']) {
				await page.goto(hub.url + '/decks/pages/edit?segment=' + segment);
				const timeline = page.getByRole('region', { name: '타임라인' });
				const refusal = timeline.locator('[data-beat-refusal]');
				await expect(refusal).toHaveText('진행도를 옮기면 넣을 수 있습니다.');
				const loaded = await page.evaluate(async () => {
					await document.fonts.ready;
					return [...document.fonts].some((font) => font.family.includes('Pretendard') && font.status === 'loaded');
				});
				expect(loaded).toBe(!fallback);
				for (const width of [320, 359, 360, 375, 377, 378, 390, 391, 392, 393, 394, 407, 408, 409, 420, 1440]) {
					await page.setViewportSize({ width, height: 800 });
					expect(await beatHintOverlap(refusal), `${segment} ${width}px (fallback=${fallback})`).toMatchObject({ button: 0, rail: 0 });
					expect((await timeline.locator('[data-add-beat]').boundingBox())?.height).toBeGreaterThanOrEqual(44);
				}
				await page.setViewportSize({ width: 392, height: 800 });
				if (fallback && segment === 'part') {
					const height = (await timeline.boundingBox())?.height;
					await timeline.locator('[data-axis]').tap();
					await expect(refusal).toHaveCount(0);
					expect((await timeline.boundingBox())?.height).toBe(height);

					// 더 넓은 글자에서도 고정 폭 경계에 기대지 않고 줄이 아래로 자라야 한다.
					await page.setViewportSize({ width: 408, height: 800 });
					await page.goto(hub.url + '/decks/pages/edit?segment=part');
					await expect(refusal).toBeVisible();
					await page.addStyleTag({ content: '[data-beat-refusal] { letter-spacing: 0.25em }' });
					const wrapped = await beatHintOverlap(refusal);
					expect(wrapped.lines).toBeGreaterThan(1);
					expect(wrapped).toMatchObject({ button: 0, rail: 0 });
				}
			}
			if (fallback) expect(failedFonts).toBeGreaterThan(0);
		} finally {
			await touch.close();
		}
	}
});

test('좁은 화면에서만 멈춤점이 없는 구간의 시간축을 접고, 넣고 지우는 동안 초점을 잃지 않는다', async ({ page, controls }) => {
	await controls.open((deck) => { deck.segments[0].beats = []; });
	const timeline = page.getByRole('region', { name: '타임라인' });
	const height = async () => (await timeline.boundingBox())?.height ?? 0;
	const full = await height();
	await expect(timeline.getByRole('heading', { name: '멈춤 지점' })).toBeVisible();
	// 글 상자 대신 실제 글자 줄을 재서 접은 시간축의 단추와 겹치는지 확인한다.
	for (const [width, screenHeight] of [[320, 640], [360, 800], [390, 844], [1440, 900]]) {
		await page.setViewportSize({ width, height: screenHeight });
		const refusal = timeline.locator('[data-beat-refusal]');
		await expect(refusal).toHaveText('진행도를 옮기면 넣을 수 있습니다.');
		expect(await beatHintOverlap(refusal), `${width}px에서 글자와 추가 단추 또는 레일이 겹친 길이`).toMatchObject({ button: 0, rail: 0 });
	}
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(timeline).toHaveAttribute('data-folded');
	expect(await height()).toBeLessThan(full * 0.65);
	await page.setViewportSize({ width: 320, height: 640 });
	await timeline.scrollIntoViewIfNeeded();
	const folded = await height();
	await expect(timeline.locator('[data-beat-refusal]')).toHaveText('진행도를 옮기면 넣을 수 있습니다.');
	const axis = await page.locator('[data-axis]').boundingBox();
	if (!axis) throw new Error('시간축을 찾을 수 없습니다.');
	await page.mouse.move(axis.x + 2, axis.y + axis.height / 2);
	await page.mouse.down();
	await page.mouse.move(axis.x + axis.width / 2, axis.y + axis.height / 2, { steps: 8 });
	expect(await height()).toBe(folded);
	await page.mouse.up();
	await expect(timeline.locator('[data-beat-refusal]')).toHaveCount(0);
	expect(await height()).toBe(folded);
	await button(page, '멈춤 지점 추가').click();
	const beat = page.locator('[data-beat="1"]');
	await expect(beat).toBeFocused();
	expect(await height()).toBeGreaterThan(folded * 1.5);
	await beat.press('Delete');
	await expect(page.getByRole('slider', { name: '진행도' })).toBeFocused();
	expect(await height()).toBe(folded);
	const settings = button(page, '슬라이드 설정');
	await settings.click();
	await expect(page.getByRole('dialog', { name: '슬라이드 설정' })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(settings).toBeFocused();
});

test('멈춤점을 넣을 수 없으면 단추 옆에 이유를 적고, B 키를 누르면 같은 이유를 알린다', async ({ page, controls }) => {
	await controls.open();
	const add = button(page, '멈춤 지점 추가');
	const reason = page.locator('[data-beat-refusal]');
	await expect(reason).toHaveText('진행도를 옮기면 넣을 수 있습니다.');
	await expect(add).toBeDisabled();
	const beside = await button(page, '슬라이드 설정').boundingBox();
	await page.locator('[data-stop="1"]').click();
	await expect(reason).toHaveText('이 진행도에 이미 있습니다.');
	await expect(add).toHaveAccessibleDescription('이 진행도에 이미 있습니다.');
	await page.locator('[data-segment-id]').first().press('b');
	await expect(page.getByText('멈춤 지점을 추가하지 못했습니다. 이 진행도에 이미 있습니다.')).toBeVisible();
	await controls.unchanged();
	await middle(page);
	await expect(add).toBeEnabled();
	await expect(reason).toHaveCount(0);
	expect(await button(page, '슬라이드 설정').boundingBox()).toEqual(beside);
});

test('범위 거절 뒤 60%에서 나누면 경계 그림과 뒷구간의 두 멈춤점을 보존한다', async ({ page, controls }) => {
	const original = await controls.open((deck) => {
		const board = deck.segments[0];
		board.beats.push(...deck.segments[3].beats);
		delete board.part;
		delete board.range;
		deck.segments.pop();
	});
	await button(page, '슬라이드 설정').click();
	await page.getByLabel('범위 끝').fill('70');
	await button(page, '범위 적용').click();
	await expect(page.getByRole('dialog').getByRole('alert')).toHaveText('범위 밖에 남는 멈춤 지점이 있습니다. 4번(80%), 5번(100%) 지점을 먼저 옮기거나 삭제하세요.');
	await page.keyboard.press('Escape');
	await controls.unchanged();
	await page.locator('[data-stop="3"]').click();
	await expect(stage(page).locator('.board-scene')).toHaveCSS('--scene-pan', '3');
	await controls.roundTrip('split', () => button(page, '여기서 나누기').click(), async (tab, deck, changed) => {
		const [first, second] = deck.segments;
		await expect(tab.locator('[data-segment-id]')).toHaveCount(changed ? 4 : 3);
		if (changed) {
			expect(first.part).toBeTruthy();
			expect(second.part).toBe(first.part);
			expect(second.id).not.toBe(first.id);
			expect([first.range, second.range]).toEqual([[0, 0.6], [0.6, 1]]);
			expect(first.beats.concat(second.beats)).toEqual(original.segments[0].beats);
			expect(second.props).toEqual(first.props);
			await select(tab, second.id);
			await beats(tab, [0.8, 1]);
		} else {
			await tab.locator('[data-stop="3"]').click();
			await beats(tab, [0.2, 0.4, 0.6, 0.8, 1]);
		}
		await expect(stage(tab).locator('.board-scene')).toHaveCSS('--scene-pan', '3');
	});
});

test('재생 전 위치에서 나누지 않고 재생으로 지난 멈춤점부터 발표한다', async ({ page, controls }) => {
	await controls.open((deck) => {
		deck.segments[0].beats[1].auto = 8000;
	});
	const play = page.locator('[data-play]');
	const split = button(page, '여기서 나누기');
	await page.locator('[data-stop="1"]').click();
	await expect(split).toBeEnabled();
	await play.click();
	await expect(split).toBeHidden();
	await expect(page.locator('[data-scrub][data-playing]')).toHaveAttribute('data-value', '0.4', { timeout: 10_000 });
	const popup = page.waitForEvent('popup');
	await page.locator('[data-present]').click();
	const talk = await popup;
	await expect(talk).toHaveURL(/&at=2$/, { timeout: 30_000 });
	await talk.close();
	await expect(play).toHaveAccessibleName('재생');
	await controls.unchanged();
});

test('접힌 속성을 열고 덱 제목을 고른다. 목록의 제목 변경도 같은 칸을 연다', async ({ page, controls }) => {
	await controls.open();
	await button(page, '내용 접기').click();
	await page.getByRole('button', { name: /덱 제목 변경$/ }).click();
	const title = page.getByLabel('덱 제목', { exact: true });
	await expect(title).toBeFocused();
	await controls.unchanged();
	await page.goto(new URL('/decks', page.url()).href);
	await expect(page.locator('[data-rename-deck="demo"]')).toHaveAttribute('href', '/decks/demo/edit?panel=deck&rename=1');
	await page.locator('[data-deck-menu="demo"]').click();
	await page.getByText('덱 제목 변경', { exact: true }).click();
	await expect(title).toBeFocused({ timeout: 30_000 });
	await controls.unchanged();
});

test('쪽 번호가 바뀌어도 복제본은 저장을 기다리는 동안 원본 썸네일을 표시한다', async ({ page, controls }) => {
	await controls.open((deck) => { deck.pageFrame = true; });
	const first = page.locator('[data-segment-id]').first().locator('[data-picture="drawn"] img');
	await expect(first).toBeVisible({ timeout: 45_000 });
	const src = await first.getAttribute('src');
	if (!src) throw new Error('원본 그림이 없다');
	const gate = Promise.withResolvers<void>();
	await page.route('**/api/decks/demo', async (route) => {
		if (route.request().method() === 'PUT') await gate.promise;
		await route.continue();
	});
	await controls.save('duplicate', async () => {
		try {
			await button(page, '슬라이드 복제').click();
			await expect(page.locator('[data-segment-id]').nth(1).locator('[data-picture] img')).toHaveAttribute('src', src);
		} finally {
			gate.resolve();
		}
	}, async (tab) => {
		await expect(tab.locator('[data-segment-id]').nth(1).locator('[data-picture="drawn"] img')).toBeVisible({ timeout: 45_000 });
	});
});

test('덱 설정에서 바닥글과 날짜를 고치고 지워도 개별 출처는 남고 새 탭에 첫 쪽 번호가 보인다', async ({ page, controls }) => {
	await controls.open((deck) => {
		deck.pageFrame = true;
		deck.segments[0].source = deck.segments[3].source = '개별 출처';
	});
	await page.locator('[data-inspector]').getByText('덱 설정', { exact: true }).click();
	const write = (label: string, value: string) => async () => {
		const field = page.getByRole('textbox', { name: label, exact: true });
		await field.fill(value);
		await field.press('Enter');
	};
	await controls.save('setDeck', write('공통 바닥글', '겨울 강의'), async (tab) => {
		await expect(stage(tab).locator('.ph-page-footer')).toHaveText('겨울 강의');
	});
	await controls.save('setDeck', write('날짜', '12월 31일'), async (tab) => {
		await expect(stage(tab).locator('.ph-page-footer')).toHaveText('겨울 강의 · 12월 31일');
	});
	const first = page.getByRole('textbox', { name: '첫 쪽 번호', exact: true });
	await first.fill('10000');
	await expect(page.getByText('9999 이하로 입력하세요.')).toBeVisible();
	await first.press('Escape');
	await controls.save('setDeck', write('첫 쪽 번호', '11'), async (tab) => {
		await expect(stage(tab).locator('.ph-page-number')).toHaveText('11');
	});
	const field = page.getByRole('textbox', { name: '공통 바닥글' });
	await field.fill('발표 안내 '.repeat(600));
	await expect(page.getByText(/바닥글이 화면을 벗어납니다/)).toBeVisible();
	await field.press('Escape');
	await controls.save('setDeck', write('공통 바닥글', ''), async (tab) => {
		await expect(stage(tab).locator('.ph-page-footer')).toHaveText('12월 31일');
	});
	await controls.save('setDeck', write('날짜', ''), async (tab, deck) => {
		expect(deck.footer).toBeUndefined();
		await expect(stage(tab).locator('.ph-page-footer')).toHaveCount(0);
		await expect(stage(tab).locator('.ph-page-source')).toHaveText('개별 출처');
	});
});
