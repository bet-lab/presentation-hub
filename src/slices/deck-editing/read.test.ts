// 덱 글 하나를 읽는 일(판 옮기기, 꼴, 장면 칸 검사로 가는 길)을 파일 없이 본다. 파일과 폴더를 읽는 경우는
// tests/integration/deck-catalog.test.ts 가 본다.
import { describe, expect, it } from 'vitest';
import { openDeckVersion, openUsedVersion, parseDeck, readDeck, readDeckShape, readSceneMetas } from './deck.wire.ts';
import { UpgradeStep, UpgradeSteps } from './deck.model.ts';
import { formatDeck } from './format.wire.ts';
import { InvalidValue } from './deck-id.values.ts';
import { DeckVersion } from './version.values.ts';

const LIST = {
	scenes: [
		{
			id: 'quote-card',
			version: 2,
			name: '인용 카드',
			kind: 'slide',
			fields: { quote: { kind: 'text', label: '인용', description: null } },
			anchors: [],
			beats: null,
			beatDur: 800,
			continuable: false,
			variantOf: null
		}
	]
};
const SCENES = readSceneMetas(LIST);

const segment = (over: Record<string, unknown> = {}) => ({
	id: 'one',
	scene: 'quote-card',
	sceneVersion: 2,
	seed: 1,
	props: { quote: '물' },
	beats: [],
	...over
});

const deck = (over: Record<string, unknown> = {}) => ({
	v: 1,
	id: 'sample',
	title: '시험 덱',
	canvas: { w: 1280, h: 720 },
	theme: 'default',
	segments: [segment()],
	...over
});

const read = (value: unknown, steps?: UpgradeSteps) =>
	readDeck(typeof value === 'string' ? value : JSON.stringify(value), { id: 'sample', scenes: SCENES, steps });

const rules = (result: ReturnType<typeof read>) => (result.ok ? result.warnings : result.errors).map((i) => [i.rule, i.path]);

const version = (raw: number): DeckVersion => {
	const parsed = DeckVersion.parse(raw);
	if (parsed instanceof InvalidValue) throw new Error(`판이 아니다: ${raw}`);
	return parsed;
};

// 판 0 의 덱은 제목을 name 이라고 적었다고 친다. 시험용 표는 0 에서 1 로 한 걸음 간다
const V0_TO_V1 = new UpgradeSteps([
	new UpgradeStep(version(0), (doc) => doc.withJson(({ name, ...rest }) => ({ ...rest, v: 1, title: name ?? '' })))
]);

describe('판 옮기기', () => {
	it('v 가 낮은 덱은 시험용 표로 옮겨 지금 판을 돌려주고, formatDeck 은 지금 판의 v 로 쓴다', () => {
		const old = { v: 0, id: 'sample', name: '옛 제목', canvas: { w: 1280, h: 720 }, theme: 'default', segments: [segment()] };
		const text = JSON.stringify(old);
		const result = read(text, V0_TO_V1);
		expect(readDeckShape(text, { id: 'sample', steps: V0_TO_V1 })).toEqual(result);
		expect(result).toMatchObject({ ok: true, warnings: [] });
		if (!result.ok) return;
		expect(result.deck.v).toBe(DeckVersion.current().value);
		expect(result.deck.title).toBe('옛 제목');
		const written = formatDeck(result.deck);
		expect(JSON.parse(written)).toEqual({ ...deck(), title: '옛 제목' });
		expect(written.startsWith('{\n  "v": 1,\n  "id": "sample",\n  "title": "옛 제목",')).toBe(true);
		// 읽기는 받은 글을 바꾸지 않는다
		expect(text).toBe(JSON.stringify(old));
	});

	it('제품의 표는 비어 있어 v 가 0 인 덱은 옮길 수 없다(deck-shape)', () => {
		expect(rules(read({ ...deck(), v: 0 }))).toEqual([['deck-shape', '/v']]);
	});

	it('v 가 허브보다 크면 deck-version-newer', () => {
		const result = read({ ...deck(), v: 2, unknownLater: true });
		expect(result.ok).toBe(false);
		expect(rules(result)).toEqual([['deck-version-newer', '/v']]);
		expect(result.ok ? '' : result.errors[0]?.message).toContain('2');
	});

	it('v 가 정수가 아니거나 없으면 deck-shape', () => {
		expect(rules(read({ ...deck(), v: 1.5 }))).toEqual([['deck-shape', '/v']]);
		const { v, ...noVersion } = deck();
		expect(v).toBe(1);
		expect(rules(read(noVersion))).toEqual([['deck-shape', '/v']]);
	});
});

