/** 요청의 대상을 사람이 부르는 이름과 그림으로 바꾼다. 대상을 찾지 못하면 파일에 적힌 이름으로 물러난다. */
import { describe, expect, it } from 'vitest';
import { pointRequestHref, requestView, targetHref } from './list.client.ts';
import { groupName, numberSide, placeName, placePicture, positionNotice } from './place.client.ts';
import { requestPlaces } from './place.server.ts';
import type { RequestRow } from './request.client.ts';
import { requestPath, type RequestTargetJson } from './request.wire.ts';
import { readList } from './response.client.ts';

const id = '467dbaed-428b-4d02-82e5-65276f8ddb56';
const canvas = { w: 1280, h: 800 };
const segment = (id: string, title: string, at: number[]) => ({ id, scene: 'title', props: { title }, beats: at.map((value) => ({ at: value })) });
const talk = {
	id: 'talk', title: '여름 발표', canvas,
	segments: [segment('cover', '표지', []), segment('rules', '판의 규칙', [0.4, 0.8]), segment('end', '마무리', [1])]
};
const places = requestPlaces({
	refs: { ok: true, value: {
		items: [{ id: 'deck-paper', title: '무늬 논문' }, { id: 'asset-rule', title: '반복무늬' }],
		sets: [{ id: 'reading', name: '읽는 순서', members: [{ item: 'deck-paper', piece: 'page-2' }] }, { id: 'bare', name: '빈 묶음', members: [] }]
	} },
	themes: [{ meta: { id: 'night-field', name: '밤의 시야' } }, { meta: { id: 'night-field--en', name: '밤의 시야 영어' } }],
	decks: [{ ok: false }, { ok: true, deck: talk }],
	scenes: [{ id: 'big-number', name: '큰 숫자' }]
}, {
	segmentTitle: ({ props }) => String(props.title),
	pieceName: (_, piece) => piece.replace('page-', '') + '쪽',
	capture: ({ id }, piece) => id === 'deck-paper' ? '/media/' + (piece ?? 'page-1') : undefined,
	specimenLanguage: ({ id }) => id.endsWith('--en') ? 'en' : 'ko'
});

function row(deck: string | null, target: RequestTargetJson, status: 'open' | 'doing' = 'open'): RequestRow {
	const file = requestPath(deck, id);
	if (!file) throw new Error('잘못된 파일 이름');
	return {
		workspace: null, deck, file, id, raw: '', etag: '', issues: [], place: places(deck, target),
		request: { id, at: '2026-12-22T00:00:00Z', text: '고쳐 주세요.', target, status }
	};
}
const region = { x: 128, y: 80, w: 640, h: 400 };

describe('대상의 이름', () => {
	it('상세 제목은 바로 아래에 따로 보여 주는 번호별 자료만 생략한다', () => {
		const marks = [{ n: 1, region, object: { name: '점', data: { 계열: '규칙 30', 범주: '20세대', 값: '52.7' } } }];
		const request = row('talk', { segment: 'rules', beat: 0.4, marks });
		expect(placeName(request)).toContain('① 규칙 30 · 20세대 · 52.7');
		expect(placeName(request, 'heading')).toBe('2번 판의 규칙 · 2번째 장면');
		expect(placeName(row('talk', { segment: 'rules', region }), 'heading')).toBe('2번 판의 규칙 · 첫 장면 · 고른 영역');
		expect(placeName(row(null, { theme: 'night-field', focus: { canvas, marks } }), 'heading')).toBe('밤의 시야');
		expect(placeName(row('talk', { segment: 'gone', marks }), 'heading')).toBe('슬라이드 gone');
	});
	it.each<[string | null, RequestTargetJson, string]>([
		['talk', { segment: 'cover' }, '1번 표지 · 첫 장면'],
		['talk', { segment: 'rules', beat: 0.8 }, '2번 판의 규칙 · 3번째 장면'],
		['talk', { segment: 'rules', beat: 0.4, region }, '2번 판의 규칙 · 2번째 장면 · 고른 영역'],
		['talk', { segment: 'rules', region, object: { name: '막대', id: '3' } }, '2번 판의 규칙 · 첫 장면 · 막대 3'],
		['talk', { segment: 'rules', marks: [{ n: 1, region, object: { name: '막대', id: '3' } }, { n: 2, region }] }, '2번 판의 규칙 · 첫 장면 · ① 막대 3 · ② 영역'],
		['talk', { scene: 'big-number' }, '컴포넌트 · 큰 숫자'],
		[null, { item: 'deck-paper' }, '무늬 논문'],
		[null, { item: 'deck-paper', piece: 'page-2' }, '무늬 논문 · 2쪽'],
		[null, { set: 'reading' }, '묶음 · 읽는 순서'],
		[null, { theme: 'night-field' }, '밤의 시야'],
		[null, { library: true }, '참고 전체']
	])('%s의 %j는 %s이다', (deck, target, name) => {
		expect(placeName(row(deck, target))).toBe(name);
	});

	it.each<[string | null, RequestTargetJson, string]>([
		['talk', { segment: 'gone', beat: 0.4 }, '슬라이드 gone · 진행도 0.4'],
		['talk', { segment: 'rules', beat: 0.5 }, '2번 판의 규칙 · 없어진 장면'],
		['other', { segment: 'cover' }, '슬라이드 cover'],
		['talk', { scene: 'gone' }, '컴포넌트 gone'],
		[null, { item: 'site-gone' }, 'item:site-gone'],
		[null, { theme: 'gone' }, 'theme:gone']
	])('%s에서 없어진 %j는 파일에 적힌 이름 %s로 보인다', (deck, target, name) => {
		expect(placeName(row(deck, target))).toBe(name);
	});

	it('덱은 제목으로, 참고·애셋·테마는 그 화면의 이름으로 묶고 이름으로도 찾는다', () => {
		const rows = [
			row(null, { theme: 'night-field' }), row(null, { item: 'asset-rule' }), row(null, { library: true }),
			row('other', { segment: 'cover' }), row('talk', { segment: 'rules' })
		];
		const names = (search: string) => requestView(rows, search).groups.map(([, group]) => groupName(group[0]));
		expect(names('')).toEqual(['덱 · other', '덱 · 여름 발표', '참고', '애셋', '테마']);
		expect(names('?q=여름')).toEqual(['덱 · 여름 발표']);
		expect(names('?q=밤의')).toEqual(['테마']);
		expect(names('?q=night-field')).toEqual(['테마']);
	});
});

