/** 목록의 위치, 개인화 순서와 주소를 통한 선택 복원을 확인한다. */
import { expect, it } from 'vitest';
import { listSearch, pointRequestHref, relatedSearch, requestDay, requestView, targetHref } from './list.client.ts';
import { groupName, targetName } from './place.client.ts';
import type { RequestRow } from './request.client.ts';
import { requestPath, type RequestTargetJson } from './request.wire.ts';

const id = '467dbaed-428b-4d02-82e5-65276f8ddb56';
function row(deck: string | null, target: RequestTargetJson): RequestRow {
	const file = requestPath(deck, id);
	if (!file) throw new Error('잘못된 파일 이름');
	return {
		workspace: 'draft', deck, file, id, raw: '', etag: '', issues: [],
		request: { id, at: '2026-12-22T00:00:00Z', text: '  경계를\n짚어 주세요. ', target, status: 'doing' }
	};
}
const demo = row('demo', { segment: 'intro', beat: 0.4 });
const copy = row('copy', { scene: 'title' });
const reference = row(null, { item: 'deck-cellular-automata', piece: 'page-1' });
const rows = [demo, copy, reference];

it('덱과 참고에 같은 번호가 있어도 주소로 원래 행만 복원한다', () => {
	for (const entry of rows) {
		const query = listSearch('?status=active', entry);
		expect(requestView(rows, query).selected).toBe(entry);
		expect(requestView(rows, listSearch(query)).selected).toBeUndefined();
		expect(requestView(rows, listSearch(query, undefined, { status: 'done' })).count).toBe(0);
	}
	expect(requestView(rows, '?request=' + id + '&q=intro').ambiguous).toBe(true);
	expect(requestView([demo], '?request=' + id).selected).toBe(demo);
	expect(requestView([demo], listSearch('', copy)).selected).toBeUndefined();
});

it.each([
	['2026-12-21T23:30:00.000Z', '2026-12-22'], ['2026-12-22T14:59:59Z', '2026-12-22'], ['2026-12-22T15:00:00Z', '2026-12-23'],
	['2026-12-22T00:30:00+09:00', '2026-12-22']
])('%s에 남긴 요청은 한국 날짜 %s로 보인다', (at, day) => {
	expect(requestDay(at)).toBe(day);
});

it('미완료에는 열림과 진행 중만, 검색에는 답과 정규화한 한글도 들어간다', () => {
	const done = row('pages', { scene: 'title' });
	const open = row('open', { scene: 'title' });
	if (!done.request || !open.request) throw new Error('요청이 필요합니다.');
	done.request = { ...done.request, status: 'done', reply: '범례를 옮겼습니다.' };
	open.request = { id, target: open.request.target, text: open.request.text, at: open.request.at, status: 'open' };
	const all = [demo, done, open];
	expect(requestView(all, '?status=active').count).toBe(2);
	expect(requestView(all, '?status=done&q=범례').count).toBe(1);
	expect(requestView(all, '?status=all&q=' + '경계를 짚어'.normalize('NFD')).count).toBe(3);
	expect(requestView(all, '?status=unknown').count).toBe(2);
});

it('대상마다 같은 작업 공간과 번호를 유지한다', () => {
	const root = '/hub/w/draft';
	const shared = row(null, { scene: 'chart--bars' });
	expect(groupName(shared)).toBe('공용 컴포넌트');
	expect(targetHref(shared, '/hub')).toBe(root + '/scenes?scene=chart--bars');
	expect(targetHref(demo, '/hub')).toBe(root + '/decks/demo/edit?request=' + id);
	expect(targetHref({ ...copy, workspace: null }, '')).toBe('/decks/copy/edit?request=' + id);
	expect(targetHref(reference, '/hub')).toBe(root + '/library?item=deck-cellular-automata&piece=page-1&request=' + id);
	expect(targetHref(row(null, { item: 'asset-rule-90' }), '/hub')).toBe(root + '/assets?item=asset-rule-90&request=' + id);
	expect(targetHref(row(null, { set: 'reading-patterns' }), '/hub')).toBe(root + '/library?set=reading-patterns&request=' + id);
	expect(targetHref(row(null, { library: true }), '/hub')).toBe(root + '/library');
	expect(targetHref(row(null, { theme: 'night-field' }), '/hub')).toBe(root + '/themes?theme=night-field&request=' + id);
	const region = { x: 0, y: 1, w: 4.5, h: 6 };
	expect(targetName({ segment: 'a', beat: 0.4, region })).toContain('0.4 · 영역 0, 1 · 4.5 × 6');
	expect(targetName({ segment: 'a', region, object: { name: '막대', id: '2' } })).toBe('슬라이드 a · 막대 2 · 영역 0, 1 · 4.5 × 6');
});

