// 편집기 화면이 그릴 꼴. 연 덱과 그 덱을 읽은 장면 메타에서 구간, 정지 자리, 전환, 입력 칸을 편다.
// 정지 자리와 전환의 길이는 timeline 이 편 값을 그대로 쓴다. 화면에 보이는 값은 모두 덱 파일과 장면 선언에서 읽은 것이다.
import type { DeckJson } from '../../../slices/deck-catalog/index.ts';
import { expandDeck, type FieldJson, type JsonValue, type SceneMetaListJson } from '../../../slices/timeline/index.ts';

export type FieldView =
	| { kind: 'text'; key: string; label: string; value: string }
	| { kind: 'list'; key: string; label: string; items: string[] }
	| { kind: 'media'; key: string; label: string; sha: string | null; type: string | null }
	| { kind: 'number'; key: string; label: string; value: number | null }
	| { kind: 'choice'; key: string; label: string; value: string; options: string[] };

export type StopView = {
	/** 덱 안의 정지 자리 번호(0부터) */
	index: number;
	/** 그 자리의 장면 진행도 */
	progress: number;
};

export type SegmentView = {
	index: number;
	id: string;
	scene: { id: string; name: string; found: boolean };
	range: [number, number];
	stops: StopView[];
	/** 이 구간으로 들어오는 전환. 첫 구간에는 없다 */
	enter: { kind: string; label: string; dur: number } | null;
	fields: FieldView[];
	notes: string;
};

export type EditorView = {
	deck: { id: string; title: string; canvas: { w: number; h: number } };
	segments: SegmentView[];
	/** 덱의 정지 자리 수 */
	stops: number;
	/** 주소에 ?stop= 이 없을 때 고르는 정지 자리(0부터) */
	defaultStop: number;
};

/** 전환 종류의 이름. 표에 없는 종류는 덱에 적힌 이름 그대로 보인다 */
export const TRANSITION_LABELS: Readonly<Record<string, string>> = {
	cut: '자르기',
	fade: '페이드',
	crossfade: '교차',
	push: '밀기',
	zoom: '확대',
	morph: '모핑',
	continue: '이어 가기'
};

export const transitionLabel = (kind: string): string => TRANSITION_LABELS[kind] ?? kind;

const MEDIA_REF = /^media:([0-9a-f]{64})$/;

/** 매체 참조(media:<sha256>)의 해시. 참조 꼴이 아니면 null 이다 */
export const mediaSha = (value: unknown): string | null => (typeof value === 'string' ? (MEDIA_REF.exec(value)?.[1] ?? null) : null);

const labelOf = (field: FieldJson): string => (field.kind === 'list' ? labelOf(field.item) : field.label);

const fieldView = (key: string, field: FieldJson, value: unknown, mediaTypes: ReadonlyMap<string, string>): FieldView => {
	switch (field.kind) {
		case 'text':
			return { kind: 'text', key, label: field.label, value: typeof value === 'string' ? value : '' };
		case 'list':
			return {
				kind: 'list',
				key,
				label: labelOf(field),
				items: Array.isArray(value) ? value.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))) : []
			};
		case 'media': {
			const sha = mediaSha(value);
			return { kind: 'media', key, label: field.label, sha, type: sha === null ? null : (mediaTypes.get(sha) ?? null) };
		}
		case 'number':
			return { kind: 'number', key, label: field.label, value: typeof value === 'number' ? value : null };
		case 'color':
		case 'select':
			return { kind: 'choice', key, label: field.label, value: typeof value === 'string' ? value : '', options: field.options };
	}
};

/** 덱이 쓰는 매체 참조의 해시들. 화면이 매체의 형식을 미리 물을 때 쓴다 */
export function mediaShasOf(deck: DeckJson): string[] {
	const found = new Set<string>();
	for (const segment of deck.segments) {
		for (const value of Object.values(segment.props)) {
			const sha = mediaSha(value);
			if (sha !== null) found.add(sha);
		}
	}
	return [...found];
}

/** 덱을 편집기 화면의 꼴로 편다. 펴지 못하는 덱이면 null 이다 */
export function editorView(deck: DeckJson, scenes: SceneMetaListJson, mediaTypes: ReadonlyMap<string, string>): EditorView | null {
	const json: JsonValue = JSON.parse(JSON.stringify(deck));
	const timeline = expandDeck(json, scenes);
	if ('errors' in timeline) return null;
	const metas = new Map(scenes.scenes.map((scene) => [scene.id, scene]));

	const segments = deck.segments.map((segment, index): SegmentView => {
		const plan = timeline.segments[index];
		const meta = metas.get(segment.scene);
		const stops = timeline.stops.flatMap((stop, at): StopView[] => (stop.segment === index ? [{ index: at, progress: stop.progress }] : []));
		const enter = index === 0 || plan === undefined ? null : { kind: plan.enter.kind, label: transitionLabel(plan.enter.kind), dur: plan.enter.dur };
		const fields =
			meta === undefined ? [] : Object.entries(meta.fields).map(([key, field]) => fieldView(key, field, segment.props[key], mediaTypes));
		return {
			index,
			id: segment.id,
			scene: { id: segment.scene, name: meta?.name ?? segment.scene, found: meta !== undefined },
			range: segment.range ?? [0, 1],
			stops,
			enter,
			fields,
			notes: segment.notes ?? ''
		};
	});

	// 처음 고르는 자리: 멈춤점이 있는 구간 가운데 마지막 구간의 첫 멈춤점. 멈춤점이 있는 구간이 없으면 첫 자리다
	const withBeats = segments.findLast((segment) => segment.stops.length > 1);
	const defaultStop = withBeats?.stops[1]?.index ?? 0;

	return {
		deck: { id: deck.id, title: deck.title, canvas: { w: deck.canvas.w, h: deck.canvas.h } },
		segments,
		stops: timeline.stops.length,
		defaultStop
	};
}
