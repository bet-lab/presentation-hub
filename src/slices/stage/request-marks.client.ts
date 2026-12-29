// 요청 글의 번호(①)와 그 번호가 가리키는 자리. 번호는 글이 정한다. 글에 적힌 번호의 자리만 그림에 보이고 요청에 실린다.
import type { LogicalCanvas } from './canvas.values.ts';
import type { FoundObject } from './object.wire.ts';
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

/** 저장이 거절된 초안을 번호별 대상 설명과 함께 클립보드용 글로 정리한다 */
export function formatDraftCopy(draft: DraftJson, origins: ReadonlyMap<number, MarkOrigin> = new Map()): string {
	const head = `${draft.spot.slide}번 슬라이드${draft.spot.beat !== undefined ? ` (진행도 ${draft.spot.beat})` : ''}`;
	const items = draft.marks.map((mark) => {
		const caption = placeCaption(mark, origins.get(mark.n) ?? (mark.object ? 'object' : 'fallback'));
		const from = mark.object?.from ? ` (${mark.object.from})` : '';
		return `- ${markName(mark.n)} ${caption}${from}`;
	});
	return [head, ...items, '', draft.text].join('\n');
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