it('대상 소실과 형식 오류를 검색하고 원문을 다시 열되 대상으로 이동하지 않는다', () => {
	const issues = [{ file: demo.file, message: '슬라이드가 없습니다.', path: '/target', rule: 'segment' }];
	const missing = { ...demo, issues };
	const broken = { ...missing, file: 'decks/demo/requests/bad.json', deck: null, id: null, request: null, raw: '오류' };
	const all = [missing, broken];
	expect(requestView(all, '?q=없습니다').count).toBe(2);
	expect(requestView(all, '?q=오류').count).toBe(1);
	expect(requestView(all, listSearch('', broken)).selected).toBe(broken);
	expect(requestView(all, '').groups.map(([, group]) => groupName(group[0]))).toEqual(['덱 · demo']);
	expect(targetHref(broken, '')).toBeNull();
	expect(targetHref(missing, '')).toBeNull();
	expect(pointRequestHref(missing, '/hub', true)).toBeNull();
	expect(pointRequestHref(broken, '/hub', true)).toBeNull();
});

it('가리켜 적기는 쓸 수 있는 슬라이드와 표시가 있는 그림에서만 별개 요청을 연다', () => {
	expect(pointRequestHref(demo, '/hub', true)).toBe('/hub/w/draft/decks/demo/edit?request=' + id + '&related=1');
	expect(pointRequestHref(demo, '/hub', false)).toBeNull();
	for (const entry of [copy, reference, row(null, { scene: 'chart' }), row(null, { theme: 'ink' }),
		row(null, { library: true }), row(null, { set: 'examples' })]) {
		expect(pointRequestHref(entry, '', true)).toBeNull();
	}
});

it('같은 수를 가진 두 물체 중 이름과 원본 위치로 찾은 물체의 번호로 이동한다', () => {
	const region = { x: 10, y: 10, w: 40, h: 40 };
	const marks = [1, 2].map((n) => ({
		n, region, object: { name: '점', data: { 계열: '규칙 30', 범주: (20 * n) + '세대', 값: '52.7' }, from: '/values/0/' + n }
	}));
	const marked = { ...row('demo', { segment: 'chart', marks }), place: { stop: 1, samePicture: true } };
	expect(requestView([marked], '?q=40세대').count).toBe(1);
	expect(requestView([marked], '?q=/values/0/2').count).toBe(1);
	expect(targetHref(marked, '/hub', 2)).toBe('/hub/w/draft/decks/demo/edit?request=' + id + '&mark=2');
	expect(targetHref(marked, '/hub', 'related')).toBe('/hub/w/draft/decks/demo/edit?request=' + id + '&related=1');
	const focus = { canvas: { w: 1280, h: 720 }, progress: 0.6, marks };
	expect(targetHref(row(null, { scene: 'chart', focus }), '', 1)).toBe('/w/draft/scenes?scene=chart&request=' + id + '&mark=1');
});

it('비슬라이드의 실제 장면이나 쪽을 열되 그림 파일 주소 자체는 URL에 넘기지 않는다', () => {
	const marks = [{ n: 1, region: { x: 0, y: 0, w: 1, h: 1 } }];
	const focus = { canvas: { w: 1280, h: 800 }, progress: 0.6, marks };
	const samples: [RequestTargetJson, string][] = [
		[{ scene: 'chart', focus: { ...focus, picture: 'scene:ink:1280/800:1:abc' } }, 'theme=ink&ratio=16%3A10&progress=0.6&solo=1'],
		[{ theme: 'ink', focus: { ...focus, picture: 'theme:slides:12:abc:def' } }, 'large=1&stop=12&deck=slides'],
		[{ theme: 'ink', focus: { ...focus, picture: 'theme::11:abc:def:en' } }, 'large=1&stop=11&lang=en&height=800'],
		[{ theme: 'ink', focus: { ...focus, canvas: { w: 1280, h: 720 }, picture: 'theme::11:abc:def' } }, 'large=1&stop=11&lang=ko&'],
		[{ item: 'deck-cellular', focus: { ...focus, picture: 'page:4:/image.png' } }, 'sheet=4'],
		[{ item: 'asset-picture', focus: { ...focus, picture: 'capture:7:/original.png' } }, 'capture=7']
	];
	for (const [target, query] of samples) {
		const entry = row(null, target);
		const url = targetHref(entry, '', 1);
		expect(url).toContain(query);
		expect(url).not.toContain('png');
		expect(pointRequestHref(entry, '', true)).toBe(url?.replace('&mark=1', '&related=1'));
		expect(pointRequestHref(entry, '', false)).toBeNull();
	}
});

