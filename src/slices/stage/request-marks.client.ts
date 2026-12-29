// 요청 글의 번호(①)와 그 번호가 가리키는 자리. 번호는 글이 정한다. 글에 적힌 번호의 자리만 그림에 보이고 요청에 실린다.
import { LogicalCanvas } from './canvas.values.ts';
import { readCardObjects, type FoundObject } from './object.wire.ts';
import type { DraftJson, RequestMarkJson } from './slide-request.wire.ts';

type Region = RequestMarkJson['region'];
type Point = { readonly x: number; readonly y: number };
/** 번호를 붙이기 전의 자리. 물체를 누르지 않았으면 영역만 있다 */
export type PickedPlace = Omit<RequestMarkJson, 'n'>;
/** 이 자리가 어떻게 정해졌는지. 요청 JSON 에는 싣지 않고 화면 안내에만 쓴다 */
export type MarkOrigin = 'object' | 'drag' | 'fallback' | 'timeout';
/** 그림에서 고른 결과. 겹치거나 가까이 있는 후보가 여럿이면 candidates 에 모두 담는다 */
export type PickedChoice = {
	readonly place: PickedPlace;
	readonly origin: MarkOrigin;
	readonly candidates: readonly PickedPlace[];
	readonly near?: boolean;
};

/** 한 글자로 적는 번호는 여기까지다 */
const MOST = 20;
/** 물체가 없는 자리를 눌렀을 때 두르는 네모의 한 변(덱 px) */
const SPOT = 40;
/** 차트 자료를 사람이 읽는 자연스러운 차례 */
const CHART_KEYS = ['계열', '범주', '값'] as const;
const TEXT_LIMIT = 36;
const FIELD_LIMIT = 24;

const clip = (text: string, limit: number): string => (text.length > limit ? `${text.slice(0, limit)}…` : text);

export const markName = (n: number): string => String.fromCodePoint(0x245f + n);

/** 물체의 이름과 번호 */
export const objectTitle = (object: NonNullable<RequestMarkJson['object']>): string =>
	[object.name, object.id].filter(Boolean).join(' ');

/** 물체의 핵심 자료(차트 계열·범주·값, 글 원문, 기타 속성, 덱 자리)를 한 줄로 요약한다 */
export function objectSummary(object: NonNullable<RequestMarkJson['object']>): string {
	const data = object.data ?? {};
	const parts: string[] = [];
	const used = new Set<string>();
	for (const key of CHART_KEYS) {
		const value = data[key]?.trim();
		if (value) {
			parts.push(clip(value, FIELD_LIMIT));
			used.add(key);
		}
	}
	for (const [key, raw] of Object.entries(data)) {
		if (used.has(key)) continue;
		const value = raw.trim();
		if (value === '') continue;
		parts.push(key === 'text' ? `‘${clip(value, TEXT_LIMIT)}’` : `${key} ${clip(value, FIELD_LIMIT)}`);
	}
	if (parts.length === 0 && object.from) parts.push(object.from);
	return parts.slice(0, 4).join(' · ');
}

/** 호버와 선택 목록에서 보여 줄 물체 한 줄 설명 */
export function objectCaption(object: NonNullable<RequestMarkJson['object']>): string {
	const title = objectTitle(object);
	const summary = objectSummary(object);
	return summary === '' ? title : `${title} · ${summary}`;
}

/** 고른 자리 하나를 사람이 읽는 말로 적는다 */
export function placeCaption(place: PickedPlace, origin: MarkOrigin): string {
	if (place.object !== undefined) return objectCaption(place.object);
	if (origin === 'drag') return `영역 · ${place.region.w}×${place.region.h}`;
	if (origin === 'timeout') return '영역만 표시 · 시간 초과';
	return '영역만 표시';
}

/** 글에서 번호 n 을 빼고 남은 여분의 공백을 정리한다 */
export function removeMarkText(text: string, n: number): string {
	const token = markName(n);
	return text
		.replaceAll(new RegExp(` ?${token}(?= )`, 'gu'), '')
		.replaceAll(new RegExp(` ${token}(?=$|[\\n.,!?;:)\\]’”])`, 'gu'), '')
		.replaceAll(token, '')
		.replace(/ {2,}/g, ' ')
		.replace(/^ +| +$/gm, '')
		.trim();
}

/** 저장과 복사에 쓰는 같은 대상. 도착 화면의 진행도와 빈 번호 목록은 생략한다. */
export const requestTarget = ({ spot, marks }: DraftJson) => ({
	segment: spot.segment, ...(spot.beat !== undefined && { beat: spot.beat }), ...(marks.length > 0 && { marks })
});

/** 복사할 덱과 요청을 보낼 경로. 경로에서는 실험 이름만 꺼내고, 캔버스는 크기를 알 때만 적는다. */
type CopyContext = {
	readonly deck: string;
	readonly path: string;
	readonly canvas: Pick<LogicalCanvas, 'width' | 'height'> | undefined;
};

