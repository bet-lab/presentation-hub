/** 목록은 서버가 판독한 행만 사용한다. 주소는 다른 작업 공간의 파일을 읽는 데 쓰지 않는다. */
import type { RequestRow } from './request.client.ts';
import { objectName } from './object.values.ts';
import { formatReference, type RequestJson, type RequestTargetJson } from './request.wire.ts';

export const statusNames = { open: '열림', doing: '진행 중', done: '완료' };
export const filters = { all: '전체', active: '미완료', ...statusNames };

const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short' });
/** 파일의 시각은 UTC라 앞의 열 글자만 쓰면 오전 9시 전에 남긴 요청이 전날로 보인다. 허브의 다른 화면처럼 한국 날짜로 바꾼다. */
export const requestDay = (at: string) => day.format(new Date(at));

/** row는 편집을 시작할 때의 판이다. 그 뒤 도착한 변경 위에 저장하지 않는다. */
export type ReplyDraft = { row: RequestRow; status: RequestJson['status']; reply: string; saving: boolean; error: string };

export function replyChanged({ row, status, reply, saving }: ReplyDraft) {
	return saving || status !== row.request?.status || reply !== (row.request.reply ?? '');
}

export function targetName(target: RequestTargetJson) {
	if ('scene' in target) return '장면 ' + target.scene;
	if (!('segment' in target)) return formatReference(target);
	const { segment, beat, region, object } = target;
	const parts = ['구간 ' + segment];
	if (beat !== undefined) parts.push(`멈춤점 ${beat}`);
	if (object) parts.push(objectName(object));
	if (region) parts.push(`영역 ${region.x}, ${region.y} · ${region.w} × ${region.h}`);
	return parts.join(' · ');
}

const normalize = (s: string) => s.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ');

export function requestView(rows: readonly RequestRow[], search: string) {
	const query = new URLSearchParams(search);
	const status = query.get('status') ?? '';
	const filter = Object.hasOwn(filters, status) ? status : 'all';
	const q = query.get('q') ?? '';
	const term = normalize(q);
	const id = query.get('request');
	const deck = query.get('deck');
	const file = query.get('file');
	// 같은 id의 다른 덱이 검색에서 빠져도 자동으로 대상을 정하지 않는다.
	const candidates = rows.filter((row) => id
		? row.id === id && (deck === null || (row.deck ?? '') === deck)
		: row.id === null && row.file === file);
	const matches = rows.filter((row) => {
		const entry = row.request;
		if (filter === 'active' ? !entry || entry.status === 'done' : filter !== 'all' && entry?.status !== filter) return false;
		if (!term) return true;
		return normalize([row.file, entry && targetName(entry.target), entry?.text, entry?.reply,
			...row.issues.map((issue) => issue.message), entry ? '' : row.raw].join(' ')).includes(term);
	});
	const groups = Map.groupBy(matches, (row) => row.deck ?? /^decks\/([^/]+)\//.exec(row.file)?.[1] ?? null);
	const sorted = [...groups].sort(([a], [b]) => a === null ? 1 : b === null ? -1 : a.localeCompare(b));
	for (const [, group] of sorted) group.sort((a, b) => (b.request ? Date.parse(b.request.at) : 0) - (a.request ? Date.parse(a.request.at) : 0) || a.file.localeCompare(b.file));
	const selected = candidates.length === 1 ? matches.find((row) => row === candidates[0]) : undefined;
	return { q, filter, groups: sorted, count: matches.length, selected, ambiguous: candidates.length > 1 };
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
		if (change.status !== 'all') params.set('status', change.status);
		else params.delete('status');
	}
	return params.size ? `?${params}` : '';
}

export function targetHref(row: RequestRow, base: string) {
	if (!row.request || !row.id || row.issues.length) return null;
	const { target } = row.request;
	const root = base + (row.workspace === null ? '' : '/w/' + encodeURIComponent(row.workspace));
	const params = new URLSearchParams();
	let path: string;
	if (row.deck !== null) path = '/decks/' + encodeURIComponent(row.deck) + '/edit';
	else if ('item' in target) {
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
	return root + path + '?' + params;
}
