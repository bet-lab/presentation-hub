import {
	PDFDocument, PDFName, PDFOperator, PDFOperatorNames, StandardFonts, TextRenderingMode, beginText, clip, closePath, degrees,
	drawObject, endPath, endText, fill, lineTo, moveTo, popGraphicsState, pushGraphicsState, rectangle, rgb, scale,
	setFillingRgbColor, setFontAndSize, setGraphicsState, setTextMatrix, setTextRenderingMode, setTextRise, showText, translate,
	type PDFObject, type PDFPage
} from 'pdf-lib';
import { PNG } from 'pngjs';
import { expect, it } from 'vitest';
import { extractPdf, MAX_PDF_BYTES } from '../../src/slices/references/pdf.server.ts';

function swatch() {
	const image = new PNG({ width: 8, height: 6 });
	for (let i = 0; i < image.data.length; i += 4) image.data.set([255, 0, 170, 255], i);
	return PNG.sync.write(image);
}

const read = (bytes: Uint8Array) => PNG.sync.read(Buffer.from(bytes));
function pixel(png: PNG, x: number, y: number) {
	const offset = 4 * (y * png.width + x);
	return png.data.subarray(offset, offset + 4).toString('hex');
}

it('PDF 원본은 보존하고, 서체·기준점·면적·선과 실제 PNG를 쪽별로 분리한다', async () => {
	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.HelveticaBoldOblique);
	const photo = await doc.embedPng(swatch());
	const p = doc.addPage([640, 360]);
	p.drawRectangle({ x: 0, y: 0, width: 640, height: 360, color: rgb(0.2, 0.4, 0.6) });
	p.drawText('2026\nIR', { x: 48.25, y: 300, font, size: 24, lineHeight: 30, color: rgb(1, 1, 1) });
	p.drawRectangle({ x: 50, y: 60, width: 40, height: 120, color: rgb(1, 0.4, 0.2) });
	p.drawLine({ start: { x: 30, y: 48 }, end: { x: 260, y: 48 }, thickness: 1.5, color: rgb(0, 0, 0) });
	p.drawImage(photo, { x: 360, y: 180, width: 210, height: 120 });
	doc.addPage([600, 450]).drawImage(photo, { x: 0, y: 0, width: 600, height: 450 });
	const bytes = Buffer.from(await doc.save());
	const original = Buffer.from(bytes);
	const { extraction, pngs } = await extractPdf(bytes);
	expect(bytes.equals(original)).toBe(true);
	expect(JSON.parse(JSON.stringify(extraction))).toEqual(extraction);
	expect(Object.keys(extraction)).toEqual(['v', 'pages']);
	expect(extraction.v).toBe(1);
	expect(extraction.pages).toHaveLength(2);
	const [first, second] = extraction.pages;
	expect(first).toMatchObject({ page: 1, width: 1280, height: 720, aspectRatio: 16 / 9, background: '#336699' });
	expect(first.texts).toHaveLength(2);
	const [year, ir] = first.texts;
	expect(year).toMatchObject({
		text: '2026', font: 'Helvetica-BoldOblique', weight: 700, italic: true, size: 48,
		color: '#ffffff', baseline: { x: 96.5, y: 120 }, angle: 0
	});
	expect(ir).toMatchObject({ text: 'IR', baseline: { x: 96.5, y: 180 } });
	// 기준점은 원래 위치 × 2, 상자의 위아래는 PDF.js 표준 서체의 2048단위 ascent 1854와 descent -434.
	// 폭과 면적의 부동소수점 계산에만 소수 여섯째 자리까지 대조한다.
	expect(year.box.x).toBe(96.5);
	expect(year.box.y).toBe(120 - 48 * 1854 / 2048);
	expect(year.box.width).toBeCloseTo(font.widthOfTextAtSize('2026', 48), 6);
	expect(year.box.height).toBe(48 * (1854 + 434) / 2048);
	expect(first.fills).toEqual([
		{ color: '#336699', area: 1280 * 720, box: { x: 0, y: 0, width: 1280, height: 720 } },
		{ color: '#ff6633', area: 80 * 240, box: { x: 100, y: 360, width: 80, height: 240 } }
	]);
	expect(first.lines).toEqual([{
		color: '#000000', thickness: 3, direction: 'horizontal', area: 460 * 3,
		x1: 60, x2: 520, y1: 624, y2: 624, box: { x: 60, y: 624, width: 460, height: 0 }
	}]);
	expect(first.images).toEqual([{ box: { x: 720, y: 120, width: 420, height: 240 }, area: 420 * 240 }]);
	expect(second).toEqual({
		page: 2, width: 1280, height: 960, aspectRatio: 4 / 3, texts: [], lines: [], fills: [], background: null,
		images: [{ box: { x: 0, y: 0, width: 1280, height: 960 }, area: 1280 * 960 }]
	});
	expect(pngs).toHaveLength(2);
	const [one, two] = pngs.map(read);
	expect([one.width, one.height, two.width, two.height]).toEqual([1280, 720, 1280, 960]);
	expect(pixel(one, 0, 0)).toBe('336699ff');
	expect(pixel(one, 105, 370)).toBe('ff6633ff');
	expect(pixel(one, 100, 624)).toBe('000000ff');
	expect(pixel(one, 800, 240)).toBe('ff00aaff');
	expect(pixel(two, 640, 480)).toBe('ff00aaff');
	// 글의 좌표를 안다고 해서 실제로 글이 그려졌다는 뜻은 아니다. 글 상자 안에 흰색 획도 있어야 한다.
	let ink = 0;
	for (let y = 77; y < 120; y++) for (let x = 97; x < 203; x++) if (pixel(one, x, y) === 'ffffffff') ink++;
	expect(ink).toBeGreaterThan(0);
});

