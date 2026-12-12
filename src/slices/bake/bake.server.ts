import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import {
	BuildFailed,
	LeftoverAsset,
	MediaHashMismatch,
	MediaMissing,
	MediaTypeInvalid,
	OutDirNotEmpty,
	RequestInvalid,
	SideFile,
	UnsafeStyle,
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
	type BakeRequestJson
} from './html.wire.ts';
import { cssForStyle, htmlDocument, jsForScript, jsonForScript } from './inline-code.server.ts';
import { placeMedia, planMedia } from './media-plan.decide.ts';
import type { BuildSingleFile, ReadMedia } from './ports.ts';

type ReadItem = { placed: PlacedMedia; mime: MediaType; bytes: Uint8Array };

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

/**
 * 진입점과 장면을 실행 코드를 모두 품은 HTML 로 굽는다. 요청, 출력 폴더, 매체를 먼저 보고 빌드한다.
 * 결과는 outDir 의 index.html 이고, folder 면 픽셀을 읽지 않는 매체가 media/<sha256>.<확장자> 로 옆에 놓인다.
 */
export async function bake(req: BakeRequestJson, ports: { build: BuildSingleFile; readMedia: ReadMedia }): Promise<BakeJson> {
	const order = readBakeRequest(req, { isAbsolute });
	if (order instanceof RequestInvalid) return rejectedJson([order]);
	const outDir = order.outDir.path;
	if (!(await isAbsentOrEmpty(outDir))) return rejectedJson([new OutDirNotEmpty()]);

	const { items: media, rejections } = await readPlanned(planMedia(order.uses, order.mode, order.video), ports.readMedia);
	if (rejections.length > 0) return rejectedJson(rejections);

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

	const sides = media.filter((item) => item.placed.placement instanceof SideFile);
	const table = bakedMediaJson(
		media.map(({ placed, mime, bytes }) => ({
			placed,
			mime,
			base64: placed.placement instanceof SideFile ? '' : base64Of(bytes)
		}))
	);
	const html = htmlDocument({ style, phData: jsonForScript(phDataJson(req.data, table)), script });
	const sideFiles = sides.map(({ placed, mime, bytes }) => ({ path: sideFilePath(placed.hash, mime), bytes }));
	await writeOut(outDir, html, sideFiles);
	return bakedJson([HTML_FILE, ...sideFiles.map((file) => file.path)]);
}
