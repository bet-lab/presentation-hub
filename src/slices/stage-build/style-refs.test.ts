import { describe, expect, it } from 'vitest';
import { composesSource, decodeSvgText, importRefs, importSource, refCandidates, sheetText, valueRefs } from './style-refs.server.ts';

describe('CSS 값에서 파일 주소 찾기', () => {
	it('SVG 의 XML 문자 참조로 쓴 따옴표와 # 도 같은 문서 조각을 가리킨다', () => {
		for (const quote of ['&quot;', '&apos;', '&#39;', '&#x27;', '&#34;', '&#x22;']) {
			for (const hash of ['#', '&#35;', '&#x23;']) {
				const text = `<path fill="url(${quote}${hash}g${quote})"/>`;
				expect(valueRefs(decodeSvgText(text)), text).toEqual(['#g']);
			}
		}
	});

	it('SVG 의 문자 참조는 한 번만 풀고 알 수 없는 이름과 범위 밖의 숫자는 그대로 둔다', () => {
		expect(decodeSvgText('&lt;a&amp;b&gt; &amp;quot; &unknown; &#x110000;')).toBe('<a&b> &quot; &unknown; &#x110000;');
	});

	it('url() 은 따옴표가 있든 없든, 대소문자와 무관하게 주소 하나다', () => {
		expect(valueRefs("url('./a.svg')")).toEqual(['./a.svg']);
		expect(valueRefs('url("./a b.svg")')).toEqual(['./a b.svg']);
		expect(valueRefs('url(./a.svg)')).toEqual(['./a.svg']);
		expect(valueRefs('url( ./a.svg )')).toEqual(['./a.svg']);
		expect(valueRefs("URL('./a.svg')")).toEqual(['./a.svg']);
		expect(valueRefs('url(./\\.lib/i.svg)')).toEqual(['./\\.lib/i.svg']);
		expect(valueRefs('url(data:image/svg+xml;base64,PHN2Zy8+)')).toEqual(['data:image/svg+xml;base64,PHN2Zy8+']);
	});

	it('image-set() 의 선택지마다 첫 항목이 주소다. 따옴표 없는 글, 문자열, url() 모두', () => {
		expect(valueRefs('image-set(./a.png 1x, ./b.png 2x)')).toEqual(['./a.png', './b.png']);
		expect(valueRefs("-webkit-image-set('./a.png' 1x)")).toEqual(['./a.png']);
		expect(valueRefs("image-set(url('./a.png') 1x)")).toEqual(['./a.png']);
		expect(valueRefs("IMAGE-SET('./a.png' 1x)")).toEqual(['./a.png']);
	});

	it("image-set() 의 type('image/png') 과 해상도는 주소가 아니다", () => {
		expect(valueRefs("image-set('./img/a.png' type('image/png') 1x)")).toEqual(['./img/a.png']);
		expect(valueRefs("image-set('./a.avif' type('image/avif') 1x, './a.png' 1x)")).toEqual(['./a.avif', './a.png']);
	});

	it('다른 함수 안의 url() 도 찾고, my-url() 은 건너뛴다', () => {
		expect(valueRefs("linear-gradient(red, blue), url('./a.svg')")).toEqual(['./a.svg']);
		expect(valueRefs("var(--x, url('./a.svg'))")).toEqual(['./a.svg']);
		expect(valueRefs("my-url('./a.svg')")).toEqual([]);
		expect(valueRefs("'./a.svg'")).toEqual([]);
	});

	it('Vite 가 url() 을 읽는 모든 ASCII 구분자 뒤와 문자열 안에서 주소를 찾는다', () => {
		for (const separator of ' !"#$%&\'()*+,./:;<=>?@[\\]`{|}~\t\n') {
			for (const quote of ['', "'", '"']) {
				const value = `${separator}url(${quote}./i.svg?inline${quote})`;
				expect(valueRefs(value), value).toContain('./i.svg?inline');
			}
		}
		expect(valueRefs('"url(./i.png?inline)"')).toContain('./i.png?inline');
		expect(valueRefs('"see url(x)"')).toEqual(['x']);
	});

	it('어떤 접두사든 image-set() 의 모든 선택지를 문자열 안에서도 찾는다', () => {
		for (const prefix of ['', '-moz-', '-webkit-', 'x', '1+']) {
			const text = `"${prefix}image-set('./a.png' type('image/png') 1x, ./b.png?inline 2x)"`;
			expect(valueRefs(text)).toEqual(['./a.png', './b.png?inline']);
		}
	});

	it('첫 url() 안에 괄호가 있어도 그 뒤의 image-set 선택지를 놓치지 않는다', () => {
		const text = `image-set(url('./a(1).png') 1x, './b.png?inline' 2x)`;
		expect(valueRefs(text)).toEqual(['./a(1).png', './b.png?inline']);
	});

	it('url() 을 데이터 주소로 바꾼 뒤 드러난 image-set 선택지도 읽는다', () => {
		const value = "url('./i.svg'), image-set('./a.png' 1x)";
		const inline = new Map([['./i.svg', 'data:image/svg+xml,%3cdesc%3eimage-set(./b.png?inline)%3c/desc%3e']]);
		expect(valueRefs(value, inline)).toEqual(['./i.svg', './a.png', './b.png?inline']);
	});

	it('원문의 @import 에서 주석을 건너뛰고 패키지 이름과 경로를 찾는다', async () => {
		expect(await importRefs(`@import /* theme */ 'styled'; @import url("styled/x.css") screen;`))
			.toEqual(['styled', 'styled/x.css']);
	});

	it('주석이나 선언의 문자열에 쓴 @import 는 스타일시트를 읽지 않는다', async () => {
		for (const name of ['old', '.lib/old', '../../old', 'theme one']) {
			const text = `/* @import './${name}.css'; */ .p { content: "@import 'old.css'"; } `;
			expect(await importRefs(text), name).toEqual([]);
			expect(await importRefs(text + "@import './real.css';"), name).toEqual(['./real.css']);
		}
	});

	it('@import 의 대상은 첫 문자열이나 url() 이다', () => {
		expect(importSource("'./a.css'")).toBe('./a.css');
		expect(importSource("url('./a.css') layer(x) screen")).toBe('./a.css');
		expect(importSource('url(./a.css)')).toBe('./a.css');
		expect(importSource('"pkg/a.css" supports(display: grid)')).toBe('pkg/a.css');
		expect(importSource('layer(x)')).toBeNull();
	});

	it("composes 의 from 뒤 문자열이 파일이다. from global 은 파일이 아니다", () => {
		expect(composesSource("a b from './y.css'")).toBe('./y.css');
		expect(composesSource('a from "../x.css"')).toBe('../x.css');
		expect(composesSource('a from global')).toBeNull();
		expect(composesSource('a b')).toBeNull();
	});

	it('주소는 적힌 꼴, % 풀이, CSS 이스케이프 풀이를 모두 후보로 본다', () => {
		expect(refCandidates('./%2elib/i.svg')).toEqual(['./%2elib/i.svg', './.lib/i.svg']);
		expect(refCandidates('./\\2e lib/i.svg')).toEqual(['./\\2e lib/i.svg', './.lib/i.svg']);
		expect(refCandidates('./\\.lib/i.svg')).toEqual(['./\\.lib/i.svg', './.lib/i.svg']);
		expect(refCandidates('./a.svg?x=1#y')).toEqual(['./a.svg']);
	});
});

