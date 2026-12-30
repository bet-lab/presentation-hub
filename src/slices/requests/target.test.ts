/** 선택한 물체가 다른 자료를 가리키게 된 경우와 두 화면을 함께 짚는 요청의 파일 경계를 확인한다. */
import { describe, expect, it } from 'vitest';
import type { JsonValue } from './object-source.values.ts';
import { checkReference, checkRequestTarget, formatReference, formatRequest, parseReference, readRequest, validateRequest } from './request.wire.ts';
import { openRequests } from './save.server.ts';

const id = 'ee3c728d-493a-4828-86ae-9865f13a3504';
const file = `decks/talk/requests/${id}.json`;
const library = `library/requests/${id}.json`;
const scope = { workspace: 'draft', deck: 'talk' };
const canvas = { w: 1280, h: 720 };
const region = { x: 343, y: 342, w: 11, h: 11 };
const point = {
	name: '점', id: '1-2', data: { 범주: '20세대', 계열: '규칙 30', 값: '52.7' }, from: '/values/0/1',
	code: { file: 'hub/src/scenes/chart/Scene.svelte', line: 153, nth: 2, of: 14 }
};
const one = { n: 1, region, object: point };
const two = { n: 2, region };
const segment = 'density';
const target = { segment, marks: [one] };
const reference = { segment, beat: 0.6, canvas: { w: 1280, h: 800 }, marks: [two], revision: 'b'.repeat(40) };
const props = { categories: ['0세대', '20세대', '40세대'], series: ['규칙 30'], values: [[49.4, 52.7, 52.7]] };
const text = '①을 ②처럼 바꿔 주세요.';
const record = { id, at: '2026-12-29T01:28:00.599Z', status: 'open', text };
const relative = { canvas: { w: 1, h: 1 }, marks: [{ n: 4, region: { x: 0.5, y: 0, w: 0.5, h: 1 } }] };
const example = { canvas, marks: [one], progress: 0, scene: 'chart', picture: 'deck-rules/7' };

/** 구간의 id와 자리는 그대로 두고 장면과 자료만 바꾼다. */
function catalog(current: Record<string, JsonValue> = props, scene = 'chart') {
	return {
		workspace: scope.workspace, decks: [{ id: scope.deck, canvas, segments: [{ id: segment, beats: [], scene, props: current }] }],
		scenes: ['chart'], items: [{ id: 'deck-rules', pieces: ['page-1'] }], sets: ['rules'], themes: ['paper']
	};
}

