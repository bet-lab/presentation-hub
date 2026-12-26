/** 브라우저가 보낸 판정·진술을 임시 Git 원문, 응답 태그와 다른 탭에서 독립적으로 확인한다. */
import { cp, readFile, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { run } from '../helpers/hub-commands.ts';
import { button, clipboard, DECK, detail, FOURTH, judgment, loaded, readOnly, SITE, tabTo, test, tile, TITLE } from '../helpers/library-e2e.ts';
import { deviceMedia } from '../helpers/media-add.ts';

const deck = 'items/' + DECK;
const site = 'items/' + SITE;
const statement = 'statements/image';
const WAIT = 60_000;

/** 처음과 같은 파일의 메모에 초점이 남는지도 본다. */
const memo = (page: Page) => judgment(page).getByRole('textbox', { name: '메모' });
/** 고쳐 쓰면 진술의 이름도 달라진다. 근거의 종류는 바뀌지 않는다. */
const guess = (page: Page) => page.getByRole('article').filter({ hasText: '추정한 취향' });
/** 관리 주체가 다른 사본을 섞지 않도록 매번 이 폴더에서 직접 읽는다. */
const head = async (root: string) => (await gitIn(root)('rev-parse', 'HEAD')).trim();

/** 열어 둔 작업 공간의 판정과 같은 URL을 쓴다. */
function resource(page: Page, path: string) {
	const { origin, pathname } = new URL(page.url());
	return origin + '/api' + pathname + '/' + path;
}

/** 서버가 화면에서 보낸 변경만 한 번, 바로 앞 커밋에 이어 그 파일 하나에 기록했는지 본다. */
async function save(page: Page, root: string, path: string, action: Locator, patch: Record<string, unknown>, keyboard = false) {
	const git = gitIn(root);
	const before = await head(root);
	const url = resource(page, path);
	const tag = (await page.request.get(url)).headers().etag;
	expect(tag).toMatch(/^"[0-9a-f]{64}"$/);
	const response = page.waitForResponse((r) => r.url() === url && r.request().method() === 'PUT', { timeout: WAIT });
	if (keyboard) {
		await tabTo(page, action);
		await page.keyboard.press('Enter');
	} else await action.click();
	const result = await response;
	expect(result.status(), result.ok() ? url : await result.text()).toBe(204);
	expect(result.request().headers()['if-match']).toBe(tag);
	expect(result.request().postDataJSON()).toEqual(patch);
	const region = path === statement ? guess(page) : judgment(page);
	await expect(region.getByText('저장됨', { exact: true })).toBeVisible({ timeout: WAIT });
	expect((await git('show', '-s', '--format=%P', 'HEAD')).trim()).toBe(before);
	const file = 'library/' + path + '.json';
	expect((await git('diff', '--name-only', before, 'HEAD')).trim()).toBe(file);
	expect(await git('status', '--porcelain')).toBe('');
	const stored = await git('show', 'HEAD:' + file);
	const after = await page.request.get(url);
	expect(after.headers().etag).not.toBe(tag);
	expect(await after.text()).toBe(stored);
	expect(JSON.parse(stored)).toMatchObject(patch);
}

/** 빌드한 명령이 돌려준 인수 경로·보관 커밋만 다음 단계에 넘긴다. */
async function cli(url: string, cwd: string, ...args: string[]) {
	const result = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', url, ...args], cwd);
	expect(result.code, result.output).toBe(0);
	return result.output;
}

test.beforeEach(async ({ library }, info) => {
	info.setTimeout(180_000);
	// 쓰기 때마다 후보를 실제로 검사한다. 이 사본은 참고만 편집하므로 추가 장면의 촬영 예제는 빼 둔다.
	const { repo } = library;
	await unlink(join(repo.root, 'scenes/sample-card/preview.json'));
	await repo.git('commit', '-qam', '참고 판정용 내용');
});

test('키보드로 사이드바부터 복사와 판정까지 마치고 연결된 main의 새 탭에서 메모·까닭·즐겨찾기를 읽는다', async ({ page, library }) => {
	const { repo } = library;
	const initial = await head(repo.root);
	await repo.git('branch', '-m', 'base');
	const root = join(dirname(repo.root), 'live');
	await repo.git('worktree', 'add', '-qb', 'main', root, 'base');
	const hub = await library.start(root);
	const copies = await clipboard(page);
	await page.goto(hub.url + '/decks');
	await expect(page.locator('[data-slot="sidebar"] [data-slot="kbd"]').first()).toBeVisible();
	await tabTo(page, page.getByRole('link', { name: '참고', exact: true }));
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(hub.url + '/library');
	await tabTo(page, page.getByRole('searchbox', { name: '참고 검색' }));
	await page.keyboard.type(SITE);
	const entry = tile(page, SITE);
	await expect(page.locator('button[data-entry]')).toHaveCount(1);
	await tabTo(page, entry);
	await page.keyboard.press('Enter');
	await tabTo(page, button(detail(page), '참조 복사'));
	await page.keyboard.press('Enter');
	await expect.poll(() => copies).toEqual(['item:' + SITE]);
	await page.keyboard.press('ControlOrMeta+k');
	await expect(page.getByRole('dialog', { name: '명령 팔레트' })).toBeVisible();
	await page.keyboard.press('Escape');
	// 퇴장 애니메이션 도중이어도 초점이 돌아왔으면 다음 Esc는 패널을 닫아야 한다.
	await expect(button(detail(page), '참조 복사')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(entry).toBeFocused();
	await expect(detail(page)).toHaveCount(0);
	await expect(page.locator('[role="dialog"]')).toHaveCount(0);
	await page.keyboard.press('Enter');
	const mark = judgment(page);
	for (const label of ['좋아요', '즐겨찾기', '여백']) {
		const action = button(mark, label);
		await expect(action).toBeEnabled();
		await tabTo(page, action);
		await page.keyboard.press('Space');
		await expect(action).toHaveAttribute('aria-pressed', 'true');
	}
	await tabTo(page, memo(page));
	await page.keyboard.type('읽는 순서');
	await page.keyboard.press('Shift+Slash');
	await page.keyboard.press('Slash');
	await page.keyboard.press('Escape');
	await expect(memo(page)).toBeFocused();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	const note = '읽는 순서?/';
	await expect(memo(page)).toHaveValue(note);
	await expect(entry).toContainText('좋아요');
	expect(await head(root)).toBe(initial);
	await save(page, root, site, button(mark, '판정 저장'), { favorite: true, marks: { like: true, reasons: ['여백'], note } }, true);
	const other = await page.context().newPage();
	await other.goto(page.url());
	await expect(memo(other)).toHaveValue(note);
	for (const label of ['즐겨찾기', '좋아요', '여백']) {
		await expect(button(judgment(other), label)).toHaveAttribute('aria-pressed', 'true');
	}
	await button(judgment(other), '싫어요').click();
	await expect(button(judgment(other), '가독성')).toBeDisabled();
	await save(other, root, site, button(judgment(other), '판정 저장'), { marks: { like: false, reasons: [] } });
	await expect(button(mark, '싫어요')).toHaveAttribute('aria-pressed', 'true', { timeout: WAIT });
	await expect(memo(page)).toHaveValue(note);
	expect(await head(repo.root)).toBe(initial);
});

test('짐작을 확인·거절·고쳐 쓰면 각각 한 판만 저장하며 새 탭도 같은 진술을 읽는다', async ({ page, library }) => {
	const { root } = library.repo;
	const hub = await library.start();
	await page.goto(hub.url + FOURTH);
	const row = guess(page);
	await expect(row).toContainText('확인 전');
	for (const [label, state, status] of [['확인', 'confirmed', '확인됨'], ['거절', 'rejected', '거절됨']]) {
		await save(page, root, statement, button(row, label), { state });
		const other = await page.context().newPage();
		await other.goto(page.url());
		await expect(guess(other)).toContainText(status);
		await expect(button(guess(other), label)).toHaveAttribute('aria-pressed', 'true');
		await other.close();
	}
	await button(row, '수정').click();
	const field = row.getByRole('textbox', { name: '취향 메모' });
	await expect(field).toBeFocused();
	const text = '먼저 읽을 계열의 이름을 제목에 쓴다.';
	await field.fill(text);
	await field.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true });
	await expect(field).toBeFocused();
	await save(page, root, statement, button(row, '확인'), { text });
	const other = await page.context().newPage();
	await other.goto(page.url());
	await expect(guess(other)).toContainText(text);
	await expect(guess(other)).toContainText('확인됨');
	await expect(other.getByRole('article', { name: /표지에는/ })).toContainText('직접 말한 취향');
});