describe('두 시트를 견줄 때의 글', () => {
	const same = (a: string, b: string) => sheetText(a) === sheetText(b);

	it('주석과 뜻 없는 빈칸만 다르면 같다', () => {
		for (const [a, b] of [
			['.a, .b > i { color: red; }', '/* 앞 */ .a,.b>i{color:red;}\n'],
			['.a { margin: 0 4px; }', '.a {\n\tmargin:  0 /* 곁 */ 4px; /* 뒤 "따옴표 */\n}'],
			['@media (width > 9px) { .a { color: rgb(1, 2, 3); } }', '@media ( width>9px ){.a{color:rgb( 1,2,3 );}}']
		]) expect(same(a, b), b).toBe(true);
	});

	it('뜻이 있는 빈칸과 따옴표·주소 안의 글은 남긴다', () => {
		for (const [a, b] of [
			['.a .b {}', '.a.b {}'], ['.a :hover {}', '.a:hover {}'], ['.a/* x y */.b {}', '.a .b {}'],
			['.a { content: "a  b"; }', '.a { content: "a b"; }'], ['.a { content: "/* a */"; }', '.a { content: ""; }'],
			['.a { width: calc(1px + 2px); }', '.a { width: calc(1px +2px); }'], ['.a\\  b {}', '.a\\ b {}'],
			['.a { background: url(x/*.svg); } .b { top: 0 } /* */', '.a { background: url(x */'], ['.a { top: 0 }', '.a { top: 1px }']
		]) expect(same(a, b), b).toBe(false);
	});
});
