// 편집기가 청한 재생이 지날 자리. 구간 하나를 발표와 같은 이동으로 이어서 보이므로 규칙은 재생이 갖고, 여기서는 어디서 시작해 어디서
// 끝나는지와 자리마다 머무는 시간만 정한다.
import { Detail } from './deck.values.ts';
import type { PreviewTargetJson } from './message.wire.ts';
import type { FrameJson, MoveProgress, SceneMetaListJson, TimelineJson } from './ports.ts';
import { EntryOnly, FromPrevious, type PreviewPlay } from './preview.model.ts';

/** 앞 슬라이드를 보이는 시간. 무엇에서 넘어오는지 알아볼 만큼만 둔다 */
const LEAD_MS = 400;
/** 도착한 뒤 다음 멈춤 지점으로 가기까지. 도착하고 나서 시각을 따라 움직이는 장면이 자리를 잡을 만큼 둔다 */
const ARRIVAL_MS = 1800;
/** 도착이 끝이면 그 움직임이 다 끝나는 것까지 보인다 */
const ALONE_MS = 3000;
/** 멈춤 지점 하나에 머무는 시간 */
const REST_MS = 900;

/**
 * 지날 자리. start 에서 서서 시작해 last 에서 끝난다. first 는 보일 구간의 도착이고, start 가 그보다 앞이면 앞 구간의 마지막 자리다.
 * ahead 는 start 를 떠난 이동에서 이미 지난 시간(ms)이다. lead 는 처음 선 자리에 머무는 시간이다
 */
export type PreviewCourse = {
	readonly segment: string;
	readonly first: number;
	readonly start: number;
	readonly last: number;
	readonly ahead: number;
	readonly lead: number;
	/** 덱에 없는 미리보기 끝은 멈춤점 번호 대신 진행도로 돌려준다. */
	readonly endProgress?: number;
};

/**
 * 멈춤점 뒤에 남은 범위는 편집기에서만 장면 기본 시간으로 재생한다.
 * 원래 정지 자리와 번호는 발표와 다음 미리보기에서도 쓰므로 그대로 둔다.
 */
export function previewTimeline(source: TimelineJson, request: PreviewPlay, metas: SceneMetaListJson): TimelineJson {
	if (request.part instanceof EntryOnly) return source;
	const index = source.segments.findIndex((item) => item.id === request.segment.text);
	const segment = source.segments[index];
	const last = source.stops.findLastIndex((stop) => stop.segment === index);
	const stop = source.stops[last];
	if (!segment || !stop || source.stops[last - 1]?.segment !== index || stop.progress >= segment.range[1]) return source;
	const dur = metas.scenes.find((scene) => scene.id === segment.scene)?.beatDur ?? 800;
	const end = { ...stop, progress: segment.range[1], at: stop.at + dur / 1000, dur, ease: 'ease-in-out', autoAfter: null };
	return { ...source, stops: source.stops.toSpliced(last + 1, 0, end) };
}

/** 진행도가 at 인 때까지 그 이동이 쓴 몫. 진행도는 이동하는 동안 줄지 않으므로 반씩 좁힌다 */
function shareOf(timeline: TimelineJson, to: number, at: number, moveProgress: MoveProgress): number {
	let [low, high] = [0, 1];
	for (let step = 0; step < 24; step++) {
		const middle = (low + high) / 2;
		if (moveProgress(timeline, to, middle) < at) low = middle;
		else high = middle;
	}
	return low;
}

/** 덱에 없는 구간이나 범위 밖의 진행도, 앞에 전환이 없는 첫 구간의 전환이면 그 까닭을 준다 */
export function courseOf(timeline: TimelineJson, { segment, part }: PreviewPlay, moveProgress: MoveProgress): PreviewCourse | Detail {
	const { stops, segments } = timeline;
	const index = segments.findIndex(({ id }) => id === segment.text);
	const first = stops.findIndex((stop) => stop.segment === index);
	if (index < 0 || first < 0) return Detail.of('선택한 슬라이드가 덱에 없다');
	const end = stops.findLastIndex((stop) => stop.segment === index);
	const course = { segment: segment.text, first, last: end, ahead: 0 };
	if (part instanceof EntryOnly && first === 0) return Detail.of('첫 슬라이드 앞에는 전환이 없다');
	if (part instanceof EntryOnly || part instanceof FromPrevious) {
		// 앞 구간이 없으면 도착에서 시작한다. 이때도 도착에 머무는 만큼 둔다
		return { ...course, start: Math.max(0, first - 1), last: part instanceof EntryOnly ? first : end, lead: first ? LEAD_MS : ARRIVAL_MS };
	}
	const at = part.value;
	const [low, high] = segments[index].range;
	if (at < low || at > high) return Detail.of('선택한 진행도가 슬라이드 밖이다');
	const passed = Math.max(first, stops.findLastIndex((stop, row) => row >= first && row <= end && stop.progress <= at));
	const next = stops[passed + 1];
	// 멈춤 지점에 서 있거나, 뒤에 갈 곳이 없거나, 움직이지 않고 바뀌는 자리면 그 자리에서 시작한다
	if (passed >= end || stops[passed].progress === at || !next.dur) return { ...course, start: passed, lead: 0 };
	return { ...course, start: passed, lead: 0, ahead: shareOf(timeline, passed + 1, at, moveProgress) * next.dur };
}

/** at 에 닿은 뒤 머무는 시간(ms). 덱이 자동 넘김을 정한 자리는 재생이 넘기므로 null 이다. 앞 구간과 첫 장면은 미리보기 시간을 쓰고 재생 범위 끝에서는 그친다 */
export function restAt({ stops }: TimelineJson, { first, start, last, lead }: PreviewCourse, at: number): number | null {
	if (at > first && at < last && stops[at].autoAfter !== null) return null;
	if (at === start && start < last) return lead;
	if (at === first) return first === last ? ALONE_MS : ARRIVAL_MS;
	return REST_MS;
}

export function settledPlace({ segment, first, last, endProgress }: PreviewCourse, at: number): PreviewTargetJson {
	return at === last && endProgress !== undefined ? { segment, progress: endProgress } : { segment, beat: at - first };
}

/** 지금 그린 프레임을 편집기의 자리로 적는다. 앞 구간에 서 있는 동안은 전환의 시작이다 */
export function placeAt(timeline: TimelineJson, course: PreviewCourse, frame: FrameJson, moveProgress: MoveProgress): PreviewTargetJson {
	const { segment, first } = course;
	if (frame.stop < first) return { segment, t: 0 };
	if (frame.transition) return { segment, t: frame.transition.t };
	if (frame.t < 1) return { segment, progress: moveProgress(timeline, frame.stop, frame.t) };
	return settledPlace(course, frame.stop);
}
