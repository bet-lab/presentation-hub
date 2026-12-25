// 비교 화면이 바뀐 값을 편집기와 같은 이름으로 적게 배선이 넘기는 함수. 비교 화면은 이 슬라이스를 import하지 않는다.
import { madeWith, ratioName } from './deck-ratio.client.ts';
import { settingName } from './deck-difference.wire.ts';
import { itemName, roleName, valueTexts } from './element-summary.client.ts';
import type { AdjustJson, DeckTypeJson, SegmentJson } from './format.wire.ts';
import { optionName } from './inspector.client.ts';
import type { SceneMetaJson } from './ports.ts';
import { segmentTitle } from './segment-title.wire.ts';
import { fontLabel, weightLabel } from './theme-fonts.client.ts';
import { entrances } from './timeline-controls.client.ts';

type Canvas = { w: number; h: number };

/** 「크기 110% · 제목 글꼴 Pretendard」. 적은 값이 없으면 빈 글이다 */
function letters({ scale, title, body }: DeckTypeJson = {}): string {
	const fonts = [['제목', title], ['본문', body]] as const;
	return [
		scale === undefined ? '' : `크기 ${Math.round(scale * 100)}%`,
		...fonts.flatMap(([name, choice]) => [
			choice?.font === undefined ? '' : `${name} 글꼴 ${roleName(choice.font) ?? fontLabel(choice.font)}`,
			choice?.weight === undefined ? '' : `${name} 굵기 ${weightLabel(choice.weight)}`
		])
	].filter(Boolean).join(' · ');
}

export const editorNames = {
	title: segmentTitle,
	element: (segment: SegmentJson, scenes: SceneMetaJson[], item: AdjustJson) => ({
		name: itemName({ segment, generation: { sceneMetas: { scenes } } }, item), values: valueTexts(item, fontLabel).join(' · ')
	}),
	option: optionName,
	entrance: (kind: string) => entrances.get(kind) ?? kind,
	setting: settingName,
	ratio: (canvas: Canvas): string => ratioName(canvas),
	madeWith: (canvas: Canvas) => madeWith(ratioName(canvas)),
	letters
};