describe('꼴', () => {
	it('요청은 같은 판의 덱 꼴과 폴더 id까지 읽고 편집과 저장은 장면 검사도 거친다', () => {
		for (const text of ['{', '[]', JSON.stringify(deck({ id: 'other' })), JSON.stringify(deck({ v: 2 }))]) {
			expect(readDeckShape(text, { id: 'sample' })).toEqual(read(text));
		}
		const raw = deck({ segments: [segment({ scene: 'pie-chart' })] });
		expect(readDeckShape(JSON.stringify(raw), { id: 'sample' })).toEqual({ ok: true, deck: raw, warnings: [] });
		expect(rules(read(raw))).toEqual([['unknown-scene', '/segments/0/scene']]);
		expect(parseDeck(raw, { id: 'sample', scenes: SCENES })).toEqual(read(raw));
	});

	it('JSON 이 아니거나 객체가 아니면 문서 전체(path "")의 deck-shape', () => {
		expect(rules(read('{ "v": 1,'))).toEqual([['deck-shape', '']]);
		expect(rules(read('[1, 2]'))).toEqual([['deck-shape', '']]);
	});

	it('틀린 칸을 객체마다 모아 JSON 포인터로 알린다(모르는 열쇠는 한 객체에서 첫째만)', () => {
		const result = read({
			...deck(),
			title: 3,
			canvas: { w: 1280, h: 960 },
			segments: [segment({ beat: [] }), segment({ id: 'two', range: [0.8, 0.2] })]
		});
		expect(rules(result)).toEqual([
			['deck-shape', '/title'],
			['deck-shape', '/canvas/h'],
			['deck-shape', '/segments/0/beat'],
			['deck-shape', '/segments/1/range']
		]);
		for (const issue of result.ok ? [] : result.errors) expect(issue.message, issue.path).toMatch(/[가-힣]/);
		// 한 객체에 모르는 열쇠가 둘이면 첫째만 알린다. 지우고 다시 열면 다음 것이 보인다(스킬 「허브가 읽을 때의 검사」)
		expect(rules(read(deck({ extraA: 1, extraB: 2 })))).toEqual([['deck-shape', '/extraA']]);
	});

	it('테마 id 는 세대 빌드가 받는 테마 폴더 이름처럼 변형(--)을 한 번 받는다(R18)', () => {
		expect(read(deck({ theme: 'brand--dark' }))).toMatchObject({ ok: true, deck: { theme: 'brand--dark' }, warnings: [] });
		expect(rules(read(deck({ theme: 'brand--dark--night' })))).toEqual([['deck-shape', '/theme']]);
	});

	it('없는 열쇠는 그 자리를 가리키고, 덱의 id 가 폴더 이름과 다르면 /id 를 가리킨다', () => {
		const { title, ...noTitle } = deck();
		expect(title).toBe('시험 덱');
		expect(rules(read(noTitle))).toEqual([['deck-shape', '/title']]);
		expect(rules(read({ ...deck(), id: 'other' }))).toEqual([['deck-shape', '/id']]);
	});

	it('제목은 비었거나 공백뿐이면 받지 않는다', () => {
		for (const title of ['', ' ', '\t\n', '　']) {
			expect(rules(read(deck({ title }))), JSON.stringify(title)).toEqual([['deck-shape', '/title']]);
		}
		expect(read(deck({ title: ' 물 ' }))).toMatchObject({ ok: true, deck: { title: ' 물 ' } });
	});

	it('덱의 pageFrame 은 true 나 false 를 받고, 구간은 출처 줄(source)과 pageFrame: false 를 받는다', () => {
		const framed = deck({ pageFrame: true, segments: [segment({ source: '기상청, 2024' }), segment({ id: 'two', pageFrame: false })] });
		const result = read(framed);
		expect(result).toMatchObject({ ok: true, warnings: [] });
		if (!result.ok) return;
		expect(result.deck).toEqual(framed);
		// 쓴 글을 다시 읽으면 같은 덱이다
		expect(read(formatDeck(result.deck))).toEqual(result);
		expect(read(deck({ pageFrame: false }))).toMatchObject({ ok: true, deck: { pageFrame: false } });
		// 쪽 틀을 켜지 않은 덱의 구간에 적은 source 와 pageFrame: false 도 받는다(그리지 않을 뿐이다)
		expect(read(deck({ segments: [segment({ source: '기상청', pageFrame: false })] })).ok).toBe(true);
	});

	it('구간의 pageFrame 에 true 를 적으면 거절한다. 켜는 것은 덱의 pageFrame 이다', () => {
		const result = read(deck({ pageFrame: true, segments: [segment({ pageFrame: true })] }));
		expect(rules(result)).toEqual([['deck-shape', '/segments/0/pageFrame']]);
		expect(result.ok ? '' : result.errors[0]?.message).toContain('false');
	});

	it('pageFrame 이 참·거짓이 아니거나 출처 줄이 글이 아니거나 비었으면 그 자리의 deck-shape 다', () => {
		expect(rules(read(deck({ pageFrame: 'on' })))).toEqual([['deck-shape', '/pageFrame']]);
		expect(rules(read(deck({ pageFrame: 1 })))).toEqual([['deck-shape', '/pageFrame']]);
		for (const source of [7, '', '  ', '\n']) {
			expect(rules(read(deck({ segments: [segment({ source })] }))), JSON.stringify(source)).toEqual([['deck-shape', '/segments/0/source']]);
		}
		expect(rules(read(deck({ segments: [segment({ pageFrame: 0 })] })))).toEqual([['deck-shape', '/segments/0/pageFrame']]);
	});

	it('seed 는 0 이상 2³²−1 이하의 정수다(R13)', () => {
		for (const seed of [0, 4294967295]) expect(read(deck({ segments: [segment({ seed })] })).ok, String(seed)).toBe(true);
		for (const seed of [-1, 4294967296, 1.5]) {
			expect(rules(read(deck({ segments: [segment({ seed })] }))), String(seed)).toEqual([['deck-shape', '/segments/0/seed']]);
		}
	});

	it('바로 바꾸기에는 dur·ease·params 를 적지 않는다', () => {
		expect(rules(read(deck({ segments: [segment({ enter: { kind: 'cut', dur: 300 } })] })))).toEqual([
			['deck-shape', '/segments/0/enter/dur']
		]);
	});

	it('알 수 없는 전환 종류는 거절하지 않는다', () => {
		const wipe = { kind: 'wipe', dur: 400, params: { angle: 30 }, edge: 'soft' };
		const result = read(deck({ segments: [segment(), segment({ id: 'two', enter: wipe })] }));
		expect(result).toMatchObject({ ok: true, warnings: [] });
		if (!result.ok) return;
		// "kind": "wipe" 와 그 열쇠가 모두 그대로 남는다
		expect(result.deck.segments[1]?.enter).toEqual(wipe);
		expect(JSON.parse(formatDeck(result.deck)).segments[1].enter).toEqual(wipe);
	});

	it('알 수 없는 전환 종류의 constructor·prototype·__proto__ 열쇠도 그대로 둔다', () => {
		const text = '{"kind":"wipe","constructor":1,"prototype":2,"__proto__":{"x":3},"edge":"soft"}';
		const result = read(`{"v":1,"id":"sample","title":"시험 덱","canvas":{"w":1280,"h":720},"theme":"default","segments":[${JSON.stringify(segment())},${JSON.stringify(segment({ id: 'two' })).replace(/}$/, `,"enter":${text}}`)}]}`);
		expect(result).toMatchObject({ ok: true, warnings: [] });
		if (!result.ok) return;
		const enter = result.deck.segments[1]?.enter;
		expect(enter === undefined ? [] : Object.keys(enter)).toEqual(['kind', 'constructor', 'prototype', '__proto__', 'edge']);
		// 쓰는 쪽도 그 열쇠를 차례대로 쓴다(알려진 열쇠 넷이 앞, 나머지는 적힌 차례)
		expect(formatDeck(result.deck)).toContain('"kind": "wipe",\n        "constructor": 1,\n        "prototype": 2,\n        "__proto__": {\n          "x": 3\n        },\n        "edge": "soft"');
	});

	it('덱 값 어디에 있든 유한하지 않은 수(JSON 글의 1e400)는 그 자리의 deck-shape 다', () => {
		// JSON.stringify 는 Infinity 를 null 로 쓰므로 글을 바꿔 넣는다
		const withNumbers = (over: Record<string, unknown>): string =>
			JSON.stringify(deck({ segments: [segment(over)] })).replaceAll('"__big__"', '1e400').replaceAll('"__small__"', '-1e400');
		const props = { quote: '물', n: '__big__', list: [1, '__small__'], deep: { x: '__big__' } };
		expect(rules(read(withNumbers({ props })))).toEqual([
			['deck-shape', '/segments/0/props/n'],
			['deck-shape', '/segments/0/props/list/1'],
			['deck-shape', '/segments/0/props/deep/x']
		]);
		expect(rules(read(withNumbers({ enter: { kind: 'fade', params: { from: ['__big__'] } } })))).toEqual([
			['deck-shape', '/segments/0/enter/params/from/0']
		]);
		expect(rules(read(withNumbers({ enter: { kind: 'wipe', angle: '__big__', params: { x: '__small__' }, edge: { soft: [0, '__big__'] } } })))).toEqual([
			['deck-shape', '/segments/0/enter/params/x'],
			['deck-shape', '/segments/0/enter/angle'],
			['deck-shape', '/segments/0/enter/edge/soft/1']
		]);
	});

	it('덱 값 하나는 배열과 객체를 64 겹까지 겹친다. 더 깊으면 그 열쇠를 가리키는 deck-shape 다', () => {
		// JSON.stringify 는 아주 깊이 겹친 값에서 스택이 넘치므로 글을 바꿔 넣는다
		const withSegment = (over: Record<string, unknown>, extra: string): string =>
			JSON.stringify(deck({ segments: [segment(over)] })).replace('"__extra__"', extra);
		const nested = (leaf: string, depth: number): string => `${'['.repeat(depth)}${leaf}${']'.repeat(depth)}`;
		// 전환의 매개변수는 무엇이 드는지 정해져 있지 않은 자리다
		const params = { enter: { kind: 'fade', params: { extra: '__extra__' } } };
		const atLimit = read(withSegment(params, nested('1', 64)));
		expect(atLimit).toMatchObject({ ok: true, warnings: [] });
		// 읽기가 받은 덱은 쓰기도 받고, 쓴 글을 다시 읽으면 같은 덱이다
		if (!atLimit.ok) return;
		expect(read(formatDeck(atLimit.deck))).toEqual(atLimit);
		expect(rules(read(withSegment(params, nested('1', 65))))).toEqual([['deck-shape', '/segments/0/enter/params/extra']]);
		// 아주 깊은 값(20000 겹)도 던지지 않고 같은 자리로 답한다. 그 아래의 수는 보지 않는다
		expect(rules(read(withSegment(params, nested('1e400', 20000))))).toEqual([['deck-shape', '/segments/0/enter/params/extra']]);
		// props 의 칸과 모르는 전환의 열쇠도 같다
		expect(rules(read(withSegment({ props: { quote: '물', extra: '__extra__' } }, nested('1', 65))))).toEqual([
			['deck-shape', '/segments/0/props/extra']
		]);
		expect(rules(read(withSegment({ enter: { kind: 'wipe', edge: '__extra__' } }, nested('1', 65))))).toEqual([
			['deck-shape', '/segments/0/enter/edge']
		]);
	});

	it('결함이 아주 많아도 던지지 않고 모두 답한다', () => {
		// 결함 200000 개: 함수 인자로 펼치면 인자 수의 한도를 넘는다
		const text = JSON.stringify(deck({ segments: [segment({ enter: { kind: 'fade', params: { extra: '__extra__' } } })] })).replace(
			'"__extra__"',
			`[${Array.from({ length: 200000 }, () => '1e400').join(',')}]`
		);
		const many = read(text);
		expect(many.ok ? 0 : many.errors.length).toBe(200000);
	});

	it('길이(ms)는 0 이상 Number.MAX_SAFE_INTEGER 이하다', () => {
		const max = Number.MAX_SAFE_INTEGER;
		const at = (beat: Record<string, unknown>, enter: Record<string, unknown> = { kind: 'fade' }) =>
			rules(read(deck({ segments: [segment({ beats: [{ at: 1, ...beat }], enter })] })));
		expect(at({ dur: max, auto: max }, { kind: 'fade', dur: max })).toEqual([]);
		expect(at({ dur: 1e308, auto: max + 2 }, { kind: 'wipe', dur: max + 2 })).toEqual([
			['deck-shape', '/segments/0/beats/0/dur'],
			['deck-shape', '/segments/0/beats/0/auto'],
			['deck-shape', '/segments/0/enter/dur']
		]);
	});

	it('객체가 아닌 enter 는 그 자리 하나만 적는다', () => {
		expect(rules(read(deck({ segments: [segment({ enter: 'fade' })] })))).toEqual([['deck-shape', '/segments/0/enter']]);
	});

	it('알려진 전환 종류의 dur·ease·params 꼴은 본다', () => {
		expect(rules(read(deck({ segments: [segment({ enter: { kind: 'fade', dur: -1, ease: '' } })] })))).toEqual([
			['deck-shape', '/segments/0/enter/dur'],
			['deck-shape', '/segments/0/enter/ease']
		]);
		// 모르는 종류도 모든 전환이 함께 쓰는 dur·ease·params 의 꼴은 본다
		expect(rules(read(deck({ segments: [segment({ enter: { kind: 'wipe', dur: 'slow', params: [] } })] })))).toEqual([
			['deck-shape', '/segments/0/enter/dur'],
			['deck-shape', '/segments/0/enter/params']
		]);
	});
});

