/** 확정된 편집기 값에서 시간축의 좌표와 다음 사용자 입력을 만든다. 덱 검사는 공통 편집 연산이 맡는다. */
import type { EditJson } from './edit.client.ts';
import type { EditorView } from './editor.client.ts';
import type { BeatJson, DeckJson, SegmentJson, TransitionJson } from './format.wire.ts';
import type { PreviewTargetJson } from './preview.client.ts';

/** 전환은 앞 구간이 있는 경우에만 들어오는 구간의 상대 시간으로 읽는다. */
export function timelinePosition(segment: SegmentJson, target: PreviewTargetJson) {
	if ('t' in target) return target.t;
	if ('progress' in target) return target.progress;
	return segment.beats[target.beat - 1]?.at ?? segment.range?.[0] ?? 0;
}

/** 장면을 바꾸며 뗀 값의 수. 이어진 구간에 함께 적은 값은 한 번만 센다 */
export function droppedValues(before: DeckJson, after: DeckJson): number {
	const adjusted = Math.max(0, ...before.segments.map(({ adjust }, index) => (adjust?.length ?? 0) - (after.segments[index]?.adjust?.length ?? 0)));
	// 링크는 내용이 이어지는 구간도 각자 적는다.
	return before.segments.reduce((count, { links }, index) => count + (links?.length ?? 0) - (after.segments[index]?.links?.length ?? 0), adjusted);
}

/** 같은 구간으로 돌아온 경우에도 그 사이 일어난 선택·세대·편집권 변경을 넘지 않는다. */
export function sameSelection(start: EditorView, current: EditorView) {
	return start.revision === current.revision && start.segment?.id === current.segment?.id &&
		start.generation.id === current.generation.id && start.writable === current.writable;
}

/** 임시 그림을 기다릴 때는 직전 문서가 사라졌다고 보지 않는다. 그림 순번은 훑을 때마다 달라진다. 비율이나 맞춤이 바뀌면 끌던 손은 놓는다. */
export function sameLayout(start: EditorView, current: EditorView) {
	const before = start.preview?.result;
	const after = current.preview?.result;
	return sameSelection(start, current) && start.deck.canvas.h === current.deck.canvas.h &&
		start.segment?.canvas?.fit === current.segment?.canvas?.fit &&
		(!before || !after || (before.document === after.document && before.layout.batch === after.layout.batch));
}

/** 장면이 없거나 더 새 판으로 작성된 구간은 명시적으로 장면을 교체하기 전까지 보존한다. */
export function timingWritable(view: EditorView) {
	const segment = view.segment;
	const scene = view.generation.sceneMetas.scenes.find(({ id }) => id === segment?.scene);
	return !!(view.writable && segment && scene && scene.version >= segment.sceneVersion);
}

/** 표시 반올림이 원본 진행도를 바꾸지 않게 한다. */
export const percent = (value: number) => String(Number((value * 100).toFixed(3))) + '%';

/** 십진 글자의 소수점만 옮긴다. 100을 곱하면 28.5가 28.499999999999996이 된다. */
function shifted(value: number, places: number) {
	const [digits, exponent = '0'] = String(value).split('e');
	return Number(digits + 'e' + String(Number(exponent) + places));
}

/** 진행도를 % 칸에 적을 수로 바꾼다. */
export const toPercent = (value: number) => shifted(value, 2);

/** 화면의 초와 덱의 밀리초 사이에서 소수점 아래의 값도 보존한다. */
export const seconds = (ms: number) => shifted(ms, -3);
export const milliseconds = (time: number) => shifted(time, 3);

/** % 칸 둘을 파일의 범위로 되돌린다. 손대지 않은 칸은 원래 값을 그대로 쓴다. */
export const rangeFrom = (percents: readonly [number, number], original: readonly [number, number]): [number, number] => {
	const at = (index: 0 | 1) => percents[index] === toPercent(original[index]) ? original[index] : shifted(percents[index], -2);
	return [at(0), at(1)];
};

/** 가장자리에서는 이름표만 안으로 옮긴다. 이름표와 초점선이 겹치면 다음 줄에 놓는다. */
export function beatRows(beats: BeatJson[], width: number, from: number, to: number) {
	const ends: number[] = [];
	const marks = beats.map(({ at }, index) => {
		const ratio = (at - from) / (to - from);
		const x = ratio * width;
		const inset = Math.min(18, width / 2);
		const center = Math.max(inset, Math.min(width - inset, x));
		const lane = ends.findIndex((end) => end <= center);
		const row = lane < 0 ? ends.length : lane;
		ends[row] = center + 80;
		return { index, at, row, position: ratio * 100, offset: center - x };
	});
	return { marks, rows: Math.max(1, ends.length) };
}

/** 도착점은 별도 자리다. 끝점은 멈춤점으로 쓸 수 있다. */
export function insertBeat(segment: SegmentJson, at: number) {
	const [from, to] = segment.range ?? [0, 1];
	if (!(at > from && at <= to) || segment.beats.some((beat) => beat.at === at)) return null;
	const beats = [...segment.beats, { at }].sort((a, b) => a.at - b.at);
	return { beats, index: beats.findIndex((beat) => beat.at === at) };
}

