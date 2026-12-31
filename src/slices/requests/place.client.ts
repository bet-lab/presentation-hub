/** 요청 화면이 대상을 부르는 이름과 그 그림. 이름을 찾지 못한 대상은 파일에 적힌 그대로 보인다. */
import { markedName, markName, objectName } from './object.values.ts';
import { pointLabel } from './point-label.client.ts';
import { formatReference, type MarkJson, type RequestTargetJson } from './request.wire.ts';
import type { RequestRow } from './request.client.ts';

/** 실제로 고칠 곳과 비교할 라이브의 번호는 서로 다른 그림에 속한다. */
export const primaryMarks = (target: RequestTargetJson): readonly MarkJson[] =>
	('segment' in target ? target.marks : 'focus' in target ? target.focus?.marks : null) ?? [];

/** 문서의 쪽은 1부터, 캡처의 주소만 0부터 센다. */
export function sourceSheet(picture?: string) {
	const match = picture && /^(page|capture):(\d+):/.exec(picture);
	if (!match) return null;
	const value = match[2];
	return match[1] === 'page' ? { key: 'sheet', value, label: value + '쪽' }
		: { key: 'capture', value, label: '캡처 ' + (Number(value) + 1) };
}

/** 번호의 정체를 짧게 적는다. 예전 단순 영역과 자료가 없는 물체의 표시 이름은 유지한다. */
function names(target: RequestTargetJson, mode?: 'heading') {
	// 상세에서는 번호마다 별도 링크가 있으므로 위 제목에서 긴 자료를 되풀이하지 않는다.
	if (mode === 'heading') return [];
	const marked = primaryMarks(target).map((mark) => mark.object?.data ? pointLabel(mark) : markedName(mark));
	if ('segment' in target && target.reference) {
		return [...marked.map((name) => '실험 ' + name), ...target.reference.marks.map((mark) => '라이브 참고 ' + pointLabel(mark))];
	}
	return marked;
}

/** 파일에 적힌 이름이다. 검색에도 써서 id로 찾던 사람도 그대로 찾는다. */
export function targetName(target: RequestTargetJson, mode?: 'heading') {
	if ('library' in target) return '참고 전체';
	const parts = [];
	if ('segment' in target) {
		const { segment, beat, region, object } = target;
		parts.push('슬라이드 ' + segment);
		if (beat !== undefined) parts.push(`진행도 ${beat}`);
		if (object) parts.push(objectName(object));
		if (region) parts.push(`영역 ${region.x}, ${region.y} · ${region.w} × ${region.h}`);
	} else parts.push('scene' in target ? '컴포넌트 ' + target.scene : formatReference(target));
	return [...parts, ...names(target, mode)].join(' · ');
}

/** 저장 당시의 원본 위치와 자료 값, 그린 줄까지 찾는다. 그림의 주소는 검색에 섞지 않는다. */
export function objectTerms(target: RequestTargetJson) {
	const objects = [...primaryMarks(target), ...('segment' in target ? target.reference?.marks ?? [] : [])].map((mark) => mark.object);
	if ('segment' in target) objects.push(target.object);
	return objects.flatMap((object) => object ? [
		objectName(object), object.from, ...Object.values(object.data ?? {}), object.code?.file, object.code?.line
	] : []).join(' ');
}

/** 목록, 복사한 글과 상세에서 같은 번호 이름을 쓴다. */
export function placeName({ request, place }: RequestRow, mode?: 'heading') {
	if (!request) return '';
	const { target } = request;
	if (!place?.name) return targetName(target, mode);
	if ('segment' in target) {
		const beat = place.beat === undefined ? '없어진 장면' : place.beat ? `${place.beat + 1}번째 장면` : '첫 장면';
		const inside = target.marks || target.reference ? names(target, mode) : (target.object ? [objectName(target.object)] : target.region ? ['고른 영역'] : []);
		return [`${place.number}번 ${place.name}`, beat, ...inside].join(' · ');
	}
	if ('scene' in target) return ['컴포넌트', place.name, ...names(target, mode)].join(' · ');
	if ('set' in target) return '묶음 · ' + place.name;
	return [place.name, place.piece, ...names(target, mode)].filter(Boolean).join(' · ');
}

/** 형식이 틀린 파일도 놓인 폴더의 덱에 묶는다. */
export const deckOf = ({ deck, file }: RequestRow) => deck ?? /^decks\/([^/]+)\//.exec(file)?.[1] ?? null;