describe('장면과 판', () => {
	it('없는 장면을 가리키는 구간은 unknown-scene 경고만 내고 구간을 그대로 둔다', () => {
		const ghost = segment({ id: 'ghost', scene: 'pie-chart', sceneVersion: 4, props: { slices: [1, 2] } });
		const result = read(deck({ segments: [segment(), ghost] }));
		expect(result.ok).toBe(true);
		expect(rules(result)).toEqual([['unknown-scene', '/segments/1/scene']]);
		if (result.ok) expect(result.deck.segments[1]).toEqual(ghost);
	});

	it('sceneVersion 이 장면보다 낮은 구간은 칸 검사를 건너뛴다', () => {
		// 판 1 의 칸 이름(text)은 지금 장면에 없지만, 옮기기는 stage 가 하므로 여기서는 거절하지 않는다
		const old = segment({ sceneVersion: 1, props: { text: '옛 칸' } });
		const result = read(deck({ segments: [old] }));
		expect(result).toMatchObject({ ok: true, warnings: [] });
		if (result.ok) expect(result.deck.segments[0]).toEqual(old);
	});

	it('sceneVersion 이 장면보다 높은 구간은 scene-version-newer 경고를 내고 칸 검사를 건너뛴다', () => {
		const result = read(deck({ segments: [segment({ sceneVersion: 3, props: { later: true } })] }));
		expect(result.ok).toBe(true);
		expect(rules(result)).toEqual([['scene-version-newer', '/segments/0/sceneVersion']]);
	});

	it('경고와 오류가 함께 있으면 거절하고 오류만 돌려준다', () => {
		const ghost = segment({ id: 'ghost', scene: 'pie-chart' });
		const result = read(deck({ segments: [ghost, segment({ id: 'ghost' })] }));
		expect(rules(result)).toEqual([['duplicate-segment-id', '/segments/1/id']]);
	});
});

