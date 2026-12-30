import {
	BakeOrder,
	BuildFailed,
	EmbedBlobUrl,
	EmbedDataUrl,
	EmbeddedDataTooLarge,
	FolderMode,
	InlineMode,
	LeftoverAsset,
	MediaHashMismatch,
	MediaMissing,
	MediaTypeInvalid,
	MediaUse,
	OutDirNotEmpty,
	ReadsPixels,
	RequestInvalid,
	SideFile,
	UnsafeScript,
	UnsafeStyle,
	UnsafeTemplate,
	UrlOnly,
	type PlacedMedia,
	type Rejection
} from './bake.model.ts';
import { FieldName, InvalidValue, MediaHash, OutDir, type MediaType } from './bake.values.ts';

// 굽기의 JSON 꼴. 요청을 읽고, 구운 HTML 의 ph-data 와 답을 만든다.

export type BakeRequestJson = {
	/** boot(scenes) 를 내보내는 모듈의 절대 경로 */
	entry: string;
	sceneIds: string[];
	mode: 'inline' | 'folder';
	/** inline 에서 영상을 HTML 안에 넣는 꼴. 없으면 DEFAULT_INLINE_VIDEO 다 */
	inlineVideo?: 'data' | 'blob';
	/** 굽는 장면들이 쓰는 매체. pixels 는 그 매체의 픽셀을 읽는지다 */
	media: { ref: string; pixels: boolean }[];
	/** ph-data 의 data 에 그대로 싣는 JSON 값 */
	data: unknown;
	/** 구운 파일을 둘 폴더의 절대 경로. 없거나 비어 있어야 한다 */
	outDir: string;
};
export type BakeErrorJson = { rule: string; message: string };
/** html 과 files 는 outDir 기준의 상대 경로다 */
export type BakeJson = { ok: true; html: string; files: string[] } | { ok: false; errors: BakeErrorJson[] };
/** 자동 굽기의 두 출력 폴더는 같은 작업 안에서만 쓰는 임시 폴더다. 파일 이름은 각각의 폴더 기준이다. */
export type BakePairRequestJson = Omit<BakeRequestJson, 'mode' | 'outDir'> & { inlineDir: string; folderDir: string };
export type BakePairJson = { ok: true; inline: string[] | 'too-large'; folder: string[] } | Extract<BakeJson, { ok: false }>;
/** 구운 HTML 의 ph-data.media. 열쇠는 매체의 sha256 이다. stage 의 같은 이름 타입과 꼴이 같다 */
export type BakedMediaJson = Record<string, { url: string } | { type: string; base64: string }>;
export type PhDataJson = { data: unknown; media: BakedMediaJson };

export const HTML_FILE = 'index.html';

/**
 * 영상을 HTML 안에 넣는 기본 꼴. 형식과 바이트(base64)를 담고, 창이 열릴 때마다 그 창이 blob URL 을 만든다.
 * data URL 과 blob URL 이 Chrome, WebKit, 실제 Safari(safaridriver) 셋 모두에서 통과해, 계획의 규칙대로 blob URL 이다
 * (docs/checks/inline-video.md).
 */
export const DEFAULT_INLINE_VIDEO = 'blob';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/**
 * JSON 으로 쓰고 다시 읽었을 때 같은 값이다. 함수, undefined, NaN, -0(0 이 된다), 빈 칸이 있는 배열(null 이 된다),
 * Date 같은 객체, 순환은 받지 않는다
 */
function isJsonValue(value: unknown, path: readonly unknown[] = []): boolean {
	if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
	if (typeof value === 'number') return Number.isFinite(value) && !Object.is(value, -0);
	if (!isRecord(value) || path.includes(value)) return false;
	const inside = [...path, value];
	if (Array.isArray(value)) {
		// every 는 빈 칸을 건너뛰므로 자리마다 본다
		for (let i = 0; i < value.length; i += 1) if (!(i in value) || !isJsonValue(value[i], inside)) return false;
		return true;
	}
	const proto = Object.getPrototypeOf(value);
	if (proto !== Object.prototype && proto !== null) return false;
	return Object.values(value).every((item) => isJsonValue(item, inside));
}

/** 굽기 요청을 읽는다. 틀린 칸을 모두 모아 거절한다. outDir 이 절대 경로인지는 굽는 기기의 규칙(host.isAbsolute)으로 본다 */
export function readBakeRequest(data: unknown, host: { isAbsolute(path: string): boolean }): BakeOrder | RequestInvalid {
	const bad: string[] = [];
	const req: Record<string, unknown> = isRecord(data) ? data : {};
	if (typeof req.entry !== 'string' || req.entry === '') bad.push('entry');
	const ids = req.sceneIds;
	if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => typeof id === 'string' && id !== '')) {
		bad.push('sceneIds');
	}
	const mode = req.mode === 'inline' ? new InlineMode() : req.mode === 'folder' ? new FolderMode() : null;
	if (mode === null) bad.push('mode');
	const inlineVideo = req.inlineVideo === undefined ? DEFAULT_INLINE_VIDEO : req.inlineVideo;
	const embed = inlineVideo === 'data' ? new EmbedDataUrl() : inlineVideo === 'blob' ? new EmbedBlobUrl() : null;
	if (embed === null) bad.push('inlineVideo');
	const uses: MediaUse[] = [];
	if (Array.isArray(req.media)) {
		req.media.forEach((item: unknown, n) => {
			const ref = isRecord(item) && typeof item.ref === 'string' ? MediaHash.parseRef(item.ref) : null;
			if (ref === null || ref instanceof InvalidValue) bad.push(`media[${n}].ref`);
			const pixels = isRecord(item) ? item.pixels : undefined;
			if (typeof pixels !== 'boolean') bad.push(`media[${n}].pixels`);
			if (ref instanceof MediaHash && typeof pixels === 'boolean') {
				uses.push(new MediaUse(ref, pixels ? new ReadsPixels() : new UrlOnly()));
			}
		});
	} else bad.push('media');
	if (!('data' in req) || !isJsonValue(req.data)) bad.push('data');
	const outDir = typeof req.outDir === 'string' ? OutDir.parse(req.outDir, (path) => host.isAbsolute(path)) : null;
	if (outDir === null || outDir instanceof InvalidValue) bad.push('outDir');
	if (bad.length > 0 || mode === null || embed === null || !(outDir instanceof OutDir)) {
		return new RequestInvalid(bad.map((name) => FieldName.of(name)));
	}
	return new BakeOrder(mode, embed, uses, outDir);
}

