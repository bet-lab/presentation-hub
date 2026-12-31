import { constants } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import {
	BuildFailed,
	EmbeddedDataTooLarge,
	InlineMode,
	LeftoverAsset,
	MediaHashMismatch,
	MediaMissing,
	MediaTypeInvalid,
	OutDirNotEmpty,
	RequestInvalid,
	SideFile,
	UnsafeStyle,
	type BakeOrder,
	type MediaPlan,
	type PlacedMedia,
	type Rejection
} from './bake.model.ts';
import { AssetName, BuildDetail, InvalidValue, MediaType } from './bake.values.ts';
import {
	bakedJson,
	bakedMediaJson,
	HTML_FILE,
	phDataJson,
	readBakeRequest,
	rejectedJson,
	sideFilePath,
	type BakeJson,
	type BakePairJson,
	type BakePairRequestJson,
	type BakeRequestJson
} from './html.wire.ts';
import { cssForStyle, htmlDocument, jsForScript, jsonForScript } from './inline-code.server.ts';
import { placeMedia, planMedia } from './media-plan.decide.ts';
import type { BuildSingleFile, ReadMedia } from './ports.ts';

type ReadItem = { placed: PlacedMedia; mime: MediaType; bytes: Uint8Array };
type Ports = { build: BuildSingleFile; readMedia: ReadMedia; warn?: (text: string) => void };
type Prepared = {
	ok: true;
	order: BakeOrder;
	media: ReadItem[];
	data: unknown;
	style: string;
	script: string;
	theme?: { tokens: Record<string, string>; fontNotices: string[] };
};

const errorCode = (error: unknown): unknown =>
	typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;

/** 출력 폴더가 없거나 빈 폴더다 */
async function isAbsentOrEmpty(dir: string): Promise<boolean> {
	try {
		return (await readdir(dir)).length === 0;
	} catch (error) {
		if (errorCode(error) === 'ENOENT') return true;
		if (errorCode(error) === 'ENOTDIR') return false;
		throw error;
	}
}

/**
 * 계획한 매체를 모두 읽고 견준 뒤, 읽은 형식으로 넣는 꼴을 정한다. 틀린 것을 모두 모아 거절한다.
 * ReadMedia 가 준 바이트는 받은 즉시 복사하고 복사본만 해시하고 들고 있는다. 읽는 쪽이 버퍼를 돌려 써도 앞의 매체가 바뀌지 않는다.
 */
async function readPlanned(
	plan: MediaPlan,
	readMedia: ReadMedia
): Promise<{ items: ReadItem[]; rejections: Rejection[] }> {
	const items: ReadItem[] = [];
	const rejections: Rejection[] = [];
	for (const planned of plan.items) {
		const { hash } = planned;
		const found = await readMedia(hash.hex);
		if (found === null) {
			rejections.push(new MediaMissing(hash));
			continue;
		}
		// Buffer 의 slice 는 복사하지 않고 같은 메모리를 가리키므로 새 Uint8Array 로 복사한다
		const bytes = new Uint8Array(found.bytes);
		const sameBytes = createHash('sha256').update(bytes).digest('hex') === hash.hex;
		if (!sameBytes) rejections.push(new MediaHashMismatch(hash));
		const mime = MediaType.parse(found.type);
		if (mime instanceof InvalidValue) rejections.push(new MediaTypeInvalid(hash));
		else if (sameBytes) items.push({ placed: placeMedia(planned, mime.family), mime, bytes });
	}
	return { items, rejections };
}

const base64Of = (bytes: Uint8Array): string => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');

/**
 * 같은 부모 폴더의 임시 폴더에 모두 쓴 뒤 출력 폴더 이름으로 옮긴다. 실패하면 출력 폴더에는 아무것도 생기지 않는다.
 * 비어 있는 출력 폴더는 옮기기 직전에 지운다.
 */
