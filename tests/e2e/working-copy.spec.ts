/** 작성자가 Git 조작 없이 실제 CLI로 실험하고, 두 브라우저에서 같은 내용의 발표를 확인한다. */
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, expect, type Page } from '@playwright/test';
import { CAPTURE_CHROME } from '../../src/platform/capture-browser.server.ts';
import { pixelChange, sampleRgb } from '../helpers/png.ts';
import { ATTACHMENT, DECK, DECK_FILE, NOTES, ORIGINAL_TITLE, SCENE_FILE, deck, test } from '../helpers/working-copy-e2e.ts';

const liveDeck = '/decks/' + DECK + '/present';
const previewDeck = 'decks/' + DECK + '/present';
const row = '[data-deck-id="' + DECK + '"]';
const canvas = { width: 1280, height: 720 };
const titleArea = { x: 60, y: 60, w: 1100, h: 150 };
const background = { x: 40, y: 580, w: 1200, h: 60 };
const blue = [22, 76, 114];

/** 발표 문서를 실제 브라우저로 열고 장면이 기대한 글을 그릴 때까지 기다린다. */
async function present(page: Page, url: string, title: string): Promise<void> {
	const response = await page.goto(url);
	expect(response?.status()).toBe(200);
	await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
	await page.evaluate(() => window.__deck.ready());
}

/** 발표 주소가 지금 여는 장면의 세대. 덱의 글은 저장하는 대로 보이지만 고친 장면은 새 세대를 빌드한 뒤에 보인다. */
async function generation(url: string): Promise<string> {
	const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
	return /\/g\/([a-f0-9]+)\//.exec(await response.text())?.[1] ?? '';
}

/** 덱의 지금 모습과, 반영이 버전으로 남긴 앞 모습의 제목. */
function looks(text: string): { shown: unknown; former: string[] } {
	const former: string[] = [];
	const shown: unknown = JSON.parse(text, (key, value) => {
		if (key !== 'takes') return value;
		for (const { use, props } of value) if (!use) former.push(props.title);
		return undefined;
	});
	return { shown, former };
}

/** 작성자가 작업 사본의 덱을 편집하고 비교할 원문을 돌려준다. */
async function editDeck(root: string, title: string): Promise<string> {
	const text = deck(title);
	await writeFile(join(root, DECK_FILE), text);
	return text;
}

