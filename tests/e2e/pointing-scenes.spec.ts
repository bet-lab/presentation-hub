/** 기본 장면에서 같은 값의 물체를 직접 누르고 글과 그림의 원본 자리를 확인한다. */
import { expect, type Locator, type Page } from '@playwright/test';
import type { DeckWindow } from '../../src/slices/stage/index.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { test } from '../helpers/request-pins.ts';

declare global {
	interface Window {
		__deck: DeckWindow;
	}
}

const ID = 'pointing-scenes';
const IMAGE = 'media:fffa7f97b54be645c45ec17f6dc9815413e777d6950e68372ca0dfcf6de50946';
const VIDEO = 'media:bac39c3ff3e1ab9c6f2502e18d691c2cc9ab8eecb92289d23458a8eae15ef449';
const TEXT = '같은 문장';
const image = { kind: 'image', src: IMAGE, caption: TEXT };
const box = { kind: 'text', x: 95, y: 170, width: 400, height: 50, rotation: 0, group: 0, appear: 0, text: TEXT,
	font: '--font-sans', color: '--color-text-primary' };

const scenes = [
	{ scene: 'table', props: {
		title: '판매량', columns: ['품목', '상반기', '하반기'],
		rows: [['도서', '4', '4'], ['음반', '4']], focusRow: 0, focusColumn: 0, caption: ''
	} },
	{ scene: 'image-grid', props: { title: '두 장의 그림', pictures: [image, image] } },
	{ scene: 'timeline', props: { title: '지난 일', now: '지금', items: [
		{ kind: 'done', date: '2024', name: '첫 행사', text: TEXT },
		{ kind: 'done', date: '2025', name: '둘째 행사', text: TEXT }
	] } },
	{ scene: 'comparison', props: {
		title: '두 가지 안', leftName: '처음 안', rightName: '다른 안',
		leftText: TEXT, rightText: TEXT, leftConclusion: TEXT, rightConclusion: TEXT,
		leftColor: '--color-text-secondary', rightColor: '--color-accent',
		leftPicture: { kind: 'image', src: IMAGE, alt: TEXT }, rightPicture: { kind: 'none' }
	} },
	{ scene: 'two-column', props: { title: '두 가지 요점', points: [TEXT, TEXT], image: IMAGE, caption: TEXT } },
	{ scene: 'pan-board', props: { title: '두 단계', steps: [TEXT, TEXT], clip: VIDEO, caption: '' } },
	{ scene: 'section', props: { index: '01', title: TEXT, subtitle: TEXT } },
	{ scene: 'free-layout', props: { boxes: [box, { ...box, x: 655 }, { ...box, appear: 1 }] }, beats: [{ at: 1 }] }
];

test.use({ viewport: { width: 1440, height: 900 }, own: { fill: (root: string) => putDeck(root, ID, deckJson({
	id: ID, title: '같은 값의 물체', segments: scenes.map(({ scene, props, beats = [] }) => ({ id: scene, scene, sceneVersion: scene === 'free-layout' ? 3 : 1, seed: 1, props, beats }))
})) } });
test.describe.configure({ timeout: 180_000 });

const active = (page: Page) => page.locator('.ph-stage:not([inert])');
const requestField = (page: Page) => page.getByRole('textbox', { name: '요청 내용' });

async function open(page: Page, url: string, at: number) {
	await page.goto('about:blank');
	await page.goto(`${url}/decks/${ID}/present#s=0123456789abcdef0123456789abcdef&at=${at}`);
	await page.waitForFunction(() => typeof window.__deck === 'object');
	await page.evaluate(() => window.__deck.ready());
}