it('회전과 CropBox를 그림·글·도형에 똑같이 적용하고 잘려 나간 부분은 세지 않는다', async () => {
	const doc = await PDFDocument.create();
	const p = doc.addPage([500, 800]);
	p.setCropBox(40, 60, 360, 640);
	p.setRotation(degrees(90));
	// 화면의 (x, y)는 (2*(원본 y-60), 2*(원본 x-40))이다.
	p.drawRectangle({ x: 0, y: 0, width: 500, height: 800, color: rgb(0, 0, 1) });
	p.drawRectangle({ x: 10, y: 10, width: 20, height: 40, color: rgb(0, 1, 0) });
	p.drawText('Index', { x: 90, y: 120, size: 16, color: rgb(1, 1, 1) });
	p.drawLine({ start: { x: 10, y: 170 }, end: { x: 100, y: 170 }, thickness: 2.25, color: rgb(1, 0, 0) });
	p.drawImage(await doc.embedPng(swatch()), { x: 70, y: 200, width: 70, height: 90 });
	const { extraction: { pages: [page] }, pngs } = await extractPdf(await doc.save());
	expect(page).toMatchObject({ width: 1280, height: 720, background: '#0000ff', aspectRatio: 16 / 9 });
	expect(page.fills).toEqual([{ color: '#0000ff', area: 1280 * 720, box: { x: 0, y: 0, width: 1280, height: 720 } }]);
	expect(page.texts[0]).toMatchObject({ text: 'Index', size: 32, angle: 90, baseline: { x: 120, y: 100 } });
	expect(page.lines[0]).toMatchObject({ x1: 220, y1: 0, x2: 220, y2: 120, direction: 'vertical', thickness: 4.5, area: 540 });
	expect(page.images[0]).toEqual({ box: { x: 280, y: 60, width: 180, height: 140 }, area: 180 * 140 });
	const png = read(pngs[0]);
	expect(pixel(png, 220, 5)).toBe('ff0000ff');
	expect(pixel(png, 315, 100)).toBe('ff00aaff');
	expect(pixel(png, 275, 100)).toBe('0000ffff');
});

