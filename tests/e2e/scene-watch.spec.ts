import { randomBytes } from 'node:crypto';
import { mkdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Frame, type Page } from '@playwright/test';
import { copyExampleContent, tempDir } from '../helpers/build.ts';
import { copyFixtureContent, realContentRoot, realWorkspaceRoot } from '../helpers/content.ts';
import { contentRepo } from '../helpers/content-repo.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { themeCss } from '../helpers/theme.ts';
import { worktreeChanges, worktreeSnapshot, type WorktreeSnapshot } from '../helpers/worktree.ts';

// 서버를 한 번 띄우고 내용을 고치며 본다. 서버는 시험 사이에 다시 띄우지 않는다.
// 내용은 리포 밖 복사본이다. @real 시험만 HUB_TEST_CONTENT 가 있으면 그 폴더에서 돌고, 제 이름(hub-test-<무작위>)으로
// 더한 장면만 다룬 뒤 지운다. 있는 장면(media-card)을 고치는 시험은 언제나 복사본에서 돈다.
// 실제 내용으로 돌 때는 허브를 띄우기 전과 닫은 뒤의 워크트리(추적하지 않는 파일과 git status 포함)가 같아야 한다.
// HUB_TEST_CONTENT 와 함께 HUB_TEST_WORKSPACE(같은 리포의 다른 워크트리)를 주면, 걸린 시간을 그 작업 공간 화면에서도 재고
// 그 워크트리에도 같은 약속을 지킨다.

const DOT_PNG = fileURLToPath(new URL('../fixtures/media/dot.png', import.meta.url));
const LATENCY = fileURLToPath(new URL('../../reports/watch-latency.json', import.meta.url));
const WAIT = 45_000;

type Site = { hub: Hub; root: string; close(): Promise<void> };

async function openSite(kind: 'fixture' | 'example' | 'real'): Promise<Site> {
	const real = realContentRoot();
	const content =
		kind === 'real' && real !== undefined
			? { root: real, cleanup: async () => {} }
			: kind === 'example'
				? await copyExampleContent()
				: await copyFixtureContent();
	// 허브가 뜨지 못하면 방금 만든 내용 사본을 치우고 던진다. 뜨면 close() 가 함께 치운다
	let hub: Hub;
	try {
		hub = await startHub({ content: content.root });
	} catch (error) {
		await content.cleanup();
		throw error;
	}
	return {
		hub,
		root: content.root,
		close: async () => {
			await hub.close();
			await content.cleanup();
		}
	};
}

// ---------- 시험용 장면 ----------

const OWN = /^hub-test-[0-9a-f]{8}$/;
const ownId = (): string => `hub-test-${randomBytes(4).toString('hex')}`;
const sceneDir = (root: string, id: string): string => join(root, 'scenes', id);

const sceneTs = (id: string): string =>
	[
		"import { defineScene, text } from '@presentation-hub/scene-kit';",
		'',
		'export default defineScene({',
		`\tid: '${id}',`,
		'\tversion: 1,',
		"\tname: '감시 시험',",
		"\tkind: 'slide',",
		"\tprops: { title: text({ label: '제목' }) }",
		'});',
		''
	].join('\n');

const sceneSvelte = (word: string): string =>
	[
		'<script lang="ts">',
		"\timport type { SceneInput } from '@presentation-hub/scene-kit';",
		'',
		'\tlet { props }: SceneInput = $props();',
		'</script>',
		'',
		`<p class="probe">${word} {props.title}</p>`,
		''
	].join('\n');

const BROKEN = '<p>깨짐</p>\n</div>\n';

// 빌드는 되지만 플레이어가 올리다 던지는 장면
const THROWN = '제목 칸의 값이 비어 있어 그릴 수 없습니다.';
const THROWING = ['<script lang="ts">', `\tthrow new Error('${THROWN}');`, '</script>', '', '<p>그리지 않는다</p>', ''].join('\n');

async function writeScene(root: string, id: string, word: string): Promise<void> {
	const dir = sceneDir(root, id);
	await mkdir(dir, { recursive: true });
	await writeFile(join(dir, 'scene.ts'), sceneTs(id));
	await writeFile(join(dir, 'preview.json'), '{ "title": "미리보기" }\n');
	await writeFile(join(dir, 'Scene.svelte'), sceneSvelte(word));
}

async function removeOwn(root: string, id: string): Promise<void> {
	if (!OWN.test(id)) throw new Error(`시험이 더한 장면이 아니다: ${id}`);
	await rm(sceneDir(root, id), { recursive: true, force: true });
}

// ---------- 화면 ----------

const item = (page: Page, id: string) => page.locator(`[data-testid="scene-item"][data-scene-id="${id}"]`);
const playerElement = (page: Page) => page.getByTestId('scene-player');
const player = (page: Page) => page.frameLocator('[data-testid="scene-player"]');
const generationOf = async (page: Page): Promise<string> =>
	(await page.getByTestId('scene-list').getAttribute('data-generation')) ?? '';

async function playerFrame(page: Page): Promise<Frame> {
	const frame = await (await playerElement(page).elementHandle())?.contentFrame();
	if (frame === null || frame === undefined) throw new Error('플레이어 문서가 없다');
	return frame;
}

/** 플레이어 창에 표식을 심는다. 같은 문서가 그대로면 표식이 남는다 */
async function markDocument(page: Page): Promise<string> {
	const token = randomBytes(8).toString('hex');
	await (await playerFrame(page)).evaluate((t) => {
		Reflect.set(window, 'phDocumentMark', t);
	}, token);
	return token;
}

const documentMark = async (page: Page): Promise<unknown> =>
	(await playerFrame(page)).evaluate(() => Reflect.get(window, 'phDocumentMark'));

/** 장면 화면(라이브의 /scenes/ 나 작업 공간의 /w/<이름>/scenes/)을 열고 첫 장면이 보일 때까지 기다린다 */
async function openScenesAt(page: Page, url: string): Promise<void> {
	await page.goto(url);
	await expect(page.getByTestId('scene-item').first()).toBeVisible({ timeout: WAIT });
}

const openScenes = (page: Page, site: Site): Promise<void> => openScenesAt(page, `${site.hub.url}/scenes/`);

