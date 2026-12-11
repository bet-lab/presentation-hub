import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { copyFixtureContent } from '../helpers/content.ts';
import { closeAllHubs, startHub, type Hub } from '../helpers/hub.ts';

// 바깥 변경을 따라가기를 기다리는 시간
const FOLLOW = { timeout: 10_000 };
// 겹친 id 를 알리는 서버 오류의 첫머리(vite/scenes/plugin.ts)
const DUPLICATE_LOG = '장면 id 가 두 곳에 있다: title';

// 시험마다 만든 것을 거꾸로 치운다. 앞 단계가 실패해도 뒤 단계를 마저 돌린다.
// 허브는 내용 폴더보다 먼저 닫는다. 띄우다 제한 시간에 걸려 cleanups 에 오르지 못한 허브도 함께 닫는다.
let cleanups: (() => Promise<unknown>)[] = [];

test.afterEach(async () => {
	const steps = [closeAllHubs, ...cleanups.toReversed()];
	cleanups = [];
	let first: unknown;
	for (const step of steps) {
		try {
			await step();
		} catch (e) {
			first ??= e;
		}
	}
	if (first) throw first;
});

async function fixtureContent(): Promise<string> {
	const content = await copyFixtureContent();
	cleanups.push(() => content.cleanup());
	return content.dir;
}

async function hubFor(content?: string): Promise<Hub> {
	const hub = await startHub(content === undefined ? {} : { content });
	cleanups.push(() => hub.close());
	return hub;
}

// 내용 폴더는 실제 내용 리포일 수 있다(HUB_TEST_CONTENT). 시험은 없던 경로만 쓰고, 끝나면 그것만 지운다.
async function claim(path: string): Promise<string> {
	const found = await lstat(path).then(
		() => true,
		() => false
	);
	if (found) throw new Error(`시험이 쓸 경로가 이미 있다: ${path}`);
	cleanups.push(() => rm(path, { recursive: true, force: true }));
	return path;
}

function sceneTs(id: string): string {
	return (
		"import { defineScene, text } from '@presentation-hub/scene-kit';\n\n" +
		`export default defineScene({ id: '${id}', version: 1, name: '${id}', kind: 'slide', props: { title: text({ label: '제목' }) } });\n`
	);
}

function sceneSvelte(words: string): string {
	return (
		'<script lang="ts">\n' +
		"\timport type { SceneComponentProps } from '@presentation-hub/scene-kit';\n\n" +
		'\tlet { move, ready }: SceneComponentProps = $props();\n\n' +
		'\t$effect(() => ready(move));\n' +
		'</script>\n\n' +
		`<p>${words}</p>\n`
	);
}

// worker 를 띄워 그 worker 가 보낸 말을 보이는 장면. form 은 장면이 worker 를 만드는 두 꼴이다.
function workerSceneSvelte(form: 'new URL' | '?worker'): string {
	const make = form === 'new URL' ? "new Worker(new URL('./w.js', import.meta.url), { type: 'module' })" : 'new W()';
	return (
		'<script lang="ts">\n' +
		"\timport type { SceneComponentProps } from '@presentation-hub/scene-kit';\n" +
		(form === '?worker' ? "\timport W from './w.js?worker';\n" : '') +
		'\n\tlet { move, ready }: SceneComponentProps = $props();\n' +
		"\tlet said = $state('');\n\n" +
		'\t$effect(() => ready(move));\n' +
		'\t$effect(() => {\n' +
		`\t\tconst w = ${make};\n` +
		'\t\tw.onmessage = (e) => (said = String(e.data));\n' +
		'\t\treturn () => w.terminate();\n' +
		'\t});\n' +
		'</script>\n\n' +
		'<p>{said}</p>\n'
	);
}

// worker 의 첫 파일과, worker 가 부르는 파일. saidFrom 은 worker 가 said.js 를 부르는 상대 경로다.
const workerJs = (word: string, saidFrom: string) => `import { said } from '${saidFrom}';\nself.postMessage('${word}:' + said);\n`;
const saidJs = (word: string) => `export const said = '${word}';\n`;

// 장면 뿌리 안에 두는 공용 폴더. '_' 로 시작하므로 장면 목록에 들지 않는다. 장면은 장면 뿌리 안의 파일을 부를 수 있다.
const SHARED = '_e2e-shared';

