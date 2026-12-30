/** 선언으로 만든 입력과 시간축 설정이 한 번 확정될 때만 저장되는지 확인한다. */
import { expect, type Page } from '@playwright/test';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { repaintInPage } from '../../src/platform/capture-browser.server.ts';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import { BASELINE_PLATFORM } from '../helpers/baseline.ts';
import { HUB } from '../helpers/build.ts';
import { button, select, stage, test } from '../helpers/editor-controls.ts';
import { axe } from '../helpers/hub-screen.ts';
import { pixelChange } from '../helpers/png.ts';

test.use({ viewport: { width: 1440, height: 900 }, video: 'on', actionTimeout: 10_000 });
test.setTimeout(150_000);

test('미완성 수와 잘못된 수를 구분하고 중첩 목록의 숫자와 순서를 따로 확정한다', async ({ page, controls }) => {
	await controls.open((deck) => {
		deck.segments = [{
			id: 'values', scene: 'chart', sceneVersion: 4, seed: 2,
			props: {
				title: '측정값', form: 'bar', categories: ['봄', '가을'], series: ['값'], values: [[13, 21]],
				showValues: false, focus: 0, xName: '', yName: '', unit: '', yNamePlace: 'auto', legendPlace: 'top'
			},
			beats: []
		}];
	});
	// 목록의 설명은 바깥 목록의 머리에만 붙는다. 안쪽 목록의 순서 칸에는 없다.
	const order = page.getByRole('combobox', { name: '값 순서', exact: true });
	await expect(order.first()).toHaveAccessibleDescription('계열마다 한 줄씩 쓰고, 값은 범주 순서대로 적습니다.');
	await expect(order.nth(1)).toHaveAccessibleDescription('');
	const number = page.locator('[data-number="values"]');
	await number.fill('-');
	await expect(number).toHaveAttribute('aria-invalid', 'false');
	await number.press('Enter');
	await expect(page.getByText('수를 끝까지 입력하세요.')).toBeVisible();
	await number.fill('1e9999');
	await expect(page.getByText('유한한 수를 입력하세요.')).toBeVisible();
	await number.press('Escape');
	await expect(number).toHaveValue('13');
	await controls.unchanged();
	await controls.roundTrip('setProps', async () => {
		await number.fill('12.75');
		await number.press('Enter');
	}, async (tab, deck, changed) => {
		const value = changed ? 12.75 : 13;
		expect(deck.segments[0].props.values).toEqual([[value, 21]]);
		await expect(tab.locator('[data-number="values"]')).toHaveValue(String(value));
	});
	const category = page.locator('[data-list-name="categories"]');
	const grip = category.getByRole('button', { name: /1번째 항목 순서 이동/ });
	const series = page.locator('[data-list-name="series"]');
	await expect(series.getByRole('textbox')).toBeHidden();
	await series.getByRole('button', { expanded: false }).click();
	await expect(series.getByRole('textbox')).toHaveValue('값');
	await expect(category.getByRole('textbox')).toHaveCount(2);
	await grip.press('Space');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Escape');
	await controls.unchanged();
	await controls.roundTrip('setProps', async () => {
		await grip.press('Space');
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Space');
	}, async (tab, deck, changed) => {
		const order = changed ? ['가을', '봄'] : ['봄', '가을'];
		expect(deck.segments[0].props.categories).toEqual(order);
		await expect(tab.locator('textarea[data-at="/categories/0"]')).toHaveValue(order[0]);
	});
});

