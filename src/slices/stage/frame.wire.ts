// 경계. 무대가 그리는 한 장면(포트의 FrameJson)과 진행도 포트(MoveProgress)가 돌려준 수를 값으로 읽는다.
// 이 파일은 ports.ts 를 import할 수 없으므로(.wire.ts 의 역할) 읽는 칸을 여기 다시 적는다. 이동 번호(move)는 그 프레임을 그리는 일이
// 따로 들고 있으므로 읽지 않는다.
import { Fraction, SegmentIndex, StopIndex } from './deck.values.ts';
import { InvalidValue, Progress, SceneTime } from './scene-input.values.ts';
import { Frame, NoTransition, Transition } from './segment.model.ts';

/** 프레임에서 읽는 칸. 꼴과 뜻은 ports.ts 의 FrameJson 이다 */
export type FrameFieldsJson = {
	readonly stop: number;
	readonly t: number;
	readonly time: number;
	readonly transition: { readonly from: number; readonly t: number } | null;
};

/** 프레임을 읽는다. 정지 자리·구간 번호, 0–1 의 몫, 0 이상의 시각이 아닌 칸이 있으면 InvalidValue 다 */
export function readFrame(json: FrameFieldsJson): Frame | InvalidValue {
	const stop = StopIndex.parse(json.stop);
	const t = Fraction.parse(json.t);
	const time = SceneTime.parse(json.time);
	if (stop instanceof InvalidValue || t instanceof InvalidValue || time instanceof InvalidValue) return new InvalidValue();
	if (json.transition === null) return new Frame(stop, t, time, new NoTransition());
	const from = SegmentIndex.parse(json.transition.from);
	const share = Fraction.parse(json.transition.t);
	if (from instanceof InvalidValue || share instanceof InvalidValue) return new InvalidValue();
	return new Frame(stop, t, time, new Transition(from, share));
}

/** 진행도 포트가 돌려준 수. 0–1 밖이면 InvalidValue 다(포트와 덱의 판이 어긋난 결함) */
export function readMoveProgress(raw: number): Progress | InvalidValue {
	return Progress.parse(raw);
}