test('try로 받은 덱과 장면을 자동 저장하고 save·check·shot·land가 같은 작업 사본을 사용한다', async ({ page, site, browserName }, info) => {
	// 기다림과 명령마다 시한이 따로 있다. 합계는 빌드와 검사가 든 명령 여섯 개가 느린 러너에서 걸리는 시간에 맞춘다.
	info.setTimeout(180_000);
	await site.start(1_200);
	const main = await site.head();
	const draft = await site.take('author');
	const originalScene = await readFile(join(draft.root, SCENE_FILE), 'utf8');
	const scene = originalScene.replace('padding: 64px;', 'padding: 64px;\n\t\tbackground: #164c72;');
	expect(scene).not.toBe(originalScene);
	await page.goto(draft.url);
	await expect(page.locator(row)).toContainText(ORIGINAL_TITLE, { timeout: 15_000 });
	const built = await generation(draft.url + previewDeck);
	expect(built).not.toBe('');

	const automatic = await editDeck(draft.root, '자동 저장한 표지');
	await writeFile(join(draft.root, SCENE_FILE), scene);
	await expect.poll(async () => site.observe(draft.root, 'show', 'HEAD:' + SCENE_FILE), { timeout: 15_000 }).toBe(scene);
	const auto = await site.head(draft.root);
	expect(auto).not.toBe(draft.commit);
	expect(await site.observe(draft.root, 'show', auto + ':' + DECK_FILE)).toBe(automatic);
	// 저장은 브랜치를 먼저 옮기고 인덱스를 맞춘다. 자동 저장은 끝났다는 응답이 없으므로 마무리를 기다린다.
	await expect.poll(() => site.observe(draft.root, 'status', '--porcelain'), { timeout: 15_000 }).toBe('');
	await site.cleanAt(draft.root, auto);
	await expect(page.locator(row)).toContainText('자동 저장한 표지', { timeout: 15_000 });
	await expect.poll(() => generation(draft.url + previewDeck), { timeout: 15_000 }).not.toBe(built);
	// 새 세대의 알림을 받은 목록이 화면을 다시 읽는 사이에 떠나면, WebKit에서는 끊긴 읽기가 목록을 다시 열어 이동을 가로챈다.
	const next = await generation(draft.url + previewDeck);
	await expect(page.locator(row).locator('img').first()).toHaveAttribute('src', new RegExp('generation=' + next), { timeout: 15_000 });
	await page.setViewportSize(canvas);
	await present(page, draft.url + previewDeck, '자동 저장한 표지');
	const autoPng = await page.screenshot({ path: info.outputPath('experiment-autosaved.png') });
	expect(sampleRgb(autoPng, background)).toEqual(blue);
	expect(await readFile(join(draft.root, SCENE_FILE), 'utf8')).toBe(scene);
	expect(await readFile(join(draft.root, DECK_FILE), 'utf8')).toBe(automatic);
	await site.cleanAt(site.root, main);
	await present(page, site.url + liveDeck, ORIGINAL_TITLE);

	// 명령이 먼저 저장하는지는 자동 저장 시한 안에 실행해 구분한다.
	await site.start(60_000);
	const status = await site.command(draft.root, 0, 'status');
	expect(status).toContain('저장됨 · HEAD ' + auto);
	expect(status).toContain('화면 ' + site.url + '/w/author/');
	expect(status).not.toContain('빌드 오류');
	const manualText = await editDeck(draft.root, '수동 저장한 표지');
	expect(await site.command(draft.root, 0, 'status')).toContain('저장하지 않은 변경 있음 · HEAD ' + auto);
	const saved = await site.command(draft.root, 0, 'save');
	const manual = await site.head(draft.root);
	expect(manual).not.toBe(auto);
	expect(saved).toContain('HEAD ' + manual);
	expect(await site.observe(draft.root, 'show', manual + ':' + DECK_FILE)).toBe(manualText);

	await editDeck(draft.root, '검사에서 저장한 표지');
	const checked = await site.command(draft.root, 0, 'check');
	const verified = await site.head(draft.root);
	expect(verified).not.toBe(manual);
	expect(checked).toContain('검사 통과 · ' + verified);
	expect(await site.observe(draft.root, 'show', verified + ':' + DECK_FILE)).toBe(deck('검사에서 저장한 표지'));

	const shotText = await editDeck(draft.root, '촬영하고 반영한 표지');
	const shot = await site.command(draft.root, 0, 'shot', DECK, '0');
	const photographed = await site.head(draft.root);
	expect(photographed).not.toBe(verified);
	const png = await site.keepShot(shot, photographed);
	expect(sampleRgb(png, background)).toEqual(blue);
	expect(await site.observe(draft.root, 'show', photographed + ':' + DECK_FILE)).toBe(shotText);
	await site.cleanAt(site.root, main);

	await page.goto(site.url + '/decks?view=table');
	await expect(page.locator(row)).toContainText(ORIGINAL_TITLE);
	const landed = await site.command(draft.root, 0, 'land');
	// 라이브에서 쓰던 모습을 버전으로 더한 새 커밋이 올라가고, 작업 사본도 그 커밋에 맞는다.
	const live = await site.head();
	expect(landed).toContain('라이브에 반영했습니다. HEAD ' + live);
	expect(landed).toContain(`앞 모습을 버전으로 남긴 슬라이드 · ${DECK}: card`);
	expect((await site.observe(site.root, 'show', '-s', '--format=%P', live)).trim()).toBe(main + ' ' + photographed);
	await site.cleanAt(site.root, live);
	await site.cleanAt(draft.root, live);
	await expect(page.locator(row)).toContainText('촬영하고 반영한 표지');
	// 촬영용 Chrome 은 래스터를 CPU 로 돌려 GPU 로 그린 화면과 글자 가장자리가 다르다. Chrome 은 촬영과 같은 실행 옵션으로 띄워 견준다
	const raster = browserName === 'chromium' ? await chromium.launch(CAPTURE_CHROME) : null;
	try {
		const screen = raster ? await raster.newPage({ viewport: canvas, deviceScaleFactor: 1 }) : page;
		await present(screen, site.url + liveDeck, '촬영하고 반영한 표지');
		const livePng = await screen.screenshot({ path: info.outputPath('live-landed.png') });
		expect(sampleRgb(livePng, background)).toEqual(blue);
		expect(pixelChange(png, livePng, titleArea)).toEqual({ pixels: 0, channel: 0 });
	} finally {
		await raster?.close();
	}
	const kept = await readFile(join(site.root, DECK_FILE), 'utf8');
	expect(looks(kept)).toEqual({ shown: JSON.parse(shotText), former: [ORIGINAL_TITLE] });
	expect(await readFile(join(site.root, SCENE_FILE), 'utf8')).toBe(scene);

	// 이전 반영이 끝난 뒤 파일을 고치고, 별도 save 없이 바로 반영한다.
	await writeFile(join(draft.root, DECK_FILE), kept.replaceAll('촬영하고 반영한 표지', '즉시 반영한 표지'));
	expect(await site.head(draft.root)).toBe(live);
	const nextLand = await site.command(draft.root, 0, 'land');
	const latest = await site.head();
	expect(latest).not.toBe(live);
	expect(nextLand).toContain('라이브에 반영했습니다. HEAD ' + latest);
	await site.cleanAt(site.root, latest);
	expect(looks(await site.observe(site.root, 'show', latest + ':' + DECK_FILE))).toEqual({
		shown: JSON.parse(deck('즉시 반영한 표지')), former: [ORIGINAL_TITLE, '촬영하고 반영한 표지']
	});
	await present(page, site.url + liveDeck, '즉시 반영한 표지');
	await page.screenshot({ path: info.outputPath('live-landed-unsaved.png') });
});

