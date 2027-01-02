// scene-kit 의 Svelte 없는 면(`@presentation-hub/scene-kit/core`). 허브의 엔진과 배선이 이 면을 import한다.
// 이 파일에서 닿는 어떤 파일도 svelte 를 import하지 않는다(아키텍처 규칙 engine-no-svelte 가 본다).
// 장면은 전체 면(`@presentation-hub/scene-kit`)을 쓴다. 전체 면은 이 면 전부에 Svelte 어댑터를 더한 것이다.
export type { Canvas, SceneInput, SceneAnchor, SceneObject, ObjectAt, MountedScene, Mount } from './contract.ts';
export type { SceneDef } from './define.ts';
export { defineScene } from './define.ts';
export type {
	Field,
	Fields,
	BeatField,
	VariantField,
	PropsOf,
	TextField,
	MediaField,
	NumberField,
	BooleanField,
	ColorField,
	SelectField,
	ListField,
	AnyListField
} from './fields.ts';
export { text, media, number, boolean, color, select, list, variant, beat } from './fields.ts';
export type { MediaResolver } from './media.ts';
export { configureMedia, mediaUrl } from './media.ts';
export { followClip, type Clip } from './clip.ts';
export { mediaReady } from './media-ready.ts';
export { nextFrame } from './frame.ts';
export type { EaseName } from './easing.ts';
export { EASE_NAMES, ease } from './easing.ts';
export { seededRandom } from './random.ts';
export { THEME_CONTRACT, THEME_CONTRACT_DEFAULTS, THEME_COLOR_NAMES, THEME_FONT_FAMILY_NAMES } from './theme-contract.ts';
export type { ObjectLabel } from './draw-object.ts';
export { drawObject } from './draw-object.ts';
export { centeredBody } from './centered-body.ts';
export type { PictureCrop } from './crop.ts';
export { pictureBorder, pictureFold, pictureSized, pictureView } from './crop.ts';
export type { FieldJson, SceneMetaJson } from './meta.ts';
export { sceneMeta } from './meta.ts';

/** 허브가 그리는 두 캔버스(논리 픽셀). 16:9 와 16:10 이다. */
export const CANVASES = [
	{ width: 1280, height: 720 },
	{ width: 1280, height: 800 }
] as const;