/**
 * 워크트리 하나를 작업 공간으로 연 장면 화면의 주소. 이름은 워크트리 폴더(링크를 푼 경로)의 이름이다.
 * 허브가 그 워크트리를 작업 공간으로 내지 않으면 무엇을 볼지 적어 던진다
 */
async function workspaceScenes(hub: Hub, worktree: string): Promise<string> {
	const name = basename(await realpath(worktree));
	const url = `${hub.url}/w/${encodeURIComponent(name)}/scenes/`;
	const response = await fetch(url);
	await response.body?.cancel();
	if (!response.ok) {
		throw new Error(
			`작업 공간 화면 /w/${name}/scenes/ 가 열리지 않는다(응답 ${response.status}). 허브가 ${worktree} 를 이름이 ${name} 인 작업 공간으로 내지 않는다. ` +
				'그 폴더가 허브의 내용 경로와 같은 리포의 다른 워크트리인지, 폴더 이름이 소문자·숫자를 하이픈으로 이은 꼴인지 본다'
		);
	}
	return url;
}

// ---------- 제 이름으로 더한 장면 ----------

test.describe('제 이름으로 더한 장면', () => {
	let site: Site;
	// 내용 뿌리에 더한 장면과, 실제 내용의 작업 공간 워크트리에 더한 장면. 시험이 중간에 끊겨도 afterAll 이 지운다
	const created = new Set<string>();
	const createdInWorkspace = new Set<string>();
	const ownIn =
		(made: Set<string>) =>
		(): string => {
			const id = ownId();
			made.add(id);
			return id;
		};
	const own = ownIn(created);

	// 실제 내용 워크트리와 실제 내용의 작업 공간 워크트리의 처음 모습. 실제 내용이 아니면 없다
	let started: WorktreeSnapshot | undefined;
	let startedWorkspace: WorktreeSnapshot | undefined;

	test.beforeAll(async () => {
		test.setTimeout(120_000);
		const real = realContentRoot();
		const workspace = realWorkspaceRoot();
		if (real !== undefined) started = await worktreeSnapshot(real);
		if (workspace !== undefined) startedWorkspace = await worktreeSnapshot(workspace);
		site = await openSite(real === undefined ? 'fixture' : 'real');
	});

	test.afterAll(async () => {
		// 지우기 하나, 허브 닫기, 워크트리 견주기 가운데 무엇이 실패해도 나머지를 끝까지 한다. 실패와 차이는 모아 두었다가 끝에 함께 던진다
		const failed: string[] = [];
		const attempt = async (what: string, run: () => Promise<void>): Promise<void> => {
			try {
				await run();
			} catch (error) {
				failed.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);
			}
		};
		const real = realContentRoot();
		const workspace = realWorkspaceRoot();
		for (const id of created) await attempt(`더한 장면 ${id} 지우기`, () => removeOwn(site.root, id));
		if (workspace !== undefined) {
			for (const id of createdInWorkspace) await attempt(`작업 공간에 더한 장면 ${id} 지우기`, () => removeOwn(workspace, id));
		}
		await attempt('허브 닫기', async () => {
			await site?.close();
		});
		if (real !== undefined && started !== undefined) {
			const before = started;
			await attempt('실제 내용 워크트리 견주기', async () => {
				const changes = worktreeChanges(before, await worktreeSnapshot(real));
				if (changes.length > 0) failed.push(`시험이 끝난 뒤 실제 내용 워크트리가 처음과 다르다:\n${changes.join('\n')}`);
			});
		}
		if (workspace !== undefined && startedWorkspace !== undefined) {
			const before = startedWorkspace;
			await attempt('실제 내용의 작업 공간 워크트리 견주기', async () => {
				const changes = worktreeChanges(before, await worktreeSnapshot(workspace));
				if (changes.length > 0) failed.push(`시험이 끝난 뒤 실제 내용의 작업 공간 워크트리가 처음과 다르다:\n${changes.join('\n')}`);
			});
		}
		if (failed.length > 0) throw new Error(failed.join('\n'));
	});

	test('장면 폴더를 더하면 목록에 나타난다', { tag: '@real' }, async ({ page }) => {
		await openScenes(page, site);
		const id = own();
		await writeScene(site.root, id, '더함');
		await expect(item(page, id)).toBeVisible({ timeout: WAIT });
	});

	test('Scene.svelte 의 글을 고치면 플레이어의 글이 바뀐다', { tag: '@real' }, async ({ page }) => {
		const id = own();
		await writeScene(site.root, id, '처음');
		await openScenes(page, site);
		await item(page, id).click({ timeout: WAIT });
		const probe = player(page).locator('.probe');
		await expect(probe).toHaveText('처음 미리보기');
		await writeFile(join(sceneDir(site.root, id), 'Scene.svelte'), sceneSvelte('고침'));
		await expect(probe).toHaveText('고침 미리보기', { timeout: WAIT });
	});

	test('폴더 이름과 scene.ts 의 id 를 함께 바꾸면 옛 id 가 사라지고 새 id 가 나타난다', { tag: '@real' }, async ({ page }) => {
		const before = own();
		const after = own();
		await writeScene(site.root, before, '옮김');
		await openScenes(page, site);
		await expect(item(page, before)).toBeVisible({ timeout: WAIT });
		await rename(sceneDir(site.root, before), sceneDir(site.root, after));
		await writeFile(join(sceneDir(site.root, after), 'scene.ts'), sceneTs(after));
		await expect(item(page, after)).toBeVisible({ timeout: WAIT });
		await expect(item(page, before)).toHaveCount(0);
		await expect(page.getByTestId('build-error')).toHaveCount(0, { timeout: WAIT });
	});

	test('폴더를 지우면 목록에서 사라진다', { tag: '@real' }, async ({ page }) => {
		const id = own();
		await writeScene(site.root, id, '지움');
		await openScenes(page, site);
		await expect(item(page, id)).toBeVisible({ timeout: WAIT });
		await removeOwn(site.root, id);
		await expect(item(page, id)).toHaveCount(0, { timeout: WAIT });
	});

	test('scene.ts 만 있는 폴더는 나타나지 않다가 Scene.svelte 를 더하면 나타난다', { tag: '@real' }, async ({ page }) => {
		await openScenes(page, site);
		const before = await generationOf(page);
		const id = own();
		await mkdir(sceneDir(site.root, id), { recursive: true });
		await writeFile(join(sceneDir(site.root, id), 'scene.ts'), sceneTs(id));
		// scene.ts 는 세대에 드는 파일이라 새 세대가 온다. 그 세대의 목록에 이 장면은 없다
		await expect(page.getByTestId('scene-list')).not.toHaveAttribute('data-generation', before, { timeout: WAIT });
		await expect(item(page, id)).toHaveCount(0);
		await writeFile(join(sceneDir(site.root, id), 'preview.json'), '{ "title": "미리보기" }\n');
		await writeFile(join(sceneDir(site.root, id), 'Scene.svelte'), sceneSvelte('채움'));
		await expect(item(page, id)).toBeVisible({ timeout: WAIT });
	});

	test('미리보기 값이 틀린 장면은 그림을 청하지 않고, 만들지 못한 그림과 다르게 그림이 없다고 알린다', { tag: '@real' }, async ({ page }) => {
		test.setTimeout(90_000);
		const id = own();
		const asked: string[] = [];
		page.on('request', (request) => { if (request.url().includes(`/scenes/${id}/thumbnail`)) asked.push(request.url()); });
		await writeScene(site.root, id, '그림');
		await writeFile(join(sceneDir(site.root, id), 'preview.json'), '{ "title": 3 }\n');
		await openScenes(page, site);
		const card = item(page, id);
		await expect(card).toBeVisible({ timeout: WAIT });
		await card.scrollIntoViewIfNeeded();
		await expect(card.locator('[data-picture="none"] svg')).toBeVisible();
		await expect(card).toHaveAccessibleDescription('미리보기 그림이 없습니다.');
		await expect(page.getByTestId('scene-item').locator('[data-picture="drawn"]').first()).toBeVisible({ timeout: WAIT });
		expect(asked).toEqual([]);
	});

	test(
		'같은 탭에서 문법이 깨진 장면을 저장하면 build-error 가 보이고 다른 장면은 그대로 그려지며, 고치면 build-error 가 사라진다',
		{ tag: '@real' },
		async ({ page }) => {
			const id = own();
			// 다른 장면도 시험이 더한다. 무엇을 그리는지 알아야 그대로 그려져 있는지 볼 수 있다
			const otherId = own();
			await writeScene(site.root, id, '정상');
			await writeScene(site.root, otherId, '다른');
			// 그림과 빌드가 함께 실패해도 두 설명을 모두 읽고, 복구한 설명만 걷는다.
			await page.route(`**/scenes/${id}/thumbnail*`, (route) => route.fulfill({ status: 503, body: '' }));
			await openScenes(page, site);
			const card = item(page, id);
			await expect(card).toBeVisible({ timeout: WAIT });
			await card.scrollIntoViewIfNeeded();
			await expect(card).toHaveAccessibleDescription('미리보기를 만들지 못했습니다.');
			await item(page, otherId).click({ timeout: WAIT });
			await expect(playerElement(page)).toHaveAttribute('data-mounted', otherId);
			const otherProbe = player(page).locator('.probe');
			await expect(otherProbe).toHaveText('다른 미리보기');
			const mark = await markDocument(page);

			await writeFile(join(sceneDir(site.root, id), 'Scene.svelte'), BROKEN);
			const error = page.getByTestId('build-error');
			await expect(error).toBeVisible({ timeout: WAIT });
			await expect(error.getByRole('heading')).toHaveText('빌드가 거절됐습니다.');
			await expect(error).toContainText('compile-failed');
			await expect(error).toContainText(`scenes/${id}/Scene.svelte`);
			await expect(error).toContainText('</div>');
			await expect(card).toHaveAccessibleDescription(/미리보기를 만들지 못했습니다\..*compile-failed/);
			expect(await error.textContent()).not.toContain(site.root);
			// 다른 장면은 그대로 그려져 있고, 같은 문서다
			await expect(playerElement(page)).toHaveAttribute('data-mounted', otherId);
			await expect(otherProbe).toHaveText('다른 미리보기');
			expect(await documentMark(page)).toBe(mark);

			const rejected = await generationOf(page);
			await writeFile(join(sceneDir(site.root, id), 'Scene.svelte'), sceneSvelte('고침'));
			await expect(error).toHaveCount(0, { timeout: WAIT });
			// 새 세대로 다시 그리기 전에 다른 장면을 고르면 응답을 모르는 문서를 버리고 새로 연다. 같은 문서인지는 다 그린 뒤에 본다
			await expect(page.getByTestId('scene-list')).not.toHaveAttribute('data-generation', rejected, { timeout: WAIT });
			await expect(playerElement(page)).toHaveAttribute('data-mounted', otherId);
			await card.click();
			await expect(card).toHaveAccessibleDescription('미리보기를 만들지 못했습니다.');
			await expect(player(page).locator('.probe')).toHaveText('고침 미리보기', { timeout: WAIT });
			expect(await documentMark(page)).toBe(mark);
		}
	);

	test('첫 장면이 아닌 장면을 골라 둔 채 새 세대가 와도 그 장면이 골라져 그려지고 주소에 남는다', { tag: '@real' }, async ({ page }) => {
		// 둘 중 뒤에 서는 장면을 고른다. 앞에 서는 장면이 있으니 첫 장면이 아니다
		const [early, later] = [own(), own()].toSorted();
		if (early === undefined || later === undefined) throw new Error('장면 id 가 둘이 아니다');
		await writeScene(site.root, early, '앞');
		await writeScene(site.root, later, '뒤');
		await openScenes(page, site);
		await expect(item(page, later)).toBeVisible({ timeout: WAIT });
		await expect(playerElement(page)).toHaveAttribute('data-mounted', /.+/);
		await expect(page.getByTestId('scene-item').first()).not.toHaveAttribute('data-scene-id', later);
		const chosenAddress = new RegExp(`[?&]scene=${later}$`);

		await item(page, later).click();
		await expect(playerElement(page)).toHaveAttribute('data-mounted', later);
		await expect(page).toHaveURL(chosenAddress);
		const before = await generationOf(page);

		await writeFile(join(sceneDir(site.root, later), 'Scene.svelte'), sceneSvelte('고침'));
		await expect(page.getByTestId('scene-list')).not.toHaveAttribute('data-generation', before, { timeout: WAIT });
		await expect(player(page).locator('.probe')).toHaveText('고침 미리보기', { timeout: WAIT });
		await expect(item(page, later)).toHaveAttribute('aria-pressed', 'true');
		await expect(page.locator('[data-testid="scene-item"][aria-pressed="true"]')).toHaveCount(1);
		await expect(playerElement(page)).toHaveAttribute('data-mounted', later);
		await expect(page).toHaveURL(chosenAddress);
	});

	test('그리지 못한 장면은 무대 바로 위의 알림에 장면 id 와 까닭을 보인다', { tag: '@real' }, async ({ page }) => {
		const id = own();
		await writeScene(site.root, id, '그림');
		await writeFile(join(sceneDir(site.root, id), 'Scene.svelte'), THROWING);
		try {
			await openScenes(page, site);
			await expect(item(page, id)).toBeVisible({ timeout: WAIT });
			await expect(playerElement(page)).toHaveAttribute('data-mounted', /.+/);
			await item(page, id).click();

			const failure = page.getByTestId('scene-failure');
			await expect(failure).toHaveText(`슬라이드를 그리지 못했습니다. ${id}: ${THROWN}`);
			await expect(failure).toHaveAttribute('role', 'status');
			await expect(playerElement(page)).not.toHaveAttribute('data-mounted');
			// 알림은 무대 칸의 위쪽, 무대보다 위에 있다
			const notice = await failure.boundingBox();
			const stage = await playerElement(page).boundingBox();
			expect(notice, '알림의 상자').not.toBeNull();
			expect(stage, '무대의 상자').not.toBeNull();
			const noticeBottom = (notice?.y ?? Number.NaN) + (notice?.height ?? Number.NaN);
			expect(noticeBottom, '알림의 아래 끝(px)').toBeLessThanOrEqual(stage?.y ?? Number.NaN);
		} finally {
			// 그리지 못하는 장면이 남으면 첫 장면이 되어 다른 시험의 첫 그림을 막는다
			await removeOwn(site.root, id);
		}
	});

	test('저장에서 화면까지 걸린 시간을 reports/watch-latency.json 에 적는다', { tag: '@real' }, async ({ page }) => {
		test.setTimeout(300_000);
		const key = realContentRoot() === undefined ? 'fixture' : 'real';
		const live = { url: `${site.hub.url}/scenes/`, root: site.root };
		const results: Record<string, Latency> = { [key]: await measure(page, live, own) };
		const workspace = realWorkspaceRoot();
		if (key === 'real' && workspace !== undefined) {
			// 실제 내용의 다른 워크트리를 같은 허브의 작업 공간 화면에서 잰다
			const at = { url: await workspaceScenes(site.hub, workspace), root: workspace };
			results['real-workspace'] = await measure(page, at, ownIn(createdInWorkspace));
		}
		// 기본 예제 내용의 복사본과, 임시 내용 리포의 워크트리를 연 작업 공간 화면도 잰다. 실제 내용을 도는 회차에서는 그 열쇠만 고친다
		if (key === 'fixture') {
			const example = await openSite('example');
			try {
				results.example = await measure(page, { url: `${example.hub.url}/scenes/`, root: example.root }, ownId);
			} finally {
				await example.close();
			}
			results.workspace = await measureWorkspace(page);
		}
		await writeLatency(results);
		for (const value of Object.values(results)) {
			for (const ms of [value.addMs, value.editMs, value.renameMs, value.deleteMs]) expect(ms).toBeGreaterThan(0);
		}
	});
});

