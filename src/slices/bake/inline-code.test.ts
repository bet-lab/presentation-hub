import { describe, expect, it } from 'vitest';
import {
	EmbedBlobUrl,
	EmbedDataUrl,
	PlacedMedia,
	SideFile,
	UnsafeScript,
	UnsafeStyle,
	UnsafeTemplate
} from './bake.model.ts';
import { InvalidValue, MediaHash, MediaType } from './bake.values.ts';
import { bakedMediaJson, phDataJson, rejectedJson, type BakeJson } from './html.wire.ts';
import { cssForStyle, htmlDocument, jsForScript, jsonForScript } from './inline-code.server.ts';

// 구운 HTML 에 넣는 글 가리기(Review Focus 4). 가린 글에 요소를 일찍 닫는 글이 남지 않고, 그 언어 안에서 값이 같은지 본다.
// JS 의 값은 실제로 돌려 견준다. 시험의 코드는 모듈로도 스크립트로도 같은 값이 되게 쓴다.

const DANGER = /<\/script|<!--/i;

const NUL = String.fromCharCode(0);
const HIGH = String.fromCharCode(0xd800);
const LOW = String.fromCharCode(0xdc00);

/** 거절. 가린 글이 나오면 시험이 실패한다 */
const rejectionOf = <T>(out: string | T): T => {
	if (typeof out === 'string') throw new Error(`거절하지 않고 가렸다: ${JSON.stringify(out)}`);
	return out;
};

/** 거절을 옮긴 응답의 첫 말 */
const firstMessage = (json: BakeJson): string => (json.ok ? '' : (json.errors[0]?.message ?? ''));

/** 가린 JS. 가리지 못하면 시험이 실패한다 */
const hidden = (code: string): string => {
	const out = jsForScript(code);
	if (typeof out !== 'string') throw new Error(`가리지 못했다: ${out.constructor.name}`);
	return out;
};

/** 전역에서 코드를 돌린 마지막 식의 값 */
const run = (code: string): unknown => globalThis.eval(code);

const parseHtml = (html: string): Document => new DOMParser().parseFromString(html, 'text/html');

const hashOf = (hex: string): MediaHash => {
	const hash = MediaHash.parseRef(`media:${hex}`);
	if (hash instanceof InvalidValue) throw new Error(`시험의 해시가 틀렸다: ${hex}`);
	return hash;
};

const mimeOf = (raw: string): MediaType => {
	const mime = MediaType.parse(raw);
	if (mime instanceof InvalidValue) throw new Error(`시험의 형식이 틀렸다: ${raw}`);
	return mime;
};

describe('jsonForScript', () => {
	it('JSON 의 < 는 \\u003c 가 된다', () => {
		const value = { title: '</SCRIPT><!-- <b>', list: ['<', '</script'] };
		const out = jsonForScript(value);
		expect(out).not.toContain('<');
		expect(out).toContain('"\\u003c/SCRIPT>\\u003c!-- \\u003cb>"');
		expect(JSON.parse(out)).toEqual(value);
	});
});

