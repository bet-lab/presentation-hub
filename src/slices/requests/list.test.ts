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
