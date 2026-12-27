import { homedir, tmpdir } from 'node:os';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir } from '../helpers/build.ts';
import { copyFixtureContent } from '../helpers/content.ts';
import { sceneSite } from '../helpers/scene-site.ts';

// 만든 것은 만든 바로 뒤에 치울 일로 적는다. 허브가 뜨지 못해도 앞서 만든 내용과 폴더를 거꾸로 치운다
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

// 운영하는 서버 프로세스는 vite 를 불러오지 않는다(설계 5.2절). 진입 파일의 글만 봐서는 청크에 남은 import 가
// 드러나지 않으므로, 서버를 모듈 해석을 적는 훅과 함께 띄워 실제로 푼 모듈을 본다.
const MODULE_LOG = fileURLToPath(new URL('../helpers/module-log.ts', import.meta.url));

/** 모듈 주소가 vite 패키지의 파일이다. 리포를 둔 폴더 이름처럼 주소의 다른 자리에 든 글자로는 가르지 않는다 */
const isViteModule = (url: string): boolean => /\/node_modules\/vite\/|\/\.pnpm\/vite@/.test(url);

describe('isViteModule', () => {
	it('vite 패키지 폴더의 파일만 vite 로 본다. 주소의 다른 자리에 든 vite 글자는 보지 않는다', () => {
		for (const url of [
			'file:///work/hub/node_modules/vite/dist/node/index.js',
			'file:///work/hub/node_modules/.pnpm/vite@8.4.0_@types+node@26.0.0/node_modules/vite/dist/node/chunks/a.js',
			'file:///work/hub/node_modules/.pnpm/vite@8.4.0/node_modules/rolldown/dist/index.mjs',
			'file:///C:/work/hub/node_modules/vite/dist/node/index.js'
		]) {
			expect(isViteModule(url), url).toBe(true);
		}
		for (const url of [
			'file:///work/vite-projects/hub/build/index.js',
			'file:///work/hub/node_modules/vitest/dist/index.js',
			'file:///work/hub/build/server/chunks/invite.js',
			'node:fs'
		]) {
			expect(isViteModule(url), url).toBe(false);
		}
	});
});

/** SSE 응답에서 조건에 맞는 build 이벤트의 data 글이 올 때까지 읽는다 */
async function readBuildEvent(url: string, match: (data: string) => boolean): Promise<string> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 30_000);
	try {
		const res = await fetch(url, { signal: controller.signal });
		expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/);
		const reader = res.body?.pipeThrough(new TextDecoderStream()).getReader();
		if (reader === undefined) throw new Error('응답 몸이 없다');
		let text = '';
		for (;;) {
			const { value, done } = await reader.read();
			if (done) throw new Error(`이벤트가 오기 전에 끝났다: ${text}`);
			text += value;
			for (const block of text.split('\n\n')) {
				const data = block
					.split('\n')
					.filter((line) => line.startsWith('data:'))
					.map((line) => line.slice('data:'.length).trim())
					.join('\n');
				if (block.includes('event: build') && match(data)) {
					await reader.cancel();
					return data;
				}
			}
		}
	} finally {
		clearTimeout(timer);
		controller.abort();
	}
}

describe('서버 프로세스', () => {
	it('실험의 장면 화면과 발표 주소가 200 이고 빌더 자식이 세대를 만든 뒤에도, 서버 프로세스가 푼 모듈 이름에 vite 가 없다', async () => {
		const logs = await tempDir('ph-modules-');
		cleanups.push(logs.cleanup);
		const log = join(logs.dir, 'modules.log');
		const { hub, url, close } = await sceneSite({ options: { nodeArgs: ['--import', MODULE_LOG], env: { PH_MODULE_LOG: log } } });
		cleanups.push(close);

		const res = await fetch(`${url}/scenes`);
		expect(res.status).toBe(200);
		const html = await res.text();
		// 페이지는 첫 빌드를 기다려 그 세대의 플레이어 주소를 싣는다
		const player = /\/g\/([0-9a-f]{16})\/player\.html/.exec(html);
		expect(player, hub.output()).not.toBeNull();
		const served = await fetch(`${hub.url}/g/${player?.[1] ?? ''}/player.html`);
		expect(served.status).toBe(200);
		// 발표 주소는 덱을 열고 세대의 플레이어 문서에 부트 값을 넣는다. 그 길에서 푼 모듈도 본다
		const present = await fetch(`${hub.url}/decks/demo/present`);
		expect(present.status, hub.output()).toBe(200);
		expect(await present.text()).toContain('id="ph-boot"');

		const modules = (await readFile(log, 'utf8')).split('\n').filter((line) => line !== '');
		expect(modules.some((m) => m.endsWith('/build/index.js'))).toBe(true);
		expect(modules.filter(isViteModule)).toEqual([]);
	});
});

