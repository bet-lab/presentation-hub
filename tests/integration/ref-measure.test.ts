import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { PNG } from 'pngjs';
import { expect, it } from 'vitest';
import { extractPdf } from '../../src/slices/references/pdf.server.ts';
import { measurePdf } from '../../src/slices/references/measure.server.ts';

async function annualReport() {
	const pdf = await PDFDocument.create();
	const heading = await pdf.embedFont(StandardFonts.HelveticaBold);
	const body = await pdf.embedFont(StandardFonts.Courier);
	const ink = rgb(0.2, 0.2, 0.4), paper = rgb(1, 1, 0.96);
	const p = pdf.addPage([640, 360]);
	p.drawRectangle({ x: 0, y: 0, width: 640, height: 360, color: paper });
	p.drawText('River routes', { x: 40, y: 304, font: heading, size: 24, color: ink });
	for (const [i, text] of ['North bank', 'South bank', 'East bank', 'West bank'].entries()) {
		p.drawText(text, { x: i < 2 ? 40 : 160, y: 220 - 20 * (i % 2), font: body, size: 10, color: ink });
	}
	p.drawText('Source: route map', { x: 40, y: 20, font: body, size: 7, color: ink });
	p.drawText('1', { x: 595, y: 20, font: body, size: 7, color: ink });
	p.drawLine({ start: { x: 356, y: 230 }, end: { x: 356, y: 85 }, thickness: 1, color: ink });
	p.drawLine({ start: { x: 356, y: 85 }, end: { x: 580, y: 85 }, thickness: 1, color: ink });
	for (const y of [145, 205]) {
		p.drawLine({ start: { x: 356, y }, end: { x: 580, y }, thickness: 0.5, color: rgb(0.8, 0.8, 0.8) });
		p.drawText(y === 145 ? '10' : '20', { x: 340, y: y - 3, font: body, size: 8, color: ink });
	}
	for (const [i, height] of [40, 80, 68, 124].entries()) {
		p.drawRectangle({ x: 376 + 50 * i, y: 85, width: 28, height, color: i % 2 ? rgb(0, 0.6, 0.4) : rgb(0, 0.4, 0.8) });
	}
	p.drawLine({ start: { x: 390, y: 100 }, end: { x: 540, y: 200 }, thickness: 1.5, color: rgb(1, 0.4, 0) });
	p.drawLine({ start: { x: 390, y: 220 }, end: { x: 540, y: 120 }, thickness: 1.5, color: rgb(0.6, 0, 0.6) });
	// drawText가 쓰는 Tj에는 글자 쌍 사이의 커닝 조정이 없다. 글리프별 전진 폭을 더한다.
	const titleWidth = [...'River routes'].reduce((sum, ch) => sum + heading.widthOfTextAtSize(ch, 48), 0);
	return { bytes: await pdf.save(), titleWidth };
}

async function printedPicture() {
	const pdf = await PDFDocument.create();
	const p = pdf.addPage([640, 480]);
	const image = new PNG({ width: 1280, height: 960 });
	image.data.fill(255);
	for (let y = 72; y < 232; y++) for (let x = 100; x < 420; x++) {
		image.data.set([0, 85, 119, 255], 4 * (1280 * y + x));
	}
	p.drawImage(await pdf.embedPng(PNG.sync.write(image)), { x: 0, y: 0, width: 640, height: 480 });
	return pdf.save();
}

function pixel(png: PNG, x: number, y: number) {
	const at = 4 * (png.width * y + x);
	return png.data.subarray(at, at + 4).toString('hex');
}

