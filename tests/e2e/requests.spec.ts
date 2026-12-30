/** 실제 요청 파일, 허브와 명령을 통해 요청 목록의 주소·초점·구독을 검증한다. */
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { BASELINE_PLATFORM, BASELINE_SHOTS } from '../helpers/baseline.ts';
import { axe, onNextWrite, readsOf } from '../helpers/hub-screen.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { button, clipboard, experiment, loaded, tabTo, test } from '../helpers/library-e2e.ts';
import { answer, area, asset, broken, lost, requestCommand, same, seedRequests, set, theme } from '../helpers/request-list-e2e.ts';

const demoRevision = async (root: string) =>
	createHash('sha256').update(await readFile(join(root, 'decks/demo/requests', same + '.json'))).digest('hex');

/** 같은 번호가 여러 그룹에 나타날 때도 파일 전체로 찾는다. */
const row = (page: Page, scope: string, id = same) => page.locator(`button[data-request-file="${scope}/requests/${id}.json"]`);
/** 목록과 상세의 같은 글을 혼동하지 않는다. */
const detail = (page: Page) => page.getByRole('region', { name: '요청 내용' });
/** 상태 필터. 목록을 받으면 이름 뒤에 건수가 붙는다. */
const filter = (page: Page, name: string) => page.locator('[data-request-filters]').getByRole('button', { name: new RegExp(`^${name}(?:\\s*\\d+)?$`) });
/** 선택한 요청의 실제 대상 링크. */
const target = (page: Page) => detail(page).getByRole('link', { name: '대상 열기' });
/** 페이지 단축키로 연 검색 필드. */
const search = (page: Page) => page.getByRole('searchbox', { name: '요청 검색' });
/** 상태를 바꾸는 동안에만 나타나는 칸. */
const status = (page: Page) => detail(page).getByRole('combobox', { name: '상태' });
/** 도착한 답이 아니라 쓰고 있는 답. */
const written = (page: Page) => detail(page).getByRole('textbox', { name: '답변' });
/** 목록 조회에 개인화 쿼리가 붙어도 개별 요청 주소와 구별한다. */
const requestsCollection = (url: URL) => url.pathname === '/api/requests';
/**
 * 새 허브의 첫 화면은 세대를 짓고 요청의 대상을 모두 확인한 뒤에야 목록을 보인다. 대상 화면을 처음 열 때도 같다.
 * 다시 열거나 알림을 받은 화면도 허브가 Git과 대상을 다시 읽어 답할 때까지 기다린다.
 */
const OPEN = { timeout: 45_000 };
/** 라이브 저장 하나마다 허브가 바뀐 판을 빌드하고 모든 장면을 그려 본 뒤에 답한다. */
const SAVE = { timeout: 90_000 };
/** 팔레트로 이동할 때는 입력에 초점이 오고 명령이 선택된 뒤 확정한다. */
async function viaPalette(page: Page) {
	await page.keyboard.press('ControlOrMeta+k');
	const palette = page.getByRole('dialog', { name: '명령 팔레트' });
	await expect(palette.getByRole('combobox')).toBeFocused();
	await page.keyboard.insertText('요청');
	await expect(palette.getByRole('option', { name: '요청', exact: true })).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('Enter');
	await expect(palette).toHaveCount(0);
}

test('키보드만으로 빈 목록에서 애셋 요청을 작성·취소·저장하고 팔레트에서 다시 찾아 원래 대상으로 간다', async ({ page, library }) => {
	test.setTimeout(180_000);
	const { url } = await library.start();
	await page.goto(url + '/requests');
	const empty = page.locator('[data-request-empty]');
	await expect(empty).toContainText('아직 요청이 없습니다.', OPEN);
	await expect(empty).toContainText('여기에 모입니다.');
	await expect(page.locator('[data-request-ask]')).toHaveCount(0);
	await tabTo(page, page.getByRole('link', { name: '애셋', exact: true }));
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(url + '/assets');
	await tabTo(page, page.getByRole('button', { name: /규칙 90의 반복무늬/ }));
	await page.keyboard.press('Enter');
	const composer = page.locator('[data-reference-request="item:asset-rule-90"]');
	const start = button(composer, '이런 슬라이드 만들기');
	await expect(start).toBeEnabled(OPEN);
	await tabTo(page, start);
	await page.keyboard.press('Enter');
	const input = composer.getByRole('textbox', { name: '요청 글' });
	await expect(input).toBeFocused();
	const text = '규칙을 두 줄로 나눠 주세요.';
	await page.keyboard.insertText(text);
	await page.keyboard.press('Escape');
	await expect(start).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(input).toHaveValue(text);
	await tabTo(page, button(composer, '요청 남기기'));
	await page.keyboard.press('Enter');
	const article = composer.getByRole('article');
	await expect(article).toContainText(text, SAVE);
	await expect(start).toBeFocused();
	const id = (await article.getAttribute('id'))?.replace(/^request-/, '');
	expect(id).toBeTruthy();
	await viaPalette(page);
	await expect(page).toHaveURL(url + '/requests');
	await page.keyboard.press('/');
	await expect(search(page)).toBeFocused();
	await page.keyboard.insertText('두 줄');
	const item = row(page, 'library', id);
	await tabTo(page, item);
	await page.keyboard.press('Enter');
	await expect(detail(page).locator('[data-detail-heading]')).toBeFocused();
	await tabTo(page, target(page));
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(url + '/assets?item=asset-rule-90&request=' + id);
	await expect(article).toContainText(text, OPEN);
	await page.goBack();
	await expect(item).toBeFocused(OPEN);
	await expect(search(page)).toHaveValue('두 줄');
	await page.keyboard.press('Escape');
	await expect(detail(page)).toHaveCount(0);
	await expect(item).toBeFocused();
});