test('두 탭의 같은 판을 겹쳐 저장하면 412 뒤 초안을 명시해서만 저장하고 다음 충돌은 서버 값으로 푼다', async ({ page, library }) => {
	const { root } = library.repo;
	const hub = await library.start();
	const other = await page.context().newPage();
	await Promise.all([page.goto(hub.url + FOURTH), other.goto(hub.url + FOURTH)]);
	await memo(page).fill('먼저 쓰던 메모');
	await memo(other).fill('다른 탭의 메모');
	await button(judgment(other), '좋아요').click();
	const url = resource(page, deck);
	const writes: string[] = [];
	// 네트워크에서 한 탭의 PUT만 잡아 둔다. 두 요청 모두 실제 서버가 각자의 If-Match를 판정한다.
	const release = Promise.withResolvers<void>();
	const arrived = Promise.withResolvers<void>();
	await page.route(url, async (route) => {
		if (route.request().method() === 'PUT') {
			writes.push(route.request().headers()['if-match']);
			arrived.resolve();
			await release.promise;
		}
		await route.continue();
	});
	const rejected = page.waitForResponse((r) => r.url() === url && r.request().method() === 'PUT', { timeout: WAIT });
	try {
		await button(judgment(page), '판정 저장').click();
		await arrived.promise;
		await expect(judgment(page)).toContainText('저장 중');
		await save(other, root, deck, button(judgment(other), '판정 저장'), {
			marks: { note: '다른 탭의 메모', like: true, reasons: [] }
		});
	} finally {
		release.resolve();
	}
	expect((await rejected).status()).toBe(412);
	const conflict = judgment(page).getByRole('alert');
	await expect(conflict).toContainText('다른 탭의 메모');
	await expect(memo(page)).toHaveValue('먼저 쓰던 메모');
	await expect(button(judgment(page), '판정 저장')).toBeDisabled();
	expect(writes).toHaveLength(1);
	await save(page, root, deck, button(judgment(page), '내 초안 저장'), { marks: { note: '먼저 쓰던 메모' } });
	expect(new Set(writes).size).toBe(2);
	await expect(button(judgment(page), '좋아요')).toHaveAttribute('aria-pressed', 'true');
	await expect(memo(other)).toHaveValue('먼저 쓰던 메모', { timeout: WAIT });

	await memo(page).fill('나중에 버릴 초안');
	await memo(other).fill('새 서버 값');
	await save(other, root, deck, button(judgment(other), '판정 저장'), { marks: { note: '새 서버 값' } });
	const latest = await head(root);
	await expect(conflict).toContainText('새 서버 값', { timeout: WAIT });
	await expect(memo(page)).toBeFocused();
	await expect(memo(page)).toHaveValue('나중에 버릴 초안');
	await button(judgment(page), '서버 값 사용').click();
	await expect(memo(page)).toHaveValue('새 서버 값');
	await expect(conflict).toHaveCount(0);
	expect(writes).toHaveLength(2);
	expect(await head(root)).toBe(latest);
});