test('글 목록은 접었다 펼쳐 한 번에 편집하고 긴 문장과 출처는 패널 안에서 줄바꿈한다', async ({ page, controls }) => {
	const line = '이 항목의 설명은 여러 줄에 걸쳐 표시됩니다. '.repeat(3);
	await controls.open((deck) => {
		const row = deck.segments.find((item) => item.id === 'rule-30')!;
		row.props.points = ['첫 문장', line, '셋째 문장'];
		row.source = line;
		deck.segments = [row];
	});
	const list = page.locator('[data-list-name="points"]');
	const toggle = list.locator('button[aria-controls]').first();
	const rows = list.getByRole('textbox');
	await expect(rows).toHaveCount(3);
	await toggle.click();
	await expect(rows).toHaveCount(0);
	await expect(toggle).toContainText('첫 문장');
	await toggle.click();
	const words = rows.nth(1);
	await expect(words).toHaveValue(line);
	for (const field of [words, page.getByRole('textbox', { name: '출처', exact: true })]) {
		const size = await field.evaluate((node) => [node.clientWidth, node.scrollWidth, node.clientHeight, node.scrollHeight]);
		expect(size[0]).toBe(size[1]);
		expect(size[2]).toBeGreaterThan(40);
		expect(size[2]).toBe(size[3]);
	}
	await expect(rows.first()).toHaveValue('첫 문장');
	await controls.unchanged();
	await controls.save('setProps', async () => {
		await words.fill('둘째 문장');
		await rows.last().click();
	}, async (_, deck) => {
		expect(deck.segments[0].props.points).toEqual(['첫 문장', '둘째 문장', '셋째 문장']);
	});
});

test('글 목록은 손잡이로 끌고 그 줄에서 삭제하며 추가한 칸에 초점을 둔다', async ({ page, controls }) => {
	await controls.open((deck) => {
		const row = deck.segments.find((item) => item.id === 'rule-30')!;
		row.props.points = ['가', '나', '다', '라'];
		deck.segments = [row];
	});
	const list = page.locator('[data-list-name="points"]');
	const grips = list.getByRole('button', { name: /항목 순서 이동/ });
	await controls.save('setProps', () => grips.nth(1).dragTo(grips.last()), async (_, deck) => {
		expect(deck.segments[0].props.points).toEqual(['가', '다', '라', '나']);
	});
	await controls.save('setProps', async () => {
		await list.getByRole('button', { name: /2번째 항목 작업/ }).click();
		await page.getByRole('menuitem', { name: '삭제' }).click();
	}, async (_, deck) => {
		expect(deck.segments[0].props.points).toEqual(['가', '라', '나']);
	});
	await controls.save('setProps', async () => {
		await button(list, '항목 추가').click();
		await expect(list.getByRole('textbox').last()).toBeFocused();
		await expect(list.getByRole('textbox').last()).toHaveAttribute('placeholder', '내용 입력');
	}, async (_, deck) => {
		expect(deck.segments[0].props.points).toEqual(['가', '라', '나', '']);
	});
	const toggle = list.locator('button[aria-controls]').first();
	await toggle.click();
	await expect(toggle).toContainText('빈칸 1개');
});

test('글 목록은 저장 응답을 기다리는 동안에도 다시 끌고, 놓은 자리까지 다음 저장에 묶는다', async ({ page, controls }) => {
	await page.clock.install();
	await controls.open((deck) => {
		const row = deck.segments.find((item) => item.id === 'rule-30')!;
		row.props.points = ['가', '나', '다', '라'];
		deck.segments = [row];
	});
	const list = page.locator('[data-list-name="points"]');
	const grips = list.getByRole('button', { name: /항목 순서 이동/ });
	const texts = () => list.locator('textarea').evaluateAll(nodes => nodes.map(node => node instanceof HTMLTextAreaElement ? node.value : null));
	const release = Promise.withResolvers<void>();
	const puts: string[][] = [];
	await page.route('**/api/decks/demo', async route => {
		const request = route.request();
		if (request.method() === 'PUT') {
			puts.push(request.postDataJSON().segments[0].props.points);
			if (puts.length === 1) await release.promise;
		}
		await route.continue();
	});
	try {
		await grips.first().dragTo(grips.nth(1));
		await expect.poll(() => puts.length).toBe(1);
		// 편집을 모으는 시간은 마지막 조작부터 1.5초다. 느린 기기에서는 끄는 사이에 지나가므로 놓을 때까지 페이지의 시계를 세운다
		await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5_000));
		await grips.nth(1).dragTo(grips.nth(2));
		await expect.poll(texts).toEqual(['나', '다', '가', '라']);
		const a = (await grips.nth(2).boundingBox())!;
		const b = (await grips.last().boundingBox())!;
		await page.mouse.move(a.x + 8, a.y + 12);
		await page.mouse.down();
		await page.mouse.move(a.x + 8, a.y + 18);
		await expect(grips.nth(2)).toHaveAttribute('aria-pressed', 'true');
		const received = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/api/decks/demo'));
		release.resolve();
		await received;
		// 편집기가 응답을 받아들인 뒤에도 끌기가 이어져야 한다
		await expect(page.locator('[data-save-status]')).toHaveText('편집 중');
		await expect(grips.nth(2)).toHaveAttribute('aria-pressed', 'true');
		await page.mouse.move(b.x + 8, b.y + 12);
		await page.mouse.up();
		await expect.poll(texts).toEqual(['나', '다', '라', '가']);
		await page.clock.resume();
		await expect(page.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 30_000 });
		expect(puts).toEqual([['나', '가', '다', '라'], ['나', '다', '라', '가']]);
		await page.reload();
		await expect.poll(texts).toEqual(puts[1]);
	} finally {
		release.resolve();
	}
});