test('두 덱과 참고에 같은 요청 번호가 있어도 상태·검색·선택을 주소와 대상별로 복원한다', async ({ page, library }) => {
	test.setTimeout(180_000);
	await seedRequests(library.repo);
	const { url } = await library.start();
	const copies = await clipboard(page);
	await page.goto(url + '/requests?request=' + same);
	await expect(page.getByText(/같은 번호의 요청/)).toBeVisible(OPEN);
	// 진행 중인 요청은 이미 맡은 것이라 보낼 말에 없다. 거른 것과 상관없이 열린 요청을 모두 적는다
	await expect(page.locator('[data-request-ask]')).toContainText('에이전트 대화에 붙여 넣어야 작업이 시작됩니다.');
	await button(page, '열린 요청 전체 3건 복사').click();
	await expect.poll(() => copies).toHaveLength(1);
	expect(copies[0]).toContain('라이브의 열린 요청 3개를 처리하고');
	expect(copies[0]).toContain('격자 가운데를 짚어 주세요.\n   hub request show ' + same + ' --deck demo\n');
	expect(copies[0]).toContain('hub request show ' + asset + '\n');
	expect(copies[0]).not.toContain('밤 배경의 대비를 높여 주세요.');
	await button(page.getByRole('dialog', { name: '열린 요청 전체 3건 전달' }), '닫기').click();
	await expect(detail(page)).toHaveCount(0);
	for (const [name, count] of [['미완료', 5], ['열림', 3], ['진행 중', 2], ['완료', 1], ['전체', 6]] as const) {
		await expect(filter(page, name)).toHaveText(new RegExp(`${name}\\s*${count}$`));
		await filter(page, name).click();
		await expect(filter(page, name)).toHaveAttribute('aria-pressed', 'true');
		await expect(page.locator('[data-request-row]')).toHaveCount(count);
	}
	await expect(page.locator('[data-request-list] h2')).toHaveText([
		/덱 · 세포 자동자를 알린 세 편의 글\s*1건/, /덱 · 작은 규칙이 만드는 무늬\s*1건/, /참고\s*2건/, /애셋\s*1건/, /테마\s*1건/
	]);
	// 조합 도중 입력에 대한 주소 이동은 한글 조합을 끊을 수 있다.
	const before = page.url();
	await search(page).dispatchEvent('compositionstart');
	await search(page).fill('두 번');
	await expect(page.locator('[data-request-row]')).toHaveCount(6);
	await expect(page).toHaveURL(before);
	await search(page).fill('두 번째 줄');
	await search(page).dispatchEvent('compositionend');
	await expect(page.locator('[data-request-row]')).toHaveCount(1);
	await row(page, 'decks/pages').click();
	await expect(target(page)).toHaveAttribute('href', '/decks/pages/edit?request=' + same);
	await page.reload();
	await expect(page).toHaveURL((u) => u.searchParams.get('request') === same && u.searchParams.get('deck') === 'pages');
	await expect(search(page)).toHaveValue('두 번째 줄');
	await expect(detail(page).locator('[data-request-reply]')).toHaveText(answer, OPEN);
	await expect(button(detail(page), '이 요청만 복사')).toHaveCount(0);
	await expect(row(page, 'decks/pages')).toHaveAttribute('aria-current', 'true');
	await search(page).fill('이름이 없는 곳');
	await expect(page.getByText('조건에 맞는 요청이 없습니다.')).toBeVisible();
	await search(page).fill('');
	await row(page, 'decks/demo').click();
	await expect(detail(page).locator('[data-detail-heading]')).toHaveText('1번 작은 규칙이 무늬가 되기까지 · 3번째 장면 · 고른 영역');
	const picture = detail(page).locator('[data-request-picture]');
	await expect.poll(() => picture.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth), OPEN).toBeGreaterThan(0);
	await expect(picture.locator('[data-request-area]')).toBeVisible();
	await expect(target(page)).toHaveAttribute('href', '/decks/demo/edit?request=' + same);
	await target(page).click();
	await expect(page.locator(`[data-pin-request="${same}"]`)).toContainText('격자 가운데를 짚어 주세요.', OPEN);
	const region = page.locator('[data-request-region]');
	for (const [key, value] of Object.entries(area)) await expect(region).toHaveAttribute('data-' + key, String(value));
	await page.goBack();
	await expect(row(page, 'decks/demo')).toBeFocused(OPEN);
	for (const [id, destination, reference] of [
		[same, '/library?item=deck-cellular-automata&piece=page-1', 'item:deck-cellular-automata/page-1'],
		[set, '/library?set=reading-patterns', 'set:reading-patterns'],
		[theme, '/themes?theme=night-field', 'theme:night-field']
	] as const) {
		const item = row(page, 'library', id);
		await item.click();
		const path = destination + '&request=' + id;
		await expect(target(page)).toHaveAttribute('href', path);
		await expect(page).toHaveURL((u) => u.searchParams.get('request') === id && u.searchParams.get('deck') === '');
		const address = page.url();
		await target(page).click();
		await expect(page).toHaveURL(url + path);
		await expect(page.locator(`[data-reference-request="${reference}"] #request-${id}`)).toBeVisible(OPEN);
		await page.goBack();
		await expect(page).toHaveURL(address);
		await expect(item).toBeFocused(OPEN);
		await expect(target(page)).toHaveAttribute('href', path);
	}
});