/** 이름 없는 글도 상자 빈 곳 대신 실제 글자가 놓인 자리를 누른다. */
const point = (locator: Locator) => locator.evaluate((element) => {
	const text = [...element.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
	const range = document.createRange();
	if (text) range.selectNodeContents(text);
	const rect = range.getClientRects()[0] ?? element.getBoundingClientRect();
	return [rect.x + rect.width / 2, rect.y + rect.height / 2] as const;
});

async function save(page: Page, file: (path: string) => Promise<string>) {
	const saved = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/requests');
	await page.keyboard.press('ControlOrMeta+Enter');
	const response = await saved;
	expect(response.status(), await response.text()).toBe(201);
	const request = await response.json();
	const path = `decks/${ID}/requests/${request.id}.json`;
	return JSON.parse(await file(path));
}

test('같은 값의 표 셀 둘을 가리켜 남긴 요청에 각 셀의 원본 주소와 행·열 이름이 담긴다', async ({ page, pins }) => {
	await open(page, pins.url, 0);
	const cells = active(page).locator('tbody td');
	const expected = [
		{ name: '표 셀', id: '1-2', from: '/rows/0/1', data: { 행: '도서', 열: '상반기', text: '4' } },
		{ name: '표 셀', id: '2-2', from: '/rows/1/1', data: { 행: '음반', 열: '상반기', text: '4' } }
	];
	const padded = cells.nth(5);
	await expect(padded).toHaveText('');
	expect(await padded.getAttribute('data-object-from')).toBeNull();
	expect(await padded.getAttribute('data-object')).toBeNull();

	await page.keyboard.press('r');
	await expect(requestField(page)).toBeFocused();
	await page.mouse.click(...await point(cells.nth(1)));
	await expect(requestField(page)).toHaveValue('①');
	await page.keyboard.insertText('의 값과 ');
	await page.mouse.click(...await point(cells.nth(4)));
	await expect(requestField(page)).toHaveValue('①의 값과 ②');
	await page.keyboard.insertText('의 값을 따로 확인해 줘.');

	const onDisk = await save(page, pins.file);
	const file = 'hub/src/scenes/table/Scene.svelte';
	expect(onDisk.target).toMatchObject({
		segment: 'table',
		marks: expected.map((object, n) => ({
			n: n + 1, object: { ...object, code: { file, line: expect.any(Number), nth: n * 3 + 2, of: 6 } }
		}))
	});
	expect(onDisk.target.marks[0].object.code.line).toBe(onDisk.target.marks[1].object.code.line);
});

test('같은 문장의 간지 제목과 부제를 차례로 가리키면 요청에 서로 다른 원본 필드가 남는다', async ({ page, pins }) => {
	await open(page, pins.url, scenes.findIndex(({ scene }) => scene === 'section'));
	const title = active(page).locator('h2');
	const subtitle = active(page).locator('.subtitle');
	await expect(title).toHaveText(TEXT);
	await expect(subtitle).toHaveText(TEXT);

	await page.keyboard.press('r');
	await expect(requestField(page)).toBeFocused();
	for (const [line, numbers] of [[title, '①'], [subtitle, '① ②']] as const) {
		const position = await point(line);
		const reachesStage = () => page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.ph-pointing')), position);
		if (!await reachesStage()) await page.getByRole('button', { name: '요청 칸을 반대편으로 옮기기' }).click();
		await expect.poll(reachesStage, { message: `요청 번호 ${numbers}의 글자가 무대에서 눌려야 한다` }).toBe(true);
		await page.mouse.click(...position);
		await expect(requestField(page)).toHaveValue(numbers);
	}
	await requestField(page).press('End');
	await page.keyboard.insertText(' 두 줄의 색을 따로 바꿔 줘.');

	const onDisk = await save(page, pins.file);
	expect(onDisk.target).toMatchObject({
		segment: 'section',
		marks: [
			{ n: 1, object: { name: '글', from: '/title', data: { text: TEXT } } },
			{ n: 2, object: { name: '글', from: '/subtitle', data: { text: TEXT } } }
		]
	});
});

test('그림과 설명, 타임라인의 점과 글, 비교 양쪽, 목록 항목을 각자의 원본 주소로 고른다', async ({ page, pins }) => {
	// 오른쪽 요청 창이 그림 설명과 두 번째 항목을 가리지 않게 무대 양옆에 여백을 둔다.
	await page.setViewportSize({ width: 2400, height: 900 });
	const stage = active(page);
	type Target = { name: string; from: string; id?: string; data?: Record<string, string> };

	async function check(segment: string, targets: [Locator, Target][]) {
		await open(page, pins.url, scenes.findIndex(({ scene }) => scene === segment));
		await page.keyboard.press('r');
		await expect(requestField(page)).toBeFocused();
		const numbers: string[] = [];
		for (const [index, [locator, object]] of targets.entries()) {
			await page.mouse.click(...await point(locator));
			numbers.push('①②③④'[index]);
			await expect(requestField(page)).toHaveValue(numbers.join(' '));
			await expect(page.locator(`.ph-request-mark[data-n="${index + 1}"] .ph-request-mark-label`), object.from)
				.toContainText([object.name, object.id].filter(Boolean).join(' '));
		}
		const message = ' 표시한 곳을 따로 확인해 줘.';
		await page.keyboard.insertText(message);
		const onDisk = await save(page, pins.file);
		expect(onDisk).toMatchObject({
			text: numbers.join(' ') + message,
			target: { segment, marks: targets.map(([, object], index) => ({ n: index + 1, object })) }
		});
	}

	await test.step('그림 둘이 같은 파일과 설명을 써도 그림 자리와 설명 자리가 각각 다르다', async () => {
		const pictures = stage.locator('img');
		const captions = stage.locator('figcaption span:not(.mark)');
		await check('image-grid', [
			[pictures.nth(0), { name: '그림', from: '/pictures/0/src', data: { 표시: '(a)', 설명: TEXT } }],
			[captions.nth(0), { name: '그림 설명', id: '1', from: '/pictures/0/caption', data: { 표시: '(a)', text: TEXT } }],
			[pictures.nth(1), { name: '그림', from: '/pictures/1/src', data: { 표시: '(b)', 설명: TEXT } }],
			[captions.nth(1), { name: '그림 설명', id: '2', from: '/pictures/1/caption', data: { 표시: '(b)', text: TEXT } }]
		]);
		await expect(stage.locator('.mark[data-object-from], .frame[data-object-from]')).toHaveCount(0);
	});

	await test.step('타임라인의 점과 두 설명을 따로 고른다', async () => {
		const entries = stage.locator('.entry .text');
		await check('timeline', [
			[stage.locator('.dot').first(), { name: '타임라인 항목', id: '1', from: '/items/0', data: { 날짜: '2024', 이름: '첫 행사' } }],
			[entries.nth(0), { name: '항목 설명', id: '1', from: '/items/0/text', data: { 이름: '첫 행사', text: TEXT } }],
			[entries.nth(1), { name: '항목 설명', id: '2', from: '/items/1/text', data: { 이름: '둘째 행사', text: TEXT } }]
		]);
	});

	await test.step('비교의 그림과 양쪽 설명을 구별한다', async () => {
		const sides = stage.locator('.side .text');
		await check('comparison', [
			[stage.locator('img'), { name: '그림', from: '/leftPicture/src', data: { 쪽: '왼쪽', 이름: '처음 안', 설명: TEXT } }],
			[sides.nth(0), { name: '비교 설명', id: '왼쪽', from: '/leftText', data: { 쪽: '왼쪽', text: TEXT } }],
			[sides.nth(1), { name: '비교 설명', id: '오른쪽', from: '/rightText', data: { 쪽: '오른쪽', text: TEXT } }]
		]);
	});

	await test.step('두 단의 요점과 그림 설명을 구별한다', async () => {
		await check('two-column', [
			[stage.locator('.points li').nth(1), { name: '요점', id: '2', from: '/points/1' }],
			[stage.locator('figcaption'), { name: '글', from: '/caption', data: { text: TEXT } }]
		]);
	});

	await test.step('패닝 보드의 같은 글을 단계별로 고른다', async () => {
		const steps = stage.locator('.step .text');
		await check('pan-board', [
			[steps.nth(0), { name: '단계', id: '1', from: '/steps/0' }],
			[steps.nth(1), { name: '단계', id: '2', from: '/steps/1' }]
		]);
		await expect(stage.locator('.step[data-object-from], .number[data-object-from], .rail [data-object-from]')).toHaveCount(0);
	});

	await test.step('자유 배치의 같은 글 중 아직 등장하지 않은 상자를 빼고 고른다', async () => {
		await check('free-layout', [
			[stage.locator('[data-box="0"]'), { name: '글', from: '/boxes/0', data: { 상자: '1', text: TEXT } }],
			[stage.locator('[data-box="1"]'), { name: '글', from: '/boxes/1', data: { 상자: '2', text: TEXT } }]
		]);
		await expect(stage.locator('[data-box="2"]')).toBeHidden();
	});
});
