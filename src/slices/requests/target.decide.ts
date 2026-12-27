/** 대상이 하나로 해석된 뒤 현재 판에서 유효한지 판정한다. */
import { ItemTarget, SetTarget, ThemeTarget, type ReferenceTarget } from './reference.values.ts';
import {
	MarkOutsideCanvas, MissingBeat, MissingItem, MissingPiece, MissingScene, MissingSegment, MissingSet, MissingTheme,
	OutsideCanvas, type DeckTargetError, type ReferenceTargetError
} from './target.model.ts';
import { SceneTarget, SegmentTarget, type DeckTargets, type ReferenceList } from './target.values.ts';

/** 항목이 없으면 그 안의 조각까지 오류로 세지 않는다. */
export function checkLibraryTarget(target: ReferenceTarget, list: ReferenceList): ReferenceTargetError | null {
	if (target instanceof ItemTarget) {
		const pieces = list.piecesOf(target);
		if (!pieces) return new MissingItem(target);
		return target.piece && !pieces.includes(target.piece) ? new MissingPiece(target) : null;
	}
	if (target instanceof SetTarget) return list.hasSet(target) ? null : new MissingSet(target);
	if (target instanceof ThemeTarget) return list.hasTheme(target) ? null : new MissingTheme(target);
	const unreachable: never = target;
	return unreachable;
}

/** 구간의 도착은 허용하고, 명시한 진행도는 실제 멈춤점과 정확히 일치해야 한다. */
export function checkDeckTarget(target: SegmentTarget | SceneTarget, deck: DeckTargets): DeckTargetError | null {
	if (target instanceof SceneTarget) return deck.hasScene(target) ? null : new MissingScene();
	if (target instanceof SegmentTarget) {
		const beats = deck.beatsOf(target);
		if (!beats) return new MissingSegment();
		const { beat, region, marks } = target;
		if (beat && !beats.some(({ at }) => at === beat.value)) return new MissingBeat();
		if (region && !deck.contains(region)) return new OutsideCanvas();
		const outside = marks?.rows.find((mark) => !deck.contains(mark.region));
		return outside ? new MarkOutsideCanvas(outside) : null;
	}
	const unreachable: never = target;
	return unreachable;
}
