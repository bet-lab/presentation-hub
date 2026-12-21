/** PDF를 한 번 읽은 바이트로 추출·측정하고 재측정 때에는 보관된 원본만 사용한다. */
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename } from 'node:path';
import { newFields, prepareMedia } from './collect.server.ts';
import type { LibraryItemJson } from './item.wire.ts';
import { carryManual } from './manual.wire.ts';
import { measurePdf } from './measure.server.ts';
import { extractPdf, MAX_PDF_BYTES } from './pdf.server.ts';
import type { ReferenceMediaPorts } from './ports.ts';

/** 새로 넣을 PDF 또는 같은 커밋에서 확인된 덱 항목이다. */
type Deck = Extract<LibraryItemJson, { kind: 'deck' }>;

/** 파일을 연 뒤 크기를 재고, 읽는 동안 커져도 상한보다 큰 버퍼를 만들지 않는다. */
async function readPdf(file: string) {
	const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK);
	try {
		const info = await handle.stat();
		if (!info.isFile() || info.size === 0 || info.size > MAX_PDF_BYTES) {
			throw new Error('64 MiB 이하인 PDF 파일을 지정하세요.');
		}
		const bytes = new Uint8Array(info.size);
		let offset = 0;
		while (offset < info.size) {
			const { bytesRead } = await handle.read(bytes, offset, info.size - offset, offset);
			if (!bytesRead) throw new Error('읽는 동안 PDF가 바뀌었습니다.');
			offset += bytesRead;
		}
		const after = await handle.stat();
		if (after.size !== info.size || after.mtimeMs !== info.mtimeMs) throw new Error('읽는 동안 PDF가 바뀌었습니다.');
		return bytes;
	} finally {
		await handle.close();
	}
}

/** 추출 JSON이나 로컬 파일을 원본으로 대체하지 않는다. */
async function storedPdf(root: string, ports: ReferenceMediaPorts, deck: Deck) {
	if (!deck.detail?.pdf) throw new Error('항목에 보관한 원본 PDF가 없습니다.');
	const document = await ports.document(root, deck.detail.pdf);
	if (document.type !== 'application/pdf') throw new Error('보관한 원본이 PDF가 아닙니다.');
	return document.bytes;
}

/** 이전에 자동으로 만든 매체만 교체하고 따로 첨부한 원본을 보존한다. */
function attachments(deck: Deck) {
	const detail = deck.detail;
	const generated = new Set([
		detail?.pdf, detail?.extraction, ...detail?.pages.flatMap((page) => [page.image, page.overlay]) ?? []
	]);
	return deck.media.filter((ref) => !generated.has(ref));
}

/** 재측정은 기존 항목의 출처·판정·노트와 같은 쪽의 메모를 그대로 계승한다. */
export async function deckItem(root: string, ports: ReferenceMediaPorts, input: string | Deck) {
	const bytes = typeof input === 'string' ? await readPdf(input) : await storedPdf(root, ports, input);
	const previous = typeof input === 'string' ? undefined : input.detail;
	const pdf = await extractPdf(bytes);
	if (previous && previous.pages.length !== pdf.extraction.pages.length) {
		throw new Error('원본과 항목의 쪽 수가 달라 쪽 메모를 대응시킬 수 없습니다.');
	}
	const measured = await measurePdf(pdf);
	const media = await prepareMedia(root, ports, [
		{ name: 'original.pdf', bytes, type: 'application/pdf' },
		{ name: 'extraction.json', bytes: new TextEncoder().encode(JSON.stringify(pdf.extraction)), type: 'application/json' },
		...pdf.pngs.flatMap((image, i) => [
			{ name: `page-${i + 1}.png`, bytes: image, type: 'image/png' },
			{ name: `overlay-${i + 1}.png`, bytes: measured.overlays[i], type: 'image/png' }
		])
	]);
	const [original, extraction, ...pictures] = media.added;
	if (previous && original.ref !== previous.pdf) throw new Error('보관한 원본 PDF의 해시가 달라졌습니다.');
	const pages = pdf.extraction.pages.map(({ width, height, texts }, i) => {
		const old = previous?.pages[i];
		return {
			image: pictures[2 * i].ref, overlay: pictures[2 * i + 1].ref, width, height,
			text: texts.map(({ text }) => text).join(' '),
			...(old?.note === undefined ? {} : { note: old.note }),
			...measured.pages[i],
			...(old?.characters?.source === 'manual' && { characters: old.characters }),
			...(old?.imageArea?.source === 'manual' && { imageArea: old.imageArea })
		};
	});
	const base = typeof input === 'string' ? newFields('deck', basename(input), media) : {
		...input, media: [...new Set([...media.added.map(({ ref }) => ref), ...attachments(input)])]
	};
	return { media, item: {
		...base, kind: 'deck',
		detail: {
			...previous, pdf: original.ref, extraction: extraction.ref, pages,
			measurements: carryManual(previous?.measurements, measured.measurements)
		}
	} };
}