describe('지난 판', () => {
	const open = (value: unknown, id = 'sample', opener = openDeckVersion) =>
		opener({ id, read: async () => typeof value === 'string' ? value : JSON.stringify(value) }, LIST);

	it('지금의 장면으로 읽을 수 없는 구간을 모두 빼고 그 id를 준다', async () => {
		const gone = segment({ id: 'gone', props: { text: '옛 칸' } });
		const { opened, dropped } = await open(deck({
			segments: [gone, segment(), segment({ id: 'odd', beats: '옛 꼴' }), segment({ id: 7 }), segment({ id: 'two' })]
		}));
		// 꼴이 틀린 둘을 뺀 뒤에야 칸이 바뀐 구간을 찾는다.
		expect(dropped).toEqual(['odd', '', 'gone']);
		expect(opened).toMatchObject({ ok: true, deck: { segments: [{ id: 'one' }, { id: 'two' }] } });
		expect(await open(deck({ segments: [gone] }))).toMatchObject({ opened: { ok: true, deck: { segments: [] } }, dropped: ['gone'] });
	});

	it('판이 낮거나 장면이 없는 구간은 빼지 않는다', async () => {
		const { opened, dropped } = await open(deck({
			segments: [segment({ sceneVersion: 1, props: { text: '옛 칸' } }), segment({ id: 'ghost', scene: 'pie-chart' })]
		}));
		expect([opened.ok, dropped]).toEqual([true, []]);
	});

	it('되돌려 저장할 판은 버전까지 그대로 연다', async () => {
		const kept = segment({ takes: [{ id: 'a', name: '쓰는 버전', use: true }, { ...segment(), id: 'b', name: '남긴 버전', notes: '남긴 노트' }] });
		expect((await open(deck({ segments: [kept] }))).opened).toMatchObject({ ok: true, deck: { segments: [kept] } });
	});

	it('그려서 보일 판에서는 쓰지 않는 버전을 읽기 전에 떼어, 그 버전의 잘못으로 구간이 빠지거나 글이 남지 않는다', async () => {
		const takes = [{ id: 'a', name: '쓰는 버전', use: true }, { id: 'b', name: '표식', scene: 'marker-scene', beats: '옛 꼴', notes: '표식' }];
		const result = await open(deck({ segments: [segment({ takes }), segment({ id: 'odd', beats: '옛 꼴', takes }), segment({ id: 'two', takes: '표식' })] }), 'sample', openUsedVersion);
		expect(result).toMatchObject({ opened: { ok: true, warnings: [], deck: { segments: [segment(), segment({ id: 'two' })] } }, dropped: ['odd'] });
		expect(JSON.stringify(result)).not.toMatch(/표식|marker-scene|takes/);
	});

	it('버전이 없는 판은 원문 그대로 읽어, 유한하지 않은 수가 든 구간을 빼는 것이 달라지지 않는다', async () => {
		const far = segment({ id: 'far', enter: { kind: 'spin', angle: '@' } });
		const { opened, dropped } = await open(JSON.stringify(deck({ segments: [segment(), far] })).replace('"@"', '1e400'), 'sample', openUsedVersion);
		expect([opened.ok, dropped]).toEqual([true, ['far']]);
	});

	it('구간 밖의 잘못은 그대로 알리고, 이력에 없는 판과 덱 id가 아닌 주소는 없는 덱으로 답한다', async () => {
		expect((await open('<<<<<<<')).opened.ok).toBe(false);
		expect((await open(deck({ v: 99 }))).opened).toMatchObject({ ok: false, errors: [{ rule: 'deck-version-newer' }] });
		expect((await openDeckVersion({ id: 'sample', read: async () => null }, LIST)).opened)
			.toMatchObject({ ok: false, errors: [{ rule: 'deck-not-found' }] });
		const read = async () => { throw new Error('파일을 읽었다'); };
		expect((await openDeckVersion({ id: '../sample', read }, LIST)).opened)
			.toMatchObject({ ok: false, errors: [{ rule: 'invalid-deck-id' }] });
	});
});

it('지난 판에 지원하지 않는 열쇠가 있으면 그 구간만 뺀 덱으로 열지 않는다', async () => {
	const text = JSON.stringify(deck({ segments: [segment({ futureSlide: true })] }));
	expect(await openDeckVersion({ id: 'sample', read: async () => text }, LIST)).toMatchObject({
		opened: { ok: false, errors: [{ path: '/segments/0/futureSlide', message: expect.stringContaining('업데이트') }] }, dropped: []
	});
});
