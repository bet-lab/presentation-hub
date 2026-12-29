/** 목록은 서버가 판독한 행만 사용한다. 주소는 다른 작업 공간의 파일을 읽는 데 쓰지 않는다. */
import type { RequestRow } from './request.client.ts';
import { canOpenTarget, canUsePosition, deckOf, groupName, objectTerms, placeName, positionNotice, sourceSheet, targetName } from './place.client.ts';
import { parseRequestPath, type RequestJson, type RequestTargetJson } from './request.wire.ts';

export const statusNames = { open: '열림', doing: '진행 중', done: '완료' };
export const filters = { active: '미완료', ...statusNames, all: '전체' };
type Filter = keyof typeof filters;
const isFilter = (name: string): name is Filter => Object.hasOwn(filters, name);
/** 새 답을 모은 묶음의 이름. 덱이나 화면의 이름과 겹치지 않는다. */
export const FRESH = 'fresh';

const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short' });
/** 파일의 시각은 UTC라 앞의 열 글자만 쓰면 오전 9시 전에 남긴 요청이 전날로 보인다. 허브의 다른 화면처럼 한국 날짜로 바꾼다. */
export const requestDay = (at: string) => day.format(new Date(at));

/** row는 편집을 시작할 때의 판이다. 그 뒤 도착한 변경 위에 저장하지 않는다. */
export type ReplyDraft = {
	row: RequestRow; status: RequestJson['status']; reply: string; saving: boolean; error: string;
	/** 끝난 요청을 다시 열며 적는 더 필요한 점이다. 상태를 바꾸는 중이면 null이다. */
	more: string | null;
};

export function replyChanged({ row, status, reply, more, saving }: ReplyDraft) {
	return saving || (more !== null ? more.trim() !== '' : status !== row.request?.status || reply !== (row.request.reply ?? ''));
}

/** 덱이 아닌 대상을 묶는 차례. 사이드바와 같다. */
const sections = ['공용 컴포넌트', '참고', '애셋', '테마'];

const normalize = (s: string) => s.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ');

/** 읽을 수 없는 파일은 끝난 일인지 알 수 없으므로 미완료에도 보인다. */
function within(filter: Filter, status?: RequestJson['status']) {
	return filter === 'all' || (filter === 'active' ? status !== 'done' : status === filter);
}

/** 주소에 상태가 없으면 미완료를 보인다. fresh는 이 화면을 연 뒤로 새 답이었던 파일이다. 읽고 나서도 자리를 옮기지 않는다. */
export function requestView(rows: readonly RequestRow[], search: string, fresh: ReadonlySet<string> = new Set()) {
	const query = new URLSearchParams(search);
	const status = query.get('status') ?? '';
	const filter: Filter = isFilter(status) ? status : 'active';
	const q = query.get('q') ?? '';
	const term = normalize(q);
	const id = query.get('request');
	const deck = query.get('deck');
	const file = query.get('file');
	// 같은 id의 다른 덱이 검색에서 빠져도 자동으로 대상을 정하지 않는다.
	const candidates = rows.filter((row) => id
		? row.id === id && (deck === null || (row.deck ?? '') === deck)
		: row.id === null && row.file === file);
	const found = rows.filter((row) => {
		const entry = row.request;
		return !term || normalize([row.file, groupName(row), placeName(row), entry && targetName(entry.target), entry && objectTerms(entry.target), entry?.text, entry?.reply,
			positionNotice(row), positionNotice(row, 'summary'), ...row.issues.map((issue) => issue.message), entry ? '' : row.raw].join(' ')).includes(term);
	});
	const isFresh = (row: RequestRow) => row.request?.status === 'done' && fresh.has(row.file) && filter !== 'open' && filter !== 'doing';
	// 주소로 바로 연 요청은 끝난 것이어도 보인다. 필터를 골랐으면 그 필터를 따른다.
	const linked = (row: RequestRow) => !isFilter(status) && candidates.length === 1 && row === candidates[0];
	const matches = found.filter((row) => within(filter, row.request?.status) || isFresh(row) || linked(row));
	const counts = Object.fromEntries(Object.keys(filters).map((name) =>
		[name, isFilter(name) ? found.filter((row) => within(name, row.request?.status)).length : 0]));
	// 제목이 같은 덱도 따로 묶는다. 덱을 앞에 두고 참고·애셋·테마가 뒤따른다.
	const groups = Map.groupBy(matches, (row) => {
		if (isFresh(row)) return FRESH;
		const deck = deckOf(row);
		return deck === null ? groupName(row) : 'decks/' + deck;
	});
	const place = (row: RequestRow) => deckOf(row) === null ? sections.indexOf(groupName(row)) : -1;
	const sorted = [...groups].sort(([one, [a]], [two, [b]]) => Number(two === FRESH) - Number(one === FRESH) || place(a) - place(b) || groupName(a).localeCompare(groupName(b)) || a.file.localeCompare(b.file));
	for (const [, group] of sorted) group.sort((a, b) => (b.request ? Date.parse(b.request.at) : 0) - (a.request ? Date.parse(a.request.at) : 0) || a.file.localeCompare(b.file));
	const selected = candidates.length === 1 ? matches.find((row) => row === candidates[0]) : undefined;
	return { q, filter, counts, groups: sorted, count: matches.length, selected, ambiguous: candidates.length > 1 };
}

