/** 한 장짜리 그림을 확인한다. 움직이거나 픽셀이 달라지는 그림은 원본으로 표시한다. */
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import sharp, { type Metadata } from 'sharp';
import { FORMAT_HEAD_BYTES, isAvifSequence } from './media-format.wire.ts';
import { MediaType } from './media-hash.values.ts';

/** sharp 가 첫 장만 읽는 APNG(acTL 은 첫 IDAT 앞에 있다)와 AVIF 묶음을 걸러 낸다 */
async function isSequence(file: string, type: MediaType): Promise<boolean> {
	if (type !== MediaType.PNG && type !== MediaType.AVIF) return false;
	const handle = await open(file, 'r');
	try {
		if (type === MediaType.AVIF) {
			const head = Buffer.alloc(FORMAT_HEAD_BYTES);
			const { bytesRead } = await handle.read(head);
			return isAvifSequence(head.subarray(0, bytesRead));
		}
		const chunk = Buffer.alloc(8);
		for (let at = 8; (await handle.read(chunk, 0, 8, at)).bytesRead === 8; at += chunk.readUInt32BE() + 12) {
			const name = chunk.toString('ascii', 4, 8);
			if (name === 'acTL') return true;
			if (name === 'IDAT') return false;
		}
		return true;
	} finally {
		await handle.close();
	}
}

/** 머리로 형식만 읽히고 그림 정보가 없으면 기존 들이기처럼 원본만 둔다. SVG 는 벡터 그대로 쓴다 */
export async function singleImage(file: string, type: MediaType): Promise<Metadata | null> {
	if (type === MediaType.SVG || !type.text.startsWith('image/')) return null;
	const info = await sharp(file).metadata().catch(() => null);
	return info !== null && (info.pages ?? 1) === 1 && !(await isSequence(file, type)) ? info : null;
}

/**
 * 파생본이 같은 화면을 내는지 견줄 값. 방향을 적용한 해상도와 sRGB 의 RGBA 전체를 견준다.
 * 별도 ICC 색상 프로필이 있거나 8비트로 비교할 수 없는 그림은 색 손실을 막기 위해 원본을 쓴다.
 */
export async function displayPixels(file: string, type: MediaType): Promise<string | null> {
	const info = await singleImage(file, type);
	if (info === null || info.hasProfile || info.depth !== 'uchar' || (info.bitsPerSample ?? 8) > 8) return null;
	try {
		const pixels = await sharp(file).autoOrient().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
		const digest = createHash('sha256').update(pixels.data).digest('hex');
		return `${pixels.info.width}x${pixels.info.height}:${digest}`;
	} catch {
		return null;
	}
}