test('catchup의 텍스트·삭제·바이너리 충돌은 abort로 복원되고 재시작 뒤 처음 두 부모로 해결된다', async ({ page, site }, info) => {
	info.setTimeout(180_000);
	await site.start(5_000);
	const draft = await site.take('conflict');
	const incoming = await site.take('incoming');
	const ourDeck = await editDeck(draft.root, '실험 쪽 표지');
	const ourNotes = '실험에서 고친 개요\n';
	const ourBytes = Buffer.from([0, 3, 4]);
	const theirBytes = Buffer.from([0, 5, 6]);
	await writeFile(join(draft.root, NOTES), ourNotes);
	await writeFile(join(draft.root, ATTACHMENT), ourBytes);
	await site.command(draft.root, 0, 'save');
	const ours = await site.head(draft.root);
	const theirDeck = await editDeck(incoming.root, '라이브 쪽 표지');
	await unlink(join(incoming.root, NOTES));
	await writeFile(join(incoming.root, ATTACHMENT), theirBytes);
	await site.command(incoming.root, 0, 'land');
	const theirs = await site.head();
	await present(page, draft.url + previewDeck, '실험 쪽 표지');

	const first = await site.command(draft.root, 1, 'catchup');
	expect(first).toContain('충돌 푸는 중 · 미해결 3건');
	expect(first).toContain(`[text] "${DECK_FILE}"`);
	expect(first).toContain(`[delete] "${NOTES}"`);
	expect(first).toContain(`[binary] "${ATTACHMENT}"`);
	expect(await site.head(draft.root)).toBe(ours);
	const markers = await readFile(join(draft.root, DECK_FILE), 'utf8');
	expect(markers).toContain('<<<<<<<');
	expect(await readFile(join(draft.root, NOTES), 'utf8')).toBe(ourNotes);
	expect(await readFile(join(draft.root, ATTACHMENT))).toEqual(ourBytes);
	expect(await site.command(draft.root, 1, 'land')).toContain('따라잡기 중');
	expect(await site.head()).toBe(theirs);

	// 중단하기 전 새로 여는 발표도 충돌 표시 대신 마지막 세대를 보여 주어야 한다.
	const paused = await page.reload();
	expect.soft(paused?.status(), '충돌 중에도 작업 공간에서 마지막 발표를 열 수 있어야 합니다.').toBe(200);
	if (paused?.ok()) {
		await expect.soft(page.getByRole('heading', { name: '실험 쪽 표지', exact: true })).toBeVisible();
	}
	await page.screenshot({ path: info.outputPath('experiment-paused.png') });

	expect(await site.command(draft.root, 0, 'catchup', '--abort')).toContain('HEAD ' + ours);
	await site.cleanAt(draft.root, ours);
	expect(await readFile(join(draft.root, DECK_FILE), 'utf8')).toBe(ourDeck);
	expect(await readFile(join(draft.root, NOTES), 'utf8')).toBe(ourNotes);
	expect(await readFile(join(draft.root, ATTACHMENT))).toEqual(ourBytes);
	await present(page, draft.url + previewDeck, '실험 쪽 표지');

	await site.command(draft.root, 1, 'catchup');
	expect(await site.command(draft.root, 1, 'resolve', DECK_FILE)).toContain('충돌 표시가 남았습니다');
	expect(await site.command(draft.root, 0, 'resolve', DECK_FILE, '--ours')).toContain('미해결 2건');
	expect(await site.command(draft.root, 1, 'save')).toContain('모든 충돌 항목을');
	expect(await site.head(draft.root)).toBe(ours);

	await site.start(1_200);
	const recovered = await site.command(draft.root, 0, 'status');
	expect(recovered).toContain('HEAD ' + ours);
	expect(recovered).toContain('충돌 푸는 중 · 미해결 2건');
	expect(recovered).toContain(`[delete] "${NOTES}"`);
	expect(recovered).toContain(`[binary] "${ATTACHMENT}"`);
	expect(recovered).not.toContain(`[text] "${DECK_FILE}"`);
	const retaken = await site.take('conflict');
	expect(retaken.commit).toBe(ours);
	expect(retaken.output).toContain('충돌 푸는 중 · 미해결 2건');
	// 재시작으로 앞 세대가 메모리에서 사라지면 충돌을 마치기 전에 새 세대를 열 수 없다.
	const cold = await page.goto(retaken.url + previewDeck);
	expect.soft(cold?.status()).toBe(503);
	await present(page, site.url + liveDeck, '라이브 쪽 표지');
	await page.screenshot({ path: info.outputPath('live-during-recovery.png') });

	await writeFile(join(incoming.root, 'notes/after.txt'), '따라잡기 중 생긴 별개 변경\n');
	await expect.poll(async () => site.head(incoming.root), { timeout: 15_000 }).not.toBe(theirs);
	await site.command(incoming.root, 0, 'land');
	const advanced = await site.head();
	expect(advanced).not.toBe(theirs);
	expect(await site.observe(site.root, 'show', advanced + ':notes/after.txt')).toBe('따라잡기 중 생긴 별개 변경\n');
	expect(await site.head(draft.root)).toBe(ours);

	expect(await site.command(draft.root, 0, 'resolve', NOTES, '--theirs')).toContain('미해결 1건');
	expect(await site.command(draft.root, 1, 'save')).toContain('모든 충돌 항목을');
	expect(await site.command(draft.root, 0, 'resolve', ATTACHMENT, '--theirs')).toContain('미해결 0건');
	await site.command(draft.root, 0, 'save');
	const merged = await site.head(draft.root);
	expect((await site.observe(draft.root, 'show', '-s', '--format=%P', merged)).trim()).toBe(ours + ' ' + theirs);
	await site.cleanAt(draft.root, merged);
	expect(await readFile(join(draft.root, DECK_FILE), 'utf8')).toBe(ourDeck);
	expect(await readFile(join(draft.root, ATTACHMENT))).toEqual(theirBytes);
	await expect(readFile(join(draft.root, NOTES))).rejects.toMatchObject({ code: 'ENOENT' });
	expect(await site.command(draft.root, 0, 'status')).toContain('저장됨 · HEAD ' + merged);
	await site.cleanAt(site.root, advanced);
	expect(looks(await readFile(join(site.root, DECK_FILE), 'utf8'))).toEqual({ shown: JSON.parse(theirDeck), former: [ORIGINAL_TITLE] });
	const reopened = retaken.url + previewDeck;
	// 재개한 감시의 첫 빌드가 공개 발표 주소에 응답할 때까지 기다린다.
	await expect.poll(async () => {
		const response = await fetch(reopened, { signal: AbortSignal.timeout(5_000) });
		await response.body?.cancel();
		return response.status;
	}, { timeout: 15_000 }).toBe(200);
	await present(page, reopened, '실험 쪽 표지');
	await page.screenshot({ path: info.outputPath('experiment-resolved.png') });
});
