/** 추출 구조의 숫자·원문·중복 키가 JSON으로 오갈 때도 판별이 같아야 한다. */
import { expect, it } from 'vitest';
import { isExtraction } from './extraction.wire.ts';

const encode = (s: string) => new TextEncoder().encode(s);
const box = { x: 0, y: -1, width: 13.2, height: 9 };
const color = '#abc001';
const text = {
	text: '쪽: "한 장"\\', font: 'Helvetica', weight: 400, italic: false, color,
	size: 24, box, baseline: { x: 0, y: 18 }, angle: 0
};
const line = { box, area: 15, color, thickness: 2, direction: 'diagonal', x1: 1, x2: 2, y1: 4, y2: 7 };
const page = {
	page: 1, width: 1280, height: 720, aspectRatio: 16 / 9, background: null, texts: [text],
	lines: [line], fills: [{ box, area: 20, color }], images: [{ box, area: 40 }]
};
const source = JSON.stringify({ v: 1, pages: [page] });

it('쪽 순서와 모든 필수 칸을 확인하고 임의 글과 UTF-8, 들여쓰기의 차이는 보존한다', () => {
	let seed = 54321;
	for (let n = 0; n < 64; n++) {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		const value = text.text + String.fromCharCode(seed & 65535) + ':[{}]"\\'.repeat(n);
		const pages = [page, { ...page, page: 2, texts: [{ ...text, text: value, angle: seed / 1e7 }] }];
		const json = encode(JSON.stringify({ v: 1, pages }, null, n % 5));
		expect(isExtraction(json), 'seed ' + seed).toBe(true);
		expect(isExtraction(json.subarray(0, 1 + seed % (json.length - 1))), 'seed ' + seed).toBe(false);
	}
});

it('중복 키, 잘못된 판·쪽·색·좌표와 파일 전체를 붙인 JSON을 거절한다', () => {
	for (const invalid of [
		'[]', 'null', '{"v":1,"pages":[]}', source.replace('"v":1', '"v":2'),
		source.replace('"page":1', '"page":1,"p\\u0061ge":1'), source.replace('"angle":0', '"angle":1e999'),
		...[
			{ page: 2 }, { width: 640 }, { height: 0 }, { height: 4097 }, { background: 'red' },
			{ texts: [{ ...text, box: { ...box, width: -1 } }] }, { lines: [{ ...line, direction: 'unknown' }] },
			{ images: [{ box, area: -5 }] }, { fills: [{}] }, { input: 'private' }
		].map((changes) => JSON.stringify({ v: 1, pages: [{ ...page, ...changes }] }))
	]) expect(isExtraction(encode(invalid)), invalid).toBe(false);
	const broken = encode(source);
	broken[broken.indexOf(0xec)] = 0xff;
	expect(isExtraction(broken)).toBe(false);
});

it('추출기가 받아들인 쪽 수와 같은 상한을 적용한다', () => {
	const pages = Array.from({ length: 257 }, (_, i) => ({ ...page, page: i + 1 }));
	expect(isExtraction(encode(JSON.stringify({ v: 1, pages: pages.slice(0, 256) })))).toBe(true);
	expect(isExtraction(encode(JSON.stringify({ v: 1, pages })))).toBe(false);
});
