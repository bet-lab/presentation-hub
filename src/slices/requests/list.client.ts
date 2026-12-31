/** 목록은 서버가 판독한 행만 사용한다. 주소는 다른 작업 공간의 파일을 읽는 데 쓰지 않는다. */
import type { RequestPerson, RequestRow } from './response.client.ts';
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

/** 검색과 무관하게 전체 목록에서 같은 이름을 가린다. 같은 이름 안의 순번은 응답 행 순서에 의존하지 않는다. */
function distinct(names: Map<string, string>, deck = false) {
	const result = new Map<string, string>();
	for (const entries of Map.groupBy(names, ([, name]) => normalize(name)).values()) {
		entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
		entries.forEach(([id, name], i) => {
			result.set(id, entries.length === 1 ? name : deck ? `${name} (${id})` : `${name} · ${i + 1}`);
		});
	}
	return [...result].sort(([, a], [, b]) => a.localeCompare(b, 'ko'));
}

/** 계정과 덱의 실제 식별값은 'me', 'none' 등 선택 칸에서만 쓰는 값과 겹칠 수 있다. */
const byId = (id: string) => 'id:' + id;
/** 요청자 기록 없는 파일과 로컬에서 남긴 요청은 별개의 조건이다. */
const personKey = ({ requester }: RequestRow) => !requester ? 'unknown' : requester.id === 'local' ? 'local' : byId(requester.id);
/** 읽지 못한 파일에도 폴더가 가리키는 덱을 쓴다. */
const deckKey = (row: RequestRow) => {
	const id = deckOf(row);
	return id === null ? 'none' : byId(id);
};

/** 제목을 모르는 파일은 같은 덱의 다른 행에서 찾고, 접속자의 현재 이름은 과거 이름에 앞선다. */
function options(rows: readonly RequestRow[], viewer: RequestPerson | null, requester: string, deckFilter: string) {
	const people = new Map<string, string>();
	const legacy = new Map<string, string>();
	const titles = new Map<string, string>();
	for (const row of rows) {
		const deck = deckOf(row);
		if (deck !== null && (row.place?.deck || !titles.has(deck))) titles.set(deck, row.place?.deck || deck);
		if (row.requester?.source) legacy.set(row.requester.id, row.requester.name.normalize('NFC'));
		else if (row.requester && row.requester.id !== 'local') people.set(row.requester.id, row.requester.name);
	}
	if (viewer) people.set(viewer.id, viewer.name);
	// 고치기만 한 사람은 요청자 목록에 넣지 않되, 이름이 같으면 요청자와 함께 순번을 매긴다.
	const askers = new Set(people.keys());
	for (const { lastEditor } of rows) {
		if (lastEditor && lastEditor.id !== 'local' && !people.has(lastEditor.id)) people.set(lastEditor.id, lastEditor.name);
	}
	const names = new Map(distinct(people));
	const requesters = new Map([['', '요청자 전체'], ['me', viewer ? `나 (${names.get(viewer.id)})` : '나']]);
	for (const [id, name] of names) {
		// 다른 사람이 공유한 특정 계정 링크는 그 사람이 내 계정이어도 '나'로 바꾸지 않는다.
		if (askers.has(id) && (id !== viewer?.id || requester === byId(id))) requesters.set(byId(id), name);
	}
	// 같은 옛 이름의 두 출처는 한 조건으로 찾되, 동명 계정의 순번은 그대로 둔다.
	for (const [id, name] of [...legacy].sort(([, a], [, b]) => a.localeCompare(b, 'ko'))) {
		requesters.set(byId(id), '옛 요청 · ' + name);
	}
	requesters.set('local', '로컬 작성');
	requesters.set('unknown', '기록 없음');
	if (!requesters.has(requester)) requesters.set(requester, '목록에 없는 요청자');
	const decks = new Map([['', '덱 전체']]);
	for (const [id, title] of distinct(titles, true)) decks.set(byId(id), title);
	decks.set('none', '덱 없음');
	if (!decks.has(deckFilter)) decks.set(deckFilter, '목록에 없는 덱');
	// 검색어와 달리 이름은 대소문자와 공백까지 일치해야 한다. 확인된 계정끼리는 식별값만 본다.
	const currentName = viewer?.name.normalize('NFC');
	const mine = ({ requester }: RequestRow) => !!viewer && (requester?.source
		? requester.name.normalize('NFC') === currentName : requester?.id === viewer.id);
	/** 이름으로 내 요청에 넣어도 작성자 자리에는 실제로 확인한 근거를 남긴다. */
	function author(row: RequestRow) {
		const person = row.requester;
		if (person?.source) return person.name.normalize('NFC') + (person.source === 'git' ? ' · Git 기록' : ' · 직접 지정');
		return requesters.get(mine(row) ? 'me' : personKey(row)) ?? '기록 없음';
	}
	const editor = ({ lastEditor }: RequestRow) => lastEditor &&
		(lastEditor.id === viewer?.id ? requesters.get('me') : names.get(lastEditor.id) ?? lastEditor.name);
	const context = (row: RequestRow) => deckOf(row) === null ? groupName(row) : '덱 · ' + decks.get(deckKey(row));
	return { mine, author, editor, context, requesters, decks };
}