describe('대상의 그림', () => {
	const source = { base: '/hub', generation: 'g1', revision: 3 };
	it.each<[string | null, RequestTargetJson, string]>([
		// 구간마다 도착이 하나씩 있어 앞의 구간 하나와 이 구간의 둘째 멈춤점은 덱의 셋째 자리다.
		['talk', { segment: 'rules', beat: 0.8 }, '/hub/decks/talk/thumbnails/3?generation=g1&revision=3'],
		['talk', { segment: 'end' }, '/hub/decks/talk/thumbnails/4?generation=g1&revision=3'],
		['talk', { scene: 'big-number' }, '/hub/scenes/big-number/thumbnail?generation=g1&revision=3'],
		[null, { theme: 'night-field' }, '/hub/themes/specimen/thumbnails/0?theme=night-field&generation=g1&revision=3'],
		[null, { theme: 'night-field--en' }, '/hub/themes/specimen/thumbnails/0?theme=night-field--en&lang=en&generation=g1&revision=3'],
		[null, { item: 'deck-paper', piece: 'page-2' }, '/hub/media/page-2'],
		[null, { set: 'reading' }, '/hub/media/page-2']
	])('%s의 %j는 %s에서 읽는다', (deck, target, src) => {
		expect(placePicture(row(deck, target), source)?.src).toBe(src);
	});

	it('작업 공간의 그림은 그 주소에서 읽고, 고른 영역은 캔버스에 대한 비율로 준다', () => {
		const entry = { ...row('talk', { segment: 'cover', region }), workspace: 'draft' };
		entry.place = { ...entry.place, samePicture: true };
		expect(placePicture(entry, { ...source, base: '' })).toEqual({
			src: '/w/draft/decks/talk/thumbnails/0?generation=g1&revision=3', ratio: '1280/800', areas: [{ x: 10, y: 10, w: 50, h: 50 }]
		});
		const marked = row('talk', { segment: 'cover', marks: [{ n: 1, region }, { n: 2, region: { ...region, x: 0 } }] });
		marked.place = { ...marked.place, samePicture: true };
		expect(placePicture(marked, source)?.areas).toEqual([
			{ x: 10, y: 10, w: 50, h: 50, label: '①' }, { x: 0, y: 10, w: 50, h: 50, label: '②' }
		]);
	});

	it.each<[string | null, RequestTargetJson]>([
		['talk', { segment: 'gone' }], ['talk', { segment: 'rules', beat: 0.5 }], ['talk', { scene: 'gone' }],
		[null, { item: 'asset-rule' }], [null, { set: 'bare' }], [null, { theme: 'gone' }], [null, { library: true }]
	])('%s의 %j에는 그림이 없다', (deck, target) => {
		expect(placePicture(row(deck, target), source)).toBeNull();
	});

	it('세대가 없으면 굽는 그림을 부르지 않고 수집한 그림만 읽는다', () => {
		const empty = { ...source, generation: null };
		expect(placePicture(row('talk', { segment: 'cover' }), empty)).toBeNull();
		expect(placePicture(row(null, { item: 'deck-paper' }), empty)?.src).toBe('/hub/media/page-1');
	});
});