// ---------- 걸린 시간 ----------

type Latency = { addMs: number; editMs: number; renameMs: number; deleteMs: number; scenes: number; measuredAt: string };

/** 파일을 쓰기 직전부터 화면의 DOM 이 바뀔 때까지(25ms 간격으로 확인) */
async function timed(page: Page, change: () => Promise<void>, done: string, arg: unknown): Promise<number> {
	const start = performance.now();
	await change();
	await page.waitForFunction(done, arg, { polling: 25, timeout: 60_000 });
	return Math.round(performance.now() - start);
}

const HAS_ITEM = `(id) => document.querySelector('[data-testid="scene-item"][data-scene-id="' + id + '"]') !== null`;
const NO_ITEM = `(id) => document.querySelector('[data-testid="scene-item"][data-scene-id="' + id + '"]') === null`;
const RENAMED = `([from, to]) => document.querySelector('[data-testid="scene-item"][data-scene-id="' + to + '"]') !== null && document.querySelector('[data-testid="scene-item"][data-scene-id="' + from + '"]') === null`;
const PROBE = `(text) => document.querySelector('[data-testid="scene-player"]')?.contentDocument?.querySelector('.probe')?.textContent === text`;

/** 잴 화면의 주소(url)와 파일을 쓰는 내용 뿌리(root) */
type Measured = { url: string; root: string };