test('서버가 본문을 거절하면 초안을 유지하고 다른 항목을 본 뒤 수정해서 다시 시도할 수 있다', async ({ page, library }) => {
	const { root } = library.repo;
	const hub = await library.start();
	await page.goto(hub.url + FOURTH);
	const original = await head(root);
	const long = '메모'.repeat(11_000);
	await memo(page).fill(long);
	const response = page.waitForResponse((r) => r.url() === resource(page, deck) && r.request().method() === 'PUT');
	await button(judgment(page), '판정 저장').click();
	expect((await response).status()).toBe(413);
	await expect(judgment(page).getByRole('alert')).toContainText('요청 본문이 너무 큽니다.', { timeout: WAIT });
	await tile(page, SITE).click();
	await expect(memo(page)).toHaveValue('');
	await tile(page, DECK).click();
	await expect(memo(page)).toHaveValue(long);
	expect(await head(root)).toBe(original);
	await memo(page).fill('길이를 줄인 메모');
	await save(page, root, deck, button(judgment(page), '다시 시도'), { marks: { note: '길이를 줄인 메모' } });
});

test('열어 둔 덱의 4쪽과 메모·초점은 실험 반영 알림 뒤에도 남고 바뀐 판을 직접 고른다', async ({ page, library }) => {
	const { repo } = library;
	const draft = await repo.addWorktree('proposed', 'proposed');
	const file = join(draft, 'library', deck + '.json');
	const item = JSON.parse(await readFile(file, 'utf8'));
	item.title = '다시 본 세포 자동자';
	item.marks = { note: '반영한 메모' };
	await writeFile(file, JSON.stringify(item));
	await gitIn(draft)('commit', '-qam', '읽는 순서와 판정');
	const hub = await library.start();
	await page.goto(hub.url + FOURTH);
	await memo(page).fill('화면에 남을 초안');
	await cli(hub.url, dirname(repo.root), 'land', 'proposed');
	await expect(page.getByRole('complementary', { name: item.title })).toBeVisible({ timeout: WAIT });
	await expect(judgment(page).getByRole('alert')).toContainText('반영한 메모');
	await expect(memo(page)).toBeFocused();
	await expect(memo(page)).toHaveValue('화면에 남을 초안');
	await expect(button(detail(page), '4쪽')).toHaveAttribute('aria-pressed', 'true');
	await expect(page).toHaveURL(hub.url + FOURTH);
	await button(judgment(page), '서버 값 사용').click();
	await expect(memo(page)).toHaveValue('반영한 메모');
});