it('관련 요청은 원래 작업 공간 안의 실제 요청 파일로만 연결하고 외부 주소나 덱이 없는 경로는 버린다', () => {
	expect(relatedSearch('다른 글\n\n[관련 요청] ' + demo.file)).toBe('request=' + id + '&deck=demo');
	expect(relatedSearch('원본\n\n[관련 요청] ' + reference.file)).toBe('request=' + id + '&deck=');
	expect(relatedSearch('[관련 요청] https://other.example/' + demo.file)).toBeNull();
	expect(relatedSearch('[관련 요청] decks/../requests/' + id + '.json')).toBeNull();
});

const viewer = { id: 'one', name: '지민' };
const other = { id: 'two', name: '지민' };
/** 덱 복사로 같은 번호가 생긴 요청도 파일과 요청자별로 구별해야 한다. */
function answered(deck: string, requester = viewer): RequestRow {
	const source = row(deck, { segment: 'intro' });
	if (!source.request) throw new Error('요청이 필요합니다.');
	return { ...source, requester, place: { deck: '발표' }, request: { ...source.request, status: 'done', reply: '범례\n둘째 줄' } };
}

it('동명이인과 동명 덱을 구분하고 ‘나’ 링크는 여는 사람 기준으로 판독한다', () => {
	const one = answered('none');
	const two = answered('two', other);
	const both = [one, two];
	const query = listSearch('?q=범례', undefined, { requester: 'me', status: 'done' });
	const a = requestView(both, query, new Set(), { viewer });
	expect(a.count).toBe(1);
	expect(a.groups[0][1]).toEqual([one]);
	expect(a.author(one)).not.toBe(a.author(two));
	expect(a.requesters.get('me')).toContain('나 (지민');
	expect(a.requesters.get('id:two')).toContain('지민');
	expect(a.decks.get('id:none')).toBe('발표 (none)');
	expect(a.decks.get('id:two')).toBe('발표 (two)');
	expect(requestView(both, query, new Set(), { viewer: other }).groups[0][1]).toEqual([two]);
	expect(requestView(both, query).count).toBe(0);
	expect(requestView(both, '?status=done&requester=id:two').groups[0][1]).toEqual([two]);
});

/** 같은 옛 이름은 기록 출처와 한글 조합 방식이 달라도 한 주소를 쓴다. */
function legacy(name: string, source: 'git' | 'assigned', digit = 'a') {
	return { id: 'legacy:' + digit.repeat(64), name, source };
}

it('옛 요청은 출처를 유지하며 이름이 맞으면 내 새 답·미완료에 넣고 동명 계정과 순번은 구별한다', () => {
	const git = answered('git', legacy(viewer.name.normalize('NFD'), 'git'));
	const assigned = { ...demo, requester: legacy(viewer.name, 'assigned'), recentEdit: 'slide' as const };
	const theirs = answered('theirs', other);
	const mine = answered('mine');
	const list = [theirs, assigned, git, mine];
	const fresh = new Set([git.file, theirs.file]);
	const view = requestView(list, '', fresh, { viewer });
	expect(view.groups).toEqual([['my-fresh', [git]], ['pending', [assigned]], ['fresh', [theirs]]]);
	expect(view.myUnread).toBe(1);
	expect(view.author(git)).toBe('지민 · Git 기록');
	expect(view.author(assigned)).toBe('지민 · 직접 지정');
	expect(view.author(mine)).toBe('나 (지민 · 1)');
	expect(view.author(theirs)).toBe('지민 · 2');
	expect(view.legacyMatch).toBe(true);
	const received = requestView(list, '?requester=me&status=done', fresh, { viewer });
	expect(received.groups.flatMap(([, group]) => group)).toEqual([git, mine]);
	expect(received.myUnread).toBe(1);
	expect(received.legacyMatch).toBe(true);
	expect(requestView(list, '?requester=me&status=done&deckFilter=id:mine', fresh, { viewer }).legacyMatch).toBe(false);
	expect(requestView(list, '?requester=id:one&status=all', fresh, { viewer }).groups[0][1]).toEqual([mine]);
});