test('접힌 글 목록에서 쓰던 글은 목록을 펼친 뒤에 받아 직접 확정할 때까지 저장하지 않는다', async ({ page, controls, context }) => {
	await controls.open((deck) => {
		deck.segments = [{
			id: 'values', scene: 'chart', sceneVersion: 4, seed: 2,
			props: {
				title: '측정값', form: 'bar', categories: ['봄', '가을'], series: ['값'], values: [[13, 21]],
				showValues: false, focus: 0, xName: '', yName: '', unit: '', yNamePlace: 'auto', legendPlace: 'top'
			}, beats: []
		}];
	});
	const url = page.url();
	await page.locator('[data-list-name="series"] > button').click();
	await page.locator('[data-at="/series/0"]').fill('쓰던 계열');
	await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith('deck-draft:')))).toBe(true);
	await page.close();
	const other = await context.newPage();
	await other.goto(url);
	await other.locator('[data-kept-drafts]').getByRole('button', { name: '이어서 쓰기' }).click();
	const field = other.locator('[data-at="/series/0"]');
	await expect(field).toBeFocused();
	await expect(field).toHaveValue('쓰던 계열');
	await expect(other.locator('[data-save-status]')).toHaveText('입력 중');
	await field.press('Enter');
	await expect(other.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 30_000 });
});

test('구간 노트와 멈춤점 노트는 같은 묶음의 다른 구간을 바꾸지 않고, Esc는 쓴 글을 확정하고 칸을 떠난다', async ({ page, controls }) => {
	const original = await controls.open();
	const notes = '첫 줄\n다음 줄';
	const openNotes = (tab: Page) => tab.locator('[data-inspector]').getByText('노트', { exact: true }).click();
	// 손잡이를 이웃 너머까지 끌어도 추월하지 않으며 취소하면 노트의 번호도 돌아온다.
	const beat = page.locator('[data-beat="1"]');
	await beat.scrollIntoViewIfNeeded();
	const box = await beat.boundingBox();
	const axis = await page.locator('[data-axis]').boundingBox();
	if (!box || !axis) throw new Error('멈춤 지점 손잡이가 없습니다.');
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(axis.x + axis.width, box.y + box.height / 2, { steps: 12 });
	await expect(beat).toHaveAttribute('data-at', '0.399');
	await page.keyboard.press('Escape');
	await page.mouse.up();
	await expect(beat).toHaveAttribute('data-at', '0.2');
	await controls.unchanged();
	await openNotes(page);
	for (const kind of ['setNotes', 'setBeats'] as const) {
		const name = kind === 'setNotes' ? '슬라이드 노트' : '2번째 장면 노트';
		const input = page.getByRole('textbox', { name, exact: true });
		await controls.roundTrip(kind, async () => {
			await input.fill(notes);
			await input.press(kind === 'setNotes' ? 'Escape' : 'Control+Enter');
			if (kind === 'setNotes') await expect(input).not.toBeFocused();
			await expect(input).toHaveValue(notes);
		}, async (tab, deck, changed) => {
			const expected = structuredClone(original);
			const row = expected.segments[0];
			const target = kind === 'setNotes' ? row : row.beats[0];
			if (changed) target.notes = notes;
			expect(deck).toEqual(expected);
			await openNotes(tab);
			await expect(tab.getByRole('textbox', { name, exact: true })).toHaveValue(target.notes ?? '');
		});
	}
});