test('허브 소유로 복원한 실험만 저장하고 파일 인수 뒤와 외부 작업 공간에서는 읽기만 한다', async ({ page, library }) => {
	const { repo } = library;
	const home = dirname(repo.root);
	// 보관본은 별도 기기 저장소의 실제 바이트를 검증해야 복원된다.
	await cp(join(repo.root, 'media/objects'), join(deviceMedia(repo.root), 'objects'), { recursive: true });
	const initial = await head(repo.root);
	const outside = await repo.addWorktree('outside', 'outside');
	const hub = await library.start();
	const command = (...args: string[]) => cli(hub.url, home, ...args);
	const created = await command('try', 'paper');
	const root = /^작업 사본 (.+)$/m.exec(created)?.[1];
	if (!root) throw new Error(created);
	const preview = await command('drop', 'paper', '--preview');
	const token = /--confirm ([a-f0-9]{64})/.exec(preview)?.[1];
	if (!token) throw new Error(preview);
	const archived = await command('drop', 'paper', '--confirm', token);
	const archive = /restore (refs\/hub\/trash\/\S+) ([a-f0-9]+)/.exec(archived);
	if (!archive) throw new Error(archived);
	await command('restore', archive[1], archive[2]);
	await page.goto(hub.url + '/w/paper' + FOURTH);
	await memo(page).fill('실험에만 남긴다');
	await save(page, root, deck, button(judgment(page), '판정 저장'), { marks: { note: '실험에만 남긴다' } });
	const saved = await head(root);
	await command('try', 'paper');
	await page.reload();
	await readOnly(page);
	await expect(memo(page)).toHaveValue('실험에만 남긴다');
	await page.goto(hub.url + '/w/outside' + FOURTH);
	await readOnly(page);
	await expect(memo(page)).toHaveValue('');
	// 목록만으로는 쓰기 권한을 확정할 수 없다. 라이브 항목의 실제 판이 올 때까지 입력은 잠겨 있다.
	const live = page.waitForResponse(hub.url + '/api/library/' + deck);
	await page.goto(hub.url + FOURTH);
	expect((await live).status()).toBe(200);
	await expect(memo(page)).toBeEnabled();
	await expect(memo(page)).toHaveValue('');
	expect(await head(root)).toBe(saved);
	expect(await head(outside)).toBe(initial);
	expect(await head(repo.root)).toBe(initial);
});