test('같은 이름의 두 접속자는 각자의 미완료 요청과 편집한 슬라이드를 먼저 보고, 받은 답도 각자 찾는다', async ({ page, browser, request, library }) => {
	test.setTimeout(180_000);
	const { url } = await library.start();
	const proxy = {
		'x-forwarded-for': '100.64.0.7', 'x-forwarded-host': 'hub.example.ts.net', 'x-forwarded-proto': 'https',
		'tailscale-user-name': 'Jimin'
	};
	const first = { ...proxy, 'tailscale-user-login': 'first@example.invalid' };
	const second = { ...proxy, 'tailscale-user-login': 'second@example.invalid' };
	const pages = url + '/api/decks/pages';
	const before = await request.get(pages, { headers: first });
	await expect(before).toBeOK();
	const deck: { segments: { id: string; props: Record<string, unknown> }[] } = await before.json();
	const cover = deck.segments.find(({ id }) => id === 'cover')!;
	cover.props.title = '세포 자동자를 소개한 세 편의 글';
	await expect(await request.put(pages, {
		headers: { ...first, origin: url, 'if-match': before.headers().etag }, data: deck, timeout: SAVE.timeout
	})).toBeOK();

	/** 허브가 실제 요청을 저장하고, 완료 건에는 작성자와 별도로 지정한 사람이 답한다. */
	async function leave(author: typeof first, deck: string, segment: string, text: string, answer?: { by: typeof first; reply: string }) {
		const collection = url + '/api/requests';
		const created = await request.post(collection, {
			headers: { ...author, origin: url }, data: { deck, target: { segment }, text }, timeout: SAVE.timeout
		});
		await expect(created).toBeOK();
		const { id }: { id: string } = await created.json();
		if (answer) {
			await expect(await request.put(`${collection}/decks/${deck}/${id}`, {
				headers: { ...answer.by, origin: url, 'if-match': created.headers().etag },
				data: { status: 'done', reply: answer.reply }, timeout: SAVE.timeout
			})).toBeOK();
		}
		return id;
	}

	const firstOpen = '규칙 설명을 두 문장으로 줄여 주세요.';
	const editedSlide = '표지의 저자 이름을 한 줄에 맞춰 주세요.';
	const otherSlide = '구역 제목과 부제 사이를 넓혀 주세요.';
	const firstDone = '발표 순서를 연도순으로 바꿔 주세요.';
	const secondDone = '격자 안의 숫자를 크게 해 주세요.';
	const firstReply = '발표 순서를 연도순으로 정리했습니다.';
	const secondReply = '격자 안의 숫자를 키웠습니다.';
	await leave(first, 'demo', 'board-rules', firstOpen);
	const selected = await leave(second, 'pages', 'cover', editedSlide);
	await leave(second, 'pages', 'part', otherSlide);
	await leave(first, 'pages', 'part', firstDone, { by: second, reply: firstReply });
	await leave(second, 'demo', 'board-rules', secondDone, { by: first, reply: secondReply });

	await page.setExtraHTTPHeaders(first);
	const list = url + '/requests';
	const rows = page.locator('[data-request-row]');
	const headings = page.locator('[data-request-list]').getByRole('heading', { level: 2 });
	const explicit = new URLSearchParams({ q: '저자 이름', status: 'open', request: selected, deck: 'pages' });
	await page.goto(`${list}?${explicit}`);
	await expect(rows).toHaveCount(1, OPEN);
	await expect(search(page)).toHaveValue('저자 이름');
	await expect(filter(page, '열림')).toHaveAttribute('aria-pressed', 'true');
	await expect(detail(page)).toContainText(editedSlide);

	await page.goto(list);
	await expect(rows).toHaveCount(3, OPEN);
	await expect(rows).toContainText([firstOpen, editedSlide, otherSlide]);
	await expect(headings.nth(0)).toContainText('내 미완료 요청');
	await expect(headings.nth(1)).toContainText('최근 편집한 슬라이드');

	/** 바로가기는 현재 접속자가 남겨 완료된 요청과 실제 답만 보여 준다. */
	async function received(tab: Page, text: string, reply: string) {
		const mine = tab.getByRole('button', { name: /내가 받은 답/ });
		await mine.click(OPEN);
		const results = tab.locator('[data-request-row]');
		await expect(results).toHaveCount(1);
		const found = results.locator('[data-request-select]').filter({ hasText: text });
		await found.click();
		await expect(detail(tab).locator('[data-request-reply]')).toHaveText(reply);
	}
	await received(page, firstDone, firstReply);

	const other = await browser.newPage({ extraHTTPHeaders: second });
	try {
		await other.goto(list);
		const others = other.locator('[data-request-row]');
		await expect(others).toHaveCount(3, OPEN);
		await expect(others.filter({ hasText: editedSlide })).toHaveCount(1);
		await expect(others.filter({ hasText: otherSlide })).toHaveCount(1);
		await expect(others.last()).toContainText(firstOpen);
		const groups = other.locator('[data-request-list]').getByRole('heading', { level: 2 });
		await expect(groups.first()).toContainText('내 미완료 요청');
		await expect(groups.filter({ hasText: '최근 편집한' })).toHaveCount(0);
		await received(other, secondDone, secondReply);
	} finally {
		await other.close();
	}
});

test('390px에서 이름으로 받은 옛 답은 두 출처를 밝히고 확인된 동명 계정과 구별한다', async ({ page, library }) => {
	test.setTimeout(180_000);
	const { url } = await library.start();
	const name = '가온';
	const account = { id: '1'.repeat(64), name };
	const longName = 'River'.repeat(14);
	/** 옛 이름은 출처와 무관하게 같은 주소로 찾는다. */
	const legacy = (name: string, source: 'git' | 'assigned') => ({
		id: 'legacy:' + createHash('sha256').update(name).digest('hex'), name, source
	});
	const people = [legacy(name, 'git'), legacy(name, 'assigned'), account, { id: '2'.repeat(64), name }, null, legacy(longName, 'git')];
	const requests = people.map((requester, i) => {
		const id = randomUUID();
		const request = {
			id, at: '2026-12-22T08:00:00Z', target: { theme: 'night-field' },
			text: '배경의 대비를 확인해 주세요. ' + (i + 1), status: 'done', reply: '대비를 높였습니다.'
		};
		const raw = JSON.stringify(request);
		const etag = '"' + createHash('sha256').update(raw).digest('hex') + '"';
		return { file: 'library/requests/' + id + '.json', deck: null, id, request, requester, raw, etag, issues: [] };
	});
	let connected = true;
	await page.route((u) => requestsCollection(u) && u.searchParams.get('inbox') === '1', (route) => route.fulfill({
		json: { workspace: null, viewer: connected ? account : null, writable: true, held: false, requests }
	}));
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(url + '/requests');
	const received = page.getByRole('button', { name: /내가 받은 답/ });
	const requester = page.getByRole('combobox', { name: '요청자' });
	const hint = page.getByText(/내 표시 이름과 같은 옛 요청.*동명이인/);
	const list = page.locator('[data-request-select]');
	const git = row(page, 'library', requests[0].id);
	const assigned = row(page, 'library', requests[1].id);
	await expect(received).toBeEnabled(OPEN);
	await received.click();
	await expect(list).toHaveCount(3);
	await expect(row(page, 'library', requests[2].id)).toBeVisible();
	await expect(git).toContainText('가온 · Git 기록');
	await expect(assigned).toContainText('가온 · 직접 지정');
	await expect(hint).toBeVisible();
	await assigned.click();
	await expect(detail(page)).toContainText('요청자 가온 · 직접 지정');
	await fits(page);
	await requester.selectOption({ label: '옛 요청 · 가온' });
	await expect(list).toHaveCount(2);
	await expect(hint).toHaveCount(0);
	expect(new URL(page.url()).searchParams.get('requester')).toMatch(/^id:legacy:[a-f0-9]{64}$/);
	await git.click();
	await expect(detail(page)).toContainText('요청자 가온 · Git 기록');
	connected = false;
	await page.reload();
	await expect(page.getByText('현재 접속에서는 내 계정을 확인할 수 없습니다.')).toBeVisible(OPEN);
	await expect(received).toBeDisabled();
	await expect(requester.locator('option[value="me"]')).toBeDisabled();
	await expect(list).toHaveCount(2);
	await requester.selectOption({ label: '옛 요청 · ' + longName });
	await expect(list).toHaveCount(1);
	await list.click();
	await expect(detail(page)).toContainText('요청자 ' + longName + ' · Git 기록');
	await fits(page);
});