/**
 * 전환 중간 시각을 플레이어가 실제 그린 뒤 합성된 화면을 읽는다. 지나온 시각에 따라 글자의 가장자리가 한 단계 달리 합성되므로
 * 다시 그리게 한다. 낡은 그림을 보이는 결함까지 걷지 않도록 다시 그리기 전후의 밝기 차이에는 상한을 둔다.
 */
async function transitionImage(page: Page, opacity: string) {
	const player = page.locator('[data-editor-stage] iframe');
	await expect(player.contentFrame().locator('.ph-stage:not([inert])')).toHaveCSS('opacity', opacity);
	const before = await player.screenshot();
	await player.contentFrame().locator('body').evaluate(repaintInPage);
	const image = await player.screenshot();
	expect(pixelChange(before, image).channel).toBeLessThanOrEqual(4);
	return PNG.sync.read(image).data;
}

test('전환 훑기를 되감은 그림은 같고 종류를 누르면 시간과 이징을 지킨 채 한 번 저장한다', async ({ page, controls }) => {
	const original = await controls.open((deck) => {
		deck.segments[1].enter = { kind: 'morph', dur: 800, ease: 'linear' };
	});
	await page.locator('[data-entry="local-rule"]').click();
	await expect(page.locator('[data-scrub]')).toContainText('모핑으로 이어지는 요소 · heading');
	const gap = await page.locator('[data-scrub]').evaluate((root) => {
		const curve = root.querySelector('svg[data-ease]')!.getBoundingClientRect();
		const buttons = Array.from(root.querySelectorAll('[data-kinds] button'));
		return curve.top - Math.max(...buttons.map((node) => node.getBoundingClientRect().bottom));
	});
	expect(gap).toBeGreaterThanOrEqual(2);
	const start = await transitionImage(page, '0.5');
	const slider = page.getByRole('slider', { name: '전환 진행도' });
	await slider.press('End');
	await expect(page.locator('[data-scrub]')).toHaveAttribute('data-value', '1');
	expect((await transitionImage(page, '1')).equals(start)).toBe(false);
	const axis = page.locator('[data-axis]');
	const rect = await axis.boundingBox();
	if (!rect) throw new Error('전환 시간축이 없습니다.');
	await page.mouse.move(rect.x + rect.width - 1, rect.y + 12);
	await page.mouse.down();
	await page.mouse.move(rect.x + rect.width / 2, rect.y + 12, { steps: 16 });
	await page.mouse.up();
	const value = Number(await slider.getAttribute('aria-valuenow'));
	expect(Math.abs(value - 500)).toBeLessThanOrEqual(2);
	for (let i = 0; i < Math.abs(value - 500); i++) await slider.press(value < 500 ? 'ArrowRight' : 'ArrowLeft');
	expect((await transitionImage(page, '0.5')).equals(start)).toBe(true);
	await controls.unchanged();
	const kind = (tab: Page, name: string) => tab.getByRole('group', { name: '전환 종류' }).getByRole('radio', { name, exact: true });
	await controls.roundTrip('setEnter', () => kind(page, '교차').click(), async (tab, deck, changed) => {
		// 종류만 바뀌고 시간과 이징은 그대로다
		expect(deck.segments[1].enter).toEqual(changed ? { kind: 'crossfade', dur: 800, ease: 'linear' } : original.segments[1].enter);
		await tab.locator('[data-entry="local-rule"]').click();
		await expect(kind(tab, changed ? '교차' : '모핑')).toBeChecked();
		if (!changed) await expect(tab.locator('[data-scrub]')).toContainText('모핑으로 이어지는 요소 · heading');
	});
});