/** 참고·애셋·테마는 대상을 여는 화면의 이름으로 묶는다. */
export function groupName(row: RequestRow) {
	const deck = deckOf(row);
	if (deck !== null) return '덱 · ' + (row.place?.deck ?? deck);
	const target = row.request?.target;
	if (target && 'scene' in target) return '공용 컴포넌트';
	if (target && 'theme' in target) return '테마';
	return target && 'item' in target && target.item.startsWith('asset-') ? '애셋' : '참고';
}

type Source = { base: string; generation: string | null; revision: number };
/** label은 글의 번호다. 번호 없이 고른 영역에는 없다 */
type Area = { x: number; y: number; w: number; h: number; label?: string };
type Picture = { src: string; ratio: string; areas?: Area[] };

/** 진단이 있어도 현재 덱에서 정확한 구간·멈춤점을 찾았으면 그 주소까지는 연다. */
export function canOpenTarget({ request, place, issues }: RequestRow) {
	return !!request && (!issues.length || ('segment' in request.target && place?.stop !== undefined &&
		issues.every(({ rule }) => rule === 'request-target')));
}

/** 저장한 좌표를 쓰려면 같은 그림임을 확인해야 한다. 확인 중에는 경고도 번호도 보이지 않는다. */
export function canUsePosition({ request, place, issues, checkingPlace }: RequestRow) {
	const target = request?.target;
	return !checkingPlace && !!target && !issues.length &&
		(!('segment' in target) || !(target.marks || target.region) || place?.samePicture === true);
}

/** 읽는 화면에서는 저장 거절 때의 안내 대신 이전 표시가 사라진 이유를 쓴다. 번호는 배열 순서와 다를 수 있다. */
export function positionNotice(row: RequestRow, mode?: 'summary') {
	const { request, place, issues } = row;
	const target = request?.target;
	if (issues.length) {
		const issue = issues[0];
		const from = /^\/target(?:\/marks\/(\d+))?\/object\/from$/.exec(issue.path);
		if (!from || !target || !('segment' in target) || place?.stop === undefined) return issue.message;
		const mark = target.marks?.[Number(from[1])];
		return (mark ? markName(mark.n) + '의 ' : '') + '원본 자료가 바뀌었거나 사라져 이전 표시를 숨겼습니다.';
	}
	if (!target || row.checkingPlace || canUsePosition(row)) return null;
	if (mode === 'summary') return place?.samePicture === false ? '그림 바뀜 · 이전 표시 숨김' : '그림 확인 불가 · 이전 표시 숨김';
	return place?.samePicture === false ? '요청을 남긴 뒤 그림이 바뀌어 이전 표시를 숨겼습니다.'
		: '요청을 남긴 그림을 확인할 수 없어 이전 표시를 숨겼습니다.';
}

/** 굽는 그림은 지금 세대의 것만 부른다. 고른 영역은 그림 크기와 상관없도록 캔버스에 대한 비율(%)로 준다. */
export function placePicture(row: RequestRow, { base, generation, revision }: Source): Picture | null {
	const { workspace, deck, request, place } = row;
	// 공용 미리보기와 정지 사진의 대표 그림은 고른 쪽·진행도·버전과 다를 수 있다.
	if (!request || !canOpenTarget(row) || !place?.name || 'library' in request.target || ('focus' in request.target && request.target.focus)) return null;
	const { target } = request;
	if ('item' in target || 'set' in target) return place.image ? { src: base + place.image, ratio: '16/9' } : null;
	if (generation === null) return null;
	const root = base + (workspace === null ? '' : '/w/' + encodeURIComponent(workspace));
	const version = new URLSearchParams({ generation, revision: String(revision) });
	if ('theme' in target) {
		const specimen = encodeURIComponent(target.theme) + (place.lang === 'en' ? '&lang=en' : '');
		return { src: `${root}/themes/specimen/thumbnails/0?theme=${specimen}&${version}`, ratio: '16/9' };
	}
	if ('scene' in target) return { src: `${root}/scenes/${encodeURIComponent(target.scene)}/thumbnail?${version}`, ratio: '16/9' };
	const { stop, canvas } = place;
	if (deck === null || stop === undefined || !canvas) return null;
	const picture = { src: `${root}/decks/${encodeURIComponent(deck)}/thumbnails/${stop}?${version}`, ratio: `${canvas.w}/${canvas.h}` };
	if (!canUsePosition(row)) return picture;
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