it('중첩한 Form XObject와 서로 다른 x·y 배율에서 글과 선의 축을 구분하고 변환을 복구한다', async () => {
	const source = await PDFDocument.create();
	const inner = source.addPage([200, 100]);
	inner.drawText('IR', { x: 15, y: 75, size: 10, font: await source.embedFont(StandardFonts.Courier) });
	inner.drawLine({ start: { x: 8, y: 20 }, end: { x: 8, y: 80 }, thickness: 2, color: rgb(1, 0, 0) });
	inner.drawLine({ start: { x: 8, y: 20 }, end: { x: 100, y: 20 }, thickness: 2, color: rgb(0, 0, 1) });
	inner.pushOperators(setFillingRgbColor(0, 1, 0), moveTo(20, 20), lineTo(100, 20), lineTo(20, 60), fill());
	const doc = await PDFDocument.create();
	const [form] = await doc.embedPdf(await source.save());
	const p = doc.addPage([1280, 720]);
	p.pushOperators(pushGraphicsState(), translate(100, 120), scale(2, 3));
	p.drawPage(form, { x: 10, y: 20 });
	p.pushOperators(popGraphicsState());
	p.drawText('Outside', { x: 40, y: 50, size: 14 });
	const { extraction: { pages: [page] }, pngs } = await extractPdf(await doc.save());
	expect(page.texts[0]).toMatchObject({
		text: 'IR', font: 'Courier', weight: 400, italic: false, size: 30,
		baseline: { x: 150, y: 315 }, box: { width: 24 }
	});
	expect(page.texts[1]).toMatchObject({ text: 'Outside', size: 14, color: '#000000', baseline: { x: 40, y: 670 } });
	expect(page.lines).toMatchObject([
		{ direction: 'vertical', thickness: 4, color: '#ff0000', area: 720 },
		{ direction: 'horizontal', thickness: 6, color: '#0000ff', area: 1104 }
	]);
	expect(page.fills).toEqual([{ color: '#00ff00', area: 160 * 120 / 2, box: { x: 160, y: 360, width: 160, height: 120 } }]);
	expect(pixel(read(pngs[0]), 170, 450)).toBe('00ff00ff');
});

it('같은 줄의 색과 기준점 이동을 구별하고 보이지 않는 글·투명한 채움은 빼며 클립을 적용한다', async () => {
	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Courier);
	const p = doc.addPage([1280, 720]);
	const key = p.node.newFontDictionary(font.name, font.ref);
	p.pushOperators(
		beginText(), setFontAndSize(key, 20), setTextMatrix(1, 0, 0, 1, 100, 600),
		setFillingRgbColor(0, 0, 1), showText(font.encodeText('AB')),
		setFillingRgbColor(1, 0, 0), setTextRise(3), showText(font.encodeText('42')),
		setTextRenderingMode(TextRenderingMode.Invisible), showText(font.encodeText('hidden')), endText(),
		pushGraphicsState(), rectangle(100, 200, 300, 150), clip(), endPath()
	);
	p.drawRectangle({ x: 0, y: 0, width: 1280, height: 720, color: rgb(0, 1, 0) });
	p.pushOperators(popGraphicsState());
	p.drawRectangle({ x: 0, y: 0, width: 1280, height: 720, color: rgb(1, 1, 1), opacity: 0 });
	const { extraction: { pages: [page] } } = await extractPdf(await doc.save());
	expect(page.texts).toMatchObject([
		{ text: 'AB', color: '#0000ff', baseline: { x: 100, y: 120 } },
		{ text: '42', color: '#ff0000', baseline: { x: 124, y: 117 } }
	]);
	expect(page.background).toBeNull();
	expect(page.fills).toEqual([{ color: '#00ff00', area: 45000, box: { x: 100, y: 370, width: 300, height: 150 } }]);
});

it('쪽 전체를 덮는 면이 여럿이면 맨 위에 칠해진 색을 바탕으로 적는다', async () => {
	const doc = await PDFDocument.create();
	const cover = (page: ReturnType<typeof doc.addPage>, [r, g, b]: [number, number, number], opacity = 1) =>
		page.drawRectangle({ x: 0, y: 0, width: 640, height: 360, color: rgb(r / 255, g / 255, b / 255), opacity });
	const white: [number, number, number] = [255, 255, 255];
	const dark = doc.addPage([640, 360]);
	for (const color of [white, [17, 24, 39], white, [2, 6, 23], [2, 6, 23]] as const) cover(dark, [...color]);
	dark.drawRectangle({ x: 80, y: 80, width: 200, height: 100, color: rgb(1, 1, 1) });
	const light = doc.addPage([640, 360]);
	cover(light, [2, 6, 23]);
	cover(light, white);
	// 검은 면을 20%로 덮으면 흰 바탕은 #cccccc가 된다. 아래에 칠한 면이 없으면 흰 종이 위에 놓인다.
	const veiled = doc.addPage([640, 360]);
	cover(veiled, white);
	cover(veiled, [0, 0, 0], 0.2);
	cover(doc.addPage([640, 360]), [0, 0, 0], 0.2);
	const { extraction: { pages }, pngs } = await extractPdf(await doc.save());
	expect(pages.map(({ background }) => background)).toEqual(['#020617', '#ffffff', '#cccccc', '#cccccc']);
	expect(pngs.map((png) => pixel(read(png), 0, 0))).toEqual(['020617ff', 'ffffffff', 'ccccccff', 'ccccccff']);
	expect(pages[0].fills).toHaveLength(6);
});

