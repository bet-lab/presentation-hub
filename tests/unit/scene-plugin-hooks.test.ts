import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scenesPlugin } from '../../vite/scenes/plugin.ts';
import { HUB_ROOT } from '../../vite/paths.ts';

// 장면 플러그인의 load·transform 훅을 직접 부른다. 장면 뿌리는 임시 폴더, 허브는 이 리포다.

type Hook = (this: unknown, ...args: unknown[]) => unknown;

let tmp: string;
let card: string;
let plugin: Plugin;

const ctx = { resolve: async () => null, environment: { name: 'client' } };
const hook = (name: 'load' | 'transform' | 'configResolved'): Hook => {
	const h = plugin[name] as Hook | { handler: Hook };
	return typeof h === 'function' ? h : h.handler;
};
const load = (id: string) => hook('load').call(ctx, id);
const transform = (code: string, id: string) => hook('transform').call(ctx, code, id);
const write = (name: string, body: string) => {
	const file = join(card, name);
	writeFileSync(file, body);
	return file;
};
const map = `//# sourceMappingURL=data:application/json;base64,${Buffer.from('{"version":3,"sources":["x"],"mappings":""}').toString('base64')}`;

beforeEach(() => {
	tmp = realpathSync(mkdtempSync(join(tmpdir(), 'ph-hooks-')));
	const scenes = join(tmp, 'content/scenes');
	card = join(scenes, 'card');
	mkdirSync(card, { recursive: true });
	mkdirSync(join(tmp, 'content/decks/demo'), { recursive: true });
	writeFileSync(join(tmp, 'content/decks/demo/deck.json'), '{}');
	writeFileSync(join(card, 'scene.ts'), "export default { id: 'card' };\n");
	writeFileSync(join(card, 'Scene.svelte'), '<p>card</p>\n');
	plugin = scenesPlugin({ roots: [{ dir: scenes, origin: 'content' }], hubRoot: HUB_ROOT });
	hook('configResolved').call(ctx, { command: 'build' });
});

afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe('load', () => {
	// 고칠 것이 없어도 읽은 글을 돌려준다. 그래야 Vite 가 파일을 한 번 더 읽지 않는다(두 읽기 사이에 바뀔 수 있다).
	it.each([
		['scene.ts', "export const a = 1;\n"],
		['helper.js', 'export const b = 2;\n'],
		['helper.mjs', 'export const c = 3;\n'],
		['s.css', 'p { color: red; }\n'],
		['Scene.svelte', '<p>card</p>\n']
	])('returns the text it read for a clean %s', (name, body) => {
		const file = write(name, body);
		expect(load(file)).toEqual({ code: body, map: null });
		expect(load(`${file}?t=1`)).toEqual({ code: body, map: null });
	});

	it('returns the stripped text when the file has a map comment', () => {
		const file = write('helper.js', `export const b = 2;\n${map}\n`);
		const out = load(file) as { code: string };
		expect(out.code).not.toContain('sourceMappingURL');
		expect(out.code.split('\n')).toHaveLength(3);
	});

	// 다른 로더가 코드를 내는 id 와 장면의 것이 아닌 파일은 건드리지 않는다.
	it.each(['helper.js?raw', 'helper.js?url', 'helper.js?worker', 'helper.js?sharedworker', 'a.png', 'data.json'])(
		'leaves %s to its own loader',
		(name) => {
			write(name.split('?')[0]!, name.endsWith('.json') ? '{}' : 'x');
			expect(load(join(card, name))).toBeNull();
		}
	);

	it('leaves files outside the scene roots alone', () => {
		writeFileSync(join(tmp, 'content/decks/demo/x.js'), 'export {};\n');
		expect(load(join(tmp, 'content/decks/demo/x.js'))).toBeNull();
	});

	// Svelte 의 가상 스타일 모듈은 그 플러그인이 낸다. 캐시가 비어 있으면 그 플러그인이 아무것도 내지 않고 Vite 가
	// .svelte 파일을 읽어 맵 주석을 따라간다. 보통의 .svelte 파일에는 맵 주석이 없으므로 있으면 거절한다.
	it('leaves a Svelte style id to vite-plugin-svelte, and refuses it when the component has a map comment', () => {
		const style = `${join(card, 'Scene.svelte')}?svelte&type=style&lang.css`;
		expect(load(style)).toBeNull();
		write('Scene.svelte', `<script>\n${map}\n</script>\n<p>card</p>\n<style>p { color: red; }</style>\n`);
		expect(() => load(style)).toThrow('장면 import 거절: card: Scene.svelte?svelte&type=style&lang.css');
	});

	// Vite 가 코드나 스타일로 읽지만 장면이 쓰지 않는 종류다. 직접 요청이나 new Worker(new URL()) 로도 닿으므로
	// 훅에서도 거절한다.
	it.each(['x.mdx', 'helper', 'x.cjs', 'x.tsx', 's.scss'])('refuses a scene file of a type scenes do not use: %s', (name) => {
		const file = write(name, 'export default 1;\n');
		expect(() => load(file)).toThrow(`장면 import 거절: card: ${name}`);
	});

	// 허용 목록 밖의 확장자. Vite 는 Sec-Fetch-Dest: script 나 ?import 가 붙은 요청이면 이런 파일도 모듈로 읽는다.
	it.each(['helper.gen', 'notes.txt', 'shader.glsl', 'a.PNG', 'notes.txt?raw'])(
		'refuses a scene file whose extension is not on the allowlist: %s',
		(name) => {
			write(name.split('?')[0]!, 'export default 1;\n');
			expect(() => load(join(card, name))).toThrow(`장면 import 거절: card: ${name}`);
		}
	);

	// CSS Modules 파일. Vite 는 질의까지 본 id 전체로 CSS Modules 인지 정한다.
	it.each(['x.module.css', 'x.module.css?inline', 'helper.js?x.module.css', 'a.png?x.module.css'])(
		'refuses a CSS Modules id: %s',
		(name) => {
			write(name.split('?')[0]!, '.a { color: red; }\n');
			expect(() => load(join(card, name))).toThrow(`장면 import 거절: card: ${name} — CSS Modules 파일`);
		}
	);

	// worker 의 첫 파일은 코드여야 한다. 개발 서버는 그 파일을 ?worker_file 로 부른다.
	it.each(['a.png?worker_file&type=module', 'data.json?worker_file&type=module'])('refuses a worker entry that is not code: %s', (name) => {
		write(name.split('?')[0]!, name.includes('.json') ? '{}' : 'x');
		expect(() => load(join(card, name))).toThrow(`장면 import 거절: card: ${name}`);
	});

	it('reads the file without its fragment', () => {
		const file = write('part.js', 'export const p = 1;\n');
		expect(load(`${file}#section`)).toEqual({ code: 'export const p = 1;\n', map: null });
	});
});

describe('transform', () => {
	// Vite 의 css 플러그인은 id 전체로 스타일인지 정한다. 코드 파일이어도 그 id 가 스타일로 컴파일되면 스타일 검사도 한다.
	it('checks the stylesheet rules on a code file that Vite compiles as CSS', async () => {
		const file = write('helper.js', 'p { background: url(../../decks/demo/deck.json); }\n');
		await expect(transform('p { background: url(../../decks/demo/deck.json); }\n', `${file}?x.css`)).rejects.toThrow(
			'url(../../decks/demo/deck.json)'
		);
	});

	// .svelte 의 검사는 load 가 돌려준 글로 한다. 디스크를 다시 읽으면 그사이 바뀐 파일을 보게 된다.
	it('checks the Svelte source that load returned, not a second read', async () => {
		const bad = "<script>\n\tconst u = new URL('../../decks/demo/deck.json', import.meta.url).href;\n</script>\n\n<p>{u}</p>\n";
		const file = write('Scene.svelte', bad);
		load(file);
		write('Scene.svelte', '<p>card</p>\n');
		await expect(transform('/* 컴파일된 코드 */', file)).rejects.toThrow("new URL('../../decks/demo/deck.json', import.meta.url)");
	});
});