async function measure(page: Page, at: Measured, newId: () => string): Promise<Latency> {
	await openScenesAt(page, at.url);
	const id = newId();
	const moved = newId();
	try {
		const addMs = await timed(page, () => writeScene(at.root, id, '잼'), `(${HAS_ITEM})(${JSON.stringify(id)})`, null);
		await item(page, id).click();
		await expect(player(page).locator('.probe')).toHaveText('잼 미리보기', { timeout: WAIT });
		const editMs = await timed(
			page,
			() => writeFile(join(sceneDir(at.root, id), 'Scene.svelte'), sceneSvelte('다시')),
			`(${PROBE})(${JSON.stringify('다시 미리보기')})`,
			null
		);
		const renameMs = await timed(
			page,
			async () => {
				await rename(sceneDir(at.root, id), sceneDir(at.root, moved));
				await writeFile(join(sceneDir(at.root, moved), 'scene.ts'), sceneTs(moved));
			},
			`(${RENAMED})(${JSON.stringify([id, moved])})`,
			null
		);
		// 시험이 만든 이름의 꼴(OWN)인 장면은 세지 않는다. 같은 묶음의 앞 시험이 더해 둔 것도 목록에 남아 있다. 그 꼴이 아니면
		// 이름이 같은 말로 시작해도 원래 있던 장면이라 센다
		const ids = await page.locator('[data-testid="scene-item"]').evaluateAll((items) => items.map((item) => item.getAttribute('data-scene-id') ?? ''));
		const scenes = ids.filter((sceneId) => !OWN.test(sceneId)).length;
		const deleteMs = await timed(page, () => removeOwn(at.root, moved), `(${NO_ITEM})(${JSON.stringify(moved)})`, null);
		return { addMs, editMs, renameMs, deleteMs, scenes, measuredAt: new Date().toISOString() };
	} finally {
		// 앞의 지우기가 실패해도 뒤의 것을 지운다
		try {
			await removeOwn(at.root, id);
		} finally {
			await removeOwn(at.root, moved);
		}
	}
}