// 공용 폴더를 만든다. 없던 경로만 쓴다.
async function sharedFolder(content: string): Promise<string> {
	const dir = await claim(join(content, 'scenes', SHARED));
	await mkdir(dir);
	return dir;
}

// 다른 파일이 내보낸 word 를 보이는 장면. from 은 Scene.svelte 가 그 파일을 부르는 상대 경로다.
function importingSceneSvelte(from: string): string {
	return (
		'<script lang="ts">\n' +
		"\timport type { SceneComponentProps } from '@presentation-hub/scene-kit';\n" +
		`\timport { word } from '${from}';\n\n` +
		'\tlet { move, ready }: SceneComponentProps = $props();\n\n' +
		'\t$effect(() => ready(move));\n' +
		'</script>\n\n' +
		'<p>{word}</p>\n'
	);
}

const wordTs = (word: string) => `export const word = '${word}';\n`;

// 다른 컴포넌트를 그리는 장면. from 은 Scene.svelte 가 그 컴포넌트를 부르는 상대 경로다.
function componentSceneSvelte(from: string): string {
	return (
		'<script lang="ts">\n' +
		"\timport type { SceneComponentProps } from '@presentation-hub/scene-kit';\n" +
		`\timport Word from '${from}';\n\n` +
		'\tlet { move, ready }: SceneComponentProps = $props();\n\n' +
		'\t$effect(() => ready(move));\n' +
		'</script>\n\n' +
		'<Word />\n'
	);
}

// 장면 폴더 하나를 만든다. 쓰는 차례는 scene.ts, Scene.svelte 다.
async function writeScene(dir: string, id: string, words: string): Promise<void> {
	await mkdir(dir);
	await writeFile(join(dir, 'scene.ts'), sceneTs(id));
	await writeFile(join(dir, 'Scene.svelte'), sceneSvelte(words));
}

const cell = (page: Page, id: string) => page.locator(`[data-scene-id="${id}"]`);

const listedIds = (page: Page) => page.locator('[data-scene-id]').evaluateAll((els) => els.map((e) => e.getAttribute('data-scene-id')));

async function openScenes(page: Page, hub: Hub): Promise<void> {
	await page.goto(new URL('/scenes/', hub.url).href);
}

// 첫 렌더 뒤 창에 무작위 값을 한 번 심는다. 전체 새로고침이 있으면 사라진다.
async function plantMarker(page: Page): Promise<string> {
	const marker = randomUUID();
	await page.evaluate((m) => {
		window.__loadMarker = m;
	}, marker);
	return marker;
}

const markerOf = (page: Page) => page.evaluate(() => window.__loadMarker);

// 리눅스의 chokidar 는 폴더가 옮겨지거나 지워졌다는 알림을 먼저 내고, 그 안 파일의 unlink 는 100ms 늦게 낸다.
// 그 사이에 장면 목록이 다시 그려지면 늦은 unlink 는 목록에서 빠진 장면의 파일을 가리킨다. 어느 체제에서든 그
// 차례를 만들려고 감시자가 낼 알림을 그대로 다시 낸다.
function lateUnlink(hub: Hub, files: string[]): void {
	for (const file of files) {
		hub.server.watcher.emit('unlink', file);
		hub.server.watcher.emit('all', 'unlink', file);
	}
}

// 허브가 서버 기록에 남긴 오류를 모은다.
function captureErrors(hub: Hub): string[] {
	const logger = hub.server.config.logger;
	const errors: string[] = [];
	const error = logger.error.bind(logger);
	logger.error = (msg, options) => {
		errors.push(msg);
		error(msg, options);
	};
	return errors;
}

test('default content lists builtin title and example sample-card', async ({ page }) => {
	const hub = await hubFor();
	await openScenes(page, hub);
	await expect(cell(page, 'title')).toContainText('발표 허브');
	await expect(cell(page, 'title')).toHaveAttribute('data-origin', 'builtin');
	await expect(cell(page, 'sample-card')).toContainText('에너지와 공간');
	await expect(cell(page, 'sample-card')).toHaveAttribute('data-origin', 'content');
	expect(await listedIds(page)).toEqual(['sample-card', 'title']);
});

test('scene-kit is one module: the scene sees the media resolver the page provided', async ({ page }) => {
	const hub = await hubFor(await fixtureContent());
	await openScenes(page, hub);
	// 시험 내용의 sample-card 미리보기는 그림 칸에 media:<sha256> 을 둔다. 장면은 useMedia() 로 그 주소를 얻는다.
	await expect(cell(page, 'sample-card').locator('[data-media-src]')).toHaveAttribute(
		'data-media-src',
		'/media/e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
	);
});

