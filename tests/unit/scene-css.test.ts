import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cssRefusal } from '../../vite/scenes/css.ts';

let tmp: string;
let folder: string;
let file: string;
const noHash = async () => false;

beforeEach(() => {
	tmp = realpathSync(mkdtempSync(join(tmpdir(), 'ph-css-')));
	folder = join(tmp, 'content/scenes/card');
	mkdirSync(join(folder, 'img'), { recursive: true });
	mkdirSync(join(tmp, 'content/decks/demo'), { recursive: true });
	mkdirSync(join(tmp, 'content/scenes/other'), { recursive: true });
	writeFileSync(join(tmp, 'content/decks/demo/deck.json'), '{"id":"demo"}');
	writeFileSync(join(tmp, 'content/scenes/other/x.png'), '');
	writeFileSync(join(folder, 'bg.png'), '');
	writeFileSync(join(folder, 'img/a b.png'), '');
	file = join(folder, 'Scene.svelte');
});

afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const check = (css: string, hash = noHash) => cssRefusal(css, file, folder, hash);

describe('accepts', () => {
	it.each([
		'p { background: url(./bg.png); }',
		'p { background: url("./bg.png?v=1#x"); }',
		"p { background: url('./img/a%20b.png'); }",
		'p { background: url(data:image/png;base64,AAAA); }',
		'p { fill: url(#grad); }',
		'p { background: image-set("./bg.png" 1x, "./img/a b.png" type("image/png") 2x); }',
		'p { background: linear-gradient(red, blue); }',
		'/* url(../../decks/demo/deck.json) @import "https://x.test/a.css"; */ p { color: red; }',
		'p::after { content: "/*"; background: url(./bg.png); } /* */'
	])('%s', async (css) => {
		expect(await check(css)).toBeNull();
	});
});

describe('refuses', () => {
	it.each([
		['the deck file', 'p { background: url(../../decks/demo/deck.json); }', '장면 폴더 밖의 파일이다'],
		['a sibling scene', 'p { background: url("../other/x.png"); }', '장면 폴더 밖의 파일이다'],
		['an encoded way out', 'p { background: url(./%2e%2e/%2e%2e/%2e%2e/decks/demo/deck.json); }', '장면 폴더'],
		['a missing file', 'p { background: url(./missing.png); }', '그런 파일이 없다'],
		['http', 'p { background: url(https://example.com/a.png); }', '바깥 주소'],
		['protocol-relative', 'p { background: url(//cdn.example.com/a.png); }', '바깥 주소'],
		['an absolute path', 'p { background: url(/favicon.png); }', '절대 경로'],
		['a bare name', 'p { background: url(bg.png); }', './ 나 ../'],
		['an alias', 'p { background: url($lib/x.png); }', './ 나 ../'],
		['an escape', 'p { background: url(\\.\\./\\.\\./decks/demo/deck.json); }', '역슬래시'],
		['upper-case URL()', 'p { background: URL(../../decks/demo/deck.json); }', '장면 폴더 밖의 파일이다'],
		['image-set string', 'p { background: image-set("../../decks/demo/deck.json" 1x); }', '장면 폴더 밖의 파일이다'],
		['-webkit-image-set', 'p { background: -webkit-image-set("../../decks/demo/deck.json" 1x); }', '장면 폴더 밖의 파일이다'],
		['data-uri()', 'p { background: data-uri("../../decks/demo/deck.json"); }', '장면 폴더 밖의 파일이다'],
		['a remote @import', '@import url("https://fonts.example.com/a.css");', '바깥 주소'],
		['an @import out', '@import "../../decks/demo/deck.json";', '장면 폴더 밖의 파일이다'],
		['an unreadable @import', '@import foo;', '읽을 수 없다'],
		['a commented @import', '@import /* x */ "../../decks/demo/deck.json";', '장면 폴더 밖의 파일이다'],
		// 파일이 아니라 따라가 볼 곳이 없다.
		['a data: @import', '@import "data:text/css,p{color:red}";', '@import 로 data:'],
		['a data: @import in url()', '@import url(data:text/css;base64,cHt9);', '@import 로 data:'],
		['a /* inside an unquoted url', 'p { background: url(./img/*x*/../../../decks/demo/deck.json); } /* */', '장면 폴더 밖의 파일이다']
	])('%s', async (_name, css, why) => {
		expect((await check(css))?.why).toContain(why);
	});

	it('refuses a link inside the folder that points out', async () => {
		symlinkSync(join(tmp, 'content/decks/demo/deck.json'), join(folder, 'link.png'));
		expect((await check('p { background: url(./link.png); }'))?.why).toContain('장면 폴더 밖의 파일이다');
	});

	it('refuses a # name that resolves as a package import', async () => {
		const css = 'p { background: url(#deck); }';
		expect((await check(css, async () => true))?.why).toContain('# 이름');
	});

	it('follows @import into the imported file', async () => {
		writeFileSync(join(folder, 'inner.css'), 'p { background: url(../../decks/demo/deck.json); }');
		const found = await check('@import "./inner.css";');
		expect(found?.ref).toBe('url(../../decks/demo/deck.json)');
		writeFileSync(join(folder, 'inner.css'), '@import url(./inner.css);\np { background: url(./bg.png); }');
		expect(await check("@import url('./inner.css') screen;")).toBeNull();
	});
});
