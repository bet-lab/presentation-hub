/** 요청 한 파일의 이름·상태·대상과 현재 작업 공간에서의 유효성을 따로 확인한다. */
import { describe, expect, it } from 'vitest';
import {
	checkRequestTarget, formatReference, formatRequest, parseRequestPath, readRequest, requestPath, validateRequest,
	type RequestCatalogJson
} from './index.ts';

const id = 'ee3c728d-493a-4828-86ae-9865f13a3504';
const deckFile = `decks/talk/requests/${id}.json`;
const libraryFile = `library/requests/${id}.json`;
const region = { x: 788.25, y: 393, w: 252, h: 199.5 };
const target = { segment: '첫 구간', beat: 0.7, region };
const open = { id, at: '2028-02-29T12:30:45.123+09:00', text: ' 여백을\n  줄인다 ', target, status: 'open' };
const scope = { workspace: null, deck: 'talk' };
const talk = {
	id: 'talk', canvas: { w: 1280, h: 720 },
	segments: [{ id: '첫 구간', beats: [{ at: 0.25 }, { at: 0.7 }] }, { id: '다음', beats: [{ at: 1 }] }]
};
const catalog: RequestCatalogJson = {
	workspace: null, decks: [talk, { ...talk, id: 'copy', canvas: { w: 1280, h: 800 }, segments: [] }],
	scenes: ['chart--bars'], items: [{ id: 'deck-a', pieces: ['page-1'] }, { id: 'taste-a', pieces: ['hero'] }],
	sets: ['a'], themes: ['paper--blue']
};