test('종류를 바꿨다 돌아오면 그 종류의 값이 살아나고, 되돌린 시간은 다음에 고른 종류에 남지 않는다', async ({ page, controls }) => {
	const push = { kind: 'push', dur: 700, params: { from: 'left' } };
	await controls.open((deck) => {
		deck.segments[1].enter = push;
		delete deck.segments[2].enter;
	});
	const kinds = page.getByRole('group', { name: '전환 종류' });
	const kind = (name: string) => kinds.getByRole('radio', { name, exact: true });
	const undo = button(page, '되돌리기');
	await page.locator('[data-entry="local-rule"]').click();
	await controls.save('setEnter', async () => {
		await kind('페이드').click();
		await expect(kind('페이드')).toBeChecked();
	}, async (_, deck) => { expect(deck.segments[1].enter).toEqual({ kind: 'fade', dur: 700 }); });
	await controls.save('setEnter', () => kind('밀기').click(), async (_, deck) => { expect(deck.segments[1].enter).toEqual(push); });

	// 바로 바꾸기였던 구간에서 시간까지 고친 뒤 모두 되돌린다
	await page.locator('[data-segment-id]').nth(2).click();
	await page.locator('[data-look]').click();
	await kind('페이드').click();
	const time = page.getByLabel('전환 시간(초)');
	await time.fill('3');
	await time.press('Enter');
	await expect(time).toHaveValue('3');
	await kind('바로 바꾸기').click();
	await expect(kind('바로 바꾸기')).toBeChecked();
	for (const name of ['페이드', '페이드', '바로 바꾸기']) {
		await undo.click();
		await expect(kind(name)).toBeChecked();
	}
	await kind('확대').click();
	await expect(kind('확대')).toBeChecked();
	await expect(time).toHaveValue('');
});

test('시간축에서 시간을 비우면 기본값을 쓰고 Esc는 입력을 취소한다', async ({ page, controls }) => {
	await controls.open((deck) => {
		deck.segments[0].beats[0] = { at: 0.2, dur: 900, auto: 1200 };
		deck.segments[1].enter = { kind: 'crossfade', dur: 800, ease: 'linear' };
	});
	const time = page.getByLabel('이동 시간(초)');
	const wait = page.getByLabel('자동 넘김 대기 시간(초)');
	await expect(time).toHaveValue('0.9');
	await time.fill('2');
	await time.press('Escape');
	await expect(time).toHaveValue('0.9');
	await controls.unchanged();
	await controls.save('setBeats', async () => {
		await time.clear();
		await time.press('Tab');
	}, async (_, deck) => {
		expect(deck.segments[0].beats[0]).toEqual({ at: 0.2, auto: 1200 });
	});
	await expect(page.locator('[data-scrub]')).toHaveAttribute('data-value', '0');
	await controls.save('setBeats', async () => {
		await wait.clear();
		await wait.press('Enter');
	}, async (_, deck) => {
		expect(deck.segments[0].beats[0]).toEqual({ at: 0.2 });
	});
	await expect(wait).toHaveCount(0);
	await page.locator('[data-entry="local-rule"]').click();
	await controls.save('setEnter', async () => {
		const transition = page.getByLabel('전환 시간(초)');
		await transition.clear();
		await transition.press('Enter');
	}, async (tab, deck) => {
		expect(deck.segments[1].enter).toEqual({ kind: 'crossfade', ease: 'linear' });
		await tab.locator('[data-entry="local-rule"]').click();
		await expect(tab.getByLabel('전환 시간(초)')).toHaveValue('');
	});
});

test('시간축에서 직접 속도와 자동 넘김을 바꾸고 초 단위 대기 시간을 저장한다', async ({ page, controls }) => {
	await controls.open((deck) => {
		deck.segments[0].beats[0] = { at: 0.2, dur: 900 };
	});
	await page.locator('[data-beat="1"]').click();
	const timing = page.locator('[data-timing]');
	await controls.save('setBeats', async () => {
		await timing.getByLabel('속도 변화').click();
		await page.getByRole('option', { name: '감속', exact: true }).click();
	}, async (_, deck) => {
		expect(deck.segments[0].beats[0]).toEqual({ at: 0.2, dur: 900, ease: 'ease-out' });
	});
	await controls.save('setBeats', async () => {
		await timing.getByLabel('넘김 방식').click();
		await page.getByRole('option', { name: '자동', exact: true }).click();
	}, async (_, deck) => { expect(deck.segments[0].beats[0].auto).toBe(0); });
	await controls.save('setBeats', async () => {
		const wait = timing.getByLabel('자동 넘김 대기 시간(초)');
		await wait.fill('0.02');
		await wait.press('Enter');
	}, async (_, deck) => {
		expect(deck.segments[0].beats[0]).toEqual({ at: 0.2, dur: 900, ease: 'ease-out', auto: 20 });
	});
	await expect(timing.getByLabel('자동 넘김 대기 시간(초)')).toHaveValue('0.02');
});