/** 640×360 쪽 여럿. 쪽마다 바탕이 될 면을 칠한 뒤 주어진 명령을 더하고, 적힌 바탕색을 돌려준다. */
async function backgrounds(sheets: ((doc: PDFDocument, page: PDFPage) => PDFOperator[])[], base = setFillingRgbColor(1, 1, 1)) {
	const doc = await PDFDocument.create();
	for (const operators of sheets) {
		const page = doc.addPage([640, 360]);
		page.pushOperators(base, WHOLE, fill(), pushGraphicsState(), ...operators(doc, page), popGraphicsState());
	}
	return (await extractPdf(await doc.save())).extraction.pages.map(({ background }) => background);
}
const WHOLE = rectangle(0, 0, 640, 360);
const black = setFillingRgbColor(0, 0, 0);

it('쪽 크기의 면이라도 구멍이 있거나 잘려서 쪽을 다 덮지 않으면 바탕색이 아니다', async () => {
	const evenOdd = PDFOperator.of(PDFOperatorNames.FillEvenOdd);
	const hole = [moveTo(20, 20), lineTo(20, 340), lineTo(620, 340), lineTo(620, 20), closePath()];
	expect(await backgrounds([
		() => [black, WHOLE, rectangle(20, 20, 600, 320), evenOdd],
		// 안쪽을 거꾸로 돌면 nonzero에서도 구멍이다. 같은 방향으로 돌면 겹쳐 칠한 것이라 빈 곳이 없다.
		() => [black, WHOLE, ...hole, fill()],
		() => [black, WHOLE, rectangle(20, 20, 600, 320), fill()],
		() => [black, moveTo(0, 0), lineTo(640, 0), lineTo(0, 360), closePath(), clip(), endPath(), WHOLE, fill()],
		() => [black, rectangle(-10, -10, 660, 380), clip(), endPath(), WHOLE, fill()]
	])).toEqual(['#ffffff', '#ffffff', '#000000', '#ffffff', '#000000']);
});

it('그룹의 불투명도, 소프트 마스크, 혼합 모드로 섞인 면은 그린 쪽에 보이는 색을 바탕으로 적는다', async () => {
	const group = (doc: PDFDocument, contents: string) => doc.context.register(doc.context.stream(contents, {
		Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 640, 360], Resources: { ExtGState: { Solid: { ca: 1 } } },
		Group: { S: 'Transparency', CS: 'DeviceRGB', I: true }
	}));
	const state = (doc: PDFDocument, page: PDFPage, values: NonNullable<Parameters<typeof doc.context.stream>[1]>) =>
		setGraphicsState(page.node.newExtGState('State', doc.context.register(doc.context.obj(values))));
	// 그룹 안에서 불투명도를 1로 다시 정해도 그룹 전체가 20%로 놓인다.
	const veil = (contents: string) => (doc: PDFDocument, page: PDFPage) =>
		[state(doc, page, { ca: 0.2 }), drawObject(page.node.newXObject('Group', group(doc, `/Solid gs ${contents}`)))];
	const card = [popGraphicsState(), pushGraphicsState(), black, rectangle(40, 40, 400, 200), fill()];
	const mixed = await backgrounds([
		veil('0 g 0 0 640 360 re f'),
		// 덮개를 칠한 검은색이 카드로 쪽에 보여도 바탕은 섞인 색이다.
		(doc, page) => [...veil('0 g 0 0 640 360 re f')(doc, page), ...card],
		veil('1 0 0 rg 0 0 640 360 re f 0 g 0 0 640 360 re f'),
		(doc, page) => [state(doc, page, { SMask: { S: 'Luminosity', G: group(doc, '0.2 g 0 0 640 360 re f') } }), black, WHOLE, fill()],
		(doc, page) => [state(doc, page, { ca: 0.2 }), black, WHOLE, WHOLE, fill()]
	]);
	for (const color of mixed) expect(color).toMatch(/^#(?:cb|cc){3}$/);
	const white = setFillingRgbColor(1, 1, 1);
	expect(await backgrounds([
		(doc, page) => [state(doc, page, { BM: 'Multiply' }), white, WHOLE, fill()],
		(doc, page) => [state(doc, page, { BM: 'Multiply' }), white, WHOLE, fill(), popGraphicsState(), pushGraphicsState(), white, rectangle(40, 40, 400, 200), fill()]
	], setFillingRgbColor(0, 0, 0.4))).toEqual(['#000066', '#000066']);
});