export function listSearch(search: string, row?: RequestRow, change?: { q: string } | { status: string }): '' | `?${string}` {
	const params = new URLSearchParams(search);
	for (const key of ['request', 'deck', 'file']) params.delete(key);
	if (row?.id) {
		params.set('request', row.id);
		params.set('deck', row.deck ?? '');
	} else if (row) params.set('file', row.file);
	if (change && 'q' in change) {
		if (change.q) params.set('q', change.q);
		else params.delete('q');
	}
	if (change && 'status' in change) {
		if (change.status !== 'active') params.set('status', change.status);
		else params.delete('status');
	}
	return params.size ? `?${params}` : '';
}

/** 원본의 경로는 형식이 맞는 요청만 현재 작업 공간의 목록에서 연다. 글에 적힌 바깥 주소를 따라가지 않는다. */
export function relatedSearch(text: string) {
	const path = /^\[관련 요청\] (\S+)$/m.exec(text)?.[1];
	const link = path && parseRequestPath(path);
	return link ? new URLSearchParams({ request: link.id, deck: link.deck ?? '' }).toString() : null;
}

/** 저장한 그림에서 화면에 필요한 선택값만 복원한다. 매체의 경로나 세대 번호를 이동할 주소로 쓰지 않는다. */
function pictureQuery(target: RequestTargetJson, params: URLSearchParams) {
	if (!('focus' in target) || !target.focus?.picture) return;
	const { picture, canvas, progress } = target.focus;
	if ('theme' in target) {
		const theme = /^theme:([^:]*):(\d+):/.exec(picture);
		if (!theme) return;
		params.set('large', '1');
		params.set('stop', theme[2]);
		if (theme[1]) params.set('deck', theme[1]);
	} else if ('scene' in target) {
		const scene = /^scene:([^:]*):\d+\/\d+:([01]):/.exec(picture);
		if (!scene) return;
		if (scene[1]) params.set('theme', scene[1]);
		params.set('ratio', canvas.w * 10 === canvas.h * 16 ? '16:10' : '16:9');
		if (progress !== undefined) params.set('progress', String(progress));
		if (scene[2] === '1') params.set('solo', '1');
	} else if ('item' in target) {
		const page = sourceSheet(picture);
		if (page && !(page.key === 'sheet' && target.piece?.startsWith('page-'))) params.set(page.key, page.value);
	}
}

/** 그림을 정할 수 있는 요청에서만 곧장 가리켜 쓴다. 덱의 컴포넌트 이름만으로는 슬라이드를 정할 수 없다. */
export function pointRequestHref(row: RequestRow, base: string, canCreate: boolean) {
	if (!canCreate || !row.request) return null;
	const { target } = row.request;
	const picture = row.deck === null ? 'focus' in target && target.focus : 'segment' in target;
	return picture ? targetHref(row, base, 'related') : null;
}

/** 현재 주소와 관련 요청은 그림이 달라져도 연다. 번호만 같은 그림에서 연다. */
export function targetHref(row: RequestRow, base: string, action?: number | 'related') {
	if (!row.request || !row.id || !canOpenTarget(row) || (typeof action === 'number' && !canUsePosition(row))) return null;
	const { target } = row.request;
	const root = base + (row.workspace === null ? '' : '/w/' + encodeURIComponent(row.workspace));
	const params = new URLSearchParams();
	if ('library' in target) return root + '/library';
	let path: string;
	if (row.deck !== null) path = '/decks/' + encodeURIComponent(row.deck) + '/edit';
	else if ('scene' in target) {
		path = '/scenes';
		params.set('scene', target.scene);
		if (!target.focus && !action) return root + path + '?' + params;
	} else if ('item' in target) {
		path = target.item.startsWith('asset-') ? '/assets' : '/library';
		params.set('item', target.item);
		if (target.piece) params.set('piece', target.piece);
	} else if ('theme' in target) {
		path = '/themes';
		params.set('theme', target.theme);
	} else if ('set' in target) {
		path = '/library';
		params.set('set', target.set);
	} else return null;
	params.set('request', row.id);
	pictureQuery(target, params);
	if (action === 'related') params.set('related', '1');
	else if (action) params.set('mark', String(action));
	return root + path + '?' + params;
}