test('실험에 도착한 답은 같은 번호의 라이브 행을 바꾸지 않고, 고른 필터에서 빠지는 행의 초점은 검색으로 간다', async ({ page, library, context }) => {
	// 실험을 만들고 실험과 라이브에 한 번씩 답한다. 라이브의 답은 모든 장면을 그려 본 뒤에 저장된다.
	test.setTimeout(300_000);
	const { repo } = library;
	await seedRequests(repo);
	const { url } = await library.start();
	await requestCommand(repo, url, repo.root, 'try', 'read-list');
	const calls = await clipboard(page);
	const live = await context.newPage();
	const query = '?q=격자&status=open';
	await live.goto(url + '/requests' + query);
	await row(live, 'decks/demo').click();
	await expect(detail(live)).toContainText('열림', OPEN);
	await page.goto(live.url());
	await expect(detail(page)).toContainText('열림', OPEN);
	await page.getByTestId('workspace-menu').click();
	const experiment = page.locator('[data-workspace-name="read-list"]');
	await expect(experiment).toHaveAttribute('href', '/w/read-list/requests?q=' + encodeURIComponent('격자') + '&status=open', OPEN);
	await experiment.click();
	await expect(page).toHaveURL((u) => u.pathname === '/w/read-list/requests' && !u.searchParams.has('request'));
	await expect(row(page, 'decks/demo')).toBeVisible(OPEN);
	await expect(detail(page)).toHaveCount(0);
	await expect(search(page)).toHaveValue('격자');
	await expect(filter(page, '열림')).toHaveAttribute('aria-pressed', 'true');
	await row(page, 'decks/demo').click();
	await expect(target(page)).toHaveAttribute('href', '/w/read-list/decks/demo/edit?request=' + same);
	await expect(button(page, '상태 변경')).toHaveCount(0);
	await button(detail(page), '이 요청만 복사').click();
	await expect.poll(() => calls).toHaveLength(1);
	expect(calls[0]).toContain('실험 read-list의 열린 요청 1개');
	expect(calls[0]).toContain('hub request show ' + same + ' --deck demo');
	expect(calls[0]).not.toContain('라이브 폴더');
	await button(page.getByRole('dialog', { name: '요청 1건 전달' }), '닫기').click();
	await page.reload();
	await expect(detail(page)).toContainText('열림', OPEN);
	await tabTo(page, target(page));
	const work = join(repo.root + '.workspaces', 'read-list');
	const reply = '실험에서 격자를 나눴습니다.';
	await requestCommand(repo, url, work, 'request', 'reply', 'demo', same, '--revision', await demoRevision(work), '--reply', reply);
	await expect(row(page, 'decks/demo')).toHaveCount(0, OPEN);
	await expect(search(page)).toBeFocused();
	await filter(page, '완료').click();
	await row(page, 'decks/demo').click();
	await expect(detail(page).locator('[data-request-reply]')).toHaveText(reply);
	await expect(detail(live)).toContainText('열림');
	await expect(detail(live).locator('[data-request-reply]')).toHaveCount(0);
	await page.getByTestId('workspace-menu').click();
	await page.getByTestId('workspace-menu-live').click();
	await expect(page).toHaveURL((u) => u.pathname === '/requests' && u.searchParams.get('status') === 'done');
	await expect(page.getByText('조건에 맞는 요청이 없습니다.')).toBeVisible(OPEN);
	await filter(page, '전체').click();
	await row(page, 'decks/demo').click();
	await expect(detail(page)).toContainText('열림');
	await tabTo(page, target(page));
	await requestCommand(repo, url, repo.root, 'request', 'reply', 'demo', same, '--revision', await demoRevision(repo.root), '--reply', '라이브의 답입니다.');
	await expect(detail(page).locator('[data-request-reply]')).toHaveText('라이브의 답입니다.', OPEN);
	await expect(target(page)).toBeFocused();
	await expect(row(live, 'decks/demo')).toHaveCount(0, OPEN);
});

test('390px에서 진단과 정상 요청이 공존하고 줄 아래 원문과 대상을 열어도 가로로 넘치지 않는다', async ({ page, library }) => {
	test.setTimeout(180_000);
	const { repo } = library;
	await seedRequests(repo, true);
	const { url } = await library.start();
	await page.setViewportSize({ width: 390, height: 844 });
	const copies = await clipboard(page);
	await page.goto(url + '/requests');
	// 끝난 요청 하나를 뺀 전부다. 읽을 수 없는 파일은 끝난 일인지 알 수 없어 함께 보인다.
	await expect(page.locator('[data-request-row]')).toHaveCount(7, OPEN);
	const file = 'decks/demo/requests/' + lost + '.json';
	const old = row(page, 'decks/demo', lost);
	await expect(old).toContainText('가리키는 진행도에서 멈추지 않는다');
	await old.click();
	await expect(old).toHaveAttribute('aria-expanded', 'true');
	await expect(page.locator('[data-request-inline] [data-request-raw]')).toHaveJSProperty('textContent', await readFile(join(repo.root, file), 'utf8'));
	await expect(target(page)).toHaveCount(0);
	await expect(button(page, '상태 변경')).toBeEnabled();
	await fits(page);
	await row(page, 'library', 'broken').click();
	await expect(detail(page).locator('[data-request-raw]')).toHaveJSProperty('textContent', broken);
	await expect(button(page, '상태 변경')).toHaveCount(0);
	await page.reload();
	await expect(detail(page).locator('[data-request-raw]')).toHaveJSProperty('textContent', broken, OPEN);
	await expect(target(page)).toHaveCount(0);
	await fits(page);
	const normal = row(page, 'library', asset);
	await normal.click();
	await expect(normal).toHaveAttribute('aria-expanded', 'true');
	await expect(target(page)).toHaveAttribute('href', '/assets?item=asset-rule-90&request=' + asset);
	const copy = detail(page).getByRole('button', { name: '이 요청만 복사' });
	await copy.scrollIntoViewIfNeeded();
	await expect(copy).toBeInViewport({ ratio: 1 });
	await copy.click();
	await expect.poll(() => copies).toHaveLength(1);
	expect(copies[0]).toContain('hub request show ' + asset);
	expect(copies[0]).not.toContain('hub request show ' + same);
	await button(page.getByRole('dialog', { name: '요청 1건 전달' }), '닫기').click();
	await fits(page);
	await target(page).click();
	await expect(page.locator('#request-' + asset)).toContainText('반복 단위를 표시해 주세요.', OPEN);
	await page.goBack();
	await expect(normal).toBeFocused(OPEN);
	await expect(normal).toHaveAttribute('aria-expanded', 'true');
	await fits(page);
	await normal.click();
	await expect(detail(page)).toHaveCount(0);
});