/** 상세에서 본 뒤에도 fresh는 유지하고, 실제 미확인 수만 unread에서 다시 센다. */
type Inbox = { viewer?: RequestPerson | null; unread?: ReadonlySet<string> };
const priority = ['my-fresh', 'pending', 'slide', 'deck', FRESH];
/** 링크가 가리키는 한 줄은 검색 결과나 건수에 넣지 않고 따로 보여 준다. */
export const OUTSIDE = 'outside';

/** 주소와 파일 전체에서 선택 항목을 먼저 찾는다. 기본 보기에서만 관계 있는 줄을 위로 옮긴다. */
export function requestView(rows: readonly RequestRow[], search: string, fresh: ReadonlySet<string> = new Set(),
	{ viewer = null, unread = fresh }: Inbox = {}) {
	const query = new URLSearchParams(search);
	const status = query.get('status') ?? '';
	const filter: Filter = isFilter(status) ? status : 'active';
	const q = query.get('q') ?? '';
	const term = normalize(q);
	const requester = query.get('requester') ?? '';
	const deckFilter = query.get('deckFilter') ?? '';
	const choices = options(rows, viewer, requester, deckFilter);
	const { mine, author, context } = choices;
	const filtered = !!(q || requester || deckFilter || filter !== 'active');
	const personalized = !!viewer && !filtered;
	const id = query.get('request');
	const deck = query.get('deck');
	const file = query.get('file');
	// 같은 id의 다른 덱이 검색에서 빠져도 자동으로 대상을 정하지 않는다.
	const candidates = rows.filter((row) => id
		? row.id === id && (deck === null || (row.deck ?? '') === deck)
		: row.id === null && row.file === file);
	const linked = candidates.length === 1 ? candidates[0] : undefined;
	const scope = rows.filter((row) => {
		if (deckFilter && deckFilter !== deckKey(row)) return false;
		const entry = row.request;
		return !term || normalize([row.file, groupName(row), placeName(row), entry && targetName(entry.target), entry && objectTerms(entry.target), entry?.text, entry?.reply,
			positionNotice(row), positionNotice(row, 'summary'), ...row.issues.map((issue) => issue.message), entry ? '' : row.raw, author(row)].join(' ')).includes(term);
	});
	const isUnread = (row: RequestRow) => row.request?.status === 'done' && unread.has(row.file);
	const myUnread = scope.filter((row) => mine(row) && isUnread(row)).length;
	const found = scope.filter((row) => !requester || (requester === 'me' ? mine(row) : requester === personKey(row)));
	const isFresh = (row: RequestRow) => row.request?.status === 'done' && fresh.has(row.file) && filter !== 'open' && filter !== 'doing';
	const matches = found.filter((row) => within(filter, row.request?.status) || isFresh(row) || (!isFilter(status) && row === linked));
	const legacyMatch = (personalized || requester === 'me') && matches.some((row) => row.requester?.source && mine(row));
	const counts = Object.fromEntries(Object.keys(filters).map((name) =>
		[name, isFilter(name) ? found.filter((row) => within(name, row.request?.status)).length : 0]));
	const groups = Map.groupBy(matches, (row) => {
		if (personalized && row.request && (isFresh(row) || row.request.status !== 'done')) {
			if (mine(row)) return isFresh(row) ? 'my-fresh' : 'pending';
			if (row.recentEdit) return row.recentEdit;
		}
		if (isFresh(row)) return FRESH;
		const deck = deckOf(row);
		return deck === null ? groupName(row) : 'decks/' + deck;
	});
	const rank = (key: string) => priority.includes(key) ? priority.indexOf(key) : priority.length + 1 + sections.indexOf(key);
	const sorted = [...groups].sort(([one, [a]], [two, [b]]) =>
		rank(one) - rank(two) || groupName(a).localeCompare(groupName(b)) || a.file.localeCompare(b.file));
	for (const [, group] of sorted) group.sort((a, b) => (b.request ? Date.parse(b.request.at) : 0) - (a.request ? Date.parse(a.request.at) : 0) || a.file.localeCompare(b.file));
	const selected = linked && matches.includes(linked) ? linked : undefined;

	/** 여러 덱을 섞은 묶음에서는 각 줄에 덱을 붙인다. 읽은 답이 섞이면 남은 수와 전체 크기를 구별한다. */
	function heading(key: string, group: RequestRow[]) {
		const count = group.length + '건';
		if (key === OUTSIDE) return { title: '조건 밖의 요청', count, mixed: true };
		if (key === 'pending') return { title: '내 미완료 요청', count, mixed: true };
		if (key === 'slide' || key === 'deck') return { title: key === 'slide' ? '내가 최근 편집한 슬라이드' : '내가 최근 편집한 덱', count, mixed: true };
		if (key !== FRESH && key !== 'my-fresh') return { title: context(group[0]), count, mixed: false };
		const left = group.filter(isUnread).length;
		if (!left) return { title: '방금 확인한 답', count: '모두 읽음', mixed: true };
		if (left < group.length) return { title: '이번에 받은 답', count: `새 답 ${left}건`, mixed: true };
		const own = key === 'my-fresh' || requester === 'me';
		const title = own ? '내 새 답' : requester ? '새 답' : groups.has('my-fresh') || groups.has('slide') || groups.has('deck') ? '그 밖의 새 답' : '모두의 새 답';
		return { title, count, mixed: true };
	}
	return { ...choices, q, requester, deckFilter, filter, counts, groups: sorted, count: matches.length, selected,
		outside: selected ? undefined : linked, ambiguous: candidates.length > 1, myUnread, legacyMatch, heading,
		received: requester === 'me' && filter === 'done', filtered };
}

/** 선택과 검색 조건은 같은 주소에 두되 상세의 덱을 바꾸어도 목록의 덱은 보존한다. */
export function listSearch(search: string, row?: RequestRow, change: { q?: string; status?: string; requester?: string; deckFilter?: string } = {}): '' | `?${string}` {
	const params = new URLSearchParams(search);
	for (const key of ['request', 'deck', 'file']) params.delete(key);
	if (row?.id) {
		params.set('request', row.id);
		params.set('deck', row.deck ?? '');
	} else if (row) params.set('file', row.file);
	for (const [key, value] of Object.entries(change)) {
		if (!value || (key === 'status' && value === 'active')) params.delete(key);
		else params.set(key, value);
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
		else {
			// 견본은 말과 비율까지 같아야 표시한 그림이다. 테마의 기본 말과 다르게 골라 남겼을 수 있어 한국어도 적는다.
			params.set('lang', picture.endsWith(':en') ? 'en' : 'ko');
			if (canvas.h === 800) params.set('height', '800');
		}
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