test('follows add, edit, rename and delete without restarting the server', async ({ page }) => {
	test.setTimeout(90_000);
	const content = await fixtureContent();
	const hub = await hubFor(content);
	const scenes = join(content, 'scenes');
	const added = await claim(join(scenes, 'added-card'));
	const renamed = await claim(join(scenes, 'renamed-card'));

	await openScenes(page, hub);
	await expect(cell(page, 'sample-card')).toContainText('SAMPLE-CARD-MARKER');
	const marker = await plantMarker(page);

	// 더하기
	await writeScene(added, 'added-card', '추가됨');
	await expect(cell(page, 'added-card')).toContainText('추가됨', FOLLOW);
	expect(await markerOf(page)).toBe(marker);

	// 고치기
	await writeFile(join(added, 'Scene.svelte'), sceneSvelte('고침'));
	await expect(cell(page, 'added-card')).toContainText('고침', FOLLOW);
	expect(await markerOf(page)).toBe(marker);

	// 이름 바꾸기: 폴더 이름과 scene.ts 의 id 를 함께 바꾼다
	await rename(added, renamed);
	await writeFile(join(renamed, 'scene.ts'), sceneTs('renamed-card'));
	await expect(cell(page, 'added-card')).toHaveCount(0, FOLLOW);
	await expect(cell(page, 'renamed-card')).toContainText('고침', FOLLOW);
	const oldDir = join(await realpath(scenes), 'added-card');
	lateUnlink(hub, [join(oldDir, 'scene.ts'), join(oldDir, 'Scene.svelte')]);
	expect(await markerOf(page)).toBe(marker);

	// 지우기
	await rm(renamed, { recursive: true });
	await expect(cell(page, 'renamed-card')).toHaveCount(0, FOLLOW);
	await expect(cell(page, 'sample-card')).toContainText('SAMPLE-CARD-MARKER');

	expect(await markerOf(page)).toBe(marker);
	expect(hub.restarts()).toBe(0);
});

test('lists a folder only after both scene.ts and Scene.svelte exist', async ({ page }) => {
	const content = await fixtureContent();
	const hub = await hubFor(content);
	const scenes = join(content, 'scenes');
	const half = await claim(join(scenes, 'half-card'));
	const probe = await claim(join(scenes, 'probe-card'));

	await openScenes(page, hub);
	await expect(cell(page, 'sample-card')).toContainText('SAMPLE-CARD-MARKER');
	const marker = await plantMarker(page);

	// scene.ts 만 있는 폴더. 운영체제 파일과 편집기 임시 파일도 둔다.
	await mkdir(half);
	await writeFile(join(half, 'scene.ts'), sceneTs('half-card'));
	await writeFile(join(half, '.DS_Store'), '');
	await writeFile(join(half, '.Scene.svelte.swp'), '');
	await writeFile(join(half, 'Scene.svelte~'), sceneSvelte('편집기 사본'));
	// 이름 규칙에 맞지 않는 폴더(대문자·공백·한글)와 '_' 로 시작하는 폴더. 두 파일을 다 갖춰도 목록에 들지 않는다.
	for (const name of ['Upper-Card', 'has space', '한글-장면', '_draft-card'])
		await writeScene(await claim(join(scenes, name)), 'ignored-card', '들지 않는 장면');

	// 감시는 받은 차례대로 처리한다. 뒤에 더한 완전한 폴더가 보이면 앞의 항목도 처리된 뒤다.
	await writeScene(probe, 'probe-card', '차례 확인');
	await expect(cell(page, 'probe-card')).toContainText('차례 확인', FOLLOW);
	expect(await listedIds(page)).toEqual(['media-card', 'probe-card', 'probe-media', 'sample-card', 'title']);
	await expect(page.getByText('들지 않는 장면')).toHaveCount(0);

	// 두 파일이 다 갖춰지면 그때 나타난다
	await writeFile(join(half, 'Scene.svelte'), sceneSvelte('반쪽이 채워짐'));
	await expect(cell(page, 'half-card')).toContainText('반쪽이 채워짐', FOLLOW);
	expect(await listedIds(page)).toEqual(['half-card', 'media-card', 'probe-card', 'probe-media', 'sample-card', 'title']);

	expect(await markerOf(page)).toBe(marker);
	expect(hub.restarts()).toBe(0);
});

