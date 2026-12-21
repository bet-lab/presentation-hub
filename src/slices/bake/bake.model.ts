import type { AssetName, BuildDetail, Detail, FieldName, MediaHash, OutDir } from './bake.values.ts';

// ---------- 굽는 법 ----------

/** 매체를 모두 HTML 안에 넣는다. 결과는 HTML 한 파일이다 */
export class InlineMode {
	declare private readonly nominal: void;
}

/** 픽셀을 읽는 매체만 HTML 안에 넣고, 나머지는 media/ 의 옆 파일로 둔다 */
export class FolderMode {
	declare private readonly nominal: void;
}

export type BakeMode = InlineMode | FolderMode;

// ---------- 매체 하나를 넣는 법 ----------

/** data URL 로 HTML 안에 넣는다 */
export class EmbedDataUrl {
	declare private readonly nominal: void;
}

/** 바이트와 형식을 HTML 안에 넣고, 창이 열릴 때 blob URL 로 만든다 */
export class EmbedBlobUrl {
	declare private readonly nominal: void;
}

/** media/<sha256>.<확장자> 옆 파일로 둔다 */
export class SideFile {
	declare private readonly nominal: void;
}

/** HTML 안에 넣는 법 */
export type EmbedForm = EmbedDataUrl | EmbedBlobUrl;
/** 형식을 읽고 정한 넣는 법 */
export type Placement = EmbedForm | SideFile;

/**
 * 형식을 읽기 전에 정한 HTML 안에 넣기. 영상이면 video(굽기 요청의 inlineVideo)로 넣고, 영상이 아니면 data URL 로 넣는다.
 * 영상인지는 매체를 읽어 형식을 안 뒤에 정한다.
 */
export class EmbedInHtml {
	declare private readonly nominal: void;
	constructor(readonly video: EmbedForm) {}
}

/** 형식을 읽기 전에 정한 넣는 법 */
export type PlannedPlacement = EmbedInHtml | SideFile;

// ---------- 매체를 쓰는 법 ----------

/** 픽셀을 읽는다(캔버스에 그려 읽는 등). file:// 에서는 옆 파일의 픽셀을 읽지 못하므로 HTML 안에 넣는다 */
export class ReadsPixels {
	declare private readonly nominal: void;
}

/** 주소로만 쓴다(img, video 의 src) */
export class UrlOnly {
	declare private readonly nominal: void;
}

export type MediaAccess = ReadsPixels | UrlOnly;

/** 굽는 장면들이 쓰는 매체 하나 */
export class MediaUse {
	declare private readonly nominal: void;
	constructor(
		readonly hash: MediaHash,
		readonly access: MediaAccess
	) {}
}

/** 형식을 읽기 전에 정한 매체 하나의 넣는 법 */
export class PlannedMedia {
	declare private readonly nominal: void;
	constructor(
		readonly hash: MediaHash,
		readonly placement: PlannedPlacement
	) {}
}

/** 형식을 읽고 정한 매체 하나의 넣는 법 */
export class PlacedMedia {
	declare private readonly nominal: void;
	constructor(
		readonly hash: MediaHash,
		readonly placement: Placement
	) {}
}

/** 매체마다 넣는 법. 해시마다 하나이고 처음 나온 차례다 */
export class MediaPlan {
	declare private readonly nominal: void;
	constructor(readonly items: readonly PlannedMedia[]) {}
}

/**
 * 꼴을 확인한 굽기 요청. 진입점, 장면 목록, data 는 JSON 그대로 빌드 포트와 ph-data 로 간다.
 * video 는 영상을 HTML 안에 넣는 법(inlineVideo)이다. 영상이 아닌 매체에는 쓰지 않는다.
 */
export class BakeOrder {
	declare private readonly nominal: void;
	constructor(
		readonly mode: BakeMode,
		readonly video: EmbedForm,
		readonly uses: readonly MediaUse[],
		readonly outDir: OutDir
	) {}
}

// ---------- 거절. 경우마다 클래스다 ----------

/** HTML 안에 넣지 못한 JS·CSS·워커 산출물이 있다 */
export class LeftoverAsset {
	declare private readonly nominal: void;
	constructor(readonly names: readonly AssetName[]) {}
}

/** ReadMedia 가 그 해시의 매체를 찾지 못했다 */
export class MediaMissing {
	declare private readonly nominal: void;
	constructor(readonly hash: MediaHash) {}
}

/** ReadMedia 가 준 바이트의 sha256 이 해시와 다르다 */
export class MediaHashMismatch {
	declare private readonly nominal: void;
	constructor(readonly hash: MediaHash) {}
}

/** ReadMedia 가 준 형식이 MIME 꼴(type/subtype)이 아니다 */
export class MediaTypeInvalid {
	declare private readonly nominal: void;
	constructor(readonly hash: MediaHash) {}
}

/** 내장할 매체와 HTML 을 한 문자열로 만들 수 없다. */
export class EmbeddedDataTooLarge {
	declare private readonly nominal: void;
	constructor(readonly mode: BakeMode) {}
}

/** 빌드 포트가 실패했다 */
export class BuildFailed {
	declare private readonly nominal: void;
	constructor(readonly detail: BuildDetail) {}
}

/** 가린 JS 에 요소를 닫는 글이나 날것 U+0000·짝 없는 서로게이트가 남았거나, JS 가 모듈로 파싱되지 않는다 */
export class UnsafeScript {
	declare private readonly nominal: void;
	constructor(readonly detail: Detail) {}
}

/** 꼬리표 붙은 템플릿 안에 </script 나 <!-- 가 있다. 날것 값이 달라지므로 가리지 않는다 */
export class UnsafeTemplate {
	declare private readonly nominal: void;
}

/**
 * CSS 를 <style> 에 넣을 수 없다. </style 이 있거나(CSS 는 바꾸지 않는다), 날것 U+0000·짝 없는 서로게이트가 있다.
 * detail 이 그 까닭과 자리다
 */
export class UnsafeStyle {
	declare private readonly nominal: void;
	constructor(readonly detail: Detail) {}
}

/** 굽기 요청의 칸이 틀렸다 */
export class RequestInvalid {
	declare private readonly nominal: void;
	constructor(readonly fields: readonly FieldName[]) {}
}

/** 출력 폴더가 이미 있고 비어 있지 않다 */
export class OutDirNotEmpty {
	declare private readonly nominal: void;
}

export type Rejection =
	| LeftoverAsset
	| MediaMissing
	| MediaHashMismatch
	| MediaTypeInvalid
	| EmbeddedDataTooLarge
	| BuildFailed
	| UnsafeScript
	| UnsafeTemplate
	| UnsafeStyle
	| RequestInvalid
	| OutDirNotEmpty;
