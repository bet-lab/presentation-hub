/** 요청 화면이 대상을 부르는 이름과 그 그림. 이름을 찾지 못한 대상은 파일에 적힌 그대로 보인다. */
import { markedName, markName, objectName } from './object.values.ts';
import { formatReference, type RequestTargetJson } from './request.wire.ts';
import type { RequestRow } from './request.client.ts';

/** 파일에 적힌 이름이다. 검색에도 써서 id로 찾던 사람도 그대로 찾는다. */
export function targetName(target: RequestTargetJson) {
	if ('scene' in target) return '슬라이드 코드 ' + target.scene;
	if ('library' in target) return '참고 전체';
	if (!('segment' in target)) return formatReference(target) ?? '';
	const { segment, beat, region, object, marks = [] } = target;
	const parts = ['슬라이드 ' + segment];
	if (beat !== undefined) parts.push(`진행도 ${beat}`);
	if (object) parts.push(objectName(object));
	if (region) parts.push(`영역 ${region.x}, ${region.y} · ${region.w} × ${region.h}`);
	parts.push(...marks.map(markedName));
	return parts.join(' · ');
}

export function placeName({ request, place }: RequestRow) {
	if (!request) return '';
	const { target } = request;
	if (!place?.name) return targetName(target);
	if ('segment' in target) {
		const beat = place.beat === undefined ? '없어진 장면' : place.beat ? `${place.beat + 1}번째 장면` : '첫 장면';
		const inside = target.marks?.map(markedName) ?? (target.object ? [objectName(target.object)] : target.region ? ['고른 영역'] : []);
		return [`${place.number}번 ${place.name}`, beat, ...inside].join(' · ');
	}
	if ('scene' in target) return '슬라이드 코드 · ' + place.name;
	if ('set' in target) return '묶음 · ' + place.name;
	return place.piece ? `${place.name} · ${place.piece}` : place.name;
}

/** 형식이 틀린 파일도 놓인 폴더의 덱에 묶는다. */
export const deckOf = ({ deck, file }: RequestRow) => deck ?? /^decks\/([^/]+)\//.exec(file)?.[1] ?? null;

/** 참고·애셋·테마는 대상을 여는 화면의 이름으로 묶는다. */
export function groupName(row: RequestRow) {
	const deck = deckOf(row);
	if (deck !== null) return '덱 · ' + (row.place?.deck ?? deck);
	const target = row.request?.target;
	if (target && 'scene' in target) return '공용 슬라이드';
	if (target && 'theme' in target) return '테마';
	return target && 'item' in target && target.item.startsWith('asset-') ? '애셋' : '참고';
}

type Source = { base: string; generation: string | null; revision: number };
/** label은 글의 번호다. 번호 없이 고른 영역에는 없다 */
type Area = { x: number; y: number; w: number; h: number; label?: string };
type Picture = { src: string; ratio: string; areas?: Area[] };

/** 굽는 그림은 지금 세대의 것만 부른다. 고른 영역은 그림 크기와 상관없도록 캔버스에 대한 비율(%)로 준다. */
export function placePicture({ workspace, deck, request, place }: RequestRow, { base, generation, revision }: Source): Picture | null {
	if (!request || !place?.name || 'library' in request.target) return null;
	const { target } = request;
	if ('item' in target || 'set' in target) return place.image ? { src: base + place.image, ratio: '16/9' } : null;
	if (generation === null) return null;
	const root = base + (workspace === null ? '' : '/w/' + encodeURIComponent(workspace));
	const version = new URLSearchParams({ generation, revision: String(revision) });
	if ('theme' in target) {
		return { src: `${root}/themes/specimen/thumbnails/0?theme=${encodeURIComponent(target.theme)}&${version}`, ratio: '16/9' };
	}
	if ('scene' in target) return { src: `${root}/scenes/${encodeURIComponent(target.scene)}/thumbnail?${version}`, ratio: '16/9' };
	const { stop, canvas } = place;
	if (deck === null || stop === undefined || !canvas) return null;
	const picture = { src: `${root}/decks/${encodeURIComponent(deck)}/thumbnails/${stop}?${version}`, ratio: `${canvas.w}/${canvas.h}` };
	const { region, marks } = target;
	const areas = (marks ?? (region ? [{ n: null, region }] : [])).map(({ n, region: { x, y, w, h } }): Area => ({
		x: 100 * x / canvas.w, y: 100 * y / canvas.h, w: 100 * w / canvas.w, h: 100 * h / canvas.h, ...(n !== null && { label: markName(n) })
	}));
	return areas.length ? { ...picture, areas } : picture;
}

/**
 * 번호표를 둘 자리다. 가리킨 것을 덮지 않게 둘레의 왼쪽, 자리가 없으면 위에 두고, 위에도 없을 때만 안에 둔다. at은 그림에 대한
 * 비율(%)이고, 폭 320px로 줄인 그림에서도 번호표가 잘리지 않는 거리를 자리로 친다.
 */
export const numberSide = ({ x, y }: { x: number; y: number }): 'left' | 'above' | 'inside' => x >= 6 ? 'left' : y >= 7.5 ? 'above' : 'inside';