describe('요청 파일 경계', () => {
	it.each([null, 'talk', 'copy'])('폴더 %s와 요청 id가 함께 경로로 왕복한다', (deck) => {
		const file = deck === null ? libraryFile : `decks/${deck}/requests/${id}.json`;
		expect(requestPath(deck, id)).toBe(file);
		expect(parseRequestPath(file)).toStrictEqual({ deck, id });
	});

	it.each([id.toUpperCase(), id.replace('-4828-', '-5828-'), id.replace('-8', '-7'), id + '\n', '', '../' + id, id + '.json'])(
		'소문자 UUID v4가 아닌 %j를 본문과 파일 이름 모두에서 거절한다', (bad) => {
			expect(requestPath('talk', bad)).toBeNull();
			expect(parseRequestPath(`library/requests/${bad}.json`)).toBeNull();
			expect(readRequest(deckFile, { ...open, id: bad }).ok).toBe(false);
		}
	);

	it.each(['', '.', '..', 't--a', 'A', 'a/b', 'a\\b', 't%2Fa', 't\0', 'a\n'])('덱 이름 %j를 경로로 쓰지 않는다', (deck) => {
		expect(requestPath(deck, id)).toBeNull();
		expect(parseRequestPath(`decks/${deck}/requests/${id}.json`)).toBeNull();
	});

	it.each(['/' + deckFile, '../' + deckFile, deckFile + '/x', deckFile + '\n', deckFile + '.json',
		deckFile.replace('.json', '.JSON'), libraryFile.replace('/requests/', '//requests/'), id + '.json'])(
		'정규화해야 읽히는 경로 %j를 거절한다', (file) => {
			expect(parseRequestPath(file)).toBeNull();
			expect(readRequest(file, open).ok).toBe(false);
		}
	);

	it('이름이 다른 정상 UUID와 시각·글·상태의 오류를 파일 위치와 함께 알린다', () => {
		const result = readRequest(deckFile, { ...open, id: 'a' + id.slice(1), at: '어제', text: ' ', status: 'closed' });
		if (result.ok) throw new Error('잘못된 파일을 읽었다');
		expect(result.issues.map(({ path }) => path).sort()).toEqual(['/at', '/id', '/status', '/text']);
		expect(result.issues.every((issue) => issue.file === deckFile && issue.message.length > 0)).toBe(true);
	});

	it.each(['2026-02-29T00:00:00Z', '2028-02-30T00:00:00Z', '2026-04-31T12:00:00Z', '2026-01-01',
		'2026-01-01T10:00:00', '2026-01-01T24:00:00Z', '2026-01-01T12:00:00+24:00', '2026-01-01T12:00:00Z\n'])(
		'실재하는 날짜와 시간대가 없는 %j를 거절한다', (at) => {
			expect(readRequest(deckFile, { ...open, at })).toMatchObject({ ok: false, issues: [{ path: '/at' }] });
		}
	);

	it.each([open, { ...open, status: 'doing' }, { ...open, status: 'done', reply: '  바꿨습니다.\n' }])(
		'$status 파일은 글·시각·소수·상태를 그대로 다시 읽는다', (raw) => {
			const result = readRequest(deckFile, raw);
			if (!result.ok) throw new Error(JSON.stringify(result.issues));
			const output = formatRequest(result.value);
			expect(output).toBe(JSON.stringify({ id, at: open.at, target, text: open.text, status: raw.status,
				...('reply' in raw && { reply: raw.reply }) }, null, 2) + '\n');
			expect(readRequest(deckFile, JSON.parse(output))).toStrictEqual({ ok: true, value: raw });
		}
	);

	it.each([
		{ reply: '답' }, { reply: undefined }, { status: 'doing', reply: '답' }, { status: 'done' },
		{ status: 'done', reply: ' \n' }, { status: 'done', reply: null }, { status: 'done', reply: 1 },
		{ status: 'unknown' }, { text: ' \n' }, { text: null }, { workspace: 'copy' }, { v: 1 }
	])('허용되지 않는 상태·답·본문 칸 %j를 거절한다', (changes) => {
		expect(readRequest(deckFile, { ...open, ...changes }).ok).toBe(false);
	});

	it.each([null, [], {}, 'item:deck-a', { segment: '' }, { segment: 'a', scene: 'chart' }, { segment: 'a', item: 'deck-a' },
		{ scene: 'chart', beat: 0.7 }, { scene: 'chart', region }, { scene: 'x--a--b' }, { scene: '../chart' },
		{ item: 'deck-a', piece: null }, { piece: 'hero' }, { set: 'a', theme: 'b' }, { theme: 'a', x: 1 },
		{ library: false }, { library: 'all' }, { library: true, set: 'a' }, { library: true, item: 'deck-a' },
		{ segment: 'a', beat: undefined }, { segment: 'a', region: undefined }, { segment: 'a', region: { ...region, left: 0 } }])(
		'대상 모양 %j를 어느 폴더에서도 받지 않는다', (invalid) => {
			for (const file of [deckFile, libraryFile]) expect(readRequest(file, { ...open, target: invalid }).ok).toBe(false);
			expect(checkRequestTarget(scope, invalid, catalog)).not.toBeNull();
		}
	);

	it.each([NaN, Infinity, -Infinity, null, 0, -0.01, 1.01, '0.7'])('진행도 %j를 거절한다', (beat) => {
		expect(readRequest(deckFile, { ...open, target: { ...target, beat } })).toMatchObject({
			ok: false, issues: [{ path: '/target/beat' }]
		});
	});
});

