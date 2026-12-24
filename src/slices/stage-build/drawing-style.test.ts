import { expect, it } from 'vitest';
import { scopeClass, styleText } from './drawing-style.server.ts';

const [one, two] = ['/scenes/_shared/One.svelte', '/scenes/_shared/Two.svelte'].map((path) => '.' + scopeClass(path));
const other = `.box${two}{top:2px}`;

it('모든 규칙이 제 컴포넌트의 요소에만 걸리면 컴포넌트끼리의 차례와 파일로 나뉘는 자리는 상관없다', () => {
	for (const style of [
		`.box${one}{top:0}.box${one}:hover{top:1px}`, `.list${one} li:where(${one})>b:where(${one}){top:0}`, `.dark .box${one}{top:0}`,
		`p${one}:not(.a,.b) i:where(${one}):nth-child(2n+1)::before{content:"a, b{";top:0}`, `b${one},i${one}{font-family:'a b'}`
	]) {
		const base = styleText([other + style + '\n']);
		expect(styleText([style + '\n/*$vite$:1*/', other + '\n/*$vite$:1*/']), style).toBe(base);
		expect(styleText([other + '\n', style + '\n']), style).toBe(base);
		expect(styleText([style.replace('{', '{left:0;') + other]), style).not.toBe(base);
	}
	expect(styleText([`.a${one}{top:0}${other}.b${one}{top:1px}`])).not.toBe(styleText([`.b${one}{top:1px}${other}.a${one}{top:0}`]));
});

it('다른 요소에도 걸리거나 모르는 모양의 규칙이 하나라도 있으면 이은 그대로 본다', () => {
	for (const style of [
		'p{top:0}', '.svelte-select{top:0}', `.box${one}-big{top:0}`, `.box${one}big{top:0}`, `/*${one}*/p{top:0}`, `p\\${one}{top:0}`,
		`.box${one} p{top:0}`, `.box${one}>p{top:0}`, `.box${one}+p{top:0}`, `.box${one}~p{top:0}`, `p[title="${one}"]{top:0}`, `p[title='${one}']{top:0}`,
		`.box${one},p{top:0}`, `.box${one},.box${two}{top:0}`, `.box${two},.box${one}{top:0}`, `p:not(${one}){top:0}`, `p:has(b:where(${one})){top:0}`, `p:has(b${one}:not(.a),i${one}){top:0}`,
		`@media(width>1px){.box${one}{top:0}}`, `@layer a;.box${one}{top:0}`, '@keyframes a{to{top:0}}', `.box${one}{&:hover{top:0}}`, `.box${one}{b${one}{top:0}left:0}`,
		`.box${one}{content:"}"}`, `.box${one}{top:0}/**/`
	]) {
		for (const sheets of [[style, other], [other, style]]) {
			expect(styleText(sheets.map((sheet) => sheet + '\n')), style).toBe(sheets.join(''));
		}
	}
});