describe('서버가 브라우저로 보내는 글', () => {
	it('새 장면이 실패하면 앞 세대의 다른 청크를 내주고 고치면 새 세대로 바뀐다', async ({ onTestFinished }) => {
		const { hub, root, url, close } = await sceneSite();
		onTestFinished(close);
		const page = async () => (await fetch(`${url}/scenes`)).text();
		const first = await page();
		const generation = /\/g\/([0-9a-f]{16})\/player\.html/.exec(first)?.[1];
		const title = /\/g\/[0-9a-f]{16}\/scenes\/title-[\w-]+\.js/.exec(first)?.[0];
		if (!generation || !title) throw new Error('첫 세대에 제목 장면이 없다.');
		const original = await (await fetch(hub.url + title)).text();
		const dir = join(root, 'scenes/sample-card--new');
		await mkdir(dir);
		await writeFile(join(dir, 'scene.ts'), `
			import { defineScene, text } from '@presentation-hub/scene-kit';
			export default defineScene({ id: 'sample-card--new', variantOf: 'sample-card', name: '새 카드',
				version: 1, kind: 'slide', props: { title: text({ label: '제목' }) } });
		`);
		await writeFile(join(dir, 'preview.json'), '{"title":"자기 제목"}');
		await writeFile(join(dir, 'Scene.svelte'), '<p>{</p>');
		const events = url + '/events';
		const failed = await readBuildEvent(events, (data) => data.includes('"ok":false') && data.includes('sample-card--new'));
		expect(JSON.parse(failed)).toMatchObject({ errors: [{ rule: 'compile-failed', scene: 'sample-card--new' }] });
		expect(await page()).toContain(title);
		const held = await fetch(hub.url + title);
		expect(held.status).toBe(200);
		expect(await held.text()).toBe(original);
		await writeFile(join(dir, 'Scene.svelte'), '<p>새 카드</p>');
		const success = await readBuildEvent(events, (data) => data.includes('"ok":true') && !data.includes(generation));
		const recovered = await page();
		expect(recovered).toContain(`/g/${JSON.parse(success).generation}/player.html`);
		expect(recovered).toContain('sample-card--new');
		expect(recovered).not.toContain('compile-failed');
	});

	it('내보내지 않은 이름을 가져오면 HTML 과 빌드 알림에 두 파일의 장면 경로만 남는다', async ({ onTestFinished }) => {
		const cache = await tempDir('ph-missing-export-');
		onTestFinished(cache.cleanup);
		const card = 'scenes/sample-card';
		const { root, url, close } = await sceneSite({
			options: { cacheDir: cache.dir },
			prepare: async (lab) => {
				await writeFile(join(lab, card, 'label.ts'), "export const other = 'Card';");
				await writeFile(join(lab, card, 'scene.ts'), `
					import { defineScene } from '@presentation-hub/scene-kit';
					import { label } from './label.ts';
					export default defineScene({ id: 'sample-card', name: label, version: 1, kind: 'slide', props: {} });
				`);
			}
		});
		onTestFinished(close);

		const html = await (await fetch(`${url}/scenes`)).text();
		const data = await readBuildEvent(`${url}/events`, (d) => d.includes('"ok":false'));
		expect(html).toContain('data-testid="build-error"');
		expect(JSON.parse(data)).toMatchObject({ ok: false, errors: [{ rule: 'compile-failed', scene: 'sample-card' }] });
		const prefixes = [
			'.sources-', basename(cache.dir), basename(join(root, '..')),
			homedir(), await realpath(homedir()), tmpdir(), await realpath(tmpdir()), '/tmp/', '/private/tmp/'
		];
		for (const text of [html, data]) {
			expect(text).toContain('compile-failed');
			expect(text).toContain('MISSING_EXPORT');
			expect(text).toContain(`${card}/scene.ts`);
			expect(text).toContain(`${card}/label.ts`);
			for (const folder of ['content', basename(root)]) expect.soft(text).not.toMatch(new RegExp(`${folder}/${card}/(scene|label)`));
			for (const prefix of prefixes) expect.soft(text.includes(prefix), prefix).toBe(false);
		}
	});

	it('scene.ts 구문 오류의 HTML 과 빌드 알림에 장면 경로만 남고 홈과 임시 폴더가 없다', async ({ onTestFinished }) => {
		const file = 'scenes/sample-card/scene.ts';
		const { root, url, close } = await sceneSite({
			prepare: async (lab) => {
				const path = join(lab, file);
				await writeFile(path, (await readFile(path, 'utf8')) + '\nconst broken: = ;\n');
			}
		});
		onTestFinished(close);

		const html = await (await fetch(`${url}/scenes`)).text();
		const data = await readBuildEvent(`${url}/events`, (d) => d.includes('"ok":false'));
		expect(html).toContain('data-testid="build-error"');
		expect(JSON.parse(data)).toMatchObject({ ok: false, errors: [{ rule: 'compile-failed', scene: 'sample-card' }] });
		const prefixes = [root, basename(join(root, '..')), homedir(), tmpdir(), '/tmp/', '/private/tmp/'];
		for (const text of [html, data]) {
			expect(text).toContain('compile-failed');
			expect(text).toContain(file);
			for (const prefix of [...prefixes, await realpath(homedir()), await realpath(tmpdir())]) {
				expect.soft(text.includes(prefix), prefix).toBe(false);
			}
		}
	});

	it('장면 화면의 HTML 과 빌드 알림의 빌드 거절에는 내용 폴더의 절대 경로가 없다', async () => {
		const { root, url, close } = await sceneSite({
			copy: copyFixtureContent,
			prepare: (lab) => writeFile(join(lab, 'scenes/sample-card/Scene.svelte'), '<p>깨짐</p>\n</div>\n')
		});
		cleanups.push(close);

		const html = await (await fetch(`${url}/scenes`)).text();
		expect(html).toContain('data-testid="build-error"');
		expect(html).toContain('compile-failed');
		expect(html).toContain('scenes/sample-card/Scene.svelte');
		expect(html).not.toContain(root);

		const data = await readBuildEvent(`${url}/events`, (d) => d.includes('"ok":false'));
		expect(JSON.parse(data)).toMatchObject({ ok: false, errors: [{ rule: 'compile-failed', scene: 'sample-card' }] });
		expect(data).toContain('</div>');
		expect(data).not.toContain(root);
	});
});