test('허브 자체와 같은 Git의 연결된 main에는 판정·진술 쓰기가 열리지 않는다', async ({ page, library }) => {
	const { repo } = library;
	const { root, git } = repo;
	// 운영 체크아웃은 건드리지 않는다. 배포 파일 자신의 실제 경로를 허브 루트로 읽도록 임시 리포에 설치한다.
	await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'presentation-hub', private: true, type: 'module' }));
	await writeFile(join(root, '.gitignore'), 'node_modules/\nbuild/\n/src\n');
	await git('commit', '-qam', '허브와 참고를 같은 Git에 둔다');
	const initial = await head(root);
	await cp(join(HUB, 'build'), join(root, 'build'), { recursive: true });
	await symlink(join(HUB, 'src'), join(root, 'src'), 'dir');
	await symlink(join(HUB, 'node_modules'), join(dirname(root), 'node_modules'), 'dir');
	const entry = join(root, 'build/index.js');
	for (const content of [root, join(dirname(root), 'linked')]) {
		if (content !== root) {
			await git('branch', '-m', 'base');
			await git('worktree', 'add', '-qb', 'main', content, 'base');
		}
		// 첫 스크립트를 노드 진입점으로 쓴다. startHub가 뒤에 붙이는 기본 경로는 인수로만 남는다.
		const hub = await library.start(content, [entry]);
		await page.goto(hub.url + FOURTH);
		await readOnly(page);
		expect(hub.output()).toContain('same-repository');
		expect(await head(content)).toBe(initial);
		expect(await gitIn(content)('status', '--porcelain')).toBe('');
		await page.goto('about:blank');
		await hub.close();
	}
});

test('서버가 복구 기록 때문에 503을 보내면 항목별 초안을 그대로 두고 다시 읽기만 한다', async ({ page, library }) => {
	const { root } = library.repo;
	const hub = await library.start();
	let offline = true;
	await page.route('**/events', (route) => offline ? route.fulfill({ status: 502, body: 'Bad Gateway' }) : route.continue());
	await page.goto(hub.url + FOURTH);
	const before = await head(root);
	const requests: string[] = [];
	page.on('request', (request) => {
		if (request.method() === 'PUT') requests.push(request.url());
	});
	await memo(page).fill('덱의 초안');
	await tile(page, SITE).click();
	await memo(page).fill('사이트의 초안');
	const journal = join(root, '.git/hub-write.json');
	await writeFile(journal, '{', { flag: 'wx' });
	// 끊겼던 알림이 이어지면 목록도 다시 읽는다. 항목보다 먼저 503을 받게 해 저장이 잠긴 때를 늘 만든다.
	offline = false;
	const banner = page.getByRole('alert').filter({ has: button(page, '다시 불러오기') }).filter({ hasText: '현재 상태를 확인할 수 없습니다.' });
	await expect(banner).toHaveCount(1, { timeout: WAIT });
	const url = resource(page, deck);
	const failed = page.waitForResponse(url);
	await tile(page, DECK).click();
	expect((await failed).status()).toBe(503);
	await expect(judgment(page).getByRole('alert')).toContainText('현재 상태를 확인할 수 없습니다.');
	await expect(memo(page)).toHaveValue('덱의 초안');
	await expect(button(judgment(page), '판정 저장')).toBeDisabled();
	await unlink(journal);
	await button(judgment(page), '다시 불러오기').click();
	await expect(button(judgment(page), '판정 저장')).toBeEnabled({ timeout: WAIT });
	await expect(banner).toHaveCount(0);
	await expect(memo(page)).toHaveValue('덱의 초안');
	await tile(page, SITE).click();
	await expect(memo(page)).toHaveValue('사이트의 초안');
	expect(requests).toEqual([]);
	expect(await head(root)).toBe(before);
});

