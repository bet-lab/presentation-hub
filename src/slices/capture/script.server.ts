import { PDFDocument } from 'pdf-lib';
import type { Page } from 'playwright';

export type ScriptPrintJson = { paper: 'A4' | 'Letter'; font: string; slides: { number: number; text: string }[] };

/** 장면 코드가 없는 새 문서에서만 노트를 연다. 글과 제목은 마크업으로 해석하지 않는다. */
export async function printScript(page: Page, title: string, script: ScriptPrintJson, shots: Uint8Array[], signal?: AbortSignal) {
	const { paper, font, slides } = script;
	if (slides.length !== shots.length) throw new Error('촬영한 슬라이드와 대본의 장수가 다릅니다.');
	const stop = () => { void page.close().catch(() => {}); };
	signal?.addEventListener('abort', stop, { once: true });
	try {
		signal?.throwIfAborted();
		await page.setContent(`<!doctype html><html lang="ko"><meta charset="utf-8"><style>
			@page { size: ${paper}; margin: 0 }
			@font-face { font-family: ScriptText; src: url(data:font/woff2;base64,${font}) }
			body { margin: 0; font: 11pt/18pt ScriptText, sans-serif }
			section { break-before: page; width: 520pt; margin: auto; padding-top: 36pt }
			section:first-child { break-before: auto }
			article { display: grid; grid-template-columns: 172pt 332pt; gap: 16pt }
			article + article { margin-top: 18pt }
			header { font-weight: bold }
			header:has(img) { min-height: 144pt }
			img { display: block; width: 100%; margin-top: 4pt; outline: 0.5pt solid #aaa }
			p { margin: 0; white-space: pre-wrap; word-break: keep-all; overflow-wrap: anywhere; min-width: 0 }
		</style><body></body></html>`);
		// 그림을 한 번에 넘기면 사진이 많은 덱에서 브라우저가 받는 크기를 넘는다. 한 장씩 문서에 쌓아 두고 제 줄로 옮긴다.
		for (const shot of shots) {
			const src = `data:image/${shot[0] === 0xff ? 'jpeg' : 'png'};base64,` + Buffer.from(shot).toString('base64');
			await page.evaluate(async (src) => {
				const image = document.body.appendChild(new Image());
				image.src = src;
				await image.decode();
			}, src);
		}
		const count = await page.evaluate(async ({ slides, capacity }) => {
			const images = [...document.images];
			document.body.replaceChildren();
			await document.fonts.load('11pt ScriptText');
			const sheet = () => document.body.appendChild(document.createElement('section'));
			let current = sheet();
			let left = capacity;
			// 본문 18pt가 화면에서는 24px이다. 끝 줄을 넘긴 첫 글자를 찾아 그 뒤만 새 쪽에 놓는다.
			function split(body: HTMLElement, text: string, lines: number) {
				const node = body.appendChild(document.createTextNode(text));
				if (body.offsetHeight <= lines * 24) return '';
				const limit = body.getBoundingClientRect().top + lines * 24;
				const range = document.createRange();
				let lo = 0;
				let hi = text.length;
				while (lo < hi) {
					const mid = Math.floor((lo + hi) / 2);
					range.setStart(node, mid);
					range.setEnd(node, mid + 1);
					if (range.getBoundingClientRect().top < limit) lo = mid + 1;
					else hi = mid;
				}
				// 장면 이름표만 쪽 끝에 남으면 그 노트와 함께 넘긴다.
				lo = text.slice(0, lo).replace(/\n+장면 \d+\n?$/, '').length;
				if (!lo) throw new Error('노트를 다음 쪽에 나눌 수 없습니다.');
				node.data = text.slice(0, lo);
				return text.slice(lo).replace(/^\n+/, '');
			}
			for (const [at, slide] of slides.entries()) {
				let text = slide.text;
				let continued = false;
				do {
					if (continued || left < 9) {
						current = sheet();
						left = capacity;
					} else if (current.childElementCount) left--;
					const row = current.appendChild(document.createElement('article'));
					const label = row.appendChild(document.createElement('header'));
					label.textContent = '슬라이드 ' + slide.number + (continued ? ' (계속)' : '');
					if (!continued) {
						label.appendChild(images[at]);
					}
					const body = row.appendChild(document.createElement('p'));
					text = split(body, text, left);
					left -= Math.ceil(row.offsetHeight / 24);
					continued = true;
				} while (text);
			}
			return document.body.childElementCount;
		}, { slides, capacity: paper === 'A4' ? 42 : 39 });
		const source = await PDFDocument.load(await page.pdf({ preferCSSPageSize: true, printBackground: true }));
		if (source.getPageCount() !== count) throw new Error('대본을 인쇄한 쪽수가 맞지 않습니다.');
		const doc = await PDFDocument.create({ updateMetadata: false });
		doc.setTitle(title);
		doc.setLanguage('ko');
		for (const sheet of await doc.copyPages(source, source.getPageIndices())) doc.addPage(sheet);
		return { ok: true as const, pdf: await doc.save(), pages: count };
	} finally {
		signal?.removeEventListener('abort', stop);
	}
}