async function writeOut(outDir: string, html: string, sideFiles: readonly { path: string; bytes: Uint8Array }[]): Promise<void> {
	const parent = dirname(outDir);
	await mkdir(parent, { recursive: true });
	const temp = join(parent, `.ph-bake-${randomUUID()}`);
	await mkdir(temp);
	try {
		await writeFile(join(temp, HTML_FILE), html, { flag: 'wx' });
		for (const file of sideFiles) {
			await mkdir(dirname(join(temp, file.path)), { recursive: true });
			await writeFile(join(temp, file.path), file.bytes, { flag: 'wx' });
		}
		await rmdir(outDir).catch((error: unknown) => {
			if (errorCode(error) !== 'ENOENT') throw error;
		});
		await rename(temp, outDir);
	} finally {
		await rm(temp, { recursive: true, force: true });
	}
}

/** 요청, 출력 폴더, 매체를 먼저 보고 한 번만 빌드한다. 두 형식을 구울 때는 모든 바이트를 넣는 inline 을 먼저 본다. */
async function prepare(req: BakeRequestJson, ports: Ports, outputs: 'single' | 'pair' = 'single'): Promise<Prepared | Extract<BakeJson, { ok: false }>> {
	const order = readBakeRequest(req, { isAbsolute });
	if (order instanceof RequestInvalid) return rejectedJson([order]);
	const outDir = order.outDir.path;
	if (!(await isAbsentOrEmpty(outDir))) return rejectedJson([new OutDirNotEmpty()]);

	const { items: media, rejections } = await readPlanned(planMedia(order.uses, order.mode, order.video), ports.readMedia);
	if (rejections.length > 0) return rejectedJson(rejections);

	// media 는 같은 해시를 한 번만 읽어 무결성을 확인한 바이트다. base64 로 바꾸기 전에 잰다.
	if (order.mode instanceof InlineMode) {
		const warning = sizeWarning(media.map(({ bytes }) => bytes.byteLength));
		if (warning !== null) ports.warn?.(warning);
	}
	// 자동 굽기는 공통 빌드가 성공한 뒤 각 형식의 실제 내장량으로 따로 판정한다.
	if (outputs === 'single' && exceedsStringLimit(embeddedSizes(media), 0)) return rejectedJson([new EmbeddedDataTooLarge(order.mode)]);

	const built = await ports.build({ entry: req.entry, sceneIds: [...req.sceneIds] });
	if (!built.ok) {
		return rejectedJson(built.errors.map((e) => new BuildFailed(BuildDetail.of(e.rule, e.scene, e.message))));
	}
	if (built.leftovers.length > 0) return rejectedJson([new LeftoverAsset(built.leftovers.map((name) => AssetName.of(name)))]);

	const style = cssForStyle(built.css);
	const script = jsForScript(built.js);
	if (style instanceof UnsafeStyle || typeof script !== 'string') {
		const unsafe: Rejection[] = [];
		if (style instanceof UnsafeStyle) unsafe.push(style);
		if (typeof script !== 'string') unsafe.push(script);
		return rejectedJson(unsafe);
	}
	return { ok: true, order, media, data: req.data, style, script, theme: built.theme };
}

const embeddedSizes = (media: ReadItem[]) =>
	media.filter((item) => !(item.placed.placement instanceof SideFile)).map(({ bytes }) => bytes.byteLength);

/** 문서의 lang. 언어를 정하지 않았거나 두 언어를 섞어 쓰는 덱은 ko 다. 발표 문서와 같다 */
function contentLanguage(data: unknown): 'ko' | 'en' {
	const deck = typeof data === 'object' && data !== null && 'deck' in data ? data.deck : null;
	return typeof deck === 'object' && deck !== null && 'language' in deck && deck.language === 'en' ? 'en' : 'ko';
}