test('외부 변경을 되돌리면 새로고침 없이 답할 수 있고, 답하는 중에 다시 잠기면 글을 두었다가 이어서 저장한다', async ({ page, library }) => {
	// 잠금이 풀렸는지는 5초마다 다시 읽어 안다. 세 번 풀리기를 기다리고 한 번 저장한다.
	test.setTimeout(300_000);
	const { root, git } = library.repo;
	await seedRequests(library.repo);
	const outside = join(root, 'decks/pages/deck.json');
	const original = await readFile(outside, 'utf8');
	const before = await git('rev-parse', 'HEAD');
	const read = readsOf(page, '/api/requests');
	const { url } = await library.start();
	// 바깥 커밋과 겹치면 첫 조회부터 실패할 수 있다. 그 까닭이 사라졌다는 알림은 오지 않는다.
	let busy = true;
	await page.route(requestsCollection, (route) => busy ? route.fulfill({ status: 503, json: {} }) : route.fallback());
	await page.goto(url + '/requests');
	const header = page.locator('[data-request-header]');
	const held = '허브 밖에서 바뀐 파일을 확인하는 동안 읽기 전용입니다.';
	await expect(button(page, '다시 불러오기')).toBeVisible(OPEN);
	busy = false;
	await expect(row(page, 'decks/demo')).toBeVisible(OPEN);
	await writeFile(outside, original + '\n');
	await page.reload();
	await row(page, 'decks/demo').click();
	await expect(header).toContainText(held);
	await expect(button(page, '상태 변경')).toHaveCount(0);
	await writeFile(outside, original);
	await expect(button(page, '상태 변경')).toBeEnabled(OPEN);
	await expect(header).not.toContainText('읽기 전용');

	await button(page, '상태 변경').click();
	await expect(status(page)).toBeFocused();
	await status(page).selectOption('done');
	const reply = '가운데 칸에 표시했습니다.';
	await written(page).fill(reply);
	await onNextWrite(page, () => writeFile(outside, original + '\n'));
	await button(detail(page), '저장').click();
	await expect(detail(page).getByRole('status')).toContainText('허브 밖에서', OPEN);
	await expect(header).toContainText(held);
	await expect(button(detail(page), '저장')).toBeDisabled();
	await expect(written(page)).toHaveValue(reply);
	expect(await git('rev-parse', 'HEAD')).toBe(before);
	// 되돌린 직후의 조회가 한 번 실패해도 잠금이 풀렸는지 계속 본다.
	await page.route(requestsCollection, (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
	await read();
	await writeFile(outside, original);
	await expect(button(detail(page), '저장')).toBeEnabled(OPEN);
	await button(detail(page), '저장').click();
	await expect(detail(page).getByRole('status')).toHaveText('저장했습니다.', SAVE);
	await expect(button(page, '상태 변경')).toBeFocused();
	await expect(detail(page).locator('[data-request-reply]')).toHaveText(reply);
	const file = 'decks/demo/requests/' + same + '.json';
	expect((await git('diff', '--name-only', before.trim(), 'HEAD')).trim()).toBe(file);
	expect(JSON.parse(await git('show', 'HEAD:' + file))).toMatchObject({ status: 'done', reply });
});

test('다른 화면에서도 새 답의 수를 보이고, 요청 화면의 맨 위에서 읽으면 이 브라우저에서는 다시 새것이 아니다', async ({ page, library }) => {
	test.setTimeout(180_000);
	const { repo } = library;
	await seedRequests(repo);
	const { url } = await library.start();
	const lines: string[] = [];
	page.on('request', (request) => { if (new URL(request.url()).pathname === '/events') lines.push(request.url()); });
	const first = page.waitForResponse((response) => requestsCollection(new URL(response.url())));
	await page.goto(url + '/decks');
	await first;
	const link = page.locator('[data-slot=sidebar]').getByRole('link', { name: /^요청/ });
	const badge = page.locator('[data-unread]');
	// 이 브라우저가 처음 본 목록의 답은 새것이 아니다.
	await expect(link).toHaveAccessibleName('요청');
	expect(lines).toHaveLength(1);
	await requestCommand(repo, url, repo.root, 'request', 'reply', 'demo', same, '--revision', await demoRevision(repo.root), '--reply', '가운데 칸에 표시했습니다.');
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await expect(badge).toHaveText('1', OPEN);
	await expect(link).toHaveAccessibleName('요청 새 답 1건');
	expect(lines).toHaveLength(1);
	await link.click();
	const groups = page.locator('[data-request-list] h2');
	await expect(groups.first()).toHaveText(/새 답\s*1건/);
	await expect(filter(page, '미완료')).toHaveAttribute('aria-pressed', 'true');
	await expect(row(page, 'decks/demo').locator('[data-row-status]')).toHaveText('새 답');
	await expect(row(page, 'decks/pages')).toHaveCount(0);
	await row(page, 'decks/demo').click();
	await expect(detail(page).locator('[data-request-reply]')).toHaveText('가운데 칸에 표시했습니다.');
	await expect(badge).toHaveCount(0);
	// 읽는 동안 줄이 다른 묶음으로 옮겨 가지 않는다.
	await expect(row(page, 'decks/demo').locator('[data-row-status]')).toHaveText('완료');
	await expect(groups.first()).toHaveText(/방금 확인한 답\s*모두 읽음/);
	await expect(page.locator('[data-request-list] > section').first().locator('[data-request-select]')).toHaveAttribute('data-request-file', /decks\/demo\//);
	await page.goto(url + '/requests');
	await expect(row(page, 'library')).toBeVisible(OPEN);
	await expect(row(page, 'decks/demo')).toHaveCount(0);
	await expect(badge).toHaveCount(0);
});

test('요청대로 고쳐 대상이 사라진 요청에도 답해 완료로 저장하고, 진단은 그대로 보인다', async ({ page, library }) => {
	test.setTimeout(180_000);
	const { git } = library.repo;
	await seedRequests(library.repo, true);
	// 읽을 수 없는 요청 파일은 모든 쓰기를 막는다. 대상만 사라진 요청을 남긴다.
	await git('rm', '-q', 'library/requests/broken.json');
	await git('commit', '-qm', '깨진 요청 정리');
	const { url } = await library.start();
	await page.goto(url + '/requests');
	await row(page, 'decks/demo', lost).click();
	const issue = detail(page).locator('[data-request-issue]');
	await expect(issue).toContainText('가리키는 진행도에서 멈추지 않는다');
	await expect(target(page)).toHaveCount(0);
	await button(page, '상태 변경').click();
	await status(page).selectOption('done');
	const reply = '멈춤점을 앞으로 옮겼습니다.';
	await written(page).fill(reply);
	await button(detail(page), '저장').click();
	await expect(detail(page).getByRole('status')).not.toBeEmpty(SAVE);
	await expect(detail(page).getByRole('status')).toHaveText('저장했습니다.');
	await expect(detail(page).locator('[data-request-reply]')).toHaveText(reply);
	await expect(issue).toContainText('가리키는 진행도에서 멈추지 않는다');
	expect(JSON.parse(await git('show', 'HEAD:decks/demo/requests/' + lost + '.json'))).toMatchObject({ status: 'done', reply });
});

test('열린 요청은 거두었다가 되돌리고, 다른 탭에서 그 사이 답한 요청은 거두지 않고 답을 보인다', async ({ page, context, library }) => {
	test.setTimeout(240_000);
	const { repo } = library;
	await seedRequests(repo);
	const { url } = await library.start();
	await page.goto(url + '/requests');
	const toast = (text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });
	const file = 'decks/demo/requests/' + same + '.json';
	const raw = await repo.git('show', 'HEAD:' + file);
	const before = (await repo.git('rev-parse', 'HEAD')).trim();
	await row(page, 'decks/demo').click(OPEN);
	await button(detail(page), '요청 삭제').click();
	// 저장을 기다리지 않고 줄과 상세가 사라지고, 초점은 검색으로 간다.
	await expect(row(page, 'decks/demo')).toHaveCount(0);
	await expect(detail(page)).toHaveCount(0);
	await expect(search(page)).toBeFocused();
	await expect(page).toHaveURL(url + '/requests');
	await expect(toast('「격자 가운데를 짚어 주세요.」 요청을 삭제했습니다.')).toBeVisible(SAVE);
	expect((await repo.git('diff', '--name-status', before, 'HEAD')).trim()).toBe('D\t' + file);
	await toast('요청을 삭제했습니다.').getByRole('button', { name: '되돌리기' }).click();
	await expect(row(page, 'decks/demo')).toBeVisible(SAVE);
	expect(await repo.git('show', 'HEAD:' + file)).toBe(raw);

	// 진행 중이거나 끝난 요청에는 거두는 단추가 없다.
	await row(page, 'library', theme).click();
	await expect(button(detail(page), '상태 변경')).toBeEnabled();
	await expect(button(detail(page), '요청 삭제')).toHaveCount(0);

	// 이 탭이 새 목록을 받기 전에 다른 탭이 답한다.
	await row(page, 'decks/demo').click();
	let release = () => {};
	const held = new Promise<void>((done) => { release = done; });
	await page.route(requestsCollection, async (route) => {
		await held;
		await route.continue().catch(() => undefined);
	});
	const other = await context.newPage();
	await other.goto(url + '/requests');
	await row(other, 'decks/demo').click(OPEN);
	await button(detail(other), '상태 변경').click();
	await status(other).selectOption('done');
	await written(other).fill('가운데 칸에 표시했습니다.');
	await button(detail(other), '저장').click();
	await expect(detail(other).getByRole('status')).toHaveText('저장했습니다.', SAVE);
	const answered = (await repo.git('rev-parse', 'HEAD')).trim();
	await button(detail(page), '요청 삭제').click();
	release();
	const failed = toast('그 사이 요청이 바뀌어 취소하지 않았습니다.');
	await expect(failed).toBeVisible(SAVE);
	expect((await repo.git('rev-parse', 'HEAD')).trim()).toBe(answered);
	await failed.getByRole('button', { name: '요청 보기' }).click();
	await expect(detail(page).locator('[data-request-reply]')).toHaveText('가운데 칸에 표시했습니다.', OPEN);
});

test('답이 모자라면 더 필요한 점을 적어 다시 열고, 다른 탭이 먼저 열었으면 쓰던 글을 두고 알린다', async ({ page, context, library }) => {
	test.setTimeout(240_000);
	const { repo } = library;
	await seedRequests(repo);
	const { url } = await library.start();
	const other = await context.newPage();
	const more = (tab: Page) => detail(tab).getByRole('textbox', { name: '더 필요한 점' });
	for (const tab of [page, other]) {
		await tab.goto(url + '/requests?status=done');
		await row(tab, 'decks/pages').click(OPEN);
		await button(detail(tab), '다시 열기').click();
		await expect(more(tab)).toBeFocused();
		await expect(button(detail(tab), '다시 열기').last()).toBeDisabled();
	}
	await more(page).fill('글꼴도 같게 해 주세요.');
	await more(other).fill('여백도 봐 주세요.');
	await detail(page).locator('form').getByRole('button', { name: '다시 열기' }).click();
	const text = '표지의 연도를 확인해 주세요.\n\n[이전 답]\n' + answer + '\n\n[더 필요한 점]\n글꼴도 같게 해 주세요.';
	await expect(row(page, 'decks/pages')).toHaveCount(0, SAVE);
	expect(JSON.parse(await repo.git('show', 'HEAD:decks/pages/requests/' + same + '.json'))).toMatchObject({ status: 'open', text });
	await page.getByRole('button', { name: /^열림/ }).click();
	await row(page, 'decks/pages').click();
	await expect(detail(page).locator('[data-request-text]')).toHaveText(text);

	// 뒤진 탭은 새 글을 보이고, 쓰던 글은 옮겨 적을 수 있게 남긴다.
	await other.getByRole('button', { name: /^전체/ }).click();
	await row(other, 'decks/pages').click(OPEN);
	await expect(detail(other).locator('[data-request-text]')).toHaveText(text, OPEN);
	await expect(more(other)).toHaveValue('여백도 봐 주세요.');
	await expect(detail(other).getByRole('alert')).toContainText('다른 변경이 도착했습니다.');
	await expect(detail(other).locator('form').getByRole('button', { name: '다시 열기' })).toBeDisabled();
	await button(detail(other), '취소').click();
	await expect(more(other)).toHaveCount(0);
});

test('다른 곳에서 구간을 지우면 열어 둔 요청에도 새로고침 없이 까닭이 붙는다', async ({ page, library }) => {
	test.setTimeout(180_000);
	await seedRequests(library.repo);
	const { url } = await library.start();
	await page.goto(url + '/requests');
	await row(page, 'decks/demo').click();
	await expect(target(page)).toBeVisible();
	const api = url + '/api/decks/demo';
	const opened = await page.request.get(api);
	const deck: { segments: { id: string }[] } = await opened.json();
	const saved = await page.request.put(api, {
		headers: { 'if-match': opened.headers().etag, origin: url }, ...SAVE,
		data: { ...deck, segments: deck.segments.filter(({ id }) => id !== 'board-rules') }
	});
	expect(saved.status(), await saved.text()).toBe(204);
	await expect(detail(page).locator('[data-request-issue]')).toContainText('가리키는 곳이 이 덱에 없다', OPEN);
	await expect(target(page)).toHaveCount(0);
});

test('컴포넌트 화면에서 덱 없이 공용 요청을 남기고, 닫거나 잠겨도 쓰던 글을 지킨다', async ({ page, library }) => {
	test.setTimeout(240_000);
	const { url, root } = await experiment(await library.start(), library.repo, 'look');
	const git = gitIn(root);
	const lines: string[] = [];
	page.on('request', (request) => { if (new URL(request.url()).pathname === '/w/look/events') lines.push(request.url()); });
	await page.goto(url + '/scenes?scene=chart');
	const start = button(page, '이 컴포넌트 고쳐 줘');
	const dialog = page.getByRole('dialog', { name: '이 컴포넌트 고쳐 줘' });
	const input = dialog.getByRole('textbox', { name: '요청 글' });
	const deck = dialog.getByRole('combobox', { name: '요청을 남길 덱' });
	const send = button(dialog, '요청 남기기');
	await expect(start).toBeVisible(OPEN);
	await start.press('Enter');
	await expect(input).toBeFocused();
	await expect(deck).toHaveCount(0);
	await button(dialog, '한 덱의 한 장').click();
	await expect(dialog.locator('a[href="/w/look/decks/pages/edit"]')).toBeVisible();
	await expect(send).toHaveCount(0);
	await button(dialog, '공용 컴포넌트').click();
	await expect(deck).toHaveCount(0);
	const text = '축의 숫자를 조금 키워 주세요.';
	await input.fill(text);
	await page.keyboard.press('Escape');
	await expect(start).toBeFocused();

	// 외부 변경으로 잠기면 까닭을 알리고, 되돌리면 새로고침 없이 이어서 남긴다.
	const outside = join(root, 'decks/pages/deck.json');
	const original = await readFile(outside, 'utf8');
	await writeFile(outside, original + '\n');
	await start.click();
	await expect(dialog.getByRole('alert')).toHaveText('허브 밖에서 바뀐 파일을 확인한 뒤 남길 수 있습니다.', OPEN);
	await expect(input).toHaveValue(text);
	await expect(send).toBeDisabled();
	await writeFile(outside, original);
	await expect(send).toBeEnabled(OPEN);
	// 마우스로 연 창을 닫아도 연 단추로 돌아간다.
	await page.keyboard.press('Escape');
	await expect(start).toBeFocused();
	await start.click();
	await expect(send).toBeEnabled(OPEN);
	const before = (await git('rev-parse', 'HEAD')).trim();
	await send.click();
	await expect(dialog).toHaveCount(0, SAVE);
	const [status, file] = (await git('diff', '--name-status', before, 'HEAD')).trim().split('\t');
	expect([status, file]).toEqual(['A', expect.stringMatching(/^library\/requests\/[0-9a-f-]{36}\.json$/)]);
	expect(JSON.parse(await git('show', 'HEAD:' + file))).toMatchObject({ target: { scene: 'chart' }, text, status: 'open' });
	expect(lines).toHaveLength(1);
	await page.locator('[data-sonner-toast]').getByRole('button', { name: '요청 보기' }).click();
	await expect(detail(page).locator('[data-request-text]')).toHaveText(text, OPEN);
	await expect(target(page)).toHaveAttribute('href', '/w/look/scenes?scene=chart');

	// 아무 덱도 사용하지 않고 덱 목록도 읽히지 않는 장면에 공용 요청을 남길 수 있다.
	await page.route('**/decks.json', (route) => route.fulfill({ status: 503, body: '' }));
	await page.goto(url + '/scenes?scene=comparison&deck=demo');
	await start.click();
	await input.fill('여백을 넓혀 주세요.');
	await expect(deck).toHaveCount(0);
	await expect(send).toBeEnabled(OPEN);
	await send.click();
	await expect(dialog).toHaveCount(0, SAVE);
	const created = (await git('diff', '--name-only', 'HEAD^', 'HEAD')).trim();
	expect(created).toMatch(/^library\/requests\//);
	expect(JSON.parse(await git('show', 'HEAD:' + created))).toMatchObject({ target: { scene: 'comparison' } });
});

test('쓰던 답은 다른 줄과 거르개를 오가도 남고, 화면을 떠나기 전에 묻는다', async ({ page, library }) => {
	test.setTimeout(180_000);
	const { repo } = library;
	await seedRequests(repo);
	const { url } = await library.start();
	const questions: string[] = [];
	page.on('dialog', (dialog) => {
		questions.push(dialog.message());
		return dialog.dismiss();
	});
	const away = page.locator('[data-slot=sidebar]').getByRole('link', { name: '참고', exact: true });
	const draft = '가운데 칸을 다시 그렸습니다.';
	const kept = async () => {
		await expect(status(page)).toHaveValue('done');
		await expect(written(page)).toHaveValue(draft);
	};
	await page.goto(url + '/requests');
	await row(page, 'decks/demo').click();
	await button(page, '상태 변경').click();
	await status(page).selectOption('done');
	await written(page).fill(draft);
	await row(page, 'library', set).click();
	await expect(detail(page)).toContainText('읽는 순서를 정리해 주세요.');
	await expect(status(page)).toHaveCount(0);
	await row(page, 'decks/demo').click();
	await kept();
	await expect(detail(page).locator('[data-detail-heading]')).toBeFocused();
	await filter(page, '완료').click();
	await expect(row(page, 'decks/demo')).toHaveCount(0);
	await filter(page, '미완료').click();
	await row(page, 'decks/demo').click();
	await kept();

	await away.click();
	await expect.poll(() => questions.length).toBe(1);
	expect(questions[0]).toContain('저장하지 않은 내용');
	await expect(page).toHaveURL((u) => u.pathname === '/requests');
	await kept();

	const other = '먼저 도착한 답입니다.';
	await requestCommand(repo, url, repo.root, 'request', 'reply', 'demo', same, '--revision', await demoRevision(repo.root), '--reply', other);
	const incoming = detail(page).locator('[data-request-reply]');
	await expect(incoming).toHaveText(other, OPEN);
	await incoming.scrollIntoViewIfNeeded();
	await expect(page.locator('[data-request-list] h2').first()).toHaveText(/방금 확인한 답\s*모두 읽음/);
	await kept();
	await expect(detail(page).getByRole('alert')).toContainText('다른 변경이 도착했습니다.');
	await expect(button(detail(page), '저장')).toBeDisabled();
	await button(detail(page), '취소').click();
	await away.click();
	await expect(page).toHaveURL(url + '/library');
	expect(questions).toHaveLength(1);
});

/** 목록을 열고 접은 각 상태에서 문서 전체가 화면 폭 안에 있어야 한다. */
async function fits(page: Page) {
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
}

/** 심각한 위반만 거르고, 전체 위반 원문도 실행 결과에 남긴다. */
async function checkAxe(page: Page, name: string) {
	const violations = await axe(page);
	await test.info().attach('axe-' + name + '.json', { body: JSON.stringify(violations, null, 2), contentType: 'application/json' });
	expect.soft(violations.filter(({ impact }) => impact === 'serious' || impact === 'critical'), name).toEqual([]);
}

for (const colorScheme of ['light', 'dark'] as const) {
	test.describe('요청 접근성 · ' + colorScheme, () => {
		test.use({ colorScheme, viewport: { width: 1440, height: 900 } });
		test('첫 목록·답·단축키·작업 공간 메뉴·명령 팔레트의 axe serious와 critical이 없다', async ({ page, library }) => {
			test.setTimeout(180_000);
			await seedRequests(library.repo, true);
			const { url } = await library.start();
			await page.goto(url + '/requests?status=all');
			await expect(row(page, 'decks/pages')).toBeVisible(OPEN);
			await expect(page.locator('html')).toHaveClass(colorScheme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
			await checkAxe(page, 'list');
			await row(page, 'decks/pages').click();
			await expect(detail(page)).toContainText(answer);
			await checkAxe(page, 'answer');
			await page.keyboard.press('Shift+Slash');
			const shortcuts = page.getByRole('dialog', { name: '단축키' });
			await expect(shortcuts.getByText('요청 검색')).toBeVisible();
			await checkAxe(page, 'keys');
			await page.keyboard.press('Escape');
			await expect(shortcuts).toHaveCount(0);
			await page.getByTestId('workspace-menu').click();
			await expect(page.getByTestId('workspace-menu-live')).toBeVisible();
			await checkAxe(page, 'menu');
			await page.keyboard.press('Escape');
			await expect(page.getByTestId('workspace-menu-live')).toHaveCount(0);
			await page.keyboard.press('ControlOrMeta+k');
			const palette = page.getByRole('dialog', { name: '명령 팔레트' });
			await expect(palette.getByRole('option', { name: '요청', exact: true })).toBeVisible();
			await checkAxe(page, 'palette');
			await page.keyboard.press('Escape');
			await expect(palette).toHaveCount(0);
		});
	});
}

test('허브 화면 기준 이미지 /requests · 1440 밝게·어둡게, 1100, 1920', async ({ browser, library }, info) => {
	test.setTimeout(180_000);
	await seedRequests(library.repo);
	const { url } = await library.start();
	for (const { name, viewport, colorScheme } of BASELINE_SHOTS) {
		await test.step('requests-' + name, async () => {
			const context = await browser.newContext({ viewport, colorScheme });
			try {
				const page = await context.newPage();
				await page.goto(url + '/requests?status=all&deck=pages&request=' + same);
				await expect(page.locator('html')).toHaveClass(colorScheme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
				await expect(page.locator('[data-request-row]')).toHaveCount(6, OPEN);
				await expect(detail(page).locator('[data-request-reply]')).toHaveText(answer);
				await expect(button(page, '상태 변경')).toBeEnabled();
				// 대상의 그림은 허브가 그린 뒤에 오고, 머리줄의 정리 기록은 본문을 보인 뒤에 따로 묻는다
				await loaded(detail(page).locator('[data-request-picture] img'));
				await expect(button(page, '정리 기록')).toBeVisible(OPEN);
				await page.evaluate(() => document.fonts.ready.then(() => undefined));
				// 기준 이미지는 그 이미지를 만든 플랫폼에서만 견준다
				if (BASELINE_PLATFORM[info.project.name] !== process.platform) return;
				await expect(page).toHaveScreenshot(`requests-${name}.png`, { animations: 'disabled', caret: 'hide', maxDiffPixelRatio: 0.001 });
			} finally {
				await context.close();
			}
		});
	}
});
