import { expect, it } from 'vitest';
import { measurePage, summarizePages } from './measure.decide.ts';
import { measurementJson } from './measure.wire.ts';
import { Picture, PrintedPage, type TextRun, type VectorPage } from './measure.values.ts';

const run = (text: string, size: number, x: number, y: number, width: number): TextRun => ({
	text, size, angle: 0, font: 'Sans', weight: 400, color: '#202020', box: { x, y, width, height: size }
});

const page = (texts: TextRun[], extras: Partial<VectorPage> = {}) => {
	const input = PrintedPage.from({
		width: 1280, height: 720, texts, fills: [], lines: [], images: [], background: null, ...extras
	});
	if (!input) throw new Error('측정할 글이 없다');
	return measurePage(input);
};
const summarize = (...pages: ReturnType<typeof measurePage>[]) => measurementJson(summarizePages(pages));

it('글자 수로 크기와 역할·서체를 모으고 쪽별 대표값끼리의 차이를 남긴다', () => {
	const book = summarize(
		page([run('가나다라마바사아', 20, 80, 240, 180), run('ABC', 42, 80, 50, 140)]),
		page([{ ...run('🟩y', 21, 90, 260, 120), font: 'Serif', weight: 700 }, run('XYZ', 42, 90, 60, 170)])
	);
	expect(book.measurements.type).toEqual([
		{ role: 'body', size: { value: 20.2, spread: 1, source: 'pdf' },
			font: { value: 'Sans', spread: 0.5, source: 'pdf' }, weight: { value: 400, spread: 300, source: 'pdf' } },
		{ role: 'title', size: { value: 42, spread: 0, source: 'pdf' },
			font: { value: 'Sans', spread: 0, source: 'pdf' }, weight: { value: 400, spread: 0, source: 'pdf' } }
	]);
	expect(book.measurements.layout?.margins?.left).toEqual({ value: 85, spread: 10, source: 'pdf' });
	expect(book.measurements.layout?.title?.maxWidth).toEqual({ value: 170, spread: 30, source: 'pdf' });
	expect(book.pages.map((p) => p.characters)).toEqual([
		{ value: 11, spread: 6, source: 'pdf' }, { value: 5, spread: 6, source: 'pdf' }
	]);
});

it('쪽 틀·제목·큰 숫자를 빼고 두 단의 시작점과 실제 글 사이의 빈 폭을 잰다', () => {
	const p = page([
		run('반기 실적', 44, 70, 48, 230), run('전년 동기 대비', 28, 70, 112, 200),
		run('왼쪽', 20, 70, 200, 320), run('아래', 20, 72, 240, 180),
		run('오른쪽', 20, 480, 200, 220), run('다음', 20, 482, 240, 360),
		run('92%', 80, 932, 220, 160), run('출처: 실적표', 12, 70, 680, 132), run('3 / 6', 12, 1160, 680, 48)
	]);
	expect(p.printed?.columns.map((c) => c.x)).toEqual([70, 480]);
	const { measurements } = summarize(p);
	expect(measurements.layout).toMatchObject({
		columns: { count: { value: 2 }, gap: { value: 90 } },
		pageNumber: { x: { value: 1160 }, y: { value: 680 } },
		sourceLine: { x: { value: 70 }, y: { value: 680 } }
	});
	expect(measurements.type.map((t) => t.role)).toEqual(['footnote', 'body', 'subtitle', 'title', 'big-number']);
	expect(measurements.chart).toBeUndefined();
});

it('채움의 면적순에서 밀리는 작은 강조색과 다른 쪽에서 빠진 색을 구분한다', () => {
	const box = { x: 80, y: 400, width: 12, height: 10 };
	const fills = Array.from({ length: 15 }, (_, i) => ({
		box, area: 360 + i, color: '#' + (0x444444 + 0x010101 * i).toString(16)
	}));
	const red = { box, area: 120, color: '#d32010' };
	const t = [run('본문', 20, 80, 220, 150)];
	const { measurements } = summarize(page(t, { fills: [...fills, red] }), page(t));
	expect(measurements.palette.filter((s) => s.role === 'accent')).toEqual([{
		role: 'accent', color: { source: 'pdf', value: red.color, spread: 0.5 },
		share: { source: 'pdf', value: 60 / (1280 * 720), spread: 120 / (1280 * 720) }
	}]);
});

it('글이 없으면 바탕과 다른 픽셀의 개수와 경계를 따로 잰다. 빈 쪽에는 여백도 추정하지 않는다', () => {
	const pixels = new Uint8Array(20 * 10 * 3).fill(32);
	const empty = measurePage(Picture.from(20, 10, pixels.slice()));
	expect(summarize(empty).measurements.layout).toBeUndefined();
	pixels.set([255, 0, 0], (2 * 20 + 4) * 3);
	pixels.set([255, 0, 0], (7 * 20 + 11) * 3);
	const picture = measurePage(Picture.from(20, 10, pixels));
	const { pages, measurements } = summarize(picture);
	expect(pages).toEqual([{ imageArea: { source: 'image', value: 2, spread: 0 } }]);
	expect(measurements.type).toEqual([]);
	expect(measurements.chart).toBeUndefined();
	expect(measurements.layout).toEqual({ margins: {
		top: { value: 2, spread: 0, source: 'image' }, bottom: { value: 2, spread: 0, source: 'image' },
		left: { value: 4, spread: 0, source: 'image' }, right: { value: 8, spread: 0, source: 'image' }
	} });
	expect(measurements.palette.every((s) => s.color.source === 'image' && s.share.source === 'image')).toBe(true);
	expect(measurements.palette[0]?.share.value).toBe(0.99);
	const mixed = summarize(picture, page([run('본문', 18, 120, 200, 100)]));
	expect(mixed.measurements.layout?.margins?.left).toEqual({ source: 'pdf', value: 120, spread: 0 });
	expect(mixed.pages[0]).toEqual(pages[0]);
});