it('실제 PDF의 폭을 두 배로 맞춰 글 사다리와 쪽 틀, 두 단, 막대와 선의 차례를 되찾는다', async () => {
	const { bytes, titleWidth } = await annualReport();
	const input = await extractPdf(bytes);
	const saved = Buffer.from(input.pngs[0]);
	const { measurements, pages, overlays } = await measurePdf(input);
	expect(Buffer.from(input.pngs[0]).equals(saved)).toBe(true);
	expect(JSON.parse(JSON.stringify(measurements))).toEqual(measurements);
	expect(measurements.type.map(({ role, size, font, weight }) => [role, size.value, font.value, weight.value])).toEqual([
		['footnote', 14, 'Courier', 400], ['caption', 16, 'Courier', 400],
		['body', 20, 'Courier', 400], ['title', 48, 'Helvetica-Bold', 700]
	]);
	const { palette, layout, chart } = measurements;
	expect(palette.find((s) => s.role === 'background')?.color.value).toBe('#fffff5');
	expect(palette.find((s) => s.role === 'text')?.color.value).toBe('#333366');
	expect(palette.find((s) => s.role === 'fill' && s.color.value === '#0066cc')?.share.value)
		.toBe(28 * (40 + 68) / (640 * 360));
	expect(palette.some((s) => s.role === 'accent' && s.color.value === '#ff6600')).toBe(true);
	// 표준 Helvetica-Bold의 ascent는 1854/2048 em. Courier는 한 글자에 0.6 em이다.
	// 원점 변환은 정수, 서체의 실수 폭을 더한 결과만 소수 여섯째 자리까지 대조한다.
	const top = 112 - 48 * 1854 / 2048;
	expect(layout?.margins?.top.value).toBe(top);
	expect(layout?.margins?.right.value).toBeCloseTo(1280 - 1190 - 14 * 0.6, 6);
	expect(layout?.margins?.left.value).toBe(80);
	expect(layout?.title).toMatchObject({ x: { value: 80 }, y: { value: top } });
	expect(layout?.title?.maxWidth.value).toBeCloseTo(titleWidth, 6);
	expect(layout?.columns).toMatchObject({ count: { value: 2 }, gap: { value: 120 } });
	expect(layout?.pageNumber?.x.value).toBe(1190);
	expect(layout?.sourceLine?.x.value).toBe(80);
	expect(chart).toMatchObject({
		axis: { color: { value: '#333366' }, width: { value: 2 } },
		grid: { color: { value: '#cccccc' }, width: { value: 1 } },
		tickFont: { value: 'Courier' }, tabular: { value: true, source: 'pdf', spread: 0 }
	});
	expect(chart?.bars?.map((c) => c.value)).toEqual(['#0066cc', '#009966']);
	expect(chart?.lines?.map((c) => c.value)).toEqual(['#ff6600', '#990099']);
	expect(pages).toEqual([{ characters: { value: 72, source: 'pdf', spread: 0 }, imageArea: { value: 0, source: 'pdf', spread: 0 } }]);
	const proof = PNG.sync.read(Buffer.from(overlays[0]));
	expect([proof.width, proof.height]).toEqual([1280, 720]);
	expect(pixel(proof, 80, Math.floor(top))).toBe('c2410cff');
	expect(pixel(proof, 89, Math.floor(top))).toBe('7c3aedff');
	expect(pixel(proof, 320, 275)).toBe('008566ff');
	expect(pixel(proof, 712, 260)).toBe('0066ccff');
	expect(pixel(proof, 780, 500)).toBe('0066ccff');
	expect(pixel(proof, 500, 400)).toBe(pixel(PNG.sync.read(saved), 500, 400));
});

it('4:3 그림 PDF의 바탕 밖 픽셀만 세고 확인 그림을 다시 읽어 네 변을 맞춘다', async () => {
	const input = await extractPdf(await printedPicture());
	const { measurements, pages, overlays } = await measurePdf(input);
	const image = (value: number) => ({ value, spread: 0, source: 'image' });
	expect(pages).toEqual([{ imageArea: image(320 * 160) }]);
	expect(measurements.type).toEqual([]);
	expect(measurements.chart).toBeUndefined();
	expect(measurements.layout).toEqual({ margins: {
		top: image(72), bottom: image(728), left: image(100), right: image(860)
	} });
	expect(measurements.palette.find((entry) => entry.role === 'fill')).toEqual({
		role: 'fill', color: { value: '#005577', spread: 0, source: 'image' }, share: image(1 / 24)
	});
	const proof = PNG.sync.read(Buffer.from(overlays[0]));
	expect([proof.width, proof.height]).toEqual([1280, 960]);
	expect(pixel(proof, 100, 72)).toBe('c2410cff');
	expect(pixel(proof, 419, 231)).toBe('c2410cff');
	expect(pixel(proof, 420, 231)).toBe('ffffffff');
	expect(pixel(proof, 250, 157)).toBe('005577ff');
	await expect(measurePdf({ ...input, pngs: [] })).rejects.toThrow('그림 수');
	await expect(measurePdf({ ...input, pngs: [PNG.sync.write(new PNG({ width: 2, height: 2 }))] })).rejects.toThrow('크기');
});