describe('영역에서 누른 물체', () => {
	const code = { file: 'scenes/load/mount.ts', line: 7, nth: 2, of: 4, by: [{ file: 'scenes/load/chart.ts', line: 30 }] };
	const bar = { name: '막대', id: '2', data: { 값: '41 kW' }, from: '/values/1', code };
	const on = (object: unknown) => ({ ...open, target: { ...target, object } });

	it.each([bar, { name: '사각형', code: { file: code.file, line: 7 } }, { name: '글', from: '/title' }])(
		'이름·번호·자료·덱의 자리·코드의 줄이 적은 대로 왕복한다: %j', (object) => {
			const result = validateRequest(null, deckFile, on(object), catalog);
			if (!result.ok) throw new Error(JSON.stringify(result.issues));
			expect(JSON.parse(formatRequest(result.value))).toStrictEqual(on(object));
		}
	);

	it.each([
		null, '막대', {}, { name: ' ' }, { ...bar, id: '' }, { ...bar, id: 2 }, { ...bar, data: { 값: 41 } }, { ...bar, from: 'values/1' },
		{ ...bar, id: undefined }, { ...bar, rect: region }, { ...bar, code: { line: 7 } }, { ...bar, code: { ...code, file: '' } },
		{ ...bar, code: { ...code, line: 0 } }, { ...bar, code: { file: code.file, line: 7, nth: 2 } }, { ...bar, code: { ...code, nth: 5 } }
	])('맞지 않는 물체 %j를 거절하고 그 칸을 짚는다', (object) => {
		const result = readRequest(deckFile, on(object));
		if (result.ok) throw new Error('잘못된 물체를 읽었다');
		expect(result.issues.every(({ path }) => path.startsWith('/target/object'))).toBe(true);
	});

	it('물체를 적어도 구간과 영역은 그대로 대조한다. 라이브러리 요청에는 적을 수 없다', () => {
		expect(checkRequestTarget(scope, { ...target, segment: '없음', object: bar }, catalog)).toMatchObject({ path: '/segment' });
		expect(checkRequestTarget(scope, { ...target, region: { ...region, x: 1200 }, object: bar }, catalog)).toMatchObject({ path: '/region' });
		expect(readRequest(libraryFile, { ...open, target: { item: 'deck-a', object: bar } }).ok).toBe(false);
	});
});

describe('글의 번호로 가리킨 자리', () => {
	const bar = { name: '막대', id: '2', code: { file: 'scenes/load/mount.ts', line: 7 } };
	const place = { segment: '첫 구간', beat: 0.7 };
	const on = (marks: unknown, more: object = {}) => ({ ...open, target: { ...place, marks, ...more } });
	const one = { n: 1, region, object: bar }, three = { n: 3, region: { x: 0, y: 0, w: 1280, h: 720 } };

	it('번호마다 영역과 물체가 적은 대로 왕복한다. 글에서 지운 번호는 비어 있을 수 있다', () => {
		const result = validateRequest(null, deckFile, on([one, three]), catalog);
		if (!result.ok) throw new Error(JSON.stringify(result.issues));
		expect(JSON.parse(formatRequest(result.value))).toStrictEqual(on([one, three]));
	});

	it.each([
		[null], [{}], [[]], [[three, one]], [[one, one]], [[{ ...one, n: 0 }]], [[{ ...one, n: 21 }]], [[{ ...one, n: 1.5 }]], [[{ n: 1 }]],
		[[{ ...one, region: { ...region, w: 0 } }]], [[{ ...one, object: { name: ' ' } }]], [[{ ...one, text: '①' }]]
	])('맞지 않는 번호 표시 %j를 거절하고 그 칸을 짚는다', (marks) => {
		const result = readRequest(deckFile, on(marks));
		if (result.ok) throw new Error('잘못된 번호 표시를 읽었다');
		expect(result.issues.every(({ path }) => path.startsWith('/target/marks'))).toBe(true);
	});

	it('번호 표시와 영역이나 물체를 함께 적지 않는다', () => {
		expect(readRequest(deckFile, on([one], { region })).ok).toBe(false);
		expect(readRequest(deckFile, on([one], { object: bar })).ok).toBe(false);
	});

	it('캔버스를 벗어난 번호를 알린다', () => {
		const out = { n: 3, region: { ...region, x: 1200 } };
		expect(checkRequestTarget(scope, { ...place, marks: [one, out] }, catalog)).toEqual({
			path: '/marks', message: '③ 표시가 이 덱의 캔버스를 벗어난다'
		});
	});
});

