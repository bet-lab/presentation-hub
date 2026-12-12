import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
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
	type PlannedMedia,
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
import { planMedia } from './media-plan.decide.ts';
import type { BuildSingleFile, ReadMedia } from './ports.ts';

type ReadItem = { planned: PlannedMedia; mime: MediaType; bytes: Uint8Array };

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

/** 계획한 매체를 모두 읽고 견준다. 틀린 것을 모두 모아 거절한다 */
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
		const sameBytes = createHash('sha256').update(found.bytes).digest('hex') === hash.hex;
		if (!sameBytes) rejections.push(new MediaHashMismatch(hash));
		const mime = MediaType.parse(found.type);
		if (mime instanceof InvalidValue) rejections.push(new MediaTypeInvalid(hash));
		else if (sameBytes) items.push({ planned, mime, bytes: found.bytes });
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
	const order = readBakeRequest(req);
	if (order instanceof RequestInvalid) return rejectedJson([order]);
	const outDir = order.outDir.path;
	if (!(await isAbsentOrEmpty(outDir))) return rejectedJson([new OutDirNotEmpty()]);

	const { items: media, rejections } = await readPlanned(planMedia(order.uses, order.mode, order.embed), ports.readMedia);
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

	const sides = media.filter((item) => item.planned.placement instanceof SideFile);
	const table = bakedMediaJson(
		media.map(({ planned, mime, bytes }) => ({
			planned,
			mime,
			base64: planned.placement instanceof SideFile ? '' : base64Of(bytes)
		}))
	);
	const html = htmlDocument({ style, phData: jsonForScript(phDataJson(req.data, table)), script });
	const sideFiles = sides.map(({ planned, mime, bytes }) => ({ path: sideFilePath(planned.hash, mime), bytes }));
	await writeOut(outDir, html, sideFiles);
	return bakedJson([HTML_FILE, ...sideFiles.map((file) => file.path)]);
}