it('불투명도 0으로 놓은 그룹의 글과 면은 읽지 않는다', async () => {
	const doc = await PDFDocument.create();
	const page = doc.addPage([640, 360]);
	const hidden = doc.context.register(doc.context.stream('/Solid gs 0 g 0 0 640 360 re f 40 40 100 50 re f', {
		Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 640, 360], Resources: { ExtGState: { Solid: { ca: 1 } } },
		Group: { S: 'Transparency', CS: 'DeviceRGB', I: true }
	}));
	page.pushOperators(
		setFillingRgbColor(0, 0, 0.4), WHOLE, fill(),
		setGraphicsState(page.node.newExtGState('Gone', doc.context.register(doc.context.obj({ ca: 0 })))),
		drawObject(page.node.newXObject('Group', hidden))
	);
	const { extraction: { pages } } = await extractPdf(await doc.save());
	expect(pages[0]).toMatchObject({ background: '#000066', fills: [{ color: '#000066' }] });
	expect(pages[0].fills).toHaveLength(1);
});

it('바탕으로 칠한 면이 그림이나 다른 면에 다 가려지면 쪽 둘레에서 가장 흔한 색을 적는다', async () => {
	const doc = await PDFDocument.create();
	// 어느 색도 둘레의 절반을 넘지 않는 그림. 남색이 가장 넓다.
	const stripes = new PNG({ width: 20, height: 1 });
	for (let x = 0; x < 20; x++) stripes.data.set(x < 8 ? [0, 0, 102, 255] : x < 14 ? [200, 0, 0, 255] : [0, 120, 0, 255], x * 4);
	const photo = await doc.embedPng(PNG.sync.write(stripes));
	const whole = { x: 0, y: 0, width: 640, height: 360 };
	for (const picture of [await doc.embedPng(swatch()), photo]) {
		const page = doc.addPage([640, 360]);
		page.drawRectangle({ ...whole, color: rgb(1, 1, 1) });
		page.drawImage(picture, whole);
	}
	// 가운데 창으로 사진이 보이는 어두운 면. 아래에 칠한 면은 없다.
	const framed = doc.addPage([640, 360]);
	framed.drawImage(photo, whole);
	framed.pushOperators(setFillingRgbColor(0, 0, 0.4), WHOLE, rectangle(200, 100, 240, 160), PDFOperator.of(PDFOperatorNames.FillEvenOdd));
	const { extraction: { pages } } = await extractPdf(await doc.save());
	expect(pages.map(({ background }) => background)).toEqual(['#ff00aa', '#000066', '#000066']);
});

it('그림이나 그라데이션, 무늬가 바탕을 덮으면 그 위의 카드를 바탕색으로 적지 않는다', async () => {
	const navy = [0, 0, 0.4];
	const shading = (doc: PDFDocument) => doc.context.obj({
		ShadingType: 2, ColorSpace: 'DeviceRGB', Coords: [0, 0, 640, 0], Extend: [true, true],
		Function: { FunctionType: 2, Domain: [0, 1], C0: navy, C1: navy, N: 1 }
	});
	const resource = (page: PDFPage, kind: string, value: PDFObject) => page.node.Resources()?.set(PDFName.of(kind), page.doc.context.obj({ P0: value }));
	const covers: ((doc: PDFDocument, page: PDFPage) => PDFOperator[])[] = [
		(doc, page) => [
			scale(640, 360), drawObject(page.node.newXObject('Photo', doc.context.register(doc.context.stream(Uint8Array.of(0, 0, 102), {
				Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8, ColorSpace: 'DeviceRGB'
			}))))
		],
		(doc, page) => {
			resource(page, 'Shading', shading(doc));
			return [PDFOperator.of(PDFOperatorNames.ShadingFill, [PDFName.of('P0')])];
		},
		(doc, page) => {
			resource(page, 'Pattern', doc.context.obj({ PatternType: 2, Shading: shading(doc) }));
			return [
				PDFOperator.of(PDFOperatorNames.NonStrokingColorspace, [PDFName.of('Pattern')]),
				PDFOperator.of(PDFOperatorNames.NonStrokingColorN, [PDFName.of('P0')]), WHOLE, fill()
			];
		}
	];
	// 흰 카드가 쪽 넓이의 24%를 덮지만 둘레에는 남색만 보인다.
	const card = [popGraphicsState(), pushGraphicsState(), setFillingRgbColor(1, 1, 1), rectangle(40, 40, 280, 200), fill()];
	expect(await backgrounds(covers.map((cover) => (doc, page) => [...cover(doc, page), ...card]))).toEqual(['#000066', '#000066', '#000066']);
});

