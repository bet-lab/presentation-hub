import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { create } from 'fontkit';
import { PDFDocument, rgb, type PDFPage, type PDFFont } from 'pdf-lib';
import { elementary } from './automata.ts';

const W = 1280, H = 720, margin = 88;
export const colors = {
	paper: '#ffffff', ink: '#18181b', text: '#52525b', surface: '#f4f4f5',
	border: '#e4e4e7', blue: '#0072b2', pale: '#e6f1f7', orange: '#ae4b12'
};
export const date = '2026-12-22T00:00:00Z';
export const deckTitle = '한 칸에서 시작하는 무늬';
export const chartTitle = '세대마다 켜진 칸을 센다';

const color = (hex: string) => rgb(
	parseInt(hex.slice(1, 3), 16) / 255,
	parseInt(hex.slice(3, 5), 16) / 255,
	parseInt(hex.slice(5, 7), 16) / 255
);

function rectangle(page: PDFPage, x: number, y: number, width: number, height: number, hex: string) {
	page.drawRectangle({ x, y: H - y - height, width, height, color: color(hex) });
}

function line(page: PDFPage, x1: number, y1: number, x2: number, y2: number, hex: string, width = 1) {
	page.drawLine({ start: { x: x1, y: H - y1 }, end: { x: x2, y: H - y2 }, thickness: width, color: color(hex) });
}

const fontPath = (weight: string) =>
	new URL(`../../../node_modules/pretendard/dist/public/static/alternative/Pretendard-${weight}.ttf`, import.meta.url);

// pdf-lib은 스트림으로, 현재 fontkit은 바이트 배열로 글꼴 하위 집합을 내놓는다.
const fontkit = {
	create(bytes: Uint8Array) {
		const font = create(Buffer.from(bytes));
		if (!('createSubset' in font)) throw new Error('발표에 쓸 단일 글꼴이 필요합니다.');
		const subsetFont = font.createSubset.bind(font);
		return Object.assign(font, {
			createSubset() {
				const subset = subsetFont();
				return Object.assign(subset, { encodeStream: () => Readable.from([subset.encode()]) });
			}
		});
	}
} as unknown as Parameters<PDFDocument['registerFontkit']>[0];