test.describe('좁은 화면에서 참고 주소 열기', () => {
	test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, colorScheme: 'dark', reducedMotion: 'reduce' });

	test('바로 연 4쪽과 늦게 다시 읽은 4쪽의 제목이 보이고 다른 항목의 알림은 메모 커서를 옮기지 않는다', async ({ page, library }) => {
		const hub = await library.start();
		const heading = page.getByRole('heading', { name: TITLE, exact: true });
		// DOM에 있어도 격자 아래 화면 밖에 있거나 고정 머리줄이 덮은 제목은 읽을 수 없다.
		async function visibleTitle(step: string) {
			await expect(button(detail(page), '4쪽')).toHaveAttribute('aria-pressed', 'true');
			await loaded(detail(page).getByRole('img'));
			const position = await heading.evaluate(async (node) => {
				await document.fonts.ready;
				await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
				const { top, bottom, left, width, height } = node.getBoundingClientRect();
				const center = document.elementFromPoint(left + width / 2, top + height / 2);
				return { top, bottom, height: innerHeight, visible: top >= 0 && bottom <= innerHeight && node.contains(center) };
			});
			expect.soft(position.visible, step + ' ' + JSON.stringify(position)).toBe(true);
		}
		await page.goto(hub.url + FOURTH);
		await visibleTitle('새 탭');
		// 문서가 준비되고도 목록이 오지 않은 상태를 만든 뒤 실제 응답을 그대로 보낸다.
		const ready = Promise.withResolvers<void>();
		await page.route(hub.url + '/api/library', async (route) => {
			await ready.promise;
			await route.continue();
		});
		try {
			await page.reload({ waitUntil: 'domcontentloaded' });
			await expect(page.getByText(/참고 목록을 불러오는 중/)).toBeVisible();
			await expect(heading).toHaveCount(0);
		} finally {
			ready.resolve();
		}
		await visibleTitle('목록 응답 뒤');
		const field = memo(page);
		await field.fill('읽던 곳에 남을 초안');
		await field.press('ArrowLeft');
		await field.evaluate((el) => el.scrollIntoView({ block: 'center' }));
		const cursor = () => field.evaluate((el: HTMLTextAreaElement) => ({
			start: el.selectionStart, end: el.selectionEnd, top: el.getBoundingClientRect().top
		}));
		await expect(field).toBeInViewport({ ratio: 1 });
		const before = await cursor();
		const other = await page.context().newPage();
		await other.goto(hub.url + '/library?item=' + SITE);
		await button(judgment(other), '좋아요').click();
		await save(other, library.repo.root, site, button(judgment(other), '판정 저장'), { marks: { like: true, reasons: [] } });
		await expect(tile(page, SITE)).toContainText('좋아요', { timeout: WAIT });
		await expect(field).toBeFocused();
		await expect(field).toHaveValue('읽던 곳에 남을 초안');
		await expect(field).toBeInViewport({ ratio: 1 });
		expect(await cursor()).toEqual(before);
		await expect(page).toHaveURL(hub.url + FOURTH);
	});
});

for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
	test(`${viewport.width}px 창에서 이름만으로 묶음을 만들어 보던 쪽을 넣고, 빼도 되돌리기가 판정 칸을 가리지 않는다`, async ({ page, library }) => {
		const { repo } = library;
		const hub = await library.start();
		await page.setViewportSize(viewport);
		await page.goto(hub.url + '/library?item=' + DECK + '&piece=page-4');
		const box = page.getByRole('region', { name: '묶음', exact: true });
		const members = async () => {
			const response = await page.request.get(hub.url + '/api/library/sets/cover');
			return response.ok() ? (await response.json()).members : null;
		};
		await box.getByLabel('넣을 묶음').selectOption('새 묶음');
		await box.getByLabel('새 묶음 이름').fill('Cover');
		await page.keyboard.press('Enter');
		const out = box.getByRole('button', { name: '「Cover」에서 4쪽 빼기' });
		await expect(out).toBeVisible({ timeout: WAIT });
		expect(await members()).toEqual([{ item: DECK, piece: 'page-4' }]);
		await expect(box.getByLabel('넣을 묶음')).toHaveValue('cover');
		await out.click();
		const undo = page.getByRole('button', { name: '되돌리기' });
		await expect(undo).toBeVisible({ timeout: WAIT });
		expect(await members()).toEqual([]);
		// 알림이 떠 있는 동안에도 항목을 넘길 수 있고, 다른 항목을 보면서 되돌린다.
		await button(page, '다음 항목').click();
		await expect(page).not.toHaveURL(new RegExp('item=' + DECK));
		await undo.click();
		await expect.poll(members, { timeout: WAIT }).toEqual([{ item: DECK, piece: 'page-4' }]);
		expect(await repo.git('status', '--porcelain')).toBe('');
	});
}
