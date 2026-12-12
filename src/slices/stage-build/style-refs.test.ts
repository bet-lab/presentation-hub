import { describe, expect, it } from 'vitest';
import { composesSource, importSource, refCandidates, valueRefs } from './style-refs.server.ts';

describe('CSS 값에서 파일 주소 찾기', () => {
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

	it('다른 함수 안의 url() 도 찾고, 이름이 url 로 끝나는 함수와 주석은 주소가 아니다', () => {
		expect(valueRefs("linear-gradient(red, blue), url('./a.svg')")).toEqual(['./a.svg']);
		expect(valueRefs("var(--x, url('./a.svg'))")).toEqual(['./a.svg']);
		expect(valueRefs("my-url('./a.svg')")).toEqual([]);
		expect(valueRefs("/* url('./a.svg') */ red")).toEqual([]);
		expect(valueRefs("'./a.svg'")).toEqual([]);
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