describe('jsForScript', () => {
	it('가린 JS 의 글에 </script 와 <!-- 가(대소문자를 가리지 않고) 남지 않는다', () => {
		const code = [
			'const a = "</SCRIPT>";',
			"const b = '<!--';",
			'const c = `</ScRiPt> ${a} <!--`;',
			'const d = /<!--|[</script]/i;',
			'/* </script> <!-- */',
			'// </Script>',
			'let n = 1;',
			'export const e = 0<!--n;',
			'export const f = 1<</script>/.test("script>");',
			'export { a, b, c, d };'
		].join('\n');
		expect(code).toMatch(DANGER);
		const out = hidden(code);
		expect(out).not.toMatch(DANGER);
		// 모듈의 <!-- 는 주석이 아니라 < 와 ! 와 -- 다. 두 토큰 사이에 빈칸을 넣는다
		expect(out).toContain('export const e = 0< !--n;');
	});

	it('가린 글을 다시 풀면 원래 값과 같다', () => {
		const value = { a: '</script>', b: ['<!--', '<\u2028>'], c: '\ud800' };
		expect(JSON.parse(jsonForScript(value))).toEqual(value);

		const code = '["</SCRIPT>", \'<!--\', `<!-- ${1 + 1} </script>`, "\\u003c/script>", /a<!--b/.test("a<!--b")]';
		const out = hidden(code);
		expect(out).not.toMatch(DANGER);
		expect(run(out)).toEqual(run(code));
		expect(run(out)).toEqual(['</SCRIPT>', '<!--', '<!-- 2 </script>', '</script>', true]);
	});

	it('JS 의 꼬리표 붙은 템플릿 안에 </script 나 <!-- 가 있으면 unsafe-template 으로 실패한다', () => {
		expect(jsForScript('export const a = String.raw`</script>`;')).toBeInstanceOf(UnsafeTemplate);
		expect(jsForScript('const t = (s) => s.raw[0];\nexport const b = t`x${1}<!--y`;')).toBeInstanceOf(UnsafeTemplate);
		// 꼬리표 붙은 템플릿이어도 ${} 안의 문자열은 값이므로 가린다
		const inner = 'String.raw`a${"</script>"}b`';
		expect(run(hidden(inner))).toBe('a</script>b');
	});

	it('0</script/.test("script") 처럼 연산자 뒤에 정규식이 오는 코드를 가려도 실행한 값이 같다', () => {
		const code = '0</script/.test("script")';
		expect(run(code)).toBe(true);
		const out = hidden(code);
		expect(out).not.toMatch(DANGER);
		expect(run(out)).toBe(true);
	});

	it('1<</script>/.test("script>") 를 가려도 실행한 값이 2 다', () => {
		// << 와 정규식은 두 토큰이다. 두 토큰의 경계에 </script 가 생긴다
		const code = '1<</script>/.test("script>")';
		expect(run(code)).toBe(2);
		const out = hidden(code);
		expect(out).not.toMatch(DANGER);
		expect(run(out)).toBe(2);
	});

	it('</ScRiPt> 가 든 문자열을 가려도 실행한 값이 같고, HTML 로 파싱하면 뒤에 둔 요소가 남는다', () => {
		const code = '"a</ScRiPt><p id=injected>b"';
		const inScript = (js: string): Document =>
			parseHtml(`<script type="module">${js}</script><p id="after">x</p>`);
		// 가리지 않으면 HTML 파서가 요소를 일찍 닫는다
		expect(inScript(code).getElementById('injected')).not.toBeNull();

		const out = hidden(code);
		expect(run(out)).toBe(run(code));
		const doc = inScript(out);
		expect(doc.querySelectorAll('script')).toHaveLength(1);
		expect(doc.getElementById('injected')).toBeNull();
		expect(doc.getElementById('after')?.textContent).toBe('x');
	});

	it('가린 JS 를 넣은 HTML 을 파싱하면 script 요소가 하나이고, 그 요소의 글이 가린 JS 전체와 같으며, 실행한 값이 원본과 같다', () => {
		const code = [
			'const s = "</script><script>globalThis.broken = 1</script>";',
			"const c = '<!-- <script>';",
			'const t = `</SCRIPT> <!-- ${s.length}`;',
			'const r = /<!--|[</script>]/.test("<!--");',
			'/* <!-- <script> */',
			'[s, c, t, r, 1<</script>/.test("script>")]'
		].join('\n');
		const js = hidden(code);
		const doc = parseHtml(htmlDocument({ style: '', phData: jsonForScript({ data: null, media: {} }), script: js }));
		const scripts = [...doc.querySelectorAll('script')].filter((s) => s.type !== 'application/json');
		expect(scripts).toHaveLength(1);
		expect(scripts[0]?.type).toBe('module');
		// 요소 수만 보면 중간에서 끊긴 것을 놓친다. 글 전체가 그대로인지 본다
		expect(scripts[0]?.textContent).toBe(js);
		expect(run(scripts[0]?.textContent ?? '')).toEqual(run(code));
	});

	it('원문이 "\\<!--" 인 문자열을 가려도 실행한 값이 <!-- 다', () => {
		const code = '"\\<!--"';
		expect(run(code)).toBe('<!--');
		const out = hidden(code);
		expect(out).not.toMatch(DANGER);
		expect(run(out)).toBe('<!--');
	});

	it('템플릿과 정규식 안의 \\</script 도 가린 뒤 값과 일치 결과가 같다', () => {
		const code = [
			'[',
			'`a\\</script>b`,',
			'`c\\\\</script>d`,',
			'`\\<!--`,',
			'/[\\</script>]/.test("<"),',
			'/[\\</script>]/.test("/"),',
			'/[\\</script>]/.test("x"),',
			'/a\\<!--/.test("a<!--"),',
			'/\\\\<!--/.test("\\\\<!--"),',
			'/\\\\<!--/.test("<!--")',
			']'
		].join('\n');
		const out = hidden(code);
		expect(out).not.toMatch(DANGER);
		expect(run(out)).toEqual(run(code));
		expect(run(out)).toEqual(['a</script>b', 'c\\</script>d', '<!--', true, true, false, true, true, false]);
	});

	it('/(?<!--)x/.test("x") 를 가려도 문법 오류가 없고 결과가 true 다', () => {
		// (?< 의 < 는 문법 기호다
		// 클래스 안의 (?< 는 글자이고, 이름 붙은 그룹과 \k<이름> 의 < 도 문법 기호라 그대로 둔다
		const code = [
			'[/(?<!--)x/.test("x"), /(?<!--)x/.test("--x"), /[(?<!--]/.test(","), /[(?<!--]/.test("<"),',
			'/(?<a>x)\\k<a><!--/.test("xx<!--")]'
		].join('\n');
		expect(run(code)).toEqual([true, false, true, true, true]);
		const out = hidden(code);
		expect(out).not.toMatch(DANGER);
		expect(out).toContain('(?<a>x)\\k<a>\\x3C!--');
		expect(run(out)).toEqual([true, false, true, true, true]);
	});

	it('가릴 것이 없는 토큰은 글자 그대로다("\\x75se strict" 가 지시문으로 바뀌지 않는다)', () => {
		// 이스케이프가 든 글은 지시문이 아니다. 모든 문자열을 다시 쓰면 strict 함수가 되어 this 가 상자에 담기지 않는다
		const code = '["</script>", (function () { "\\x75se strict"; return typeof this; }).call(1), \'\\x3C\']';
		expect(run(code)).toEqual(['</script>', 'object', '<']);
		const out = hidden(code);
		expect(out).toContain('(function () { "\\x75se strict"; return typeof this; }).call(1), \'\\x3C\']');
		expect(run(out)).toEqual(['</script>', 'object', '<']);
		// 가릴 것이 하나도 없으면 글 전체가 그대로다
		const plain = 'export const a = "\\x75se strict" + `x` + /y/.source; // z';
		expect(hidden(plain)).toBe(plain);
	});

	it('가릴 것이 없어도 모듈로 파싱되지 않는 JS(깨진 글, with 문)는 unsafe-script 로 실패한다', () => {
		for (const code of ['export const = 1;', 'with (globalThis) { x = 1; }', 'let a = 1; let a = 2;']) {
			expect(code).not.toMatch(DANGER);
			expect(jsForScript(code)).toBeInstanceOf(UnsafeScript);
		}
		expect(jsForScript('export const a = await Promise.resolve(1);')).toBe('export const a = await Promise.resolve(1);');
	});

	it('가린 JS 에 날것 U+0000 이나 짝 없는 서로게이트가 남으면 unsafe-script 이고, 이스케이프로 적으라고 알린다', () => {
		// HTML 파서는 script 안의 U+0000 을 U+FFFD 로, UTF-8 쓰기는 짝 없는 서로게이트를 U+FFFD 로 바꾼다
		const cases = [
			// S10: 가릴 것이 있는 문자열 옆의 날것 U+0000
			`globalThis.p = ["a${NUL}b</script>".length, "c${NUL}d".charCodeAt(1)];`,
			// S10b: 가릴 것이 없는 템플릿과 문자열의 날것 U+0000
			`globalThis.p = [\`x${NUL}y\`.charCodeAt(1), "p${NUL}q".charCodeAt(1)];`,
			// S11: 날것 상위 서로게이트 하나, 날것 하위 서로게이트 하나
			`globalThis.p = "${HIGH}".charCodeAt(0);`,
			`globalThis.p = "${LOW}x".charCodeAt(0);`,
			// 주석과 정규식 안
			`// ${NUL}\nglobalThis.p = 1;`,
			`globalThis.p = /${HIGH}/.source;`
		];
		for (const code of cases) {
			const out = jsForScript(code);
			expect(out, JSON.stringify(code)).toBeInstanceOf(UnsafeScript);
			expect(firstMessage(rejectedJson([rejectionOf(out)]))).toMatch(/U\+0000.*\\u0000/);
		}
		// 가릴 것이 있어 다시 쓴 문자열은 이스케이프로 적히므로 받는다(S11b). 짝이 맞는 서로게이트도 받는다
		const rewritten = `["a${NUL}b</script>", "${HIGH}</script>", "😀"]`;
		const out = hidden(rewritten);
		expect(out).not.toContain(NUL);
		expect(run(out)).toEqual(run(rewritten));
	});

	it('unsafe-script 의 자리는 빌드가 낸 JS 에서 1부터 센 줄:칸이다(칸은 코드 포인트로 센다)', () => {
		const cases: [string, string][] = [
			// 앞의 문자열을 다시 써서 글이 길어져도 원래 JS 의 자리를 적는다
			[`globalThis.p = ["a${NUL}b</script>".length, "c${NUL}d".charCodeAt(1)];`, '1:42'],
			[`globalThis.p = 1;\r\nglobalThis.q = "😀${NUL}";`, '2:18'],
			[`globalThis.p = 1;\u2028globalThis.q = "x${HIGH}";`, '2:18']
		];
		for (const [code, at] of cases) {
			expect(firstMessage(rejectedJson([rejectionOf(jsForScript(code))])), JSON.stringify(code)).toContain(`(줄:칸 ${at})`);
		}
	});

	it('가린 템플릿·정규식·주석 안의 날것 글자도 그 글자의 자리를 적는다(토큰의 처음이 아니다)', () => {
		const cases: [string, string][] = [
			[`x = \`</script>${NUL}\`;`, '1:15'],
			[`x = \`</script>\nab\nc${NUL}\`;`, '3:2'],
			[`x = /<\\/script>${HIGH}/;`, '1:16'],
			[`// </script> ${NUL}\nx = 1;`, '1:14'],
			// 앞의 문자열을 다시 써서 글이 길어져도 원래 자리다
			[`x = ["</script>", \`<!--😀${NUL}\`];`, '1:25']
		];
		for (const [code, at] of cases) {
			expect(firstMessage(rejectedJson([rejectionOf(jsForScript(code))])), JSON.stringify(code)).toContain(`(줄:칸 ${at})`);
		}
	});

	it('모듈로 파싱하지 못한 자리도 1부터 센 줄:칸(칸은 코드 포인트)으로 적고, acorn 의 0부터 센 자리는 싣지 않는다', () => {
		const cases: [string, string, string][] = [
			['x = ;', '1:5', '(1:4)'],
			["'😀😀' + ;", '1:8', '(1:9)'],
			['x = 1;\r\nwith (y) {}', '2:1', '(2:0)']
		];
		for (const [code, at, acorn] of cases) {
			const said = firstMessage(rejectedJson([rejectionOf(jsForScript(code))]));
			expect(said, JSON.stringify(code)).toContain(`(줄:칸 ${at})`);
			expect(said, JSON.stringify(code)).not.toContain(acorn);
		}
	});
});

