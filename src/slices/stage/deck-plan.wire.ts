// 경계. 덱을 펴는 함수(배선이 timeline 의 expandDeck 을 넘긴다)가 내는 JSON 을 읽는다.
// 이 슬라이스는 timeline 을 import할 수 없으므로 무대가 읽는 칸만 여기 다시 적는다. timeline 의 TimelineJson·TimelineRejectedJson 이
// 이 꼴에 들어맞는지는 배선(src/apps/player/main.ts)의 타입 검사가 본다.
import { InvalidCanvas, LogicalCanvas } from './canvas.values.ts';
import { Detail, SegmentIndex, ThemeName } from './deck.values.ts';
import { InvalidValue, Progress, SceneName, SceneProps, SceneTime, Seed } from './scene-input.values.ts';
import { DeckPlan, PlanRejected, StopPlan } from './deck.model.ts';

/** 편 덱에서 무대가 읽는 칸. 정지 자리의 at 은 기준 시각(초)이고 segment 는 구간 번호(0부터)다 */
export type ExpandedDeckJson = {
	readonly canvas: { readonly w: number; readonly h: number };
	readonly theme: string;
	readonly segments: readonly { readonly scene: string; readonly seed: number; readonly props: unknown }[];
	readonly stops: readonly { readonly segment: number; readonly progress: number; readonly at: number }[];
};

/** 펴지 못한 덱. 규칙 이름, 덱 안의 자리(JSON Pointer), 사람이 읽는 글 */
export type ExpandRejectedJson = {
	readonly errors: readonly { readonly rule: string; readonly path: string; readonly message: string }[];
};

const rejectedText = (rejected: ExpandRejectedJson): string =>
	`덱을 펴지 못했다: ${rejected.errors.map((e) => `[${e.rule}] ${e.path === '' ? '' : `${e.path} `}${e.message}`).join('; ')}`;

/**
 * 덱을 편 결과를 읽는다. 펴지 못한 덱은 그 까닭으로, 편 값이 무대가 받는 값(캔버스, 테마 id, 진행도 등)이 아니면 틀린 칸으로
 * 거절한다. 뒤의 것은 펴는 쪽과 판이 어긋난 결함이다.
 */
export function readPlan(result: ExpandedDeckJson | ExpandRejectedJson): DeckPlan | PlanRejected {
	if ('errors' in result) return new PlanRejected(Detail.of(rejectedText(result)));
	const wrong: string[] = [];
	const read = <T>(name: string, parsed: T | InvalidValue | InvalidCanvas): T | null => {
		if (parsed instanceof InvalidValue || parsed instanceof InvalidCanvas) {
			wrong.push(name);
			return null;
		}
		return parsed;
	};
	const canvas = read('canvas', LogicalCanvas.parse(result.canvas.w, result.canvas.h));
	const theme = read('theme', ThemeName.parse(result.theme));
	const stops: StopPlan[] = [];
	result.stops.forEach((stop, i) => {
		const segment = result.segments[stop.segment];
		const index = SegmentIndex.parse(stop.segment);
		if (segment === undefined || index instanceof InvalidValue) {
			wrong.push(`stops.${i}.segment`);
			return;
		}
		const scene = read(`segments.${stop.segment}.scene`, SceneName.parse(segment.scene));
		const props = read(`segments.${stop.segment}.props`, SceneProps.parse(segment.props));
		const seed = read(`segments.${stop.segment}.seed`, Seed.parse(segment.seed));
		const progress = read(`stops.${i}.progress`, Progress.parse(stop.progress));
		const time = read(`stops.${i}.at`, SceneTime.parse(stop.at));
		if (scene !== null && props !== null && seed !== null && progress !== null && time !== null) {
			stops.push(new StopPlan(index, scene, progress, time, props, seed));
		}
	});
	if (canvas === null || theme === null || wrong.length > 0) {
		return new PlanRejected(Detail.of(`펴 놓은 덱의 값이 맞지 않다: ${[...new Set(wrong)].join(', ')}`));
	}
	return new DeckPlan(canvas, theme, stops);
}
