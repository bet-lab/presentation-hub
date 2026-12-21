/** 한 장짜리 그림을 확인한다. 움직이거나 픽셀이 달라지는 그림은 원본으로 표시한다. */
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import sharp, { type Metadata } from 'sharp';
import { FORMAT_HEAD_BYTES, isAvifSequence } from './media-format.wire.ts';
import { MediaType } from './media-hash.values.ts';

// 브라우저는 PNG 의 색 정보를 반영한다. sharp 가 읽은 RGBA 가 같아도 다른 색으로 보일 수 있다.
const PNG_COLOR = new Set(['gAMA', 'cHRM', 'cICP', 'iCCP', 'mDCv', 'cLLi']);

/** sharp 가 내는 무손실 AVIF 의 색 정보만 인정한다. 일반 크기 상자 하나가 온전히 읽힐 때만 그 본문을 돌려준다 */
function onlyBox(bytes: Buffer, name: string): Buffer | null {
	let found: Buffer | null = null;
	for (let at = 0; at < bytes.length; ) {
		if (at + 8 > bytes.length) return null;
		const size = bytes.readUInt32BE(at);
		if (size < 8 || at + size > bytes.length) return null;
		if (bytes.toString('latin1', at + 4, at + 8) === name) {
			if (found !== null) return null;
			found = bytes.subarray(at + 8, at + size);
		}
		at += size;
	}
	return found;
}

/** ftyp 바로 뒤의 meta 안에 nclx(기본색 1, sRGB 전달 특성 13, 단위 행렬 0, 전체 범위)가 있어야 한다 */
function srgbAvif(head: Buffer): boolean {
	if (head.length < 16) return false;
	const at = head.readUInt32BE(0);
	if (at < 16 || at + 12 > head.length) return false;
	const meta = onlyBox(head.subarray(at, at + head.readUInt32BE(at)), 'meta');
	if (meta === null) return false;
	const properties = onlyBox(meta.subarray(4), 'iprp');
	const definitions = properties && onlyBox(properties, 'ipco');
	const color = definitions && onlyBox(definitions, 'colr');
	return color !== null && color.equals(Buffer.from('6e636c780001000d000080', 'hex'));
}

/** 한 장인지, 픽셀 비교로 표시 색을 확인해도 되는지 본다. sharp 가 첫 장만 읽기도 하는 APNG 와 AVIF 묶음은 제외한다 */
async function container(file: string, type: MediaType): Promise<{ comparable: boolean } | null> {
	if (type !== MediaType.PNG && type !== MediaType.AVIF) return { comparable: true };
	const handle = await open(file, 'r');
	try {
		if (type === MediaType.AVIF) {
			const buffer = Buffer.alloc(FORMAT_HEAD_BYTES);
			const { bytesRead } = await handle.read(buffer);
			const head = buffer.subarray(0, bytesRead);
			return isAvifSequence(head) ? null : { comparable: srgbAvif(head) };
		}
		let comparable = true;
		const chunk = Buffer.alloc(8);
		for (let at = 8; (await handle.read(chunk, 0, 8, at)).bytesRead === 8; at += chunk.readUInt32BE() + 12) {
			const name = chunk.toString('latin1', 4, 8);
			if (name === 'acTL') return null;
			if (name === 'IDAT') return { comparable };
			if (PNG_COLOR.has(name)) comparable = false;
		}
		return null;
	} finally {
		await handle.close();
	}
}

/** 머리로 형식만 읽히고 그림 정보가 없으면 기존 들이기처럼 원본만 둔다. SVG 는 벡터 그대로 쓴다 */
export async function singleImage(file: string, type: MediaType, bytes?: Buffer): Promise<{ info: Metadata; comparable: boolean } | null> {
	if (type === MediaType.SVG || !type.text.startsWith('image/')) return null;
	const info = await sharp(bytes ?? file).metadata().catch(() => null);
	if (info === null || (info.pages ?? 1) !== 1) return null;
	const traits = await container(file, type);
	return traits === null ? null : { info, comparable: traits.comparable };
}

/**
 * 파생본이 같은 화면을 내는지 견줄 값. 방향을 적용한 해상도와 sRGB 의 RGBA 전체를 견준다.
 * 색상 프로필이 없는 8비트 sRGB·회색조만 견준다. CMYK 등은 브라우저와 sharp 의 색 변환이 다를 수 있다.
 */
export async function displayPixels(file: string, type: MediaType, bytes: Buffer): Promise<string | null> {
	const image = await singleImage(file, type, bytes);
	if (image === null || !image.comparable) return null;
	const { info } = image;
	if (info.space !== 'srgb' && info.space !== 'b-w') return null;
	if (info.hasProfile || info.depth !== 'uchar' || (info.bitsPerSample ?? 8) > 8) return null;
	try {
		const pixels = await sharp(bytes).autoOrient().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
		const digest = createHash('sha256').update(pixels.data).digest('hex');
		return `${pixels.info.width}x${pixels.info.height}:${digest}`;
	} catch {
		return null;
	}
}