test('a broken Scene.svelte keeps the server up and other scenes visible, and recovers when fixed', async ({ page }) => {
	const content = await fixtureContent();
	const hub = await hubFor(content);
	// copyFixtureContent 의 cleanup 이 이 파일을 원래대로 되돌린다.
	const file = join(content, 'scenes/sample-card/Scene.svelte');
	const good = await readFile(file, 'utf8');
	const broken = `${good}\n<p>{</p>\n`;

	// 깨진 채로 연다: 그 칸만 실패를 알리고 다른 칸은 그대로 그린다
	await writeFile(file, broken);
	await openScenes(page, hub);
	await expect(cell(page, 'sample-card')).toContainText('장면을 그리지 못했습니다: sample-card');
	await expect(cell(page, 'sample-card')).toHaveAttribute('data-status', 'failed');
	await expect(cell(page, 'title')).toContainText('발표 허브');
	const marker = await plantMarker(page);

	// 고치면 그 칸만 다시 불러온다
	await writeFile(file, good);
	await expect(cell(page, 'sample-card')).toContainText('SAMPLE-CARD-MARKER', FOLLOW);
	await expect(cell(page, 'sample-card')).toHaveAttribute('data-status', 'ready');
	expect(await markerOf(page)).toBe(marker);

	// 연 채로 다시 깨뜨린다. 오류 덮개가 없으므로 그 칸이 실패를 알린다. 서버와 다른 칸은 그대로다.
	await writeFile(file, broken);
	await expect(cell(page, 'sample-card')).toContainText('장면을 그리지 못했습니다: sample-card', FOLLOW);
	await expect(cell(page, 'sample-card')).toHaveAttribute('data-status', 'failed');
	await expect(cell(page, 'title')).toContainText('발표 허브');
	// 고치면 실패가 걷히고 고친 내용이 보인다
	await writeFile(file, good.replace('SAMPLE-CARD-MARKER', 'SAMPLE-CARD-FIXED'));
	await expect(cell(page, 'sample-card')).toContainText('SAMPLE-CARD-FIXED', FOLLOW);
	await expect(cell(page, 'sample-card')).toHaveAttribute('data-status', 'ready');
	await expect(cell(page, 'sample-card')).not.toContainText('장면을 그리지 못했습니다');
	await expect(cell(page, 'title')).toContainText('발표 허브');

	expect(await markerOf(page)).toBe(marker);
	expect(hub.restarts()).toBe(0);
});

// worker 주소는 import 가 아니라 글자로 바뀌므로, Vite 의 모듈 그래프에서 worker 쪽 모듈은 장면 목록이 부르는
// 모듈에 이어지지 않는다. 그래도 목록에 있는 장면의 worker 코드를 고치면 화면이 고친 worker 를 따라야 한다.
// 페이지를 통째로 다시 불러와 따라가도 된다. said 가 'shared' 이면 said.js 를 공용 폴더에 두고 worker 만 그것을 부른다.
const WORKER_EDITS: { form: 'new URL' | '?worker'; edit: 'w.js' | 'said.js'; said: 'own' | 'shared'; shows: string }[] = [
	{ form: 'new URL', edit: 'w.js', said: 'own', shows: 'W2:S1' },
	{ form: 'new URL', edit: 'said.js', said: 'own', shows: 'W1:S2' },
	{ form: '?worker', edit: 'w.js', said: 'own', shows: 'W2:S1' },
	{ form: '?worker', edit: 'said.js', said: 'own', shows: 'W1:S2' },
	{ form: 'new URL', edit: 'said.js', said: 'shared', shows: 'W1:S2' },
	{ form: '?worker', edit: 'said.js', said: 'shared', shows: 'W1:S2' }
];