it('마지막 수정자도 동명 계정이면 요청자와 같은 순번으로 구별하고, 고치기만 한 사람은 요청자 목록에 넣지 않는다', () => {
	const edited = { ...answered('edited'), lastEditor: other };
	const view = requestView([edited], '?status=all', new Set(), { viewer: null });
	expect(view.author(edited)).toBe('지민 · 1');
	expect(view.editor(edited)).toBe('지민 · 2');
	expect([...view.requesters.keys()]).not.toContain('id:' + other.id);
	expect(requestView([edited], '', new Set(), { viewer: other }).editor(edited)).toBe('나 (지민 · 2)');
	const here = { ...edited, lastEditor: { id: 'local', name: '이 기기' } };
	expect(view.editor(here)).toBe('이 기기');
	expect(view.editor(answered('mine'))).toBeUndefined();
});

it('옛 이름 하나로 두 출처만 찾고, 접속자를 몰라도 같은 주소에서 실명을 노출하지 않는다', () => {
	const git = answered('git', legacy(viewer.name, 'git'));
	const assigned = { ...demo, requester: legacy(viewer.name, 'assigned') };
	const list = [git, assigned, answered('theirs', other), answered('mine')];
	const view = requestView(list, '', new Set(), { viewer });
	const labels = [...view.requesters].filter(([, name]) => name === '옛 요청 · 지민');
	expect(labels).toHaveLength(1);
	const query = listSearch('', undefined, { requester: labels[0][0], status: 'all' });
	expect(decodeURIComponent(query)).not.toContain(viewer.name);
	for (const account of [viewer, null]) {
		const filtered = requestView(list, query, new Set(), { viewer: account });
		expect(filtered.groups.flatMap(([, group]) => group)).toEqual(expect.arrayContaining([git, assigned]));
		expect(filtered.count).toBe(2);
		expect(filtered.legacyMatch).toBe(false);
	}
	expect(requestView(list, '?requester=me&status=all').count).toBe(0);
});

it('검색용 대소문자·공백 보정은 옛 이름을 내 요청으로 판정할 때 적용하지 않는다', () => {
	const account = { ...viewer, name: 'Ji 민' };
	const list = ['ji 민', 'Ji  민', 'Ji 민'.normalize('NFD')].map((name, i) => answered('deck-' + i, legacy(name, 'git', String(i))));
	const view = requestView(list, '?requester=me&status=done', new Set(), { viewer: account });
	expect(view.groups.flatMap(([, group]) => group)).toEqual([list[2]]);
});

it('접속자를 모르면 편집 기록을 무시하고 로컬 작성, 기록 없음과 읽을 수 없는 파일을 따로 찾는다', () => {
	const local = { ...reference, requester: { id: 'local', name: '지민' } };
	const broken = { ...demo, file: 'decks/demo/requests/bad.json', deck: null, id: null, request: null };
	const list: RequestRow[] = [local, broken, { ...copy, requester: viewer, recentEdit: 'slide' }];
	expect(requestView(list, '').groups.some(([key]) => key === 'slide')).toBe(false);
	expect(requestView(list, '?requester=local&deckFilter=none').groups[0][1]).toEqual([local]);
	const scope = '?requester=unknown&deckFilter=id%3Ademo';
	expect(requestView(list, scope).groups[0][1]).toEqual([broken]);
	expect(requestView(list, listSearch(scope, broken)).selected).toBe(broken);
	expect(requestView(list, '?requester=me').count).toBe(0);
});

it('기본 목록은 내 새 답·내 미완료·최근 편집 슬라이드·덱 순으로 보이고 다른 새 답과 기록 없는 요청도 남긴다', () => {
	const mine = answered('one');
	const theirs = answered('two', other);
	const pending = { ...demo, requester: viewer, recentEdit: 'deck' as const };
	const slide = { ...copy, requester: other, recentEdit: 'slide' as const };
	const deck = { ...row('deck', { segment: 'intro' }), recentEdit: 'deck' as const };
	const list = [deck, theirs, pending, slide, reference, mine];
	const fresh = new Set([mine.file, theirs.file]);
	const groups = requestView(list, '', fresh, { viewer }).groups;
	expect(groups.flatMap(([, group]) => group)).toEqual([mine, pending, slide, deck, theirs, reference]);
	for (const search of [listSearch('', mine), '?status=active', '?status=unknown']) {
		const view = requestView(list, search, fresh, { viewer });
		expect(view.filtered).toBe(false);
		expect(view.groups).toEqual(groups);
	}
	for (const search of ['?q=경계', '?status=all', '?requester=id:two', '?deckFilter=id:copy']) {
		expect(requestView(list, search, fresh, { viewer }).groups).toEqual(requestView(list, search, fresh).groups);
	}
});