test('화면을 CSS로 확대해도 시간축을 훑고 손잡이를 끌 수 있다', async ({ page, controls }) => {
	await controls.open();
	await page.evaluate(() => { document.documentElement.style.zoom = '1.25'; });
	const axis = page.locator('[data-axis]');
	await axis.scrollIntoViewIfNeeded();
	const rect = await axis.evaluate((node) => {
		const { left, top, width, height } = node.getBoundingClientRect();
		return { left, width, y: top + height / 2, plain: node.clientWidth };
	});
	expect(rect.width).toBeGreaterThan(rect.plain * 1.2);
	await page.mouse.move(rect.left + 2, rect.y);
	await page.mouse.down();
	await page.mouse.move(rect.left + rect.width / 2, rect.y, { steps: 8 });
	await page.mouse.up();
	const value = Number(await page.locator('[data-scrub]').getAttribute('data-value'));
	expect(Math.abs(value - 0.3)).toBeLessThanOrEqual(0.005);
	await controls.unchanged();
});

test('변형은 같은 묶음에 함께 적용되고 떼기는 선택한 구간만 바꾼다', async ({ page, controls }) => {
	const variant = 'pan-board--card';
	const original = await controls.open(async () => {
		const dir = join(controls.repo.root, 'scenes', variant);
		await mkdir(dir, { recursive: true });
		await copyFile(join(HUB, 'examples/content/scenes/sample-card/Scene.svelte'), join(dir, 'Scene.svelte'));
		await writeFile(join(dir, 'scene.ts'), `
			import { defineScene, list, media, text } from '@presentation-hub/scene-kit';
			export default defineScene({
				id: 'pan-board--card', variantOf: 'pan-board', version: 1, kind: 'continuous',
				name: '제목 카드', continuable: true, beats: [0.2, 0.4, 0.6, 0.8, 1],
				props: { title: text({ label: '제목' }), steps: list(text({ label: '단계' })),
					clip: media({ label: '영상' }), caption: text({ label: '설명' }) }
			});
		`);
	});
	await controls.roundTrip('swapScene', async () => {
		await button(page, '슬라이드 설정').click();
		await page.getByLabel('슬라이드 모양').click();
		await page.getByRole('option', { name: /제목 카드.*변형/ }).click();
		await button(page, '모양 바꾸기').click();
	}, async (tab, deck, changed) => {
		const expected = structuredClone(original);
		if (changed) expected.segments[0].scene = expected.segments[3].scene = variant;
		expect(deck).toEqual(expected);
		await select(tab, 'board-life');
		await expect(stage(tab).locator(changed ? '.card' : '.board-scene')).toBeVisible();
	});
	await controls.roundTrip('unlinkPart', async () => {
		await button(page, '슬라이드 설정').click();
		await button(page, '연결 끊기').click();
	}, async (tab, deck, changed) => {
		const expected = structuredClone(original);
		if (changed) delete expected.segments[0].part;
		expect(deck).toEqual(expected);
		await button(tab, '슬라이드 설정').click();
		await expect(button(tab, '연결 끊기')).toHaveCount(changed ? 0 : 1);
	});
	const talk = await controls.present(3);
	const before = PNG.sync.read(await talk.screenshot()).data;
	await talk.evaluate(async () => { await window.__deck.seek(6); await window.__deck.ready(); });
	expect(before.equals(PNG.sync.read(await talk.screenshot()).data)).toBe(true);
	await talk.close();
});

const GOAL = '목표 자리에 세로선을 긋습니다.';
const DONE = '지금까지 끝낸 비율입니다.';