for (const c of WORKER_EDITS) {
	const edited = c.said === 'shared' && c.edit === 'said.js' ? `${SHARED}/said.js` : c.edit;
	test(`a listed scene follows an edit to its worker code (${c.form}, ${edited})`, async ({ page }) => {
		const content = await fixtureContent();
		const dir = await claim(join(content, 'scenes', 'worker-card'));
		const saidDir = c.said === 'shared' ? await sharedFolder(content) : dir;
		const saidFrom = c.said === 'shared' ? `../${SHARED}/said.js` : './said.js';
		await mkdir(dir);
		await writeFile(join(dir, 'w.js'), workerJs('W1', saidFrom), { flag: 'wx' });
		await writeFile(join(saidDir, 'said.js'), saidJs('S1'), { flag: 'wx' });
		await writeFile(join(dir, 'scene.ts'), sceneTs('worker-card'), { flag: 'wx' });
		await writeFile(join(dir, 'Scene.svelte'), workerSceneSvelte(c.form), { flag: 'wx' });
		const hub = await hubFor(content);

		await openScenes(page, hub);
		await expect(cell(page, 'worker-card')).toContainText('W1:S1', FOLLOW);

		if (c.edit === 'w.js') await writeFile(join(dir, 'w.js'), workerJs('W2', saidFrom));
		else await writeFile(join(saidDir, 'said.js'), saidJs('S2'));
		await expect(cell(page, 'worker-card')).toContainText(c.shows, FOLLOW);
		expect(hub.restarts()).toBe(0);
	});
}

// 장면은 자기 폴더 밖이라도 장면 뿌리 안의 파일을 부를 수 있다(공용 폴더 등). 그 파일은 어느 장면 폴더에도 들지
// 않지만, 고치면 그것을 부르는 장면이 따라가야 한다.
test('a listed scene follows an edit to a shared file it imports from outside its folder', async ({ page }) => {
	const content = await fixtureContent();
	const shared = await sharedFolder(content);
	const dir = await claim(join(content, 'scenes', 'shared-card'));
	await writeFile(join(shared, 'word.ts'), wordTs('SHARED-1'), { flag: 'wx' });
	await mkdir(dir);
	await writeFile(join(dir, 'scene.ts'), sceneTs('shared-card'), { flag: 'wx' });
	await writeFile(join(dir, 'Scene.svelte'), importingSceneSvelte(`../${SHARED}/word.ts`), { flag: 'wx' });
	const hub = await hubFor(content);

	await openScenes(page, hub);
	await expect(cell(page, 'shared-card')).toContainText('SHARED-1', FOLLOW);
	const marker = await plantMarker(page);

	await writeFile(join(shared, 'word.ts'), wordTs('SHARED-2'));
	await expect(cell(page, 'shared-card')).toContainText('SHARED-2', FOLLOW);
	expect(await markerOf(page)).toBe(marker);
	expect(hub.restarts()).toBe(0);
});

// 장면 스타일은 두 길로 온다. Scene.svelte 의 <style> 은 vite-plugin-svelte 가 넣는 그 파일 자신의 스타일 모듈
// (Scene.svelte?svelte&type=style&lang.css)로, 장면이 부르는 .css 는 그 파일로 온다. 장면 import 의 허용 목록이
// 두 길을 다 받아, 고치면 다시 불러오지 않고 따라간다.
function styledSceneSvelte(color: string): string {
	return (
		'<script lang="ts">\n' +
		"\timport type { SceneComponentProps } from '@presentation-hub/scene-kit';\n" +
		"\timport './s.css';\n\n" +
		'\tlet { move, ready }: SceneComponentProps = $props();\n\n' +
		'\t$effect(() => ready(move));\n' +
		'</script>\n\n' +
		'<p class="own">OWN</p>\n<p class="sheet">SHEET</p>\n\n' +
		`<style>\n\t.own {\n\t\tcolor: ${color};\n\t}\n</style>\n`
	);
}

const sheetCss = (color: string) => `.sheet {\n\tcolor: ${color};\n}\n`;

test('a listed scene follows an edit to its <style> and to a .css it imports', async ({ page }) => {
	const content = await fixtureContent();
	const dir = await claim(join(content, 'scenes', 'styled-card'));
	await mkdir(dir);
	await writeFile(join(dir, 's.css'), sheetCss('rgb(0, 0, 1)'), { flag: 'wx' });
	await writeFile(join(dir, 'scene.ts'), sceneTs('styled-card'), { flag: 'wx' });
	await writeFile(join(dir, 'Scene.svelte'), styledSceneSvelte('rgb(0, 0, 2)'), { flag: 'wx' });
	const hub = await hubFor(content);

	await openScenes(page, hub);
	const own = cell(page, 'styled-card').locator('.own');
	const sheet = cell(page, 'styled-card').locator('.sheet');
	await expect(own).toHaveCSS('color', 'rgb(0, 0, 2)', FOLLOW);
	await expect(sheet).toHaveCSS('color', 'rgb(0, 0, 1)', FOLLOW);
	const marker = await plantMarker(page);

	await writeFile(join(dir, 'Scene.svelte'), styledSceneSvelte('rgb(0, 0, 3)'));
	await expect(own).toHaveCSS('color', 'rgb(0, 0, 3)', FOLLOW);
	await writeFile(join(dir, 's.css'), sheetCss('rgb(0, 0, 4)'));
	await expect(sheet).toHaveCSS('color', 'rgb(0, 0, 4)', FOLLOW);
	expect(await markerOf(page)).toBe(marker);
	expect(hub.restarts()).toBe(0);
});