/** HTML 문자열을 쓰는 동안만 잡아 둔다. 다음 형식에는 코드와 검증된 원시 바이트만 넘긴다. */
async function writeBaked({ order, media, data, style, script, theme }: Prepared, limit = constants.MAX_STRING_LENGTH): Promise<BakeJson> {
	const embedded = embeddedSizes(media);
	const sides = media.filter((item) => item.placed.placement instanceof SideFile);
	const render = (includeBytes: boolean) => {
		const table = bakedMediaJson(
			media.map(({ placed, mime, bytes }) => ({
				placed,
				mime,
				base64: !includeBytes || placed.placement instanceof SideFile ? '' : base64Of(bytes)
			}))
		);
		return htmlDocument({ lang: contentLanguage(data), style, phData: jsonForScript(phDataJson(data, table)), script, theme });
	};
	// 먼저 매체 칸의 내용만 비운 HTML 로 길이를 잰다. base64 의 글자에는 JSON·script 이스케이프가 붙지 않는다.
	if (embedded.length && (exceedsStringLimit(embedded, 0, limit) || exceedsStringLimit(embedded, render(false).length, limit))) {
		return rejectedJson([new EmbeddedDataTooLarge(order.mode)]);
	}
	const html = render(true);
	const sideFiles = sides.map(({ placed, mime, bytes }) => ({ path: sideFilePath(placed.hash, mime), bytes }));
	await writeOut(order.outDir.path, html, sideFiles);
	return bakedJson([HTML_FILE, ...sideFiles.map((file) => file.path)]);
}

/** outDir 의 index.html 과, folder 면 픽셀을 읽지 않는 매체를 옆 파일로 쓴다. */
export async function bake(req: BakeRequestJson, ports: Ports): Promise<BakeJson> {
	const prepared = await prepare(req, ports);
	return prepared.ok ? writeBaked(prepared) : prepared;
}

/** 한 사본으로 두 형식을 쓴다. 폴더 형식에서는 매체를 놓는 자리만 다시 정한다. */
export async function bakePair(req: BakePairRequestJson, ports: Ports): Promise<BakePairJson> {
	const folder = readBakeRequest({ ...req, mode: 'folder', outDir: req.folderDir }, { isAbsolute });
	if (folder instanceof RequestInvalid) return rejectedJson([folder]);
	if (req.inlineDir === req.folderDir || !(await isAbsentOrEmpty(folder.outDir.path))) return rejectedJson([new OutDirNotEmpty()]);
	const prepared = await prepare({ ...req, mode: 'inline', outDir: req.inlineDir }, ports, 'pair');
	if (!prepared.ok) return prepared;
	const { NODE_ENV, HUB_TEST_INLINE_LIMIT } = process.env;
	const limit = NODE_ENV === 'test' ? Number(HUB_TEST_INLINE_LIMIT) : NaN;
	const first = await writeBaked(prepared, limit > 0 ? Math.min(limit, constants.MAX_STRING_LENGTH) : undefined);
	if (!first.ok && (first.errors.length !== 1 || first.errors[0].rule !== 'embedded-data-too-large')) return first;
	const verified = new Map(prepared.media.map((item) => [item.placed.hash.hex, item]));
	const media = planMedia(folder.uses, folder.mode, folder.video).items.map((planned) => {
		const item = verified.get(planned.hash.hex);
		if (!item) throw new Error('두 형식이 같은 매체를 쓰지 않는다');
		return { ...item, placed: placeMedia(planned, item.mime.family) };
	});
	const second = await writeBaked({ ...prepared, order: folder, media });
	return second.ok ? { ok: true, inline: first.ok ? first.files : 'too-large', folder: second.files } : second;
}

export function sizeWarning(byteLengths: readonly number[]): string | null {
	const total = byteLengths.reduce((sum, length) => sum + length, 0);
	return total > 50 * 1024 * 1024 ? `매체가 총 ${total}바이트로 50 MiB를 넘는다. --mode folder 를 권한다.` : null;
}

/** 매체마다 따로 base64 를 만들므로 3바이트로 나눈 나머지는 각각 올린다. */
export function exceedsStringLimit(byteLengths: readonly number[], overhead: number, limit = constants.MAX_STRING_LENGTH): boolean {
	return byteLengths.reduce((length, bytes) => length + 4 * Math.ceil(bytes / 3), overhead) > limit;
}
