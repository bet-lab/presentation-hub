// 이어 가기의 짝(설계 6.4절). 원본은 덱 차례에서 이 구간 앞에 있는 같은 part 의 구간 가운데 가장 가까운 것이다.
// 원본과 장면 id 가 같고, 원본의 마지막 정지 자리 진행도가 이 구간의 range[0] 과 같아야 짝이 맞는다.
// 가장 가까운 원본이 맞지 않으면 더 앞의 구간으로 넘어가지 않는다.
// 그보다 먼저, 장면 메타가 이어 가기를 받지 않는다고 적은 장면(continuable: false, 설계 6.3절)은 원본을 찾지 않고 짝이 맞지 않는다.
// 장면이 메타 목록에 없으면 이 검사는 하지 않고 위의 조건으로만 본다.
import {
	ContinueEnter,
	CutEnter,
	EndDiffers,
	FoundScene,
	NoPart,
	NoSource,
	NotContinuable,
	NotContinuing,
	OtherEnter,
	Paired,
	PartSegment,
	SceneDiffers,
	SceneNotContinuable,
	StandaloneSegment,
	Unpaired,
	type Pairing,
	type SceneLookup,
	type Segment,
	type SegmentBody
} from './plan.model.ts';
import { Position, type Progress } from './progress.values.ts';
import type { PartName } from './segment.values.ts';

/** part 와 상관없이 구간이 갖는 것 */
export const bodyOf = (segment: Segment): SegmentBody => {
	if (segment instanceof StandaloneSegment || segment instanceof PartSegment) return segment.body;
	const unreachable: never = segment;
	return unreachable;
};

/** 구간의 마지막 정지 자리의 진행도. 멈춤점이 없으면 도착 화면(range[0])이다 */
const lastProgress = (body: SegmentBody): Progress => body.beats[body.beats.length - 1]?.at ?? body.range.start;

/** at 앞에서 가장 가까운 같은 part 의 구간과 그 자리 */
const nearestSource = (segments: readonly Segment[], at: Position, part: PartName): readonly [PartSegment, Position] | null => {
	const before = Position.each(segments).filter(([, position]) => position.index < at.index);
	for (const [candidate, position] of before.reverse()) {
		if (candidate instanceof PartSegment && candidate.part.equals(part)) return [candidate, position];
	}
	return null;
};

/** 덱의 at 자리 구간이 이어 가기이면 그 짝을 본다. scene 은 그 구간의 장면을 메타 목록에서 찾은 결과다 */
export function pairContinuation(segments: readonly Segment[], at: Position, scene: SceneLookup): Pairing {
	const segment = segments[at.index];
	if (segment === undefined) throw new RangeError(`구간 번호가 덱 밖이다: ${at.index}`);
	const body = bodyOf(segment);
	const enter = body.enter;
	if (enter instanceof CutEnter || enter instanceof OtherEnter) return new NotContinuing();
	if (!(enter instanceof ContinueEnter)) {
		const unreachable: never = enter;
		return unreachable;
	}
	if (scene instanceof FoundScene && scene.meta.continuation instanceof NotContinuable) {
		return new Unpaired(new SceneNotContinuable(body.scene));
	}
	if (segment instanceof StandaloneSegment) return new Unpaired(new NoPart());
	const found = nearestSource(segments, at, segment.part);
	if (found === null) return new Unpaired(new NoSource(segment.part));
	const [source, position] = found;
	if (!source.body.scene.equals(body.scene)) return new Unpaired(new SceneDiffers(source.body.id, source.body.scene, body.scene));
	const end = lastProgress(source.body);
	if (!end.equals(body.range.start)) return new Unpaired(new EndDiffers(source.body.id, end, body.range.start));
	return new Paired(position);
}