// 공용 파일이 깨지면 그것을 부르는 장면의 칸이 장면 파일이 깨졌을 때처럼 실패를 알리고, 고치면 다시 불러오지 않고 돌아온다.
// 공용 파일은 모듈(.ts)과 컴포넌트(.svelte) 두 가지로 본다.
type SharedKind = { kind: string; file: string; good: (w: string) => string; broken: string; scene: (from: string) => string };
const SHARED_KINDS: SharedKind[] = [
	{ kind: 'module', file: 'word.ts', good: wordTs, broken: 'export const word = ;\n', scene: importingSceneSvelte },
	{ kind: 'component', file: 'Word.svelte', good: (w) => `<p>${w}</p>\n`, broken: '<p>{</p>\n', scene: componentSceneSvelte }
];

// 공용 폴더에 file 을 body 로 만들고, 그것을 부르는 shared-card 장면을 만든다. 공용 파일의 경로를 돌려준다.
async function sharedScene(content: string, k: SharedKind, body: string): Promise<string> {
	const shared = await sharedFolder(content);
	const dir = await claim(join(content, 'scenes', 'shared-card'));
	await writeFile(join(shared, k.file), body, { flag: 'wx' });
	await mkdir(dir);
	await writeFile(join(dir, 'scene.ts'), sceneTs('shared-card'), { flag: 'wx' });
	await writeFile(join(dir, 'Scene.svelte'), k.scene(`../${SHARED}/${k.file}`), { flag: 'wx' });
	return join(shared, k.file);
}

for (const k of SHARED_KINDS) {
	test(`a shared ${k.kind} a listed scene imports, broken while open, fails that cell and recovers when fixed`, async ({ page }) => {
		const content = await fixtureContent();
		const file = await sharedScene(content, k, k.good('SHARED-1'));
		const hub = await hubFor(content);

		await openScenes(page, hub);
		await expect(cell(page, 'shared-card')).toContainText('SHARED-1', FOLLOW);
		const marker = await plantMarker(page);

		await writeFile(file, k.broken);
		await expect(cell(page, 'shared-card')).toContainText('장면을 그리지 못했습니다: shared-card', FOLLOW);
		await expect(cell(page, 'shared-card')).toHaveAttribute('data-status', 'failed');
		await expect(cell(page, 'title')).toContainText('발표 허브');

		await writeFile(file, k.good('SHARED-FIXED'));
		await expect(cell(page, 'shared-card')).toContainText('SHARED-FIXED', FOLLOW);
		await expect(cell(page, 'shared-card')).toHaveAttribute('data-status', 'ready');
		await expect(cell(page, 'shared-card')).not.toContainText('장면을 그리지 못했습니다');
		expect(await markerOf(page)).toBe(marker);
		expect(hub.restarts()).toBe(0);
	});

	test(`a scene opened while a shared ${k.kind} it imports is broken fails, and recovers without a reload when fixed`, async ({ page }) => {
		const content = await fixtureContent();
		const file = await sharedScene(content, k, k.broken);
		const hub = await hubFor(content);

		await openScenes(page, hub);
		await expect(cell(page, 'shared-card')).toContainText('장면을 그리지 못했습니다: shared-card', FOLLOW);
		await expect(cell(page, 'shared-card')).toHaveAttribute('data-status', 'failed');
		await expect(cell(page, 'title')).toContainText('발표 허브');
		const marker = await plantMarker(page);

		await writeFile(file, k.good('SHARED-FIXED'));
		await expect(cell(page, 'shared-card')).toContainText('SHARED-FIXED', FOLLOW);
		await expect(cell(page, 'shared-card')).toHaveAttribute('data-status', 'ready');
		expect(await markerOf(page)).toBe(marker);
		expect(hub.restarts()).toBe(0);
	});
}