export async function makeDeck(rule30: Uint8Array, rule90: Uint8Array) {
	const document = await PDFDocument.create();
	document.setTitle(deckTitle);
	document.setSubject('한 칸에서 출발한 1차원 세포 자동자');
	document.setCreationDate(new Date(date));
	document.setModificationDate(new Date(date));
	document.registerFontkit(fontkit);
	const body = await document.embedFont(await readFile(fontPath('Regular')), { subset: true, customName: 'Pretendard-Regular' });
	const bold = await document.embedFont(await readFile(fontPath('SemiBold')), { subset: true, customName: 'Pretendard-SemiBold' });
	const text = (page: PDFPage, value: string, x: number, y: number, size: number, font: PDFFont = body, hex = colors.ink) =>
		page.drawText(value, { x, y: H - y, size, font, color: color(hex) });
	const start = (section: string) => {
		const page = document.addPage([W, H]);
		rectangle(page, 0, 0, W, H, colors.paper);
		text(page, section, margin, 82, 22, bold, colors.blue);
		return page;
	};

	const cover = start('세포 자동자');
	text(cover, '한 칸에서', margin, 298, 84, bold);
	text(cover, '시작하는 무늬', margin, 396, 84, bold);
	text(cover, '세 칸의 규칙으로 다음 줄을 만들고,', margin, 489, 32, body, colors.text);
	text(cover, '같은 출발점에서 자란 두 무늬를 비교한다.', margin, 534, 32, body, colors.text);
	rectangle(cover, 688, 156, 504, 438, colors.pale);
	const rule90Rows = elementary(90);
	for (const [y, row] of rule90Rows.slice(0, 21).entries()) {
		for (const [x, active] of row.entries()) {
			if (active) rectangle(cover, 940 + (x - 32) * 11, 254 + y * 11, 11, 11, colors.blue);
		}
	}

	const rule = start('이웃');
	text(rule, '세 칸이 다음 한 칸을 정한다', margin, 165, 56, bold);
	text(rule, '왼쪽, 가운데, 오른쪽 칸의 상태를 읽는다.', margin, 226, 29, body, colors.text);
	text(rule, '같은 규칙을 한 줄의 모든 자리에 적용한다.', margin, 269, 29, body, colors.text);
	for (const [i, pair] of [
		{ bits: [1, 0, 0], next: 1 }, { bits: [1, 1, 0], next: 0 }, { bits: [0, 1, 0], next: 1 }
	].entries()) {
		const x = margin + i * 378;
		rectangle(rule, x, 334, 348, 254, colors.surface);
		text(rule, '현재', x + 28, 397, 22, bold, colors.text);
		text(rule, '다음', x + 28, 492, 22, bold, colors.text);
		for (const [j, active] of pair.bits.entries()) {
			rectangle(rule, x + 119 + 60 * j, 366, 50, 50, active ? colors.blue : colors.border);
		}
		rectangle(rule, x + 179, 461, 50, 50, pair.next ? colors.blue : colors.border);
		text(rule, `규칙 30의 입력 ${pair.bits.join('')}`, x + 28, 554, 20, body, colors.text);
	}

	const comparison = start('무늬');
	text(comparison, '같은 출발점에서 다르게 자란다', margin, 165, 56, bold);
	const pictures = [await document.embedPng(rule30), await document.embedPng(rule90)];
	for (const [i, picture] of pictures.entries()) {
		const x = margin + 568 * i;
		text(comparison, i === 0 ? '규칙 30' : '규칙 90', x, 244, 31, bold);
		const width = 536;
		const height = width * picture.height / picture.width;
		comparison.drawImage(picture, { x, y: H - 271 - height, width, height });
		text(comparison, i === 0 ? '왼쪽과 오른쪽의 무늬가 다르다.' : '빈 공간에도 작은 삼각형이 반복된다.',
			x, 595, 24, body, colors.text);
	}

	const chart = start('비교');
	text(chart, chartTitle, margin, 165, 56, bold);
	const left = 158, right = 850, top = 268, bottom = 545;
	const xAt = (step: number) => left + (right - left) * step / 32;
	const maxCount = 40;
	const yAt = (count: number) => bottom - (bottom - top) * count / maxCount;
	text(chart, '켜진 칸', left, 229, 24, bold);
	for (const count of [0, 8, 16, 24, 32, maxCount]) {
		const label = String(count);
		text(chart, label, left - 12 - body.widthOfTextAtSize(label, 22), yAt(count) + 7, 22, body, colors.text);
		if (count > 0) line(chart, left, yAt(count), right, yAt(count), colors.border, 2);
	}
	for (const step of [0, 8, 16, 24, 32]) {
		const label = String(step);
		text(chart, label, xAt(step) - body.widthOfTextAtSize(label, 22) / 2, 579, 22, body, colors.text);
	}
	line(chart, left, bottom, right, bottom, colors.text, 2);
	line(chart, left, top, left, bottom, colors.text, 2);
	text(chart, '세대', right - 40, 617, 22, body, colors.text);
	for (const [i, series] of [
		{ rule: 30, rows: elementary(30), color: colors.blue }, { rule: 90, rows: rule90Rows, color: colors.orange }
	].entries()) {
		const counts = series.rows.map((row) => row.filter(Boolean).length);
		if (Math.max(...counts) > maxCount) throw new Error('차트의 최대 눈금이 세대별 칸 수보다 작습니다.');
		for (let step = 1; step < counts.length; step++) {
			line(chart, xAt(step - 1), yAt(counts[step - 1]), xAt(step), yAt(counts[step]), series.color, 3);
		}
		rectangle(chart, 929, 267 + 44 * i, 22, 4, series.color);
		text(chart, `규칙 ${series.rule}`, 966, 278 + 44 * i, 24, bold);
	}
	text(chart, '가운데 한 칸에서', 929, 426, 24, body, colors.text);
	text(chart, '시작해 32세대까지', 929, 463, 24, body, colors.text);
	text(chart, '한 줄씩 센 값이다.', 929, 500, 24, body, colors.text);
	for (const [i, page] of document.getPages().entries()) {
		text(page, '1차원 세포 자동자', margin, 664, 19, body, colors.text);
		text(page, String(i + 1).padStart(2, '0'), 1170, 664, 19, body, colors.text);
	}
	return document.save();
}