/**
 * 임시 내용 리포(예제 내용)에 워크트리 하나를 더하고, 허브를 그 리포의 주 워크트리로 띄워 그 워크트리를 연 작업 공간 화면에서 잰다.
 * 재고 나면 허브와 리포를 지운다
 */
async function measureWorkspace(page: Page): Promise<Latency> {
	const repo = await contentRepo();
	let hub: Hub | undefined;
	try {
		const worktree = await repo.addWorktree('watch', 'watch');
		hub = await startHub({ content: repo.root });
		return await measure(page, { url: await workspaceScenes(hub, worktree), root: worktree }, ownId);
	} finally {
		try {
			await hub?.close();
		} finally {
			await repo.cleanup();
		}
	}
}

/** 있는 파일에서 제 열쇠만 고쳐 쓴다 */
async function writeLatency(results: Record<string, Latency>): Promise<void> {
	let existing: Record<string, unknown> = {};
	try {
		const parsed: unknown = JSON.parse(await readFile(LATENCY, 'utf8'));
		if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) existing = { ...parsed };
	} catch {
		existing = {};
	}
	await mkdir(dirname(LATENCY), { recursive: true });
	await writeFile(LATENCY, `${JSON.stringify({ ...existing, ...results }, null, '\t')}\n`);
}

// ---------- 링크인 내용 경로(복사본을 가리키는 링크) ----------

/**
 * 내용 복사본을 가리키는 링크를 다른 임시 폴더에 두고, 허브에 그 링크 경로를 내용 경로로 준다. root 도 링크 경로라
 * 시험은 파일을 링크를 거쳐 쓴다. close() 는 허브, 링크를 둔 폴더, 복사본을 모두 치운다. 허브가 뜨지 못해도 치운다
 */
async function openLinkedSite(): Promise<Site> {
	const content = await copyFixtureContent();
	let linkDir: { dir: string; cleanup(): Promise<void> } | undefined;
	const cleanup = async (): Promise<void> => {
		try {
			await linkDir?.cleanup();
		} finally {
			await content.cleanup();
		}
	};
	try {
		linkDir = await tempDir('ph-link-');
		const root = join(linkDir.dir, 'content');
		await symlink(content.root, root, 'dir');
		const hub = await startHub({ content: root });
		return {
			hub,
			root,
			close: async () => {
				try {
					await hub.close();
				} finally {
					await cleanup();
				}
			}
		};
	} catch (error) {
		await cleanup();
		throw error;
	}
}

test.describe('링크인 내용 경로', () => {
	let site: Site;

	test.beforeAll(async () => {
		test.setTimeout(120_000);
		site = await openLinkedSite();
	});

	test.afterAll(async () => {
		await site?.close();
	});

	test('내용 경로가 링크인 허브에서 더하기·고치기·이름 바꾸기·지우기가 화면에 따라온다', async ({ page }) => {
		// 한 시험이 네 번의 반영을 차례로 기다린다
		test.setTimeout(120_000);
		const id = ownId();
		const moved = ownId();
		await openScenes(page, site);

		// 더한다
		await writeScene(site.root, id, '링크');
		await expect(item(page, id)).toBeVisible({ timeout: WAIT });
		await item(page, id).click();
		const probe = player(page).locator('.probe');
		await expect(probe).toHaveText('링크 미리보기', { timeout: WAIT });

		// 고친다
		await writeFile(join(sceneDir(site.root, id), 'Scene.svelte'), sceneSvelte('고침'));
		await expect(probe).toHaveText('고침 미리보기', { timeout: WAIT });

		// 폴더 이름과 scene.ts 의 id 를 함께 바꾼다
		await rename(sceneDir(site.root, id), sceneDir(site.root, moved));
		await writeFile(join(sceneDir(site.root, moved), 'scene.ts'), sceneTs(moved));
		await expect(item(page, moved)).toBeVisible({ timeout: WAIT });
		await expect(item(page, id)).toHaveCount(0);
		await expect(page.getByTestId('build-error')).toHaveCount(0, { timeout: WAIT });

		// 지운다
		await removeOwn(site.root, moved);
		await expect(item(page, moved)).toHaveCount(0, { timeout: WAIT });
	});
});

// ---------- 있는 장면을 고치는 시험(언제나 복사본) ----------

const mediaCardSvelte = (o: { prefix: string; colored: boolean }): string =>
	[
		'<script lang="ts">',
		"\timport { mediaUrl, type SceneInput } from '@presentation-hub/scene-kit';",
		'',
		'\tlet { props, canvas }: SceneInput = $props();',
		'',
		"\tconst title = $derived(typeof props.title === 'string' ? props.title : '');",
		"\tconst image = $derived(typeof props.image === 'string' ? mediaUrl(props.image) : '');",
		'</script>',
		'',
		'<figure class="media-card" style:width="{canvas.width}px" style:height="{canvas.height}px">',
		'\t<img src={image} alt="" width="240" height="240" />',
		`\t<figcaption class="caption">${o.prefix}{title}</figcaption>`,
		'</figure>',
		'',
		'<style>',
		'\t.media-card {',
		'\t\tmargin: 0;',
		'\t\tdisplay: grid;',
		'\t\tplace-content: center;',
		'\t\tjustify-items: center;',
		'\t\tgap: 32px;',
		'\t}',
		'',
		'\t.caption {',
		'\t\tfont-size: 48px;',
		...(o.colored ? ['\t\tcolor: rgb(200, 30, 30);'] : []),
		'\t}',
		'</style>',
		''
	].join('\n');