describe('cssForStyle', () => {
	const BOM = String.fromCharCode(0xfeff);
	const message = (css: string): string => firstMessage(rejectedJson([rejectionOf(cssForStyle(css))]));

	it('</style 이 없는 CSS 는 읽지 않고 글자 그대로 넣는다', () => {
		const cases = [
			'p { color: red; }',
			'.a::after{content:"<\\/style>"}',
			'.a::after{content:"< /style>"}',
			'.a::after{content:"\\3c /style>"}',
			'.a::after{content:"<" "/style>"}',
			'.a{background-image:url("data:image/svg+xml,<svg><style>a{}%3C/style></svg>")}',
			`${BOM}.a{color:red}`,
			// 브라우저는 글 끝의 닫히지 않은 문자열·주석·블록을 받는다. 굽기는 CSS 를 읽지 않으므로 그대로 넣는다
			'.a::after{content:"unclosed',
			'.a{color:red} /* unclosed',
			'.a{color:red',
			'.a{color:red}}',
			'<!-- .a{color:red} -->',
			'.a::after{content:"😀"}'
		];
		for (const css of cases) expect(cssForStyle(css), JSON.stringify(css)).toBe(css);
	});

	it('</style 이 어디에 있든(대소문자를 가리지 않는다) unsafe-style 이고, 처음 찾은 자리를 1부터 센 줄:칸으로 적는다', () => {
		const cases: [string, string][] = [
			// 문자열, 주석, url(), 사용자 정의 속성, 선택자, at-rule 의 조건
			['.a::after{content:"</style>"}', '1:20'],
			['/* </style> */', '1:4'],
			['.a{background:url(</style>.png)}', '1:19'],
			[':root{--x: </style>}', '1:12'],
			['.\\</style{color:red}', '1:3'],
			['@supports (content:"</style>") {}', '1:21'],
			// 대소문자를 섞은 </StYlE. 둘째 줄에 있다
			['.a{color:red}\n.b::after{content:"</StYlE>"}', '2:20'],
			// 줄바꿈은 CRLF, CR, LF, FF 를 하나씩 세고, 칸은 코드 포인트로 센다
			['.a{}\r\n.b{}\r.c{}\f😀/*</style>*/', '4:4'],
			// 처음 찾은 자리다
			['.a{}\n/* </STYLE> */ .b::after{content:"</style>"}', '2:4']
		];
		for (const [css, at] of cases) {
			expect(cssForStyle(css), JSON.stringify(css)).toBeInstanceOf(UnsafeStyle);
			expect(message(css), JSON.stringify(css)).toContain(`(줄:칸 ${at})`);
		}
	});

	it('unsafe-style 의 말은 그 줄에서 찾은 자리 둘레의 짧은 글을 싣고, 빌드를 거쳐도 남는 꼴을 알린다', () => {
		const long = `.a{color:red}${'x'.repeat(100)}.b::after{content:"</style>"}${'y'.repeat(100)}\n.c{}`;
		const said = message(long);
		const excerpt = /「(.*)」/.exec(said)?.[1] ?? '';
		expect(excerpt).toContain('</style>');
		expect(excerpt.length).toBeLessThanOrEqual(62);
		expect(excerpt).not.toMatch(/[\n\r\f]/);
		expect(excerpt.startsWith('…') && excerpt.endsWith('…')).toBe(true);
		// 둘레가 짧으면 그 줄 전체이고 줄임표가 없다
		expect(message('.a{}\n.b::after{content:"</style>"}\n.c{}')).toContain('「.b::after{content:"</style>"}」');
		// 앞 20, 뒤 40 은 글자(코드 포인트)로 센다. 서로게이트 쌍은 가르지 않는다
		const wide = message(`.a::after{content:"${'😀'.repeat(30)}x</style>${'😀'.repeat(50)}"}`);
		expect(/「(.*)」/.exec(wide)?.[1]).toBe(`…${'😀'.repeat(19)}x</style>${'😀'.repeat(32)}…`);
		// 실제 빌드(lightningcss)를 거쳐도 남는 꼴만 권한다: content 의 문자열을 나누기, url() 의 < 를 %3C 로
		expect(said).toContain('"<" "/style>"');
		expect(said).toContain('%3C');
		// \3c 같은 이스케이프는 빌드가 </style 로 되돌리므로 권하지 않는다고 적는다
		expect(said).toMatch(/\\3c.*되돌리/);
	});

	it('CSS 에 날것 U+0000 이나 짝 없는 서로게이트가 있으면 unsafe-style 이고, 이스케이프로 적으라고 알린다', () => {
		for (const css of [`.a{content:"x${NUL}y"}`, `.a{content:"${HIGH}"}`, `/* ${LOW} */ .a{color:red}`]) {
			const out = cssForStyle(css);
			expect(out, JSON.stringify(css)).toBeInstanceOf(UnsafeStyle);
			expect(firstMessage(rejectedJson([rejectionOf(out)]))).toMatch(/U\+0000.*\\fffd/);
		}
		// 날것 글자를 먼저 본다. 자리는 1부터 센 줄:칸이다
		const both = message(`.a{}\n.b{content:"</style>${NUL}"}`);
		expect(both).toMatch(/U\+0000/);
		expect(both).toContain('(줄:칸 2:21)');
	});
});

describe('ph-data 의 매체 표', () => {
	it('blob 으로 넣은 매체는 ph-data 에 type 과 base64 로 들고 blob: 주소가 없다', () => {
		const video = hashOf('a'.repeat(64));
		const image = hashOf('b'.repeat(64));
		const side = hashOf('c'.repeat(64));
		const media = bakedMediaJson([
			{ placed: new PlacedMedia(video, new EmbedBlobUrl()), mime: mimeOf('video/mp4'), base64: 'AAEC' },
			{ placed: new PlacedMedia(image, new EmbedDataUrl()), mime: mimeOf('image/png'), base64: 'iVBO' },
			{ placed: new PlacedMedia(side, new SideFile()), mime: mimeOf('video/webm'), base64: '' }
		]);
		expect(media).toEqual({
			[video.hex]: { type: 'video/mp4', base64: 'AAEC' },
			[image.hex]: { url: 'data:image/png;base64,iVBO' },
			[side.hex]: { url: `media/${side.hex}.webm` }
		});
		const text = jsonForScript(phDataJson({ scene: 'x' }, media));
		expect(text).not.toContain('blob:');
		expect(JSON.parse(text)).toEqual({ data: { scene: 'x' }, media });
	});
});