it('쪽보다 조금 작게 그린 바탕 면도 쪽을 덮은 것으로 본다', async () => {
	const gray = setFillingRgbColor(0.9, 0.9, 0.9);
	expect(await backgrounds([
		// 왼쪽에만 약 1.2px, 네 변에 0.6px씩 흰 종이가 남는다.
		() => [gray, rectangle(0.62, 0, 640, 360), fill()],
		() => [gray, rectangle(0.3, 0.3, 639.4, 359.4), fill()],
		() => [rectangle(0.3, 0.3, 639.4, 359.4), clip(), endPath(), gray, WHOLE, fill()],
		// 쪽 넓이의 4%를 남긴 면은 종이 위에 놓인 판이다.
		() => [gray, rectangle(5, 5, 630, 350), fill()]
	])).toEqual(['#e6e6e6', '#e6e6e6', '#e6e6e6', '#ffffff']);
});

it('PDF가 아니거나 잘린 파일, 크기·쪽 수를 초과하는 자료는 일부 결과도 돌려주지 않는다', async () => {
	await expect(extractPdf(new Uint8Array())).rejects.toThrow('PDF');
	await expect(extractPdf(Buffer.from('%PDF-1.7\nwrong\n%%EOF'))).rejects.toThrow();
	await expect(extractPdf(new Uint8Array(MAX_PDF_BYTES + 1))).rejects.toThrow('64 MiB');
	const doc = await PDFDocument.create();
	doc.addPage([640, 360]);
	const valid = await doc.save();
	await expect(extractPdf(valid.subarray(0, -6))).rejects.toThrow('PDF');
	const raw = Buffer.from(valid).toString('latin1');
	await expect(extractPdf(Buffer.from(raw.replace('%PDF-1.7', '%PDF-9.8'), 'latin1'))).rejects.toThrow('머리');
	await expect(extractPdf(Buffer.from(raw.replace(/startxref\s+\d+/, 'startxref\n0'), 'latin1'))).rejects.toThrow('참조표');
	// 전통적인 xref 표와 오브젝트 스트림이 있는 PDF를 모두 받는다.
	expect((await extractPdf(await doc.save({ useObjectStreams: false }))).extraction.pages).toHaveLength(1);
	doc.addPage([64, 1000]);
	await expect(extractPdf(await doc.save())).rejects.toThrow('2쪽');
	const many = await PDFDocument.create();
	for (let i = 0; i < 257; i++) many.addPage([100, 100]);
	await expect(extractPdf(await many.save())).rejects.toThrow('256');
});

it('실제 빈 쪽은 보존하고 이미지 한도 초과로 연산을 받지 못한 쪽은 거절한다', async () => {
	const doc = await PDFDocument.create();
	doc.addPage([640, 360]);
	const blank = await extractPdf(await doc.save());
	expect(blank.extraction.pages[0].images).toEqual([]);
	expect(pixel(read(blank.pngs[0]), 640, 360)).toBe('ffffffff');

	// 그림 데이터를 풀기 전 선언 치수에서 거부해야 한다. 실제로 거대한 픽셀 배열을 만들지 않는다.
	const page = doc.addPage([640, 360]);
	const ref = doc.context.register(doc.context.flateStream(new Uint8Array(1), {
		Type: PDFName.of('XObject'), Subtype: PDFName.of('Image'), Width: 5001, Height: 5001,
		BitsPerComponent: 8, ColorSpace: PDFName.of('DeviceRGB')
	}));
	const image = page.node.newXObject('Large', ref);
	page.pushOperators(pushGraphicsState(), scale(640, 360), drawObject(image), popGraphicsState());
	await expect(extractPdf(await doc.save())).rejects.toThrow('2쪽');
});
