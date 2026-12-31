// 브라우저에 실릴 수 있는 면. 지금 판의 덱 JSON 과 장면 메타 목록을 정지 자리와 기준 시각으로 편다.
// 재생과 무대는 이 면의 JSON 과 원시값만 받는다.
import { readDeck, type TimelineRejectedJson } from './deck.wire.ts';
import { expandDeck as expand } from './expand.decide.ts';
import { Deck } from './plan.model.ts';
import { timelineJson, type TimelineJson } from './plan.wire.ts';
import { readSceneMetas, type SceneMetaListJson } from './scene-meta.wire.ts';
import type { JsonValue } from './segment.values.ts';

export { drawnScene, type DrawnFromJson, type LookSceneJson } from './drawn-scene.wire.ts';
export { EASE_NAMES } from './ease.decide.ts';
export type { ReadDeckJson, TimelineRejectedJson } from './deck.wire.ts';
export { ease, moveProgress, type PageFrameJson, type SegmentPlanJson, type StopJson, type TimelineJson } from './plan.wire.ts';
export type { FieldJson, SceneMetaJson, SceneMetaListJson } from './scene-meta.wire.ts';
export type { JsonValue } from './segment.values.ts';

/**
 * 덱을 편다. 펴지 못하는 덱은 규칙 이름과 자리로 거절한다. 장면 메타 목록의 꼴이 맞지 않으면 배선의 결함이라 던진다.
 * 받은 덱의 값은 바꾸지 않는다.
 */
export function expandDeck(deck: JsonValue, scenes: SceneMetaListJson): TimelineJson | TimelineRejectedJson {
	const read = readDeck(deck);
	return read instanceof Deck ? timelineJson(expand(read, readSceneMetas(scenes))) : read;
}
