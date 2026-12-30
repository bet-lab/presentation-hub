/** 쓰기 검사는 받을 쪽의 판에서 달라진 것만 타입을 검사하고 그린다. Git과 빌더는 실제 것이고 그림은 대역이 받아 적는다. */
import { ChildProcess, execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { beforeAll, expect, it, onTestFinished, vi } from 'vitest';
import { prepareWriteAnswer, validateWriteCandidate, withValidatedWriteCandidate } from '../../src/apps/hub-server/validate-write.server.ts';
import type { BuildMemory } from '../../src/slices/stage-build/index.server.ts';
import { FIXTURE_CONTENT, HUB, tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { copyFixtureContent } from '../helpers/content.ts';
import { deckJson } from '../helpers/decks.ts';
import { PROBE_IMAGE } from '../helpers/media.ts';
import { themeCss } from '../helpers/theme.ts';

const run = promisify(execFile);

// 1×1 화소. 모든 자리가 같은 화면이면 되감기와 여러 길의 비교를 통과한다
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const chrome = vi.hoisted(() => ({ version: 'chromium/1', opened: 0, drawn: [] as string[] }));
vi.mock(import('../../src/platform/capture-browser.server.ts'), async (original) => ({
	...await original(),
	withCaptureBrowser: async (_engine, use) => {
		let opened = false;
		return use(async () => { throw new Error('시험은 브라우저를 띄우지 않는다'); }, async () => {
			if (!opened) chrome.opened++;
			opened = true;
			return chrome.version;
		});
	}
}));
vi.mock(import('../../src/slices/capture/index.server.ts'), async (original) => ({
	...await original(),
	captureScreens: async ({ url, steps }) => {
		// 걷는 문서와 건너뛰는 문서 둘을 찍는다. 건너뛰는 문서에서만 적는다
		const html = await (await fetch(url)).text();
		const text = html.replaceAll('\\u003c', '<');
		const [, scene] = /"scene":"([\w-]+)"/.exec(text) ?? [];
		const [, theme] = /"theme":"([\w-]+)"/.exec(text) ?? [];
		const [, height] = /"canvas":\{"w":1280,"h":(\d+)\}/.exec(text) ?? [];
		if (!steps.at(0)?.inspect) chrome.drawn.push([scene, theme, height].join(' '));
		return { ok: true, shots: steps.map(() => ({ png, findings: text.includes('넘치는 글') ? ['글이 넘친다'] : [], misnamed: [] })) };
	}
}));

const deckFile = 'decks/book/deck.json';
const deck = (title: string) => deckJson({
	id: 'book', title, segments: [{ id: 'first', scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [] }]
});
const verdictFile = 'themes/ink/theme.json';
const verdict = (change: object = {}) =>
	JSON.stringify({ v: 1, id: 'ink', name: '먹', status: 'candidate', sources: [], reinterpret: [], ...change });
const note = 'scenes/_shared/note.ts';
const combos = (scenes: string[], themes: string[]) =>
	scenes.flatMap((scene) => themes.flatMap((theme) => ['720', '800'].map((height) => [scene, theme, height].join(' ')))).sort();

/**
 * 검사는 오프라인으로 설치한다. 시험용 내용의 패키지는 허브가 쓰지 않아, 캐시가 빈 기기(패키지를 올린 뒤의 첫 CI)에는 없다.
 * 앞서 돈 다른 시험이 받아 두었기를 바라지 않고 여기서 먼저 받는다.
 */
beforeAll(async () => { await (await copyFixtureContent()).cleanup(); });

async function repo() {
	const { dir, cleanup } = await tempDir('ph-candidate-changes-');
	onTestFinished(async () => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		await cleanAll([cleanup]);
	});
	Object.assign(chrome, { version: 'chromium/1', opened: 0, drawn: [] });
	vi.spyOn(console, 'warn').mockImplementation(() => undefined);
	const root = join(dir, 'content');
	const cacheDir = join(dir, 'cache');
	await mkdir(root);
	vi.stubEnv('TMPDIR', await mkdtemp(join(dir, 'checks-')));
	vi.stubEnv('pnpm_config_offline', 'true');
	const git = async (...args: string[]) => (await run('git', args, {
		cwd: root,
		env: {
			PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
			GIT_AUTHOR_NAME: 'Hub', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Hub', GIT_COMMITTER_EMAIL: 'test@example.com'
		}
	})).stdout.trim();
	await git('init', '-b', 'main');
	const put = async (path: string, data: string | Buffer) => {
		await mkdir(dirname(join(root, path)), { recursive: true });
		await writeFile(join(root, path), data);
	};
	const scene = async (id: string, preview: object = { title: '미리보기' }, shared = false) => {
		const at = (file: string) => 'scenes/' + id + '/' + file;
		await put(at('scene.ts'), (await readFile(join(HUB, 'examples/content/scenes/sample-card/scene.ts'), 'utf8')).replace("'sample-card'", "'" + id + "'"));
		const card = await readFile(join(HUB, 'examples/content/scenes/sample-card/Scene.svelte'), 'utf8');
		await put(at('Scene.svelte'), shared
			? card.replace('<script lang="ts">', "<script lang=\"ts\">\n\timport { note } from '../_shared/note.ts';").replace('{title}<', '{title}{note}<')
			: card);
		await put(at('preview.json'), JSON.stringify(preview));
	};
	for (const file of ['package.json', 'pnpm-lock.yaml']) await cp(join(HUB, 'examples/content', file), join(root, file));
	const commit = async () => {
		await git('add', '-A');
		await git('commit', '-qm', '후보');
		return git('rev-parse', 'HEAD');
	};
	const spawn = vi.spyOn(ChildProcess.prototype as unknown as { spawn(o: { args?: string[] }): unknown }, 'spawn');
	const started = (part: string) => spawn.mock.calls.filter(([{ args }]) => args?.some((arg) => arg.includes(part))).length;
	let memory: BuildMemory = new Map();
	const issues: string[] = [];
	/** 검사 한 번과, 그때 새로 띄운 빌더·타입 검사·그림. */
	const watched = async (check: () => Promise<boolean>) => {
		const before = [started('/build/builder.js'), started('svelte-check')];
		issues.length = 0;
		chrome.drawn = [];
		const passed = await check();
		return {
			passed, builds: started('/build/builder.js') - before[0], types: started('svelte-check') - before[1], drawn: chrome.drawn.toSorted()
		};
	};
	const input = (commit: string) => ({
		hubRoot: HUB, contentRoot: root, commit, testResources: false, memory, cacheDir, report: (issue: string) => { issues.push(issue); }
	});
	const save = (commit: string) => watched(() => validateWriteCandidate(input(commit)));
	/** hub check와 hub land는 라이브(main)에 대어 본다. 게시할 세대가 늘 있어야 한다. */
	const land = (commit: string) => watched(() => withValidatedWriteCandidate(input(commit), async ({ generation }) => {
		expect((await stat(join(generation.dir, generation.manifest.player.js))).isFile()).toBe(true);
	}));
	const restart = () => { memory = new Map(); };
	/** 허브를 새로 설치한 것처럼 캐시에 남긴 빌더의 답까지 잃는다. */
	const forget = async () => {
		restart();
		await rm(join(cacheDir, 'builder-answers'), { recursive: true });
	};
	/** 허브를 켤 때 미리 만드는 답. */
	const prepare = (signal?: AbortSignal) => watched(async () => {
		await prepareWriteAnswer({ ...input('refs/heads/main'), signal });
		return true;
	});
	const builders = () => started('/build/builder.js');
	return { root, cacheDir, git, put, scene, commit, save, land, restart, forget, prepare, builders, issues };
}

const nothing = { passed: true, builds: 0, types: 0, drawn: [] };

it('장면이 있는 내용에서 덱·참고·테마의 판정·매체의 메타만 바꾼 저장은 빌더도 타입 검사도 브라우저도 띄우지 않는다', async () => {
	const { put, scene, commit, save, restart, forget, prepare, builders, issues, root } = await repo();
	await scene('card');
	// 스킬이 적은 설정을 쓰고, 장면 밖에 덱을 읽는 도구가 있는 내용이다
	await put('tsconfig.json', await readFile(join(FIXTURE_CONTENT, 'tsconfig.json')));
	await put('library/inbox/tools/list.mjs', "import book from '../../../decks/book/deck.json' with { type: 'json' };\n");
	await put(deckFile, deck('처음'));
	await put('themes/ink/theme.css', themeCss('ink'));
	expect(await save(await commit()), issues.join()).toEqual({ passed: true, builds: 1, types: 1, drawn: combos(['card'], ['default', 'ink']) });
	const { opened } = chrome;
	await put(deckFile, deck('둘째'));
	await put('library/reasons.json', JSON.stringify({ v: 1, like: ['명료함'], dislike: [] }));
	expect(await save(await commit()), issues.join()).toEqual(nothing);
	const hash = PROBE_IMAGE.slice('media:'.length);
	const meta = 'media/meta/' + hash.slice(0, 2) + '/' + hash + '.json';
	await put(meta, await readFile(join(FIXTURE_CONTENT, meta)));
	expect(await save(await commit()), issues.join()).toEqual(nothing);
	// 테마의 판정을 처음 적을 때, 고칠 때, 지울 때
	await put(verdictFile, verdict());
	expect(await save(await commit()), issues.join()).toEqual(nothing);
	await put(verdictFile, verdict({ status: 'adopted', marks: { note: '제목이 또렷하다' } }));
	expect(await save(await commit()), issues.join()).toEqual(nothing);
	await rm(join(root, verdictFile));
	expect(await save(await commit()), issues.join()).toEqual(nothing);

	// 서버를 다시 켠 뒤의 첫 저장도 캐시에 남긴 답을 쓴다
	restart();
	await put(deckFile, deck('셋째'));
	expect(await save(await commit()), issues.join()).toEqual(nothing);
	// 남긴 답이 없으면 덱 목록과 테마를 보려고 한 번 빌드한다
	await forget();
	await put(deckFile, deck('넷째'));
	expect(await save(await commit()), issues.join()).toEqual({ ...nothing, builds: 1 });
	// 켤 때 미리 만든 답이 있으면 첫 저장도 기다리지 않는다. 미리 만드는 동안 들어온 저장은 그 빌드를 나눠 쓴다
	await forget();
	expect(await prepare(), issues.join()).toEqual({ ...nothing, builds: 1 });
	await put(deckFile, deck('넷째 뒤'));
	expect(await save(await commit()), issues.join()).toEqual(nothing);
	await put(deckFile, deck('넷째와 함께'));
	const together = await commit();
	await forget();
	let before = builders();
	const early = prepare();
	await vi.waitFor(() => { expect(builders()).toBe(before + 1); }, { timeout: 30_000 });
	expect(await save(together), issues.join()).toEqual(nothing);
	expect(await early).toMatchObject({ builds: 1 });
	// 끄면 도는 빌더를 끝내고 답을 남기지 않는다
	await forget();
	const stop = new AbortController();
	before = builders();
	const cut = prepare(stop.signal);
	await vi.waitFor(() => { expect(builders()).toBe(before + 1); }, { timeout: 30_000 });
	stop.abort();
	await cut;
	// Linux에서는 끝낸 자식이 Node의 node-compile-cache를 남긴다. 후보 검사가 만든 것만 본다.
	expect((await readdir(process.env.TMPDIR ?? '')).filter((name) => name !== 'node-compile-cache')).toEqual([]);
	await put(deckFile, deck('넷째를 끊은 뒤'));
	expect(await save(await commit()), issues.join()).toEqual({ ...nothing, builds: 1 });
	expect(chrome.opened).toBe(opened);

	// 건너뛰어도 이 후보의 덱과 판정은 거절한다
	await put(deckFile, deck('다섯째').replace('"theme": "default"', '"theme": "none"'));
	expect(await save(await commit())).toEqual({ ...nothing, passed: false });
	expect(issues.join()).toContain('테마 none');
	await put(deckFile, deck('다섯째'));
	await put(verdictFile, verdict({ status: '보류' }));
	expect(await save(await commit())).toEqual({ ...nothing, passed: false });
	expect(issues.join()).toContain('[theme-format] ' + verdictFile + '#/status');
	await rm(join(root, verdictFile));
	// 앞 판의 장면을 지운 저장은 달라진 것이다
	await put(deckFile, deck('여섯째'));
	await commit();
	await rm(join(root, 'scenes/card/preview.json'));
	expect(await save(await commit()), issues.join()).toEqual({ passed: true, builds: 1, types: 1, drawn: [] });
}, 240_000);

it('바뀐 장면과 새 테마에 걸리는 그림만 그린다. 검사한 것을 바로 반영하면 다시 그리지 않는다', async () => {
	const { root, git, put, scene, commit, land, save, restart, issues, cacheDir } = await repo();
	await put(note, "export const note = '처음';\n");
	for (const id of ['one', 'two']) await scene(id, undefined, true);
	await scene('three');
	await put('themes/ink/theme.css', themeCss('ink'));
	await put(deckFile, deck('처음'));
	const live = await commit();
	await git('switch', '-qc', 'paper');
	// 라이브와 같은 실험은 볼 것이 없다. 폴더는 게시와 촬영에 쓰므로 기억한 답이 있어도 만든다
	for (let n = 0; n < 2; n++) expect(await land(live), issues.join()).toEqual({ ...nothing, builds: 1 });

	const component = 'scenes/three/Scene.svelte';
	// 런타임의 다른 함수를 쓰게 되면 공용 청크가 달라져 모든 장면의 묶은 파일이 바뀐다. 고치지 않은 장면은 그래도 그리지 않는다
	await put(component, await readFile(join(root, component), 'utf8') + '\n<input class={{ wide: true }} value="1" onclick={() => 1} hidden />\n');
	const edited = await commit();
	expect(await land(edited), issues.join()).toEqual({ passed: true, builds: 1, types: 1, drawn: combos(['three'], ['default', 'ink']) });
	expect(await land(edited)).toMatchObject({ passed: true, types: 1, drawn: [] });

	await put(note, "export const note = '다음';\n");
	expect((await land(await commit())).drawn, issues.join()).toEqual(combos(['one', 'two'], ['default', 'ink']));
	await put('themes/sky/theme.css', themeCss('sky'));
	const themed = await commit();
	expect((await land(themed)).drawn, issues.join()).toEqual(combos(['one', 'two', 'three'], ['sky']));
	restart();
	expect((await land(themed)).drawn).toEqual([]);

	// 브라우저가 바뀌면 통과한 기록은 쓰지 않는다. 라이브에 이미 있는 것은 그때도 그리지 않는다
	await git('branch', '-f', 'main', edited);
	chrome.version = 'chromium/2';
	expect((await land(themed)).drawn).toEqual([...combos(['one', 'two'], ['default', 'ink', 'sky']), ...combos(['three'], ['sky'])].sort());
	// 기록이 사라지거나 깨져도 다시 그릴 뿐이다
	await writeFile(join(cacheDir, 'scene-passes.txt'), 'x'.repeat(500));
	expect((await land(themed)).drawn).toHaveLength(14);

	// package.json은 장면을 묶는 법을 바꿀 수 있고 잠금 파일은 어느 그림에나 닿을 수 있어, 둘 다 달라지면 모두 다시 그린다
	const all = { passed: true, builds: 1, types: 1, drawn: combos(['one', 'two', 'three'], ['default', 'ink', 'sky']) };
	const manifest: unknown = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
	await put('package.json', JSON.stringify({ ...Object(manifest), description: '다른 선언' }));
	expect(await save(await commit()), issues.join()).toEqual(all);
	for (const file of ['package.json', 'pnpm-lock.yaml']) await put(file, await readFile(join(FIXTURE_CONTENT, file)));
	expect(await save(await commit()), issues.join()).toEqual(all);
}, 300_000);

it('실패한 장면은 검사할 때마다 다시 그려 거절한다. 그 실험의 덱은 저장되지만 라이브에는 닿지 않는다', async () => {
	const { git, put, scene, commit, save, land, issues } = await repo();
	await scene('good');
	await put(deckFile, deck('처음'));
	await commit();
	await git('switch', '-qc', 'paper');
	await scene('bad', { title: '넘치는 글' });
	const broken = await commit();
	for (let n = 0; n < 2; n++) {
		expect(await land(broken)).toMatchObject({ passed: false, drawn: combos(['bad'], ['default']) });
		expect(issues.join()).toContain('[canvas-overflow] bad');
	}
	// 파일로 고친 실험의 커밋은 검사에 떨어져도 남는다. 그 위에서 덱만 고친 저장은 막지 않는다
	await put(deckFile, deck('둘째'));
	const deckOnly = await commit();
	expect(await save(deckOnly)).toEqual(nothing);
	expect(await land(deckOnly)).toMatchObject({ passed: false, drawn: combos(['bad'], ['default']) });
	// 같은 장면이 앞 판에 있다는 까닭으로 넘어간 그림도 통과한 것으로 적지 않는다
	await scene('good', { title: '다른 미리보기' });
	const other = await commit();
	expect(await save(other)).toMatchObject({ passed: true, drawn: combos(['good'], ['default']) });
	expect(await land(other)).toMatchObject({ passed: false, drawn: combos(['bad'], ['default']) });
}, 240_000);

it('커밋하지 않은 외부 수정이 라이브 폴더에 있어도 받아들일 때는 새 장면으로 그린다', async () => {
	const { put, scene, commit, save, issues } = await repo();
	await scene('card');
	await put(deckFile, deck('처음'));
	await commit();
	await scene('card', { title: '넘치는 글' });
	expect(await save(await commit())).toMatchObject({ passed: false, drawn: combos(['card'], ['default']) });
	expect(issues.join()).toContain('[canvas-overflow] card');
}, 120_000);

it('설치한 패키지를 쓰는 장면도 그대로면 다른 장면을 고치거나 다시 반영할 때 그리지 않는다', async () => {
	const { git, put, scene, commit, land, issues } = await repo();
	for (const file of ['package.json', 'pnpm-lock.yaml', ...['scene.ts', 'Scene.svelte', 'preview.json'].map((name) => 'scenes/lerp-card/' + name)]) {
		await put(file, await readFile(join(FIXTURE_CONTENT, file)));
	}
	await scene('plain');
	await put(deckFile, deck('처음'));
	await commit();
	await git('switch', '-qc', 'paper');
	// 후보마다 새 임시 폴더에 설치한다. 그 자리가 서명에 들면 라이브의 것과도, 통과한 기록과도 맞지 않는다
	await scene('plain', { title: '다른 미리보기' });
	expect(await land(await commit()), issues.join()).toMatchObject({ passed: true, drawn: combos(['plain'], ['default']) });
	await put('themes/ink/theme.css', themeCss('ink'));
	const themed = await commit();
	expect((await land(themed)).drawn, issues.join()).toEqual(combos(['lerp-card', 'plain'], ['ink']));
	expect(await land(themed)).toMatchObject({ passed: true, drawn: [] });
}, 240_000);

it('장면이 덱의 JSON을 타입으로 불러오면 덱만 바꾼 커밋도 타입을 검사한다', async () => {
	const { root, put, scene, commit, save, land, issues } = await repo();
	await scene('card');
	const component = 'scenes/card/Scene.svelte';
	await put(component, (await readFile(join(root, component), 'utf8')).replace('<script lang="ts">',
		"<script lang=\"ts\">\n\timport type book from '../../decks/book/deck.json';\n\tconst first: (typeof book)['segments'][number]['id'] = 'first';\n\tvoid first;"));
	await put(deckFile, deck('처음'));
	expect(await save(await commit()), issues.join()).toMatchObject({ passed: true, types: 1 });
	await put(deckFile, deck('둘째'));
	expect(await save(await commit()), issues.join()).toMatchObject({ passed: true, types: 1, drawn: [] });
	await put(deckFile, deckJson({ id: 'book', title: '빈 덱', segments: [] }));
	const broken = await commit();
	for (const check of [save, land]) {
		expect(await check(broken)).toMatchObject({ passed: false, types: 1, drawn: [] });
		expect(issues.join()).toContain('장면 타입 검사에 실패했습니다.');
	}
}, 240_000);

it('통과한 장면도 미리보기의 매체가 사라지면 다시 알린다', async () => {
	const { root, git, put, commit, save, land, issues } = await repo();
	const hash = PROBE_IMAGE.slice('media:'.length);
	const object = 'media/objects/' + hash.slice(0, 2) + '/' + hash;
	const meta = 'media/meta/' + hash.slice(0, 2) + '/' + hash + '.json';
	await put(deckFile, deck('처음'));
	await commit();
	await git('switch', '-qc', 'paper');
	await put('.git/hub/' + object, await readFile(join(FIXTURE_CONTENT, object)));
	await put(meta, await readFile(join(FIXTURE_CONTENT, meta)));
	for (const file of ['scene.ts', 'Scene.svelte']) await put('scenes/photo/' + file, await readFile(join(HUB, 'src/scenes/full-image', file)));
	const declared = 'scenes/photo/scene.ts';
	await put(declared, (await readFile(join(root, declared), 'utf8')).replace("'full-image'", "'photo'"));
	const preview = JSON.parse(await readFile(join(HUB, 'src/scenes/full-image/preview.json'), 'utf8'));
	await put('scenes/photo/preview.json', JSON.stringify({ ...preview, image: PROBE_IMAGE }));
	const good = await commit();
	expect(await land(good), issues.join()).toMatchObject({ passed: true, drawn: combos(['photo'], ['default']) });
	expect(await land(good)).toMatchObject({ passed: true, drawn: [] });
	await rm(join(root, '.git/hub', object));
	expect(await land(good)).toMatchObject({ passed: false, drawn: [] });
	expect(issues.join()).toContain('[preview-media-missing] photo');
	// 내용이 원본을 추적하면 그 원본만 지운 커밋도 거절한다
	await put(object, await readFile(join(FIXTURE_CONTENT, object)));
	expect(await save(await commit()), issues.join()).toMatchObject({ passed: true, drawn: [] });
	await rm(join(root, object));
	const gone = await commit();
	for (const check of [save, land]) {
		expect(await check(gone)).toMatchObject({ passed: false, drawn: [] });
		expect(issues.join()).toContain('[preview-media-missing] photo');
	}
}, 240_000);

it('은퇴한 테마는 덱에 없을 때만 빼고, 다시 쓸 때는 같은 그림의 통과 기록이 있어도 그린다', async () => {
	const { git, put, scene, commit, save, land, issues } = await repo();
	await scene('card');
	await put('themes/ink/theme.css', themeCss('ink'));
	await put(verdictFile, verdict());
	await put(deckFile, deck('처음'));
	const both = combos(['card'], ['default', 'ink']);
	const onlyInk = combos(['card'], ['ink']);
	expect((await save(await commit())).drawn, issues.join()).toEqual(both);
	await put(verdictFile, verdict({ status: 'retired' }));
	expect(await save(await commit())).toEqual(nothing);
	await put(verdictFile, verdict({ status: 'adopted' }));
	expect((await save(await commit())).drawn, issues.join()).toEqual(onlyInk);
	await put(verdictFile, verdict({ status: 'retired' }));
	await scene('card', { title: '고친 장면' });
	expect((await save(await commit())).drawn).toEqual(combos(['card'], ['default']));
	await git('switch', '-qc', 'paper');
	await put(deckFile, deck('다시 쓰기').replace('"theme": "default"', '"theme": "ink"'));
	const reused = await commit();
	expect((await save(reused)).drawn, issues.join()).toEqual(onlyInk);
	// 반영과 동기화는 실험의 저장 기록이 있어도 라이브가 건너뛰던 테마를 확인한다.
	expect((await land(reused)).drawn, issues.join()).toEqual(onlyInk);
	await scene('card', { title: '덱에서 쓰는 동안' });
	expect((await save(await commit())).drawn).toEqual(both);
}, 150_000);