/** 지금 자리에 멈춤점을 넣을 수 없는 이유. 넣을 수 있으면 null이다. 쓰기 권한이 없는 것은 화면의 다른 줄이 알린다. */
export function beatRefusal(view: EditorView) {
	const { segment, target } = view;
	if (!segment || !target) return null;
	if ('t' in target) return '전환을 보는 동안에는 넣을 수 없습니다.';
	if (!timingWritable({ ...view, writable: true })) return '그릴 수 없는 슬라이드입니다.';
	const at = timelinePosition(segment, target);
	if (insertBeat(segment, at)) return null;
	const [from, to] = segment.range ?? [0, 1];
	if (from === to) return '범위의 시작과 끝이 같습니다.';
	return segment.beats.some((beat) => beat.at === at) ? '이 진행도에 이미 있습니다.' : '진행도를 옮기면 넣을 수 있습니다.';
}

/** 한 눈금은 0.1%p다. 원래 값이 더 촘촘하면 경계를 둥글려 이웃을 넘거나 반대로 밀지 않는다. */
export function movedBeat(segment: SegmentJson, index: number, value: number) {
	const [from, to] = segment.range ?? [0, 1];
	const { beats } = segment;
	const original = beats[index].at;
	const before = beats[index - 1]?.at ?? from;
	const after = beats[index + 1]?.at;
	const min = (Math.floor(before * 1000) + 1) / 1000;
	const max = after === undefined ? to : (Math.ceil(after * 1000) - 1) / 1000;
	const snapped = Math.round(value * 1000) / 1000;
	const next = Math.max(Math.min(original, min), Math.min(Math.max(original, max), snapped));
	if (value === original || (value < original ? next > original : next < original) || !(next > before && next <= to && (after === undefined || next < after))) return original;
	return next;
}

/** 시간만 바꿔도 멈춤점의 노트·이징·자동 넘김은 따라간다. */
export function replaceBeat(segment: SegmentJson, index: number, at: number) {
	return segment.beats.map((beat, i) => i === index ? { ...beat, at } : beat);
}

/** 눈금을 고치는 동안과 놓은 뒤에 모두 무대는 원래 훑던 진행도를 가리킨다. */
export function beatChange(segment: SegmentJson, beats: BeatJson[], progress: number) {
	const op: EditJson = { kind: 'setBeats', id: segment.id, beats };
	return { op, target: { segment: segment.id, progress } };
}

/** 처음 나눌 때만 새 묶음을 발급한다. 뒤 구간의 도착점이 분할 직전 그림이다. */
export function splitAt(segment: SegmentJson, at: number, freshId: () => string) {
	if (!segment.beats.some((beat) => beat.at === at)) return null;
	const newId = freshId();
	const op: EditJson = { kind: 'split', id: segment.id, at, newId, ...(segment.part ? {} : { part: freshId() }) };
	return { op, target: { segment: newId, beat: 0 } };
}

/** 전환의 이름. 시간축과 구간 목록, 구간 메뉴, 비교 화면이 함께 쓴다. */
export const entrances = new Map([
	['cut', '바로 바꾸기'], ['fade', '페이드'], ['crossfade', '교차'], ['push', '밀기'],
	['zoom', '확대'], ['morph', '모핑'], ['continue', '이어 가기']
]);

/** 종류를 바꾸지 않은 전환은 이 허브가 해석하지 못하는 추가 값도 지킨다. */
export function transitionValue(original: TransitionJson | undefined, kind: string, dur?: number | null, ease?: string) {
	if (kind === 'cut') return original?.kind === 'cut' ? original : null;
	const result: TransitionJson = original?.kind === kind ? { ...original } : { kind };
	if (typeof dur !== 'number') delete result.dur;
	else result.dur = dur;
	if (!ease) delete result.ease;
	else result.ease = ease;
	return result;
}

/** 종류만 바꾼다. 시간과 이징은 지금 값을 따르고, left는 떠난 전환을 떠난 차례로 담아 돌아온 종류의 매개변수를 되살린다. */
export function switchEntrance(enter: TransitionJson | undefined, kind: string, left: readonly TransitionJson[]) {
	const timing = enter && enter.kind !== 'cut' ? enter : left.at(-1);
	const before = left.findLast((item) => item.kind === kind);
	return transitionValue(before, kind, timing?.dur, timing?.ease);
}

/** 파일의 enter는 건드리지 않고, 같은 그림의 구간 경고와 실제 합성 결과만 합쳐 표시한다. */
export function diagnostics(view: EditorView) {
	const result = view.preview?.result;
	const segment = view.segment;
	const messages = new Set<string>();
	if (!segment || result?.generation !== view.generation.id || result.segment !== segment.id) return [];
	const report = result.transition;
	if (report?.actual === 'crossfade') {
		const requested = report.requested === 'continue' ? '이어 가기' : '모핑';
		messages.add(requested + ' 짝이 맞지 않아 교차로 표시합니다. ' + report.reason);
	}
	for (const { name, reason } of report?.excluded ?? []) {
		messages.add('모핑에서 뺀 요소 ' + name + ' · ' + reason);
	}
	for (const warning of result.warnings) {
		if (warning.segment !== segment.id || warning.message === report?.reason ||
			report?.excluded.some(({ name, reason }) => warning.message === name + ' · ' + reason)) continue;
		messages.add(warning.message);
	}
	return Array.from(messages);
}