test.describe('매체를 쓰는 장면을 고친다', () => {
	let site: Site;

	test.beforeAll(async () => {
		test.setTimeout(120_000);
		site = await openSite('fixture');
	});

	test.afterAll(async () => {
		await site?.close();
	});

	const mediaCard = (): string => join(sceneDir(site.root, 'media-card'), 'Scene.svelte');

	async function openMediaCard(page: Page, start: { prefix: string; colored: boolean }): Promise<void> {
		// /media/ 를 내주는 서버 쪽은 2단계다. 시험이 작은 PNG 로 답한다
		await page.route('**/media/*', (route) => route.fulfill({ path: DOT_PNG, contentType: 'image/png' }));
		await writeFile(mediaCard(), mediaCardSvelte(start));
		await openScenes(page, site);
		await item(page, 'media-card').click();
		await expect(player(page).locator('.caption')).toHaveText(`${start.prefix}점 하나`, { timeout: WAIT });
		await expect(playerElement(page)).toHaveAttribute('data-mounted', 'media-card');
	}

	const decodedWidth = async (page: Page): Promise<number> =>
		player(page)
			.locator('img')
			.evaluate(async (img: HTMLImageElement) => {
				await img.decode();
				return img.naturalWidth;
			});

	test('매체를 쓰는 장면(media-card)의 글을 고쳐 새 세대가 와도 같은 플레이어 문서에서 그림이 디코딩되고 고친 글이 보인다', async ({
		page
	}) => {
		await openMediaCard(page, { prefix: '', colored: true });
		expect(await decodedWidth(page)).toBeGreaterThan(0);
		const mark = await markDocument(page);
		const before = await generationOf(page);

		await writeFile(mediaCard(), mediaCardSvelte({ prefix: '그림: ', colored: true }));
		await expect(player(page).locator('.caption')).toHaveText('그림: 점 하나', { timeout: WAIT });
		expect(await generationOf(page)).not.toBe(before);
		expect(await documentMark(page)).toBe(mark);
		expect(await decodedWidth(page)).toBeGreaterThan(0);
		await expect(player(page).locator('img')).toHaveAttribute('src', /^\/media\/[0-9a-f]{64}$/);
	});

	test('그때 장면의 JS·CSS 는 새 세대의 주소(/g/<새 id>/…)에서 받는다', async ({ page }) => {
		await openMediaCard(page, { prefix: '', colored: true });
		const requested: string[] = [];
		page.on('request', (request) => requested.push(new URL(request.url()).pathname));

		await writeFile(mediaCard(), mediaCardSvelte({ prefix: '둘째: ', colored: true }));
		await expect(player(page).locator('.caption')).toHaveText('둘째: 점 하나', { timeout: WAIT });
		const generation = await generationOf(page);
		expect(generation).toMatch(/^[0-9a-f]{16}$/);

		const sceneJs = requested.filter((p) => /\/scenes\/media-card-[^/]+\.js$/.test(p));
		expect(sceneJs.length).toBeGreaterThan(0);
		for (const path of sceneJs) expect(path.startsWith(`/g/${generation}/`)).toBe(true);
		const css = requested.filter((p) => p.endsWith('.css'));
		expect(css.length).toBeGreaterThan(0);
		for (const path of css) expect(path.startsWith(`/g/${generation}/`)).toBe(true);
		// 문서에 걸린 장면 스타일도 새 세대의 것뿐이다
		const sceneLinks = await (await playerFrame(page)).evaluate(() =>
			[...document.querySelectorAll('link[data-scene-style]')].map(
				(l) => new URL(l.getAttribute('href') ?? '', location.href).pathname
			)
		);
		expect(sceneLinks.length).toBeGreaterThan(0);
		for (const path of sceneLinks) expect(path.startsWith(`/g/${generation}/`)).toBe(true);
	});

	test('장면 CSS 에서 색 규칙을 지워 저장하면 같은 플레이어 문서에서 그 요소의 계산된 색이 바뀐다', async ({ page }) => {
		await openMediaCard(page, { prefix: '색: ', colored: true });
		const caption = player(page).locator('.caption');
		const color = (): Promise<string> => caption.evaluate((el) => getComputedStyle(el).color);
		expect(await color()).toBe('rgb(200, 30, 30)');
		const mark = await markDocument(page);

		await writeFile(mediaCard(), mediaCardSvelte({ prefix: '색: ', colored: false }));
		await expect.poll(color, { timeout: WAIT }).not.toBe('rgb(200, 30, 30)');
		expect(await documentMark(page)).toBe(mark);
	});
});

// ---------- 새 세대의 테마 글꼴(예제 내용의 복사본) ----------

/** 플레이어 문서에 부트 값(#ph-boot)을 넣어 글꼴 한도를 줄인다. 한도를 기다리는 시간을 당긴다 */
const FONT_TIMEOUT_MS = 1000;
async function shortFontTimeout(page: Page): Promise<void> {
	await page.route('**/player.html', async (route) => {
		const response = await route.fetch();
		const boot = `<script type="application/json" id="ph-boot">${JSON.stringify({ mode: 'embed', fontTimeoutMs: FONT_TIMEOUT_MS })}</script>`;
		await route.fulfill({ response, body: (await response.text()).replace('</head>', `${boot}</head>`) });
	});
}