// 공용 컴포넌트가 부르는 파일이 깨져 실패한 칸을, 그 파일 대신 컴포넌트를 고쳐 되살린다. 다시 불러오는 칸이 받는 장면
// 코드는 컴포넌트를 새 주소로 불러야 한다. 깨졌을 때의 주소는 브라우저가 실패로 기억한다.
test("a cell failed by a shared component's import recovers when the component is fixed", async ({ page }) => {
	const content = await fixtureContent();
	const component = SHARED_KINDS.find((k) => k.kind === 'component')!;
	const word = await sharedScene(content, component, "<script lang=\"ts\">\n\timport { word } from './dep.ts';\n</script>\n\n<p>{word}</p>\n");
	const dep = join(dirname(word), 'dep.ts');
	await writeFile(dep, wordTs('SHARED-1'), { flag: 'wx' });
	const hub = await hubFor(content);

	await openScenes(page, hub);
	await expect(cell(page, 'shared-card')).toContainText('SHARED-1', FOLLOW);
	const marker = await plantMarker(page);

	await writeFile(dep, 'export const word = ;\n');
	await expect(cell(page, 'shared-card')).toContainText('장면을 그리지 못했습니다: shared-card', FOLLOW);
	await expect(cell(page, 'shared-card')).toHaveAttribute('data-status', 'failed');

	await writeFile(word, component.good('SHARED-FIXED'));
	await expect(cell(page, 'shared-card')).toContainText('SHARED-FIXED', FOLLOW);
	await expect(cell(page, 'shared-card')).toHaveAttribute('data-status', 'ready');
	expect(await markerOf(page)).toBe(marker);
	expect(hub.restarts()).toBe(0);
});

// worker 만 부르는 공용 파일이 깨져도 그 장면의 칸이 실패를 알린다. worker 코드를 고치면 페이지를 다시 불러와도 된다.
// 서버가 깨진 것을 아는 파일(여기서는 .ts)이어야 한다. 서버는 .js 를 컴파일하지 않으므로 .js 의 문법 오류는 브라우저의
// worker 안에서만 드러난다(장면 폴더 안의 파일도 같다).
for (const form of ['new URL', '?worker'] as const) {
	test(`a shared file only a listed scene's worker imports, broken while open, fails that cell (${form})`, async ({ page }) => {
		const content = await fixtureContent();
		const dir = await claim(join(content, 'scenes', 'worker-card'));
		const shared = await sharedFolder(content);
		const saidFrom = `../${SHARED}/said.ts`;
		await mkdir(dir);
		await writeFile(join(dir, 'w.js'), workerJs('W1', saidFrom), { flag: 'wx' });
		await writeFile(join(shared, 'said.ts'), saidJs('S1'), { flag: 'wx' });
		await writeFile(join(dir, 'scene.ts'), sceneTs('worker-card'), { flag: 'wx' });
		await writeFile(join(dir, 'Scene.svelte'), workerSceneSvelte(form), { flag: 'wx' });
		const hub = await hubFor(content);

		await openScenes(page, hub);
		await expect(cell(page, 'worker-card')).toContainText('W1:S1', FOLLOW);

		await writeFile(join(shared, 'said.ts'), 'export const said: string = ;\n');
		await expect(cell(page, 'worker-card')).toContainText('장면을 그리지 못했습니다: worker-card', FOLLOW);
		await expect(cell(page, 'worker-card')).toHaveAttribute('data-status', 'failed');

		await writeFile(join(shared, 'said.ts'), saidJs('S3'));
		await expect(cell(page, 'worker-card')).toContainText('W1:S3', FOLLOW);
		await expect(cell(page, 'worker-card')).toHaveAttribute('data-status', 'ready');
		expect(hub.restarts()).toBe(0);
	});
}

// 목록에 있는 장면이 아직 부르는 파일을 지우면 그 장면의 칸이 실패를 알린다. 파일이 장면 폴더 안이든 공용 폴더든 같다.
const HELPER_PLACES: { place: 'own' | 'shared'; label: string }[] = [
	{ place: 'own', label: 'its own folder' },
	{ place: 'shared', label: 'a shared folder' }
];

