import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { metaUrlRefusal } from '../../vite/scenes/meta-url.ts';

let tmp: string;
let folder: string;
const noHash = async () => false;

beforeEach(() => {
	tmp = realpathSync(mkdtempSync(join(tmpdir(), 'ph-url-')));
	folder = join(tmp, 'content/scenes/card');
	mkdirSync(join(folder, 'gl'), { recursive: true });
	mkdirSync(join(tmp, 'content/decks/demo'), { recursive: true });
	writeFileSync(join(tmp, 'content/decks/demo/deck.json'), '{"id":"demo"}');
	writeFileSync(join(folder, 'shader.glsl'), 'void main() {}');
	writeFileSync(join(folder, 'gl/worker.js'), '');
});

afterEach(() => rmSync(tmp, { recursive: true, force: true }));

// 장면 폴더의 scene.ts 로 본다.
const checkTs = (code: string) => metaUrlRefusal(code, join(folder, 'scene.ts'), folder, noHash);

// Scene.svelte 는 디스크의 원본을 읽는다. 넘기는 code 는 컴파일된 글일 수 있어 쓰지 않는다.
function checkSvelte(source: string) {
	const file = join(folder, 'Scene.svelte');
	writeFileSync(file, source);
	return metaUrlRefusal('/* 컴파일된 코드 */', file, folder, noHash);
}

describe('accepts', () => {
	it.each([
		"const u = new URL('./shader.glsl', import.meta.url);",
		'const u = new URL("./shader.glsl?raw#x", import.meta.url);',
		'const u = new URL(`./shader.glsl`, import.meta.url);',
		"const w = new Worker(new URL('./gl/worker.js', import.meta.url), { type: 'module' });",
		"const u = new URL('data:text/plain,hi', import.meta.url);",
		"const u: string = new URL('./shader.glsl', import.meta.url).href;",
		"const u = new URL('../../decks/demo/deck.json', location.href);", // import.meta.url 이 아니면 Vite 가 풀지 않는다
		"const here = new URL(import.meta.url);",
		"// new URL('../../decks/demo/deck.json', import.meta.url)\nconst s = \"new URL('../../decks/demo/deck.json', import.meta.url)\";",
		// glob 으로 시작하기만 하는 다른 이름은 Vite 의 glob 플러그인이 건드리지 않는다
		'const s = import.meta.globalSettings;',
		"const s = import.meta['globalSettings'];"
	])('%s', async (code) => {
		expect(await checkTs(code)).toBeNull();
	});
});

describe('refuses', () => {
	it.each([
		['the deck file', "new URL('../../decks/demo/deck.json', import.meta.url);", '장면 폴더 밖의 파일이다'],
		['a worker out of the folder', "new Worker(new URL('../../decks/demo/deck.json', import.meta.url));", '장면 폴더 밖의 파일이다'],
		['a missing file', "new URL('./missing.glsl', import.meta.url);", '그런 파일이 없다'],
		['a bare name', "new URL('shader.glsl', import.meta.url);", './ 나 ../'],
		['an absolute path', "new URL('/favicon.png', import.meta.url);", '절대 경로'],
		['http', "new URL('https://example.com/a.png', import.meta.url);", '바깥 주소'],
		['an escape', "new URL('\\x2e\\x2e/\\x2e\\x2e/decks/demo/deck.json', import.meta.url);", '역슬래시'],
		['a # name', "new URL('#lib/x.png', import.meta.url);", '# 이름'],
		['a variable', 'const name = "a";\nnew URL(name, import.meta.url);', '글자 그대로가 아니라'],
		['a template with ${}', 'const n = 1;\nnew URL(`./gl/${n}.glsl`, import.meta.url);', '글자 그대로가 아니라'],
		['a cast base', "new URL('../../decks/demo/deck.json', import.meta.url as string);", '장면 폴더 밖의 파일이다'],
		['import.meta["url"]', "new URL('../../decks/demo/deck.json', import.meta['url']);", '장면 폴더 밖의 파일이다'],
		['import.meta.glob', "const names = Object.keys(import.meta.glob('../../decks/*/deck.json'));", 'import.meta.glob'],
		["import.meta['glob']", "const names = Object.keys(import.meta['glob']('../../decks/*/deck.json'));", 'import.meta.glob']
	])('%s', async (_name, code, why) => {
		expect((await checkTs(code))?.why).toContain(why);
	});

	// Vite 는 확장자가 없는 파일을 JavaScript 로 읽는다. 장면 검사도 그렇게 읽어야 그 안의 glob·new URL 을 본다.
	it('reads an extensionless helper as JavaScript', async () => {
		const code = "export default Object.keys(import.meta.glob('../../decks/*/deck.json'));\n";
		expect((await metaUrlRefusal(code, join(folder, 'helper'), folder, noHash))?.why).toContain('import.meta.glob');
		const url = "export default new URL('../../decks/demo/deck.json', import.meta.url).href;\n";
		expect((await metaUrlRefusal(url, join(folder, 'helper'), folder, noHash))?.why).toContain('장면 폴더 밖의 파일이다');
	});

	it('refuses a link inside the folder that points out', async () => {
		symlinkSync(join(tmp, 'content/decks/demo/deck.json'), join(folder, 'link.json'));
		expect((await checkTs("new URL('./link.json', import.meta.url);"))?.why).toContain('장면 폴더 밖의 파일이다');
	});

	it('reads the <script> and the markup of a Scene.svelte from disk', async () => {
		const script = `<script lang="ts">\n\tconst u: string = new URL('../../decks/demo/deck.json', import.meta.url).href;\n</script>\n\n<p>{u}</p>\n`;
		expect((await checkSvelte(script))?.ref).toBe("new URL('../../decks/demo/deck.json', import.meta.url)");
		const markup = `<p>{new URL('../../decks/demo/deck.json', import.meta.url).href}</p>\n`;
		expect((await checkSvelte(markup))?.why).toContain('장면 폴더 밖의 파일이다');
		// 자바스크립트로 읽으면 주석이지만 Svelte 에서는 <script> 다
		const hidden = `/* <script>\n\tconst u = new URL('../../decks/demo/deck.json', import.meta.url);\n</script> */\n`;
		expect((await checkSvelte(hidden))?.why).toContain('장면 폴더 밖의 파일이다');
		expect(await checkSvelte(`<script>\n\tconst u = new URL('./shader.glsl', import.meta.url);\n</script>\n\n<p>{u}</p>\n`)).toBeNull();
	});
});
