// 서버 면. 세대의 장면을 실제 브라우저에 그려 보는 검사. 명령(pnpm check:scenes)과 내용 폴더의 검사(.hub/check)가 쓴다.
export type { ManifestJson, SceneCheckJson } from './check.wire.ts';
export type {
	CaptureDeckJson,
	CaptureDocument,
	CaptureScreens,
	ExpandDeck,
	FieldJson,
	JsonValue,
	ServeMedia,
	SceneMetaJson,
	SceneMetaListJson,
	SegmentPlanJson,
	StopJson,
	TimelineJson,
	TimelineRejectedJson
} from './ports.ts';
export { createPassRecord } from './passed.server.ts';
export { checkScenes, type ScenePorts } from './run.server.ts';
export { overflowsInPage } from './overflow.client.ts';
import { bodyInPage } from './body-balance.client.ts';
import { bodyGaps } from './body-balance.server.ts';
export const measureBody = { find: bodyInPage, measure: bodyGaps };
export { textSizes } from './text-sizes.server.ts';