for (const h of HELPER_PLACES) {
	test(`deleting a helper a listed scene still imports from ${h.label} fails that scene's cell`, async ({ page }) => {
		const content = await fixtureContent();
		const dir = await claim(join(content, 'scenes', 'helper-card'));
		const helperDir = h.place === 'shared' ? await sharedFolder(content) : dir;
		const from = h.place === 'shared' ? `../${SHARED}/helper.ts` : './helper.ts';
		await mkdir(dir);
		await writeFile(join(helperDir, 'helper.ts'), wordTs('HELPER-1'), { flag: 'wx' });
		await writeFile(join(dir, 'scene.ts'), sceneTs('helper-card'), { flag: 'wx' });
		await writeFile(join(dir, 'Scene.svelte'), importingSceneSvelte(from), { flag: 'wx' });
		const hub = await hubFor(content);

		await openScenes(page, hub);
		await expect(cell(page, 'helper-card')).toContainText('HELPER-1', FOLLOW);
		await expect(cell(page, 'helper-card')).toHaveAttribute('data-status', 'ready');
		const marker = await plantMarker(page);

		await rm(join(helperDir, 'helper.ts'));
		await expect(cell(page, 'helper-card')).toContainText('장면을 그리지 못했습니다: helper-card', FOLLOW);
		await expect(cell(page, 'helper-card')).toHaveAttribute('data-status', 'failed');
		await expect(cell(page, 'title')).toContainText('발표 허브');
		expect(await markerOf(page)).toBe(marker);
		expect(hub.restarts()).toBe(0);
	});
}

test('a duplicate id added at runtime keeps the hub up and keeps the earlier scene', async ({ page }) => {
	const content = await fixtureContent();
	const hub = await hubFor(content);
	const errors = captureErrors(hub);
	const scenes = join(content, 'scenes');
	const duplicate = await claim(join(scenes, 'title'));
	const later = await claim(join(scenes, 'later-card'));

	await openScenes(page, hub);
	await expect(cell(page, 'title')).toContainText('발표 허브');
	const marker = await plantMarker(page);

	// 기본 장면과 같은 id 를 내용 쪽에 만든다
	await writeScene(duplicate, 'title', '겹친 장면');
	// 뒤에 더한 폴더가 보이면 겹친 폴더도 처리된 뒤다
	await writeScene(later, 'later-card', '뒤에 더함');
	await expect(cell(page, 'later-card')).toContainText('뒤에 더함', FOLLOW);

	await expect(cell(page, 'title')).toHaveCount(1);
	await expect(cell(page, 'title')).toHaveAttribute('data-origin', 'builtin');
	await expect(cell(page, 'title')).toContainText('발표 허브');
	await expect(page.getByText('겹친 장면')).toHaveCount(0);
	expect(errors.some((e) => e.startsWith(DUPLICATE_LOG))).toBe(true);

	expect(await markerOf(page)).toBe(marker);
	expect(hub.restarts()).toBe(0);
});

test('works when PRESENTATION_CONTENT is a symlink to the content folder', async ({ page }) => {
	const content = await fixtureContent();
	const parent = await mkdtemp(join(tmpdir(), 'ph-link-'));
	cleanups.push(() => rm(parent, { recursive: true, force: true }));
	const link = join(parent, 'content');
	await symlink(content, link);
	const hub = await hubFor(link);
	await claim(join(content, 'scenes', 'linked-card'));

	await openScenes(page, hub);
	await expect(cell(page, 'sample-card')).toContainText('SAMPLE-CARD-MARKER');
	await expect(cell(page, 'sample-card')).toHaveAttribute('data-origin', 'content');

	// 링크 쪽 경로로 쓴 장면도 따라간다
	await writeScene(join(link, 'scenes', 'linked-card'), 'linked-card', '링크로 더함');
	await expect(cell(page, 'linked-card')).toContainText('링크로 더함', FOLLOW);
	expect(hub.restarts()).toBe(0);
});

test('a scene whose scene.ts id differs from its folder name fails to load and names both ids', async ({ page }) => {
	const content = await fixtureContent();
	const hub = await hubFor(content);
	await writeScene(await claim(join(content, 'scenes', 'folder-name')), 'other-name', '그려지면 안 됨');

	await openScenes(page, hub);
	const failed = cell(page, 'folder-name');
	await expect(failed).toContainText('장면을 그리지 못했습니다: folder-name');
	await expect(failed.getByRole('alert')).toContainText('other-name');
	await expect(failed.getByRole('alert')).toContainText('폴더는 folder-name');
	// 페이지는 SceneView 의 onfail 을 받아 칸에 적는다
	await expect(failed).toHaveAttribute('data-status', 'failed');
	await expect(page.getByText('그려지면 안 됨')).toHaveCount(0);
	await expect(cell(page, 'sample-card')).toHaveAttribute('data-status', 'ready');
});