/** folder 로 구운 옆 파일의 경로(outDir 기준) */
export const sideFilePath = (hash: MediaHash, mime: MediaType): string => `media/${hash.hex}.${mime.extension}`;

/** 매체 표의 칸 하나 */
function mediaEntry(placed: PlacedMedia, mime: MediaType, base64: string): BakedMediaJson[string] {
	const { placement } = placed;
	if (placement instanceof EmbedBlobUrl) return { type: mime.mime, base64 };
	if (placement instanceof EmbedDataUrl) return { url: `data:${mime.mime};base64,${base64}` };
	if (placement instanceof SideFile) return { url: sideFilePath(placed.hash, mime) };
	const never: never = placement;
	return never;
}

/**
 * ph-data 의 매체 표. data URL 과 옆 파일은 주소로, blob 은 형식과 바이트로 든다.
 * blob URL 은 HTML 에 적지 않는다. 창이 열릴 때 바이트로 만들고 그 창이 닫히면 사라진다.
 * base64 는 HTML 안에 넣는 매체의 바이트다. 옆 파일이면 쓰지 않는다.
 */
export function bakedMediaJson(
	items: readonly { placed: PlacedMedia; mime: MediaType; base64: string }[]
): BakedMediaJson {
	const table: BakedMediaJson = {};
	for (const { placed, mime, base64 } of items) table[placed.hash.hex] = mediaEntry(placed, mime, base64);
	return table;
}

export const phDataJson = (data: unknown, media: BakedMediaJson): PhDataJson => ({ data, media });

export const bakedJson = (files: readonly string[]): BakeJson => ({ ok: true, html: HTML_FILE, files: [...files] });

const ref = (hash: MediaHash): string => `media:${hash.hex}`;

function errorJson(rejection: Rejection): BakeErrorJson {
	if (rejection instanceof LeftoverAsset) {
		const names = rejection.names.map((n) => n.name).join(', ');
		return {
			rule: 'leftover-asset',
			message: `HTML 안에 넣지 못한 빌드 산출물이 있다(장면은 import.meta.url 과 워커를 쓰지 않는다): ${names}`
		};
	}
	if (rejection instanceof MediaMissing) {
		return { rule: 'media-missing', message: `매체를 찾지 못했다: ${ref(rejection.hash)}` };
	}
	if (rejection instanceof MediaHashMismatch) {
		return { rule: 'media-hash-mismatch', message: `매체 바이트의 sha256 이 참조와 다르다: ${ref(rejection.hash)}` };
	}
	if (rejection instanceof MediaTypeInvalid) {
		return { rule: 'media-type-invalid', message: `매체 형식이 type/subtype 꼴이 아니다: ${ref(rejection.hash)}` };
	}
	if (rejection instanceof EmbeddedDataTooLarge) {
		const hint = rejection.mode instanceof InlineMode ? '--mode folder 로 바꾸거나 매체의 크기를 줄인다.' : '픽셀을 읽는 매체의 크기를 줄인다.';
		return { rule: 'embedded-data-too-large', message: `내장할 매체가 HTML 문자열 크기 한도를 넘는다. ${hint}` };
	}
	if (rejection instanceof BuildFailed) return { rule: rejection.detail.rule, message: rejection.detail.message };
	if (rejection instanceof UnsafeScript) {
		return { rule: 'unsafe-script', message: `가린 JS 를 HTML 에 넣을 수 없다: ${rejection.detail.text}` };
	}
	if (rejection instanceof UnsafeTemplate) {
		return {
			rule: 'unsafe-template',
			message: '꼬리표 붙은 템플릿 안에 </script 나 <!-- 가 있다. 날것 값이 달라지므로 가리지 않는다'
		};
	}
	if (rejection instanceof UnsafeStyle) {
		return { rule: 'unsafe-style', message: `CSS 를 <style> 에 넣을 수 없다: ${rejection.detail.text}` };
	}
	if (rejection instanceof RequestInvalid) {
		return { rule: 'request-invalid', message: `굽기 요청의 칸이 틀렸다: ${rejection.fields.map((f) => f.name).join(', ')}` };
	}
	if (rejection instanceof OutDirNotEmpty) {
		return { rule: 'out-dir-not-empty', message: '출력 폴더가 비어 있지 않다. 없는 폴더나 빈 폴더를 준다' };
	}
	const never: never = rejection;
	return never;
}

export const rejectedJson = (rejections: readonly Rejection[]): Extract<BakeJson, { ok: false }> => ({
	ok: false,
	errors: rejections.map(errorJson)
});