it('요청 파일이 그대로여도 덱 제목이나 자리가 바뀌면 새 줄로 읽는다', async () => {
	const request = { id, at: '2026-12-22T00:00:00Z', target: { segment: 'cover' }, text: '고쳐 주세요.', status: 'open' };
	const answer = (place: unknown) => Response.json({ workspace: null, writable: true, held: false, requests: [{
		file: `decks/talk/requests/${id}.json`, deck: 'talk', id, etag: '"' + 'a'.repeat(64) + '"', raw: JSON.stringify(request), request, issues: [], place
	}] });
	const place = places('talk', { segment: 'cover' });
	const first = await readList(answer(place), null, []);
	const same = await readList(answer(place), null, first?.requests ?? []);
	expect(same?.requests).toBe(first?.requests);
	const renamed = await readList(answer({ ...place, deck: '겨울 발표' }), null, first?.requests ?? []);
	expect(renamed?.requests[0]?.place?.deck).toBe('겨울 발표');
	expect((await readList(answer(undefined), null, []))?.requests[0]?.place).toBeNull();
});

it('번호표는 둘레의 왼쪽에 두고, 자리가 없으면 위에, 위에도 없을 때만 안에 둔다', () => {
	expect([{ x: 40, y: 0 }, { x: 5, y: 7.8 }, { x: 0, y: 2 }].map(numberSide)).toEqual(['left', 'above', 'inside']);
});

it.each(['/target/marks/0/object/from', '/target/segment', '/target/marks', '/target/region', '/target/object/from', null])(
	'남긴 그림을 확인하지 못해도 현재 멈춤점과 관련 요청을 열고, 예전 표시와 번호 이동은 뺀다 (%s)', (path) => {
		const selection = path === '/target/region' || path === '/target/object/from' ? { region } : { marks: [{ n: 1, region }] };
		const old = row('talk', { segment: 'rules', beat: 0.8, ...selection });
		if (!old.request) throw new Error('완료한 요청이 필요합니다.');
		old.request = { ...old.request, status: 'done', reply: '제목을 줄였습니다.' };
		if (path) old.issues.push({ file: old.file, path, rule: 'request-target', message: '그림이 바뀌었습니다.' });
		const address = '/decks/talk/edit?request=' + id;
		expect(targetHref(old, '')).toBe(address);
		expect(pointRequestHref(old, '', true)).toBe(address + '&related=1');
		expect(targetHref(old, '', 1)).toBeNull();
		expect(placePicture(old, { base: '', generation: 'g2', revision: 2 })).toEqual({
			src: '/decks/talk/thumbnails/3?generation=g2&revision=2', ratio: '1280/800'
		});
	}
);

it('목록에서는 그림 변경과 확인 불가를 구별하고 상세 안내와 짧은 안내 모두로 찾는다', () => {
	const old = row('talk', { segment: 'cover', marks: [{ n: 1, region }] });
	expect(positionNotice(old, 'summary')).toBe('그림 확인 불가 · 이전 표시 숨김');
	old.place = { ...old.place, samePicture: false };
	expect(positionNotice(old, 'summary')).toBe('그림 바뀜 · 이전 표시 숨김');
	expect(positionNotice(old)).toBe('요청을 남긴 뒤 그림이 바뀌어 이전 표시를 숨겼습니다.');
	for (const query of ['그림 바뀜', '이전 표시를 숨겼습니다']) expect(requestView([old], '?q=' + query).count).toBe(1);
	old.place = { ...old.place, samePicture: true };
	expect(positionNotice(old, 'summary')).toBeNull();
	expect(requestView([old], '?q=그림 바뀜').count).toBe(0);
});

it('저장된 글에서는 다시 선택하라는 안내 대신 원본이 달라진 실제 번호를 쓴다', () => {
	const old = row('talk', { segment: 'cover', marks: [{ n: 2, region }, { n: 7, region }] });
	old.issues.push({ file: old.file, path: '/target/marks/1/object/from', rule: 'request-target', message: '다시 선택해 주세요.' });
	expect(positionNotice(old)).toBe('⑦의 원본 자료가 바뀌었거나 사라져 이전 표시를 숨겼습니다.');
	expect(old.issues[0].message).toBe('다시 선택해 주세요.');
});

it.each([{ segment: 'gone' }, { segment: 'rules', beat: 0.5 }])('현재 주소가 없으면 그림과 이동을 모두 닫는다 %j', (target) => {
	const old = row('talk', { ...target, marks: [{ n: 1, region }] });
	old.issues.push({ file: old.file, path: '/target/segment', rule: 'request-target', message: '사라졌습니다.' });
	expect(targetHref(old, '')).toBeNull();
	expect(pointRequestHref(old, '', true)).toBeNull();
	expect(placePicture(old, { base: '', generation: 'g2', revision: 2 })).toBeNull();
});

it('고른 장면의 진행도와 다른 컴포넌트의 기본 그림을 쓰지 않는다', () => {
	const focus = { scene: 'big-number', progress: 0.4, canvas, marks: [{ n: 1, region }] };
	expect(placePicture(row(null, { scene: 'big-number', focus }), { base: '', generation: 'g2', revision: 2 })).toBeNull();
});
