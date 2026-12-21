/** 전송과 기기 검증에서 파일명과 메타가 온전해도 잘못된 문서를 저장하지 않는다. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { expect, it } from 'vitest';
import { openFolderMediaStore, verifyMedia } from '../../src/slices/media/index.server.ts';
import { tempDir } from '../helpers/build.ts';

/** 머리와 끝이 서로 다른 조각에 들어가도록 보낸다. */
async function* split(bytes: Uint8Array) {
	yield bytes.subarray(0, 1);
	yield bytes.subarray(1);
}

it('해시와 크기가 일치해도 PDF 표지뿐인 파일과 항목·임의 JSON은 전송 전후에 거절한다', async () => {
	const tmp = await tempDir('ph-ref-store-');
	try {
		const store = await openFolderMediaStore(tmp.dir);
		const pdf = await PDFDocument.create();
		pdf.addPage();
		const valid = await pdf.save();
		const tooMany = await PDFDocument.create();
		for (let i = 0; i < 257; i++) tooMany.addPage();
		const tooTall = await PDFDocument.create();
		tooTall.addPage([1280, 4097]);
		for (const [type, bytes] of [
			['application/pdf', Buffer.from('%PDF-1.7\nstartxref\n0\n%%EOF')],
			['application/pdf', await tooMany.save()],
			['application/pdf', await tooTall.save()],
			['application/pdf', valid.subarray(0, valid.length - 6)],
			['application/pdf', Buffer.concat([valid, Buffer.from('trailing')])],
			['application/json', Buffer.from('{"v":1,"kind":"deck","notes":"private"}')],
			['application/json', Buffer.from('{"v":1,"pages":[')],
			['application/json', Buffer.from('{"v":1,"pages":[{}]}')],
			['application/json', valid]
		] as const) {
			const sha256 = createHash('sha256').update(bytes).digest('hex');
			const object = { type, sha256, size: bytes.length };
			await expect(store.put(object, split(bytes))).rejects.toThrow(sha256);
			expect(await store.has(sha256)).toBe(false);
			const file = join(tmp.dir, 'objects', sha256.slice(0, 2), sha256);
			await mkdir(dirname(file), { recursive: true });
			await writeFile(file, bytes);
			await expect(verifyMedia([object], store)).rejects.toThrow(sha256);
			expect(await readFile(file)).toEqual(Buffer.from(bytes));
		}
	} finally {
		await tmp.cleanup();
	}
});