describe('한 공간의 요청 대상', () => {
	it.each([
		['talk', { segment: '없음' }, 'segment'], ['talk', { scene: 'gone' }, 'scene'],
		[null, { item: 'site-a' }, 'item'], [null, { item: 'deck-a', piece: 'hero' }, 'piece'],
		[null, { set: 'gone' }, 'set'], [null, { theme: 'gone' }, 'theme']
	] as const)('덱 %s의 존재하지 않는 %j를 가리키는 칸을 정확히 짚는다', (deck, missing, field) => {
		const file = deck ? deckFile : libraryFile;
		const raw = { ...open, target: missing };
		expect(readRequest(file, raw)).toStrictEqual({ ok: true, value: raw });
		expect(checkRequestTarget({ workspace: null, deck }, missing, catalog)).toMatchObject({ path: '/' + field });
		expect(validateRequest(null, file, raw, catalog)).toMatchObject({
			ok: false, issues: [{ file, path: '/target/' + field }]
		});
	});

	it('복제 덱이나 다른 공간에 같은 이름이 있어도 현재 폴더에 있는 대상만 유효하다', () => {
		const copyFile = deckFile.replace('/talk/', '/copy/');
		expect(validateRequest(null, deckFile, open, catalog)).toStrictEqual({ ok: true, value: open });
		expect(validateRequest(null, copyFile, open, catalog)).toMatchObject({ ok: false, issues: [{ path: '/target/segment' }] });
		const scene = { ...open, target: { scene: 'chart--bars' } };
		expect(validateRequest(null, copyFile, scene, catalog).ok).toBe(true);
		expect(validateRequest(null, deckFile.replace('/talk/', '/gone/'), scene, catalog).ok).toBe(false);
		const library = { ...open, target: { item: 'deck-a' } };
		for (const [file, raw] of [[deckFile, open], [libraryFile, library]] as const) {
			expect(validateRequest('live', file, raw, catalog).ok).toBe(false);
			const other = { ...catalog, workspace: 'live' };
			expect(validateRequest(null, file, raw, other).ok).toBe(false);
			expect(validateRequest('live', file, raw, other).ok).toBe(true);
		}
	});

	it('참고 화면 전체는 묶음이나 항목이 하나도 없어도 유효하고, 참조 글로는 적지 않는다', () => {
		const raw = { ...open, target: { library: true } };
		const empty = { ...catalog, items: [], sets: [], themes: [] };
		const result = validateRequest(null, libraryFile, raw, empty);
		if (!result.ok) throw new Error(JSON.stringify(result.issues));
		expect(JSON.parse(formatRequest(result.value))).toStrictEqual(raw);
		expect(checkRequestTarget({ workspace: null, deck: null }, raw.target, empty)).toBeNull();
		expect(formatReference(raw.target)).toBeNull();
	});

	it('덱 대상과 라이브러리 대상은 파일 경로만으로도 구분한다', () => {
		expect(readRequest(libraryFile, { ...open, target }).ok).toBe(false);
		expect(checkRequestTarget({ ...scope, deck: null }, target, catalog)).not.toBeNull();
		const shared = { ...open, target: { scene: 'chart--bars' } };
		expect(validateRequest(null, libraryFile, shared, { ...catalog, decks: [] }).ok).toBe(true);
		expect(validateRequest(null, libraryFile, shared, { ...catalog, scenes: [] }).ok).toBe(false);
		expect(validateRequest(null, libraryFile, shared, { ...catalog, unread: ['장면'] }).ok).toBe(false);
		for (const bad of [{ item: 'deck-a' }, { set: 'a' }, { theme: 'paper--blue' }, { library: true }]) {
			expect(readRequest(deckFile, { ...open, target: bad }).ok).toBe(false);
			expect(checkRequestTarget(scope, bad, catalog)).not.toBeNull();
		}
	});

	it('구간 도착은 beat가 없고 멈춤점은 그 구간 안의 실제 진행도와 정확히 같아야 한다', () => {
		expect(checkRequestTarget(scope, { segment: target.segment }, catalog)).toBeNull();
		for (const beat of [0, 1, 0.7 + Number.EPSILON]) {
			expect(checkRequestTarget(scope, { ...target, beat }, catalog)).toMatchObject({ path: '/beat' });
		}
		const changed = (values: number[]) => ({ ...catalog, decks: [{ ...talk,
			segments: [{ id: target.segment, beats: values.map((at) => ({ at })) }] }] });
		expect(checkRequestTarget(scope, target, changed([0.1, 0.25, 0.7]))).toBeNull();
		expect(validateRequest(null, deckFile, open, changed([0.1, 0.25, 0.71]))).toMatchObject({
			ok: false, issues: [{ path: '/target/beat' }]
		});
	});

	it('두 캔버스에서 오른쪽·아래쪽 경계를 포함하고 넘친 값을 자르지 않는다', () => {
		const edge = { x: 1200.5, y: 719.25, w: 79.5, h: 0.75 };
		expect(checkRequestTarget(scope, { ...target, region: edge }, catalog)).toBeNull();
		const taller = { ...catalog, decks: [{ ...talk, canvas: { w: 1280, h: 800 } }] };
		const bottom = { ...target, region: { ...edge, y: 799.25 } };
		expect(checkRequestTarget(scope, bottom, taller)).toBeNull();
		for (const bad of [bottom.region, { ...edge, w: 79.51 }, { ...edge, h: 0.751 }, { ...edge, x: 1280, w: 1e-15 }]) {
			expect(checkRequestTarget(scope, { ...target, region: bad }, catalog)).toMatchObject({ path: '/region' });
		}
	});

	it('화면을 확대한 크기나 다른 비율로 영역 검사를 통과할 수 없다', () => {
		for (const canvas of [{ w: 1920, h: 1080 }, { w: 1280, h: 900 }, { w: 1440, h: 800 }]) {
			const other = { ...catalog, decks: [{ ...talk, canvas }] };
			expect(validateRequest(null, deckFile, open, other)).toMatchObject({
				ok: false, issues: [{ path: '/target/region' }]
			});
		}
		const whole = { x: 0, y: 0, w: 1280, h: 720 };
		expect(checkRequestTarget(scope, { ...target, region: whole }, catalog)).toBeNull();
		for (const bad of [{ ...whole, x: 1e-15 }, { ...whole, y: 1e-15 }]) {
			expect(checkRequestTarget(scope, { ...target, region: bad }, catalog)).toMatchObject({ path: '/region' });
		}
	});

	it.each(['x', 'y', 'w', 'h'])('영역 %s의 음수·유한하지 않은 값과 0면적을 거절한다', (key) => {
		const invalid = [-1, NaN, Infinity, -Infinity, null, '1', ...(['w', 'h'].includes(key) ? [0] : [])];
		for (const value of invalid) {
			const bad = { ...target, region: { ...region, [key]: value } };
			expect(readRequest(deckFile, { ...open, target: bad }).ok).toBe(false);
		}
	});

	it('다양한 소수 영역과 진행도를 파일에 썼다가 읽어도 값을 보존한다', () => {
		let seed = 1222;
		const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
		for (let i = 0; i < 128; i++) {
			const x = random() * 1000;
			const y = random() * 500;
			const beat = random();
			const pin = { segment: target.segment, beat, region: { x, y, w: 1 + random() * 200, h: 1 + random() * 200 } };
			const raw = { ...open, target: pin };
			const snapshot = { ...catalog, decks: [{ ...talk, segments: [{ id: target.segment, beats: [{ at: beat }] }] }] };
			const result = validateRequest(null, deckFile, raw, snapshot);
			if (!result.ok) throw new Error(JSON.stringify({ i, seed, issues: result.issues }));
			expect(readRequest(deckFile, JSON.parse(formatRequest(result.value))), `1222/${i}`).toStrictEqual({ ok: true, value: raw });
		}
	});
});

it('모르는 요청 항목은 업데이트를 안내하고 틀린 상태와 구별한다', () => {
	const raw = { ...open, future: '그대로' };
	expect(readRequest(deckFile, raw)).toMatchObject({ ok: false, issues: [{ path: '/future', message: expect.stringContaining('업데이트') }] });
	expect(validateRequest(null, deckFile, raw, catalog).ok).toBe(false);
	expect(raw.future).toBe('그대로');
	expect(readRequest(deckFile, { ...open, status: 'closed' })).toMatchObject({
		ok: false, issues: [{ path: '/status', message: expect.not.stringContaining('업데이트') }]
	});
});
