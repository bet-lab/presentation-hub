import { describe, expect, it } from 'vitest';
import { cssForStyle, htmlText, jsForScript, jsonForScript } from '../../scripts/bake/assemble.ts';

// 구운 HTML 에 넣는 글 가리기. 가린 글에 요소를 일찍 닫는 꼴이 남지 않고, 그 언어 안에서 값이 같은지 본다.
const NASTY = '</SCRIPT></script><!-- </Style> & <b>';

describe('jsonForScript', () => {
	it('leaves no < and parses back to the same value', () => {
		const value = { title: NASTY, list: ['<!--', '</script'], n: 1 };
		const out = jsonForScript(value);
		expect(out).not.toContain('<');
		expect(JSON.parse(out)).toEqual(value);
	});

	it('refuses a value JSON cannot hold', () => {
		expect(() => jsonForScript(undefined)).toThrow(TypeError);
		expect(() => jsonForScript(() => 1)).toThrow(TypeError);
	});
});

describe('jsForScript', () => {
	it('hides </script and <!-- in any case', () => {
		const out = jsForScript(`const s = ${JSON.stringify(NASTY)};`);
		expect(out).not.toMatch(/<\/script/i);
		expect(out).not.toContain('<!--');
	});

	// 정규식 글자 그대로에는 / 를 가려야 하므로 </script 가 그대로 올 수 없다. <!-- 만 본다.
	it.each([
		['a string', `return ${JSON.stringify(NASTY)};`],
		['a regular expression', 'return /a<!--b/.test("a<!--b") && !/a<!--b/.test("a<!-b");'],
		['an untagged template', 'return `</SCRIPT></script><!--`;']
	])('keeps the value of %s', (_where, body) => {
		const out = jsForScript(body);
		expect(out).not.toMatch(/<\/script|<!--/i);
		expect(new Function(out)()).toBe(new Function(body)());
	});

	it('changes the raw text of a tagged template', () => {
		const body = 'return String.raw`</script>`;';
		expect(new Function(jsForScript(body))()).toBe('<\\/script>');
	});
});

describe('cssForStyle', () => {
	it('hides </style in any case and leaves the rest', () => {
		const css = `p::after { content: "</Style></style>"; }`;
		const out = cssForStyle(css);
		expect(out).not.toMatch(/<\/style/i);
		expect(out).toBe(`p::after { content: "<\\/Style><\\/style>"; }`);
	});
});

describe('htmlText', () => {
	it('escapes &, < and >', () => {
		expect(htmlText(NASTY)).toBe('&lt;/SCRIPT&gt;&lt;/script&gt;&lt;!-- &lt;/Style&gt; &amp; &lt;b&gt;');
	});
});