describe('현재 그림과 다른 선택', () => {
	it.each([
		{ categories: ['0세대', '40세대', '20세대'] }, { series: ['규칙 110'] }, { values: [[49.4, 53, 52.7]] }, { values: [[]] }
	])('같은 값도 계열·범주·값·자리 중 하나가 달라지면 저장만 거절하고, 기존 글은 읽고 답한다 %j', async (change) => {
		const updated = catalog({ ...props, ...change });
		expect(checkRequestTarget(scope, target, catalog())).toBeNull();
		for (const [selection, path] of [[target, '/target/marks/0/object/from'], [{ segment, region, object: point }, '/target/object/from']] as const) {
			const draft = { target: selection, text };
			const original = { ...record, ...draft };
			const ports = { readRequestCatalog: async () => updated };
			const empty = await openRequests(scope.workspace, [], ports);
			const failure = { ok: false, issues: [{ rule: 'request-target', path, message: expect.stringMatching(/다시.*선택/) }] };
			expect(empty.change(file, draft)).toMatchObject(failure);
			const existing = await openRequests(scope.workspace, [{ path: file, decoded: { ok: true, value: original } }], ports);
			expect(existing.rows[0]).toMatchObject({ request: original, issues: failure.issues });
			expect(existing.change(file, { status: 'done', reply: '바꿨습니다.' })).toMatchObject({
				ok: true, request: { ...original, status: 'done', reply: '바꿨습니다.' }
			});
		}
	});

	it('글을 줄별로 읽고 JSON 포인터의 이스케이프를 푼다. 자리가 사라지거나 내용이 바뀌면 알린다', () => {
		const object = { name: '글', data: { text: '원래 제목' }, from: '/표~1제/~0/0' };
		const read = (current: Record<string, JsonValue>) => checkRequestTarget(scope, { segment, object, region }, catalog(current, 'title'));
		expect(read({ '표/제': { '~': ['앞줄\n원래\u200b   제목'] } })).toBeNull();
		const changes: Record<string, JsonValue>[] = [{ '표/제': { '~': ['새 제목'] } }, { '표/제': { '~': [] } }, {}];
		for (const changed of changes) {
			expect(read(changed)).toMatchObject({ path: '/object/from' });
		}
	});

	it('원문 전체나 잘린 글과 장면이 붙인 다른 자료를 원래 덱의 값으로 단정하지 않는다', () => {
		const check = (object: object) => checkRequestTarget(scope, { segment, region, object }, catalog({
			title: '긴'.repeat(220), values: [41]
		}, 'custom'));
		expect(check({ name: '글', from: '/title', data: { text: '긴'.repeat(200) + '…' } })).toBeNull();
		expect(check({ name: '제목 상자', from: '/title', data: { text: '장면 문구' } })).toBeNull();
		expect(check({ name: '글', from: '/title', data: { text: '단위와 접두어가 붙는 제목' } })).toBeNull();
		expect(check({ name: '막대', from: '/values/0', data: { 값: '41 kW' } })).toBeNull();
		expect(check({ name: '상자', id: 'custom' })).toBeNull();
	});

	it.each([['name', 'note'], ['note', 'name']] as const)('자리표시 장면에서 고른 %s의 글을 따로 대조한다', (field, other) => {
		const object = { name: '글', from: '/' + field, data: { text: '처음 본문' } };
		const picked = { segment, region, object };
		const initial = { name: '처음 본문', note: '처음 본문' };
		const changed = { ...initial, [field]: '바뀐 본문' };
		expect(checkRequestTarget(scope, picked, catalog({ ...initial, [other]: '다른 글' }, 'placeholder'))).toBeNull();
		expect(checkRequestTarget(scope, picked, catalog(changed, 'placeholder'))).toMatchObject({ path: '/object/from' });
		expect(checkRequestTarget(scope, picked, catalog(changed, 'custom'))).toBeNull();
	});

	it('기본 차트의 점이 막대 또는 빈 값으로 바뀐 경우에만 종류를 대조한다', () => {
		expect(checkRequestTarget(scope, target, catalog({ ...props, form: 'line' }))).toBeNull();
		const changes: Record<string, JsonValue>[] = [{ form: 'bar' }, { values: [[49.4, '52.7']] }];
		for (const change of changes) {
			expect(checkRequestTarget(scope, target, catalog({ ...props, ...change }))).toMatchObject({ path: '/marks/0/object/from' });
		}
	});

	it('제목을 바꾼 차트라도 점이 같으면 받고, 다른 장면의 같은 위치에는 붙이지 않는다', () => {
		expect(checkRequestTarget(scope, target, catalog({ ...props, title: '바꾼 제목' }))).toBeNull();
		expect(checkRequestTarget(scope, target, catalog(props, 'table'))).toMatchObject({ path: '/marks/0/object/from' });
		const object = { name: '글', from: '/title', code: { file: 'hub/src/scenes/title/Scene.svelte', line: 7 }, data: { text: '제목' } };
		expect(checkRequestTarget(scope, { segment, object }, catalog({ title: '제목' }, 'section'))).toMatchObject({ path: '/object/from' });
		expect(checkRequestTarget(scope, { segment, object }, catalog({ title: '다른 글' }, 'custom'))).toBeNull();
	});
});