/** 읽기 전용이거나 저장이 거절된 초안의 설명과 원문 뒤에, 줄이지 않은 대상과 좌표 기준을 붙인다. */
export function formatDraftCopy(draft: DraftJson, { deck, path, canvas }: CopyContext, origins: ReadonlyMap<number, MarkOrigin> = new Map()): string {
	const endpoint = path.split('?')[0];
	const workspace = endpoint.endsWith('/api/requests') ? null : endpoint.match(/\/api\/w\/([a-z0-9-]+)\/requests$/)?.[1];
	const space = workspace === null ? '라이브' : workspace === undefined ? '작업 공간 미상' : `실험 ${workspace}`;
	const head = `${space} · 덱 ${deck} · ${draft.spot.slide}번 슬라이드${draft.spot.beat !== undefined ? ` (진행도 ${draft.spot.beat})` : ''}`;
	const items = draft.marks.map((mark) => {
		const caption = placeCaption(mark, origins.get(mark.n) ?? (mark.object ? 'object' : 'fallback'));
		const from = mark.object?.from ? ` (${mark.object.from})` : '';
		return `- ${markName(mark.n)} ${caption}${from}`;
	});
	const label = '요청 대상 (덱 캔버스 왼쪽 위 기준 논리 px)';
	const details = JSON.stringify({ workspace, deck, canvas, target: requestTarget(draft) });
	return [head, ...items, '', draft.text, '', label, details].join('\n');
}

const numbersIn = (text: string): Set<number> => new Set([...text.matchAll(/[①-⑳]/gu)].map(([mark]) => mark.charCodeAt(0) - 0x245f));

/** 글에 적힌 번호의 자리만, 작은 번호부터 */
export function marksIn(text: string, marks: readonly RequestMarkJson[]): RequestMarkJson[] {
	const numbers = numbersIn(text);
	return marks.filter(({ n }) => numbers.has(n)).toSorted((a, b) => a.n - b.n);
}

/** 새 자리에 붙일 번호. 글에 적힌 가장 큰 번호의 다음이고, 끝까지 썼으면 빈 번호다. 남은 것이 없으면 null 이다 */
export function nextNumber(text: string): number | null {
	const numbers = numbersIn(text);
	const next = Math.max(0, ...numbers) + 1;
	if (next <= MOST) return next;
	return Array.from({ length: MOST }, (_, i) => i + 1).find((n) => !numbers.has(n)) ?? null;
}

/** 두 자리가 같은 물체인지. 이름 없는 물체는 같은 줄이 여럿을 그릴 수 있어 둘레까지 본다 */
export const samePlace = (a: PickedPlace, b: PickedPlace): boolean =>
	a.object !== undefined && b.object !== undefined && JSON.stringify([a.region, a.object]) === JSON.stringify([b.region, b.object]);

/** 캔버스 안으로 자른 네모. 정수 px 로 넓혀 적는다. 캔버스 밖이면 null 이다 */
function within(left: number, top: number, right: number, bottom: number, { width, height }: LogicalCanvas): Region | null {
	const [x, y] = [Math.max(0, Math.floor(left)), Math.max(0, Math.floor(top))];
	const [w, h] = [Math.min(width, Math.ceil(right)) - x, Math.min(height, Math.ceil(bottom)) - y];
	return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** 끌어서 두른 네모 */
export const areaPlace = (a: Point, b: Point, canvas: LogicalCanvas): PickedPlace | null => {
	const region = within(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y), canvas);
	return region && { region };
};

/** 누른 자리의 물체. 물체가 없으면 누른 점 둘레의 작은 네모다. 무대가 모른다고 한 칸은 적지 않는다 */
export function objectPlace(found: FoundObject | null, { x, y }: Point, canvas: LogicalCanvas): PickedPlace | null {
	const region = found && within(found.rect.x, found.rect.y, found.rect.x + found.rect.w, found.rect.y + found.rect.h, canvas);
	if (!found || !region) return areaPlace({ x: x - SPOT / 2, y: y - SPOT / 2 }, { x: x + SPOT / 2, y: y + SPOT / 2 }, canvas);
	const { name, id, data, from, code } = found;
	return {
		region,
		object: {
			name, ...(id !== null && { id }), ...(Object.keys(data).length > 0 && { data: { ...data } }), ...(from !== null && { from }),
			...(code !== null && {
				code: {
					file: code.file, line: code.line, ...(code.nth !== null && code.of !== null && { nth: code.nth, of: code.of }),
					...(code.by.length > 0 && { by: code.by.map(({ file, line }) => ({ file, line })) })
				}
			})
		}
	};
}

/** 발표자 보기도 무대와 같은 번호, 영역, 물체의 둘레와 설명을 쓴다. */
export const requestPins = {
	markName,
	nextNumber,
	objectCaption,
	objects(size: { w: number; h: number }, data: unknown, expected: { stop: number; progress: number; serial: number }) {
		const canvas = LogicalCanvas.parse(size.w, size.h);
		const objects = readCardObjects(data, expected);
		if (!(canvas instanceof LogicalCanvas) || !objects) return null;
		const picks = new Map<string, PickedPlace>();
		for (const found of objects) {
			const place = objectPlace(found, { x: 0, y: 0 }, canvas);
			if (!place?.object) return null;
			picks.set(JSON.stringify(place), place);
		}
		return [...picks.values()];
	},
	region(size: { w: number; h: number }, start: Point, end?: Point) {
		const canvas = LogicalCanvas.parse(size.w, size.h);
		if (!(canvas instanceof LogicalCanvas)) return null;
		return (end ? areaPlace(start, end, canvas) : objectPlace(null, start, canvas))?.region ?? null;
	}
};