/** 켜기/끄기, 설명, 단위를 쓰는 진행률 카드를 내용에 짓고, 덱을 그 구간 하나로 바꾼다. */
async function progressCard(root: string, deck: DeckJson, showGoal = false) {
	const dir = join(root, 'scenes/progress-card');
	await mkdir(dir, { recursive: true });
	await writeFile(join(dir, 'scene.ts'), `
		import { boolean, defineScene, number, text } from '@presentation-hub/scene-kit';
		export default defineScene({
			id: 'progress-card', version: 1, name: '진행률 카드', kind: 'slide',
			props: {
				name: text({ label: '이름' }),
				value: number({ label: '값', unit: '%', min: 0, max: 100, description: '${DONE}' }),
				showGoal: boolean({ label: '목표선 보이기', description: '${GOAL}' }),
				goal: number({ label: '목표', unit: '%', min: 0, max: 100 })
			}
		});
	`);
	await writeFile(join(dir, 'Scene.svelte'), `
		<script lang="ts">
			import type { SceneInput } from '@presentation-hub/scene-kit';
			let { props, canvas }: SceneInput = $props();
		</script>
		<section style:width="{canvas.width}px" style:height="{canvas.height}px">
			<h2>{props.name}</h2>
			<p>{props.value}%</p>
			<div class="bar">
				<span style:width="{props.value}%"></span>
				{#if props.showGoal === true}<i class="goal" style:left="{props.goal}%"></i>{/if}
			</div>
		</section>
		<style>
			section { box-sizing: border-box; display: grid; align-content: center; gap: 24px; padding: 96px; background: var(--color-slide-bg); color: var(--color-text-primary); }
			h2, p { margin: 0; font-size: 56px; }
			.bar { position: relative; height: 32px; background: var(--color-surface); }
			span { display: block; height: 100%; background: var(--color-accent); }
			i { position: absolute; top: -16px; bottom: -16px; width: 4px; background: var(--color-text-primary); }
		</style>
	`);
	deck.segments = [{
		id: 'progress', scene: 'progress-card', sceneVersion: 1, seed: 1,
		props: { name: '설계 검토', value: 60, showGoal, goal: 80 }, beats: []
	}];
}

test('켜기/끄기 칸은 마우스와 Space로 저장해 다시 열어도 남고, 설명과 단위를 읽어 준다', async ({ page, controls }) => {
	await controls.open((deck) => progressCard(controls.repo.root, deck));
	const goal = page.getByRole('checkbox', { name: '목표선 보이기', exact: true });
	const value = page.getByRole('textbox', { name: '값', exact: true });
	await expect(goal).not.toBeChecked();
	await expect(goal).toHaveAccessibleDescription(GOAL);
	await expect(value).toHaveAccessibleDescription(DONE + ' %');
	await expect(page.getByRole('textbox', { name: '목표', exact: true })).toHaveAccessibleDescription('%');
	const saved = (expected: boolean) => async (tab: Page, deck: DeckJson) => {
		expect(deck.segments[0].props.showGoal).toBe(expected);
		await expect(tab.getByRole('checkbox', { name: '목표선 보이기' })).toBeChecked({ checked: expected });
		await expect(stage(tab).locator('.goal')).toHaveCount(expected ? 1 : 0);
	};
	// 마우스로 켠 것은 되돌리기 한 번으로 돌아온다
	await controls.roundTrip('setProps', () => page.getByText('목표선 보이기', { exact: true }).click(),
		(tab, deck, changed) => saved(changed)(tab, deck));
	await expect(goal).not.toBeChecked();
	await controls.save('setProps', () => goal.press('Space'), saved(true));
	await controls.save('setProps', () => goal.click(), saved(false));
	// 단위는 칸에 보일 뿐이고 수를 읽는 데는 쓰지 않는다
	await value.fill('75%');
	await expect(page.getByText('유한한 수를 입력하세요.')).toBeVisible();
	await expect(value).toHaveAccessibleDescription(DONE + ' % 유한한 수를 입력하세요.');
	await value.press('Escape');
	await expect(value).toHaveValue('60');
	await controls.save('setProps', async () => {
		await value.fill('75');
		await value.press('Enter');
	}, async (tab, deck) => {
		expect(deck.segments[0].props.value).toBe(75);
		await expect(tab.getByRole('textbox', { name: '값', exact: true })).toHaveValue('75');
	});
});

test('체크박스에 초점을 둔 채로도 되돌리고 다시 할 수 있다', async ({ page, controls }) => {
	await controls.open((deck) => progressCard(controls.repo.root, deck));
	for (const name of ['목표선 보이기', '이 슬라이드에는 표시하지 않기']) {
		const box = page.getByRole('checkbox', { name, exact: true });
		await box.press('Space');
		await expect(box).toBeChecked();
		await box.press('ControlOrMeta+z');
		await expect(box, name + ' 되돌리기').not.toBeChecked();
		await box.press('ControlOrMeta+Shift+z');
		await expect(box, name + ' 다시 하기').toBeChecked();
	}
});