describe('라이브 참고 표시', () => {
	it('수정할 구간과 라이브의 진행도와 캔버스, 자료를 구별하고 글 안의 번호만 공유한다', () => {
		const live = { ...reference, marks: [{ n: 2, region: { ...region, y: 750 }, object: { ...point, data: { 범주: '이전 값' } } }] };
		for (const marks of [undefined, [one]]) {
			const raw = { ...record, target: { segment, ...(marks && { marks }), reference: live } };
			expect(validateRequest(scope.workspace, file, raw, catalog())).toStrictEqual({ ok: true, value: raw });
		}
	});

	it('빠진 번호와 양쪽 그림의 순서가 달라도 전체에서 중복을 허용하지 않는다', () => {
		for (let n = 1; n <= 20; n++) {
			const raw = { ...record, target: { ...target, reference: { ...reference, marks: [{ ...two, n }] } } };
			const result = readRequest(file, raw);
			expect(result.ok, String(n)).toBe(n !== 1);
			if (result.ok) expect(readRequest(file, JSON.parse(formatRequest(result.value)))).toStrictEqual({ ok: true, value: raw });
		}
	});

	it.each([
		{ segment: 'other' }, { beat: 0 }, { beat: 1.1 }, { canvas: { ...canvas, h: 999 } }, { canvas: { ...canvas, more: 1 } },
		{ marks: [] }, { marks: [two, two] }, { marks: [{ ...two, n: 3 }, two] }, { marks: [{ ...two, region: { ...region, y: 790 } }] },
		{ revision: 'abc' }, { revision: 'z'.repeat(40) }, { more: true }, { object: point }
	])('다른 구간·잘못된 커밋·캔버스·번호·허용하지 않은 칸을 거절한다 %j', (invalid) => {
		expect(readRequest(file, { ...record, target: { ...target, reference: { ...reference, ...invalid } } }).ok).toBe(false);
	});
});

describe('공용 대상과 참고 자료의 위치', () => {
	it('원본의 오른쪽과 아래쪽에 정확히 닿는 소수 영역을 허용한다', () => {
		const focus = { ...relative, marks: [{ n: 1, region: { x: 0.8, y: 0.9, w: 0.2, h: 0.1 } }] };
		expect(formatReference({ item: 'deck-rules', focus })).toBe('item:deck-rules');
	});

	it.each([
		[{ item: 'deck-rules', piece: 'page-1', focus: relative }, 'item:deck-rules/page-1'],
		[{ theme: 'paper', focus: example }, 'theme:paper'], [{ scene: 'chart', focus: example }, null]
	] as const)('파일을 왕복해도 위치는 남고 참조 글에는 원래 주소만 들어간다 %j', (selection, address) => {
		const raw = { ...record, target: selection };
		const checked = validateRequest(scope.workspace, library, raw, catalog());
		expect(checked).toStrictEqual({ ok: true, value: raw });
		expect(formatReference(selection)).toBe(address);
		expect(checkReference(selection, catalog())).not.toBeNull();
		if (address) expect(parseReference(address)).not.toHaveProperty('focus');
	});

	it.each([
		{ library: true, focus: relative }, { set: 'rules', focus: relative }, { segment, focus: example },
		{ item: 'deck-rules', focus: example }, { scene: 'chart', focus: relative }, { theme: 'paper', focus: {} },
		{ item: 'deck-rules', focus: { ...relative, marks: [{ n: 1, region }] } },
		...[{ marks: [] }, { marks: [one, one] }, { scene: '../chart' }, { picture: '' }, { picture: '표\n그림' }, { picture: 'x'.repeat(257) }, { progress: Infinity }, { progress: -1 }, { progress: 1.1 },
			{ canvas: { ...canvas, extra: 2 } }, { extra: true }].map((change) => ({ theme: 'paper', focus: { ...example, ...change } }))
	])('빈 표시·목록 전체·다른 좌표계·잘못된 진행도와 칸을 거절한다 %j', (invalid) => {
		expect(readRequest(library, { ...record, target: invalid }).ok).toBe(false);
		expect(formatReference(invalid)).toBeNull();
	});
});