it('내가 받은 답에서 이번에 확인한 답만 모두 읽음으로 표시하고 전에 읽은 답은 덱에 남긴다', () => {
	const first = answered('one');
	const second = answered('two');
	const previous = answered('three');
	const fresh = new Set([first.file, second.file]);
	const received = (unread: Set<string>) => requestView([first, second, previous], '?requester=me&status=done', fresh, { viewer, unread });
	const partial = received(new Set([second.file]));
	expect(partial.heading(...partial.groups[0])).toMatchObject({ title: '이번에 받은 답', count: '새 답 1건' });
	const read = received(new Set());
	expect(read.groups).toEqual(partial.groups);
	expect(read.heading(...read.groups[0])).toMatchObject({ title: '방금 확인한 답', count: '모두 읽음' });
	expect(read.groups[1][1]).toEqual([previous]);
	expect(read.heading(...read.groups[1])).toMatchObject({ title: read.context(previous), count: '1건' });
});

it('검색·덱 안에서만 내 새 답을 세고 읽은 뒤에도 행을 옮기지 않으며 조건 밖 링크는 건수와 분리한다', () => {
	const mine = answered('one');
	const theirs = answered('two', other);
	const more = answered('three');
	const pending = { ...demo, requester: viewer };
	const list = [theirs, pending, more, mine];
	const fresh = new Set([theirs.file, mine.file, more.file]);
	const scope = '?q=' + encodeURIComponent('범례') + '&deckFilter=id%3Aone';
	const query = listSearch(scope + '&requester=id:two', undefined, { requester: 'me', status: 'done' });
	const before = requestView(list, query, fresh, { viewer });
	expect(before.counts).toEqual({ open: 0, doing: 0, done: 1, all: 1, active: 0 });
	expect(before.myUnread).toBe(1);
	expect(requestView(list, scope + '&requester=id:two', fresh, { viewer }).myUnread).toBe(1);
	expect(requestView(list, '?q=경계&status=doing', fresh, { viewer }).myUnread).toBe(2);
	expect(requestView(list, '?q=없음', fresh, { viewer }).myUnread).toBe(0);
	const after = requestView(list, query, fresh, { viewer, unread: new Set() });
	expect(after.groups).toEqual(before.groups);
	expect(after.myUnread).toBe(0);
	expect(after.heading(...after.groups[0]).count).toBe('모두 읽음');
	const link = listSearch(query, theirs);
	const outside = requestView(list, link, fresh, { viewer });
	expect(outside.outside).toBe(theirs);
	expect(outside.count).toBe(1);
	expect(listSearch(link)).toBe(query);
	expect(listSearch(link, undefined, { requester: '', status: 'active' })).toBe(scope);
	expect(requestView(list, query + '&request=' + id, fresh, { viewer }).ambiguous).toBe(true);
});

it('여러 계정·덱·상태·읽음 조합에서 개인화는 같은 파일을 한 번씩만 보여 준다', () => {
	let seed = 261;
	const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
	for (let i = 0; i < 60; i++) {
		const list = Array.from({ length: 15 }, (_, n): RequestRow => {
			const deck = 'talk-' + n;
			return {
				...(next() % 3 ? row(deck, { segment: 'intro' }) : answered(deck)),
				requester: [viewer, other, null, legacy(viewer.name, 'git'), legacy('가온', 'assigned', 'b')][next() % 5],
				recentEdit: ([undefined, 'deck', 'slide'] as const)[next() % 3]
			};
		});
		const fresh = new Set(list.filter(() => next() % 3).map(({ file }) => file));
		const view = requestView(list, '', fresh, { viewer });
		const files = view.groups.flatMap(([, group]) => group.map(({ file }) => file));
		expect(files.sort(), 'seed ' + seed).toEqual(list.filter((r) => r.request?.status !== 'done' || fresh.has(r.file)).map((r) => r.file).sort());
		expect(view.count).toBe(files.length);
	}
});
