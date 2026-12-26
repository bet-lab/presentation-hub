/** 실제 테마 글꼴을 줄인 뒤 문자·쪽 틀 렌더링 정보·라이선스를 다시 읽는다. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { create } from 'fontkit';
import { describe, expect, it } from 'vitest';
import { subsetFonts } from '../../src/slices/bake/index.server.ts';
import { HUB } from '../helpers/build.ts';

const PREFIX = 'data:font/woff2;base64,';

async function themeFont(weight: string) {
	const path = `fonts/Pretendard-${weight}.subset.woff2`;
	return { path, bytes: await readFile(join(HUB, 'src/themes/default', path)) };
}

function woff2(bytes: Uint8Array) {
	const font = create(bytes);
	if (font.type !== 'WOFF2') throw new Error('WOFF2 글꼴이 아니다');
	return font;
}

describe('테마 글꼴의 하위 집합', () => {
	it('굵기마다 base64 이름의 장면 필드, 쪽 틀, 노트, 캔버스, CSS 와 계산한 수의 글자를 남기고 쓰지 않은 한글은 뺀다', async () => {
		const fonts = await Promise.all(['Regular', 'SemiBold', 'Bold'].map(themeFont));
		const urls = await subsetFonts({
			fonts,
			data: {
				deck: {
					segments: [{ props: { title: '한글', subtitle: '봄'.normalize('NFD'), base64: '숲' }, source: '출처' }]
				},
				presenter: { notes: ['발표'] },
				image: 'data:image/png;base64,aGk=',
				bytes: new Uint8Array([1, 2, 3])
			},
			// 코드 안의 이스케이프와 템플릿 양쪽을 읽되 장면은 실행하지 않는다.
			js: [
				'ctx.fillText("캔버스\\uB208", 0, 0);',
				'ctx.strokeText(`\\u{AC00}${n}\\uB098`, 0, 0);',
				'ctx.fillText(String.fromCodePoint(0xaca8) + String.fromCharCode(0xc6b8), 0, 0);',
				'const image = "data:image/png;base64,aGk="; // 힣'
			].join('\n'),
			css: 'a { --label: "\\BCC4 "; background: url("https://example.invalid/꽃.png") } a::before { content: var(--label) }'
		});
		expect(Object.keys(urls)).toEqual(fonts.map(({ path }) => path));
		for (const { path, bytes } of fonts) {
			const url = urls[path];
			expect(url.startsWith(PREFIX)).toBe(true);
			const reduced = Buffer.from(url.slice(PREFIX.length), 'base64');
			expect(reduced.length).toBeLessThan(bytes.length);
			const before = woff2(bytes);
			const after = woff2(reduced);
			expect(after.numGlyphs).toBeLessThan(before.numGlyphs);
			expect(after.postscriptName).toBe(before.postscriptName);
			for (const key of ['copyright', 'license', 'licenseURL']) {
				const notice = before.getName(key, 'en');
				expect(notice, key).toBeTruthy();
				expect(after.getName(key, 'en'), key).toBe(notice);
			}
			for (const char of '한글봄숲출처발표캔버스눈가나겨울별0123456789%.,:/−—…×₩') {
				expect(after.hasGlyphForCodePoint(char.charCodeAt(0)), char).toBe(true);
			}
			for (const char of '힣꽃') {
				expect(before.hasGlyphForCodePoint(char.charCodeAt(0)), char).toBe(true);
				expect(after.hasGlyphForCodePoint(char.charCodeAt(0)), char).toBe(false);
			}
		}
	});

	it('작은 출처 줄과 고정폭 쪽 번호의 렌더링에 쓰이는 글리프 이름을 보존한다', async () => {
		const font = await themeFont('Regular');
		const source = 'M. Gardner, Mathematical Games, Scientific American 223(4), 120–123 (1970)';
		const urls = await subsetFonts({ fonts: [font], data: { source }, js: '', css: '' });
		const before = woff2(font.bytes);
		const after = woff2(Buffer.from(urls[font.path].slice(PREFIX.length), 'base64'));
		for (const text of [source, '0123456789']) {
			const features = text === source ? [] : ['tnum'];
			const expected = before.layout(text, features).glyphs.map((glyph) => glyph.name);
			expect(after.layout(text, features).glyphs.map((glyph) => glyph.name)).toEqual(expected);
		}
	});

	it('글꼴에 없어 브라우저가 부호를 나눠 그리는 글자는 나눈 조각을 남긴다', async () => {
		const font = await themeFont('Regular');
		const has = (file: ReturnType<typeof woff2>, char: string) => file.hasGlyphForCodePoint(char.codePointAt(0) ?? 0);
		// Ḿ 은 M 과 양음 부호로, Ṍ 은 글꼴에 있는 Õ 와 양음 부호로 그려진다. E 에 물결과 양음 부호가 함께 붙으면
		// 글꼴에 없는 Ẽ 를 건너뛰고 É 와 물결로 그려진다.
		const urls = await subsetFonts({ fonts: [font], data: 'Ḿ Ṍ E\u0303\u0301', js: '', css: '' });
		const before = woff2(font.bytes);
		const after = woff2(Buffer.from(urls[font.path].slice(PREFIX.length), 'base64'));
		for (const char of 'ḾṌẼ') expect(has(before, char), char).toBe(false);
		for (const char of ['M', '\u0301', 'Õ', 'É', '\u0303']) {
			expect(has(before, char), char).toBe(true);
			expect(has(after, char), char).toBe(true);
		}
	});

	it('줄바꿈 없는 하이픈이 글꼴에 없을 때 대신 그리는 하이픈(U+2010)을 남긴다', async () => {
		const path = 'node_modules/pretendard/dist/public/static/Pretendard-Regular.otf';
		const font = { path, bytes: await readFile(join(HUB, path)) };
		const urls = await subsetFonts({ fonts: [font], data: 'long\u2011term', js: '', css: '' });
		const after = woff2(Buffer.from(urls[path].slice(PREFIX.length), 'base64'));
		expect(after.hasGlyphForCodePoint(0x2010)).toBe(true);
	});

	it('원본에도 없는 문자는 원본의 대체 글리프 윤곽을 남긴다', async () => {
		const font = await themeFont('Regular');
		const missing = 0x10ffff;
		const urls = await subsetFonts({ fonts: [font], data: String.fromCodePoint(missing), js: '', css: '' });
		const before = woff2(font.bytes);
		const after = woff2(Buffer.from(urls[font.path].slice(PREFIX.length), 'base64'));
		expect(before.hasGlyphForCodePoint(missing)).toBe(false);
		expect(after.hasGlyphForCodePoint(missing)).toBe(false);
		const outline = before.glyphForCodePoint(missing).path.toSVG();
		expect(outline).not.toBe('');
		expect(after.glyphForCodePoint(missing).path.toSVG()).toBe(outline);
	});

	it('읽을 수 없는 글꼴은 해당 경로로 실패한다', async () => {
		const fonts = [{ path: 'fonts/broken.woff2', bytes: new Uint8Array([1, 2, 3]) }];
		await expect(subsetFonts({ fonts, data: null, js: '', css: '' })).rejects.toThrow(fonts[0].path);
	});
});