describe('반복되는 자료의 이름과 원본', () => {
	it.each([
		['two-column', '/points/0', '요점', { points: ['같음'] }], ['pan-board', '/steps/0', '단계', { steps: ['같음'] }]
	] as const)('%s의 이름과 경로가 맞는 항목에만 직접 적은 차례를 대조한다', (scene, from, name, current) => {
		const pick = (name: string, id: string) => ({ segment, object: { name, from, id } });
		expect(checkRequestTarget(scope, pick(name, '1'), catalog(current, scene))).toBeNull();
		expect(checkRequestTarget(scope, pick('내 이름', '2'), catalog(current, scene))).toBeNull();
		expect(checkRequestTarget(scope, pick(name, '2'), catalog(current, scene))).toMatchObject({ path: '/object/from' });
	});

	it.each([
		['image-grid', '/pictures/0/caption', { 표시: '(a)', text: '설명' }, { pictures: [{ caption: '설명' }, { caption: '다른 글' }] }, { 표시: '(b)' }],
		['comparison', '/rightText', { 쪽: '오른쪽', 이름: '밤' }, { rightName: '밤', rightText: '달' }, { 쪽: '왼쪽' }],
		['free-layout', '/boxes/0', { 상자: '1', 설명: '빛' }, { boxes: [{ kind: 'image', alt: '빛' }] }, { 상자: '2' }]
	] as const)('%s의 고정 표시와 인덱스는 그 장면의 해당 경로에서만 대조한다', (scene, from, data, current, mismatch) => {
		const read = (scene: string, changed: object) => checkRequestTarget(scope, {
			segment, region, object: { name: '항목', data: { ...data, ...changed }, from }
		}, catalog(current, scene));
		expect(read(scene, {})).toBeNull();
		expect(read(scene, mismatch)).toMatchObject({ path: '/object/from' });
		expect(read('custom', mismatch)).toBeNull();
	});

	it.each([
		['table', '/columns/1', { 열: '봄' }, { columns: ['계절', '봄'] }, { columns: ['계절', '겨울'] }],
		['table', '/rows/0/1', { 행: '가', 열: '봄', text: '같음' }, { rows: [['가', '같음']], columns: ['계절', '봄'] }, { rows: [['나', '같음']] }],
		['table', '/rows/0/1', { 열: '봄' }, { rows: [['가', '같음']], columns: ['계절', '봄'] }, { columns: ['계절', '여름'] }],
		['timeline', '/items/0/date', { 날짜: '금요일', 이름: '문 열기' }, { items: [{ date: '금요일', name: '문 열기' }] }, { items: [{ date: '금요일', name: '문 닫기' }] }],
		['timeline', '/items/0', { 날짜: '금요일', 이름: '문 열기' }, { items: [{ date: '금요일', name: '문 열기' }] }, { items: [{ date: '내일', name: '문 열기' }] }],
		['timeline', '/now', { text: '지금' }, { now: '지금' }, { now: null }],
		['image-grid', '/pictures/0/caption', { 표시: '(a)', text: '밤' }, { pictures: [{ caption: '밤' }, {}] }, { pictures: [{ caption: '밤' }] }],
		['image-grid', '/pictures/0/src', { 설명: '밤' }, { pictures: [{ src: 'a', caption: '밤' }] }, { pictures: [{ src: 'a', caption: '낮' }] }],
		['comparison', '/leftPicture/src', { 이름: '옛집', 설명: '문' }, { leftName: '옛집', leftPicture: { src: 'a', alt: '문' } }, { leftName: '새집' }],
		['free-layout', '/boxes/0', { 모양: 'rect' }, { boxes: [{ shape: 'rect' }] }, { boxes: [{ shape: 'ellipse' }] }],
		['free-layout', '/boxes/0', { 상자: '1', text: '글' }, { boxes: [{ kind: 'text', text: '글' }] }, { boxes: [{ kind: 'text', text: '새 글' }] }],
		['two-column', '/image', { 설명: '봄' }, { image: 'a', caption: '봄' }, { caption: '겨울' }],
		['two-column', '/points/0', { text: '첫째' }, { points: ['첫째'] }, { points: ['둘째'] }],
		['pan-board', '/steps/0', { text: '첫째' }, { steps: ['첫째'] }, { steps: ['둘째'] }],
		['pan-board', '/clip', { 설명: '시작' }, { clip: 'a', caption: '시작' }, { caption: '끝' }]
	] as const)('%s에서 같은 자리에 다른 자료가 왔으면 이름을 대조한다', (scene, from, data, current, change) => {
		const selected = { segment, region, object: { name: '항목', data, from } };
		expect(checkRequestTarget(scope, selected, catalog(current, scene))).toBeNull();
		expect(checkRequestTarget(scope, selected, catalog({ ...current, ...change }, scene))).toMatchObject({ path: '/object/from' });
	});

	it('임의의 장면도 생성 시점의 자료와 대조한다. 다른 요청을 복사했거나 이력이 없으면 추측하지 않는다', async () => {
		const raw = { ...record, target: { segment, marks: [{ n: 3, region, object: { name: '판', from: '/cards/0' } }] } };
		const source = catalog({ cards: [{ key: 'A' }] }, 'custom').decks[0];
		const original = { ...source, segments: [{ ...source.segments[0], sceneVersion: 1 }] };
		const list = async (current: typeof source, previous: JsonValue = raw) => {
			const loaded = await openRequests(scope.workspace, [{ path: file, decoded: { ok: true, value: raw } }], {
				readRequestCatalog: async () => ({ ...catalog(), decks: [current] }),
				readOrigins: async () => [{ file, deck: original, request: previous }]
			});
			expect(loaded.change(file, { status: 'doing' }).ok).toBe(true);
			return loaded.rows[0].issues;
		};
		const updated = catalog({ cards: [{ key: 'B' }] }, 'custom').decks[0];
		expect(await list(updated)).toMatchObject([{ path: '/target/marks/0/object/from', rule: 'request-target' }]);
		expect(await list(catalog({ cards: [{ key: 'A' }], title: '다른 글' }, 'custom').decks[0])).toEqual([]);
		expect(await list(updated, null)).toEqual([]);
		expect(await list(updated, { ...raw, at: '2025-11-22T09:00:00Z' })).toEqual([]);
		expect(await list(catalog({ cards: [{ key: 'A' }] }, 'other').decks[0])).toHaveLength(1);
		const differentVersion = { ...original, segments: [{ ...original.segments[0], sceneVersion: 2 }] };
		expect(await list(differentVersion)).toMatchObject([{ path: '/target/segment' }]);
		expect(await list({ ...original, canvas: { w: 1280, h: 800 } })).toMatchObject([{ path: '/target/marks' }]);
	});
});

it('요청의 글에서 지운 번호의 자리는 라이브 참고와 예시 그림에서도 뺀다', async () => {
	const edited = async (selection: object, next: string) => {
		const value = { ...record, target: selection };
		const requests = await openRequests(scope.workspace, [{ path: file, decoded: { ok: true, value } }], { readRequestCatalog: async () => catalog() });
		const changed = requests.change(file, { text: next });
		return changed.ok ? changed.request.target : changed.issues;
	};
	expect(await edited({ ...target, reference }, '①만 키워 주세요.')).toEqual(target);
	expect(await edited({ ...target, reference }, '②만 봐 주세요.')).toEqual({ segment, reference });
	expect(await edited({ scene: 'chart', focus: { canvas, marks: [one, two] } }, '②만 키워 주세요.')).toEqual({ scene: 'chart', focus: { canvas, marks: [two] } });
	expect(await edited({ scene: 'chart', focus: { canvas, marks: [one] } }, '색을 바꿔 주세요.')).toEqual({ scene: 'chart' });
});
