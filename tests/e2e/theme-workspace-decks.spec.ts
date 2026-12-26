/** 덱 내용만 바뀐 작업 공간에서 이미 연 견주기와 참고의 쓰인 곳을 함께 확인한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect } from '@playwright/test';
import { HUB } from '../helpers/build.ts';
import { run } from '../helpers/hub-commands.ts';
import { button, SET, SITE, test } from '../helpers/library-e2e.ts';
import { deck, NIGHT, PAPER, readyStage, stop, WAIT } from '../helpers/theme-e2e.ts';

test('파일 편집자가 덱만 저장하면 열린 작업 공간의 확대 장표와 쓰인 곳을 다시 읽는다', async ({ page, context, library }) => {
	test.setTimeout(120_000);
	const { root } = library.repo;
	const hub = await library.start();
	const cli = async (cwd: string, ...args: string[]) => {
		const result = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, ...args], cwd);
		expect(result.code, result.output + hub.output()).toBe(0);
	};
	await cli(dirname(root), 'try', 'paper');
	const draft = root + '.workspaces/paper';
	const base = hub.url + '/w/paper';
	await page.goto(base + '/library?set=' + SET + '&item=' + SITE + '&member=2');
	const usage = page.getByRole('region', { name: '이 항목이 쓰인 곳' });
	await expect(usage).toContainText('테마 2개 · 덱 0개', { timeout: WAIT });
	const compare = await context.newPage();
	await compare.goto(base + '/themes?theme=' + PAPER + '&deck=pages&stop=0&large=1');
	const options = stop(compare).locator('option');
	await expect(options).toHaveCount(11, { timeout: WAIT });
	const before = await readyStage(compare, PAPER, 0);
	await expect(before.locator('h1')).toHaveText('세포 자동자를 알린 세 편의 글');

	const file = join(draft, 'decks/pages/deck.json');
	const value = JSON.parse(await readFile(file, 'utf8'));
	value.segments = value.segments.slice(0, 1);
	value.segments[0].props.title = '새 표지';
	await writeFile(file, JSON.stringify({ ...value, title: '한 장짜리 덱', theme: NIGHT }));
	await cli(draft, 'save');
	await expect(options).toHaveCount(1, { timeout: WAIT });
	const after = await readyStage(compare, PAPER, 0);
	await expect(after.locator('h1')).toHaveText('새 표지');
	await button(compare, '닫기').click();
	await expect(deck(compare).locator('option:checked')).toHaveText('한 장짜리 덱');
	await expect(usage.locator('summary')).toContainText('덱 1개', { timeout: WAIT });
	await usage.locator('summary').click();
	await expect(usage.getByRole('listitem').filter({ hasText: '밤의 시야' })).toContainText('덱 · 한 장짜리 덱');
});