test('빈 매체 목록에 항목을 더할 때 무엇을 고를지 설명이 보인다', async ({ page, controls }) => {
	const help = '표지에 놓을 그림입니다.';
	await controls.open(async (deck) => {
		const dir = join(controls.repo.root, 'scenes/picture-list');
		await mkdir(dir, { recursive: true });
		await writeFile(join(dir, 'scene.ts'), `
			import { defineScene, list, media } from '@presentation-hub/scene-kit';
			export default defineScene({
				id: 'picture-list', version: 1, name: '그림 목록', kind: 'slide',
				props: { pictures: list(media({ label: '그림', description: '${help}' })) }
			});
		`);
		await writeFile(join(dir, 'Scene.svelte'), '<section>그림 목록</section>');
		deck.segments = [{ id: 'pictures', scene: 'picture-list', sceneVersion: 1, seed: 1, props: { pictures: [] }, beats: [] }];
	});
	await expect(page.getByText(help)).toHaveCount(0);
	await button(page, '추가').click();
	await expect(page.getByText(help)).toBeVisible();
	await controls.unchanged();
});

test('읽기 전용에서는 켜기/끄기와 수를 바꿀 수 없고 설명과 단위는 그대로 읽힌다', async ({ page, controls }) => {
	await controls.open((deck) => progressCard(controls.repo.root, deck, true));
	await page.route('**/api/decks/demo', async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, headers: { ...response.headers(), 'x-deck-writable': '0' } });
	});
	await page.reload();
	await expect(page.locator('[data-inspector]').getByText('읽기 전용', { exact: true })).toBeVisible();
	const goal = page.getByRole('checkbox', { name: '목표선 보이기' });
	await expect(goal).toBeChecked();
	await expect(goal).toBeDisabled();
	await expect(goal).toHaveAccessibleDescription(GOAL);
	const value = page.getByRole('textbox', { name: '값', exact: true });
	await expect(value).toHaveAttribute('readonly', '');
	await expect(value).toHaveAccessibleDescription(DONE + ' %');
	await controls.unchanged();
	// 화면은 덱을 몇 번 이어 읽는다. 남은 읽기가 닫히는 허브에 걸리지 않게 가로채기를 걷는다
	await page.unrouteAll({ behavior: 'ignoreErrors' });
});

/** 시스템의 밝기를 바꾸고 허브가 따라온 것을 본다. */
async function scheme(page: Page, name: 'light' | 'dark') {
	await page.emulateMedia({ colorScheme: name });
	await expect(page.locator('html')).toHaveClass(name === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
}

test('켜기/끄기, 설명, 단위가 있는 속성 패널은 두 밝기에서 axe serious·critical 이 0 이다', async ({ page, controls }) => {
	await controls.open((deck) => progressCard(controls.repo.root, deck, true));
	await expect(page.getByRole('checkbox', { name: '목표선 보이기' })).toBeChecked();
	for (const name of ['light', 'dark'] as const) {
		await scheme(page, name);
		const serious = (await axe(page, '[data-inspector]'))
			.filter((v) => v.impact === 'serious' || v.impact === 'critical')
			.map((v) => v.id + ' ' + v.nodes.map((node) => node.target.join(' ')).join(', '));
		expect(serious, name).toEqual([]);
	}
});

test('켜기/끄기, 설명, 단위가 있는 속성 패널의 모양이 기준 이미지와 같다', async ({ page, controls }, info) => {
	if (BASELINE_PLATFORM[info.project.name] !== process.platform) return;
	await controls.open((deck) => progressCard(controls.repo.root, deck, true));
	await expect(page.getByRole('checkbox', { name: '목표선 보이기' })).toBeChecked();
	await page.evaluate(() => document.fonts.ready);
	for (const name of ['light', 'dark'] as const) {
		await scheme(page, name);
		await expect(page.locator('[data-inspector]')).toHaveScreenshot(`inspector-fields-${name}.png`, {
			animations: 'disabled', caret: 'hide', maxDiffPixelRatio: 0.001
		});
	}
});