test.describe('새 세대의 테마 글꼴 하나가 한도 안에 오지 않는다', () => {
	let site: Site;

	test.beforeAll(async () => {
		test.setTimeout(120_000);
		site = await openSite('example');
	});

	test.afterAll(async () => {
		await site?.close();
	});

	test('한도에서 뗀 @font-face 는 장면을 올린 뒤에도 돌아오지 않는다. 읽어 둔 테마 스타일의 시트를 그대로 쓴다', async ({ page }) => {
		await shortFontTimeout(page);
		await openScenes(page, site);
		await item(page, 'title').click();
		await expect(playerElement(page)).toHaveAttribute('data-mounted', 'title');
		const before = await generationOf(page);
		const frame = await playerFrame(page);
		// 문서의 글꼴 목록 밖에서 받는 굵기 600(새 세대의 테마 스타일을 효력 없이 읽어 둔 동안 받는 것)은 받기가 끝나지 않는다.
		// 요청은 가로채지 않는다. 새 장면 스타일이 걸릴 때 읽어 둔 테마 스타일의 시트와 그 규칙 수를 적어 둔다
		const shownTitle = await frame.evaluateHandle(() => {
			const load = FontFace.prototype.load;
			Object.defineProperty(FontFace.prototype, 'load', {
				configurable: true,
				value: function (this: FontFace): Promise<FontFace> {
					if (this.weight === '600' && !document.fonts.has(this)) return new Promise<FontFace>(() => {});
					return load.call(this);
				}
			});
			const observer = new MutationObserver((records) => {
				const added = records.flatMap((record) => [...record.addedNodes]);
				if (!added.some((node) => node instanceof HTMLLinkElement && node.dataset.sceneStyle !== undefined)) return;
				const held = [...document.querySelectorAll<HTMLLinkElement>('link[data-theme-style="default"]')].at(-1);
				const sheet = held?.sheet ?? null;
				if (sheet === null) return;
				observer.disconnect();
				Reflect.set(window, 'phHeldTheme', { sheet, rules: sheet.cssRules.length });
			});
			observer.observe(document.head, { childList: true });
			return document.querySelector('.ph-stage > .ph-theme h1');
		});

		// 장면 하나를 더해 감시가 새 세대를 짓게 한다. 고른 장면(title)은 새 세대의 주소로 다시 올라온다
		await writeScene(site.root, ownId(), '세대');
		await expect(page.getByTestId('scene-list')).not.toHaveAttribute('data-generation', before, { timeout: WAIT });
		await frame.evaluate(
			(node) =>
				new Promise<void>((resolve) => {
					if (node === null || !node.isConnected) return resolve();
					const observer = new MutationObserver(() => {
						if (node.isConnected) return;
						observer.disconnect();
						resolve();
					});
					observer.observe(document, { childList: true, subtree: true });
				}),
			shownTitle
		);
		await expect(playerElement(page)).toHaveAttribute('data-mounted', 'title');
		// 두 프레임과 문서의 글꼴 준비를 지난 뒤에 본다(WebKit 은 효력을 얻은 @font-face 를 다음 그리기에서 글꼴 목록에 넣는다)
		const seen = await frame.evaluate(async () => {
			await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
			await document.fonts.ready;
			const held: unknown = Reflect.get(window, 'phHeldTheme');
			const links = [...document.querySelectorAll<HTMLLinkElement>('link[data-theme-style="default"]')];
			const sheet = links[0]?.sheet ?? null;
			return {
				links: links.length,
				same: typeof held === 'object' && held !== null && Reflect.get(held, 'sheet') === sheet,
				rules: [typeof held === 'object' && held !== null ? Reflect.get(held, 'rules') : null, sheet?.cssRules.length ?? null],
				weights: [...document.fonts]
					.filter((face) => face.family.replace(/["']/g, '') === 'default__pretendard')
					.map((face) => face.weight)
					.sort()
			};
		});
		// 뗀 600 은 문서의 글꼴 목록에 없고, 걸린 시트는 읽어 둔 그 시트이며 규칙 수도 같다
		const kept = seen.rules[0];
		expect(typeof kept).toBe('number');
		expect(seen).toEqual({ links: 1, same: true, rules: [kept, kept], weights: ['400', '700'] });
	});
});

// ---------- 걸린 테마(예제 내용의 복사본) ----------

test.describe('테마 정적 검사에 걸린 테마', () => {
	let site: Site;
	// 계약 이름 하나씩을 빼 정적 검사에 걸리는 테마 둘
	const BROKEN_THEMES = [
		{ id: 'no-accent', omit: '--color-accent' },
		{ id: 'no-surface', omit: '--color-surface' }
	];
	const themeFile = (root: string, id: string): string => join(root, 'themes', id, 'theme.css');
	const themeErrorsButton = (page: Page) => page.locator('header').getByRole('button', { name: /^테마 오류/ });

	test.beforeAll(async () => {
		test.setTimeout(120_000);
		// 허브를 띄우기 전에 걸린 테마를 넣어, 첫 세대부터 테마 오류가 있다
		const content = await copyExampleContent();
		try {
			for (const theme of BROKEN_THEMES) {
				await mkdir(dirname(themeFile(content.root, theme.id)), { recursive: true });
				await writeFile(themeFile(content.root, theme.id), themeCss(theme.id, '', [theme.omit]));
			}
			const hub = await startHub({ content: content.root });
			site = {
				hub,
				root: content.root,
				close: async () => {
					await hub.close();
					await content.cleanup();
				}
			};
		} catch (error) {
			await content.cleanup();
			throw error;
		}
	});

	test.afterAll(async () => {
		await site?.close();
	});

	test('걸린 테마가 있는 세대에서 머리줄에 테마 오류가 보이고, 대화창이 테마·규칙·글을 보인다', async ({ page }) => {
		await openScenes(page, site);
		// 장면 화면은 목록의 첫 장면을 그린다
		await expect(playerElement(page)).toHaveAttribute('data-mounted', 'big-number');
		const button = themeErrorsButton(page);
		await expect(button).toHaveText('테마 오류 2건');

		// 키보드로 연다. Safari 는 누른 단추에 초점을 주지 않아, 마우스로 열면 돌아올 초점이 없다
		await button.focus();
		await page.keyboard.press('Enter');
		const dialog = page.getByRole('dialog', { name: '테마 오류' });
		await expect(dialog).toBeVisible();
		const rows = dialog.getByTestId('theme-error');
		await expect(rows).toHaveCount(2);
		for (const [i, theme] of BROKEN_THEMES.entries()) {
			const row = rows.nth(i);
			await expect(row.getByTestId('theme-error-theme')).toHaveText(theme.id);
			await expect(row.getByTestId('theme-error-rule')).toHaveText('theme-contract');
			await expect(row.getByTestId('theme-error-message')).toContainText(theme.omit);
		}
		expect(await dialog.textContent()).not.toContain(site.root);

		// 닫으면 초점이 단추로 돌아온다
		await page.keyboard.press('Escape');
		await expect(dialog).toHaveCount(0);
		await expect(button).toBeFocused();
	});

	test('걸린 테마를 고치면 테마 오류 단추가 사라진다', async ({ page }) => {
		await openScenes(page, site);
		const button = themeErrorsButton(page);
		await expect(button).toHaveText('테마 오류 2건');
		const before = await generationOf(page);

		// 하나를 고치면 새 세대가 오고 남은 하나만 센다. 다시 읽지 않은 같은 화면이다
		const [first, second] = BROKEN_THEMES;
		if (first === undefined || second === undefined) throw new Error('걸린 테마가 둘이 아니다');
		await page.evaluate(() => Reflect.set(window, 'phSamePage', true));
		await writeFile(themeFile(site.root, first.id), themeCss(first.id));
		await expect(page.getByTestId('scene-list')).not.toHaveAttribute('data-generation', before, { timeout: WAIT });
		await expect(button).toHaveText('테마 오류 1건', { timeout: WAIT });

		await writeFile(themeFile(site.root, second.id), themeCss(second.id));
		await expect(button).toHaveCount(0, { timeout: WAIT });
		await expect(page.getByTestId('build-error')).toHaveCount(0);
		expect(await page.evaluate(() => Reflect.get(window, 'phSamePage'))).toBe(true);
	});

	test('테마 오류 대화창을 연 채 오류가 사라졌다가 다시 생겨도 대화창이 저절로 열리지 않는다', async ({ page }) => {
		test.setTimeout(150_000);
		const [first] = BROKEN_THEMES;
		if (first === undefined) throw new Error('걸린 테마가 없다');
		// 걸린 테마 둘로 시작한다(앞 시험이 고쳤으면 다시 건다)
		for (const theme of BROKEN_THEMES) await writeFile(themeFile(site.root, theme.id), themeCss(theme.id, '', [theme.omit]));
		await openScenes(page, site);
		const button = themeErrorsButton(page);
		await expect(button).toHaveText('테마 오류 2건', { timeout: WAIT });

		await button.focus();
		await page.keyboard.press('Enter');
		const dialog = page.getByRole('dialog', { name: '테마 오류' });
		await expect(dialog).toBeVisible();

		// 연 채로 모두 고치면 단추와 대화창이 걷힌다
		for (const theme of BROKEN_THEMES) await writeFile(themeFile(site.root, theme.id), themeCss(theme.id));
		await expect(button).toHaveCount(0, { timeout: WAIT });
		await expect(dialog).toHaveCount(0);

		// 다시 걸면 단추만 보인다
		await writeFile(themeFile(site.root, first.id), themeCss(first.id, '', [first.omit]));
		await expect(button).toHaveText('테마 오류 1건', { timeout: WAIT });
		// 대화창이 열렸다면 그려질 때까지 두 프레임을 넘긴다
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		await expect(dialog).toHaveCount(0);
	});
});

// ---------- 첫 빌드가 거절된 내용(예제 내용의 복사본) ----------

test.describe('첫 빌드가 거절된 내용', () => {
	let site: Site;
	// 띄어 쓴 데 없이 긴 글. 거절의 글에 그대로 실린다
	const LONG_TAG = `x${'y'.repeat(160)}`;
	const AUTHORING_GUIDE = 'https://github.com/bet-lab/presentation-hub/blob/main/skills/authoring-scenes/SKILL.md';

	test.beforeAll(async () => {
		test.setTimeout(120_000);
		// 허브를 띄우기 전에 장면 하나를 깨뜨려, 세대가 하나도 없다
		const content = await copyExampleContent();
		try {
			await writeFile(join(content.root, 'scenes', 'sample-card', 'Scene.svelte'), `<p>깨짐</p>\n</${LONG_TAG}>\n`);
			const hub = await startHub({ content: content.root });
			site = {
				hub,
				root: content.root,
				close: async () => {
					await hub.close();
					await content.cleanup();
				}
			};
		} catch (error) {
			await content.cleanup();
			throw error;
		}
	});

	test.afterAll(async () => {
		await site?.close();
	});

	test('목록 자리에 빈 상태와 슬라이드 작성 문서 링크를 보이고, 거절 상자는 긴 글도 상자 안에서 줄을 바꾼다', async ({ browser }) => {
		const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
		try {
			const page = await context.newPage();
			await page.goto(`${site.hub.url}/scenes`);
			const error = page.getByTestId('build-error');
			await expect(error).toBeVisible({ timeout: WAIT });
			await expect(error.getByRole('heading')).toHaveText('빌드가 거절됐습니다.');
			await expect(error).toContainText(LONG_TAG);
			// 긴 글이 거절 상자를 옆으로 굴리지 않고, 화면도 옆으로 넘치지 않는다
			const sideways = await error.evaluate((box) => box.scrollWidth - box.clientWidth);
			expect(sideways, '거절 상자가 옆으로 넘친 폭(px)').toBeLessThanOrEqual(0);
			const pageSideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
			expect(pageSideways, '화면이 옆으로 넘친 폭(px)').toBeLessThanOrEqual(0);

			const list = page.getByTestId('scene-list');
			await expect(page.getByTestId('scene-item')).toHaveCount(0);
			await expect(list.getByText('슬라이드가 없습니다.', { exact: true })).toBeVisible();
			const link = list.getByRole('link', { name: '슬라이드 작성 문서', exact: true });
			await expect(link).toHaveAttribute('href', AUTHORING_GUIDE);
			await expect(link).toHaveAttribute('target', '_blank');
			await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
			// 마우스를 올리지 않아도 링크로 읽힌다
			await expect(link).toHaveCSS('text-decoration-line', 'underline');
		} finally {
			await context.close();
		}
	});
});
