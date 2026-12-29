// 요청 글의 번호(①)와 그 번호가 가리키는 자리. 번호는 글이 정한다. 글에 적힌 번호의 자리만 그림에 보이고 요청에 실린다.
import { LogicalCanvas } from './canvas.values.ts';
import type { FoundObject } from './object.wire.ts';
import type { RequestMarkJson } from './slide-request.wire.ts';

type Region = RequestMarkJson['region'];
type Point = { readonly x: number; readonly y: number };
/** 번호를 붙이기 전의 자리. 물체를 누르지 않았으면 영역만 있다 */
export type PickedPlace = Omit<RequestMarkJson, 'n'>;

/** 한 글자로 적는 번호는 여기까지다 */
const MOST = 20;
/** 물체가 없는 자리를 눌렀을 때 두르는 네모의 한 변(덱 px) */
const SPOT = 40;

export const markName = (n: number): string => String.fromCodePoint(0x245f + n);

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

/** 발표자 보기의 정지 그림에는 물체 정보가 없다. 무대와 같은 점·영역 및 번호 규칙만 제공한다. */
export const requestPins = {
	markName,
	nextNumber,
	region(size: { w: number; h: number }, start: Point, end?: Point) {
		const canvas = LogicalCanvas.parse(size.w, size.h);
		if (!(canvas instanceof LogicalCanvas)) return null;
		return (end ? areaPlace(start, end, canvas) : objectPlace(null, start, canvas))?.region ?? null;
	}
};
