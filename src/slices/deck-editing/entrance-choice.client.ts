/** 고른 구간 여럿의 전환을 한 번에 바꾸는 규칙. 구간 메뉴가 쓴다. */
import type { EditorActions, EditorView } from './editor.client.ts';
import type { SegmentJson } from './format.wire.ts';
import { entrances, switchEntrance, timingWritable } from './timeline-controls.client.ts';

/** 덱의 차례대로 고른 구간. 첫 구간에는 들어오는 전환이 없다 */
const entering = ({ deck, chosen }: EditorView): SegmentJson[] =>
	deck.segments.slice(1).filter(({ id }) => chosen.includes(id));

/** 앞에 있는 가장 가까운 같은 묶음의 구간이 같은 장면이고, 그 구간이 멈춘 자리에서 이 구간이 시작한다. 아니면 이어 가기가 교차로 그려진다. */
function continues({ deck: { segments }, generation }: EditorView, segment: SegmentJson): boolean {
	const source = segment.part && segments.slice(0, segments.indexOf(segment)).findLast(({ part }) => part === segment.part);
	return !!source && source.scene === segment.scene && (source.beats.at(-1)?.at ?? source.range?.[0] ?? 0) === (segment.range?.[0] ?? 0) &&
		!!generation.sceneMetas.scenes.find(({ id }) => id === segment.scene)?.continuable;
}

/** 이 종류를 줄 수 있는 고른 구간 */
export function receivers(view: EditorView, kind: string): SegmentJson[] {
	return entering(view).filter((segment) => timingWritable({ ...view, segment }) && (kind !== 'continue' || continues(view, segment)));
}

/** 고른 구간이 모두 같은 종류로 들어오면 그 종류, 섞였으면 빈 글 */
export function chosenKind(view: EditorView): string {
	const kinds = new Set(entering(view).map(({ enter }) => enter?.kind ?? 'cut'));
	return kinds.size === 1 ? [...kinds][0] ?? '' : '';
}

/** 시간과 이징은 구간마다 지키고 종류만 바꾼다. 화면에 보이지 않는 구간까지 바뀌었으면 알릴 글을 준다. */
export function enterChosen({ view, actions }: { view: EditorView; actions: Pick<EditorActions, 'commit'> }, kind: string): string | null {
	const able = receivers(view, kind);
	const items = able.flatMap(({ id, enter }) => (enter?.kind ?? 'cut') === kind ? [] : [{ id, enter: switchEntrance(enter, kind, []) }]);
	if (!view.writable || !items.length || !actions.commit({ kind: 'setEnters', items }) || view.chosen.length < 2) return null;
	const rest = view.chosen.length - able.length;
	return `슬라이드 ${items.length}장을 「${entrances.get(kind) ?? kind}」 전환으로 바꿨습니다.` + (rest ? ` 이 전환을 쓸 수 없는 ${rest}장은 그대로입니다.` : '');
}
