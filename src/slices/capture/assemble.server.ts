import { PDFDocument } from 'pdf-lib';

// 찍은 쪽들을 PDF 하나로 묶는다. Chromium 이 정지 자리마다 찍은 한 쪽짜리 PDF 를 차례로 잇거나, WebKit 이 찍은 화면(PNG)을
// 한 쪽에 하나씩 깐다. 쪽의 크기는 논리 캔버스이고, CSS 픽셀 하나는 0.75pt 다(Chromium 의 page.pdf 가 px 로 받은 크기와 같다).

/** CSS 픽셀 하나의 길이(pt) */
const PT_PER_PX = 0.75;

/** 문서에 적을 제목과, 찍은 문서의 html 에 적힌 언어 */
type About = { title: string; lang: string };

/** 문서의 제목과 언어, 만든 프로그램을 적는다 */
const describe = (doc: PDFDocument, { title, lang }: About): void => {
	doc.setTitle(title);
	doc.setLanguage(lang);
	doc.setCreator('presentation-hub');
	doc.setProducer('presentation-hub');
};

/** PDF 의 쪽 수 */
export async function pageCount(pdf: Uint8Array): Promise<number> {
	return (await PDFDocument.load(pdf)).getPageCount();
}

/** 한 쪽짜리 PDF 들을 차례로 이은 PDF. 한 쪽이 아닌 것이 있으면 던진다(부른 쪽이 먼저 쪽 수를 본다) */
export async function joinPages(pages: readonly Uint8Array[], about: About): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	for (const [at, bytes] of pages.entries()) {
		const part = await PDFDocument.load(bytes);
		if (part.getPageCount() !== 1) throw new Error(`${at + 1}번째 조각이 한 쪽이 아니다(${part.getPageCount()}쪽)`);
		const [page] = await doc.copyPages(part, [0]);
		if (page === undefined) throw new Error(`${at + 1}번째 조각의 쪽을 옮기지 못했다`);
		doc.addPage(page);
	}
	describe(doc, about);
	return doc.save();
}

/** 찍은 화면(PNG)을 한 쪽에 하나씩, 쪽을 가득 채워 깐 PDF. 쪽의 크기는 캔버스(CSS 픽셀)다 */
export async function imagePages(images: readonly Uint8Array[], canvas: { w: number; h: number }, about: About): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	const width = canvas.w * PT_PER_PX;
	const height = canvas.h * PT_PER_PX;
	for (const png of images) {
		const image = await doc.embedPng(png);
		doc.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
	}
	describe(doc, about);
	return doc.save();
}
