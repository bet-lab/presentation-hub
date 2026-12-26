// 읽을 때의 검사: 멈춤점 차례, range 안, range[0] 과 같은 멈춤점, 구간 id 겹침, 장면 칸, 덧씌운 값이 가리키는 칸.
import { describe, expect, it } from 'vitest';
import { readDeck, readSceneMetas } from './deck.wire.ts';

const COLORS = ['--color-text-primary', '--color-accent'];
const SCENES = readSceneMetas({
	scenes: [
		{
			id: 'every-field',
			version: 1,
			name: '모든 칸',
			kind: 'continuous',
			fields: {
				title: { kind: 'text', label: '제목', description: null },
				photo: { kind: 'media', label: '사진', description: null, pixels: false },
				count: { kind: 'number', label: '개수', description: null, unit: null, min: 0, max: 10, step: 1 },
				ratio: { kind: 'number', label: '비율', description: null, unit: null, min: null, max: null, step: null },
				accent: { kind: 'color', label: '강조색', description: null, options: COLORS },
				align: { kind: 'select', label: '정렬', description: null, options: ['left', 'right'] },
				grid: { kind: 'list', description: null, item: { kind: 'list', description: null, item: { kind: 'number', label: '값', description: null, unit: null, min: -1, max: null, step: null } } }
			},
			anchors: [],
			beats: [0.5, 1],
			beatDur: 800,
			continuable: true,
			variantOf: null
		}
	]
});

const MEDIA = `media:${'0a'.repeat(32)}`;
const PROPS = { title: '제목', photo: MEDIA, count: 3, ratio: -2.5, accent: '--color-accent', align: 'left', grid: [[0, 4], []] };

const segment = (over: Record<string, unknown> = {}) => ({
	id: 'one',
	scene: 'every-field',
	sceneVersion: 1,
	seed: 1,
	props: PROPS,
	beats: [],
	...over
});

const issues = (...segments: unknown[]) => {
	const result = readDeck(
		JSON.stringify({ v: 1, id: 'sample', title: '덱', canvas: { w: 1280, h: 800 }, theme: 'default', segments }),
		{ id: 'sample', scenes: SCENES }
	);
	return (result.ok ? [] : result.errors).map((i) => [i.rule, i.path]);
};

const props = (over: Record<string, unknown>) => segment({ props: { ...PROPS, ...over } });

describe('덧씌운 값', () => {
	const missing = (adjust: Record<string, unknown>[], over: Record<string, unknown> = {}) => {
		const deck = { v: 1, id: 'sample', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default',
			segments: [segment({ props: { ...PROPS, ...over }, adjust: adjust.map((item) => ({ ...item, size: 40 })) })] };
		const read = readDeck(JSON.stringify(deck), { id: 'sample', scenes: SCENES });
		if (!read.ok) throw new Error(JSON.stringify(read.errors));
		return read.warnings.map((warning) => `${warning.rule} ${warning.path}`);
	};

	it('내용에 있는 칸과 항목, 자식 차례는 받는다', () => {
		expect(missing([{ at: '/title' }, { at: '/grid' }, { at: '/grid/0/1', text: '4' }, { at: '9/9', tag: 'p' }])).toEqual([]);
	});

	it('내용에 없는 칸이나 항목이면 경고한다', () => {
		expect(missing([{ at: '/heading' }, { at: '/grid/2' }, { at: '/grid/0/1/0' }])).toEqual([
			'adjust-field-missing /segments/0/adjust/0/at',
			'adjust-field-missing /segments/0/adjust/1/at',
			'adjust-field-missing /segments/0/adjust/2/at'
		]);
	});

	it('목록의 항목은 적어 둔 글을 따라가고, 그 글의 항목이 없거나 가릴 수 없으면 경고한다', () => {
		const grid = [[5, 7]];
		expect(missing([{ at: '/grid/0/3', text: '7' }], { grid })).toEqual([]);
		expect(missing([{ at: '/grid/0/0', text: '4' }], { grid })).toEqual(['adjust-field-missing /segments/0/adjust/0/at']);
		expect(missing([{ at: '/grid/0/1', text: '7' }], { grid: [[7, 5, 7]] })).toEqual(['adjust-field-missing /segments/0/adjust/0/at']);
		// 목록이 아닌 칸은 글을 고쳐도 그 칸이다
		expect(missing([{ at: '/title', text: '옛 제목' }])).toEqual([]);
	});
});

describe('멈춤점', () => {
	it('range 안에서 늘어나는 멈춤점과 빈 멈춤점은 받는다', () => {
		expect(issues(segment({ beats: [{ at: 0.5 }, { at: 1, auto: 0 }] }), segment({ id: 'two', range: [0.2, 0.6] }))).toEqual([]);
	});

	it('앞 멈춤점보다 크지 않으면 beat-order', () => {
		expect(issues(segment({ beats: [{ at: 0.6 }, { at: 0.3 }, { at: 0.3 }, { at: 1 }] }))).toEqual([
			['beat-order', '/segments/0/beats/1'],
			['beat-order', '/segments/0/beats/2']
		]);
	});

	it('range 밖이면 beat-out-of-range, range[0] 과 같으면 beat-at-range-start', () => {
		expect(issues(segment({ range: [0.25, 0.75], beats: [{ at: 0.25 }, { at: 0.5 }, { at: 0.8 }] }))).toEqual([
			['beat-at-range-start', '/segments/0/beats/0'],
			['beat-out-of-range', '/segments/0/beats/2']
		]);
		expect(issues(segment({ range: [0.5, 1], beats: [{ at: 0.1 }] }))).toEqual([['beat-out-of-range', '/segments/0/beats/0']]);
		// range 가 없으면 [0, 1] 이다
		expect(issues(segment({ beats: [{ at: 0 }] }))).toEqual([['beat-at-range-start', '/segments/0/beats/0']]);
	});
});

describe('구간 id', () => {
	it('앞 구간과 같은 id 는 뒤 구간을 가리켜 duplicate-segment-id', () => {
		expect(issues(segment(), segment({ id: 'two' }), segment(), segment({ id: 'two' }))).toEqual([
			['duplicate-segment-id', '/segments/2/id'],
			['duplicate-segment-id', '/segments/3/id']
		]);
	});
});

describe('장면 칸(prop-field)', () => {
	it('여섯 종류의 칸에 맞는 값은 받는다', () => {
		expect(issues(segment(), segment({ id: 'two', props: { ...PROPS, count: 0, ratio: 1e9, align: 'right', grid: [] } }))).toEqual([]);
	});

	it('선언한 칸이 없으면 그 칸을 가리킨다', () => {
		const { title, ...rest } = PROPS;
		expect(title).toBe('제목');
		expect(issues(segment({ props: rest }))).toEqual([['prop-field', '/segments/0/props/title']]);
	});

	it('선언에 없는 열쇠는 오타로 본다', () => {
		expect(issues(props({ subtitle: '오타', 'a/b~c': 1 }))).toEqual([
			['prop-field', '/segments/0/props/subtitle'],
			['prop-field', '/segments/0/props/a~1b~0c']
		]);
	});

	it('종류마다 맞지 않는 값을 거절한다', () => {
		const cases: [Record<string, unknown>, string][] = [
			[{ title: 3 }, '/segments/0/props/title'],
			[{ photo: 'photos/a.png' }, '/segments/0/props/photo'],
			[{ photo: `media:${'A'.repeat(64)}` }, '/segments/0/props/photo'],
			[{ count: 11 }, '/segments/0/props/count'],
			[{ count: -1 }, '/segments/0/props/count'],
			[{ count: '3' }, '/segments/0/props/count'],
			[{ accent: '--color-danger' }, '/segments/0/props/accent'],
			[{ align: 'center' }, '/segments/0/props/align'],
			[{ grid: [[0], 'x'] }, '/segments/0/props/grid/1'],
			[{ grid: [[0, -2]] }, '/segments/0/props/grid/0/1'],
			[{ grid: { 0: [] } }, '/segments/0/props/grid']
		];
		for (const [over, path] of cases) expect(issues(props(over)), JSON.stringify(over)).toEqual([['prop-field', path]]);
	});

	it('켜기/끄기 칸은 true 와 false 만 받고 비슷한 값을 바꿔 읽지 않는다', () => {
		const scenes = readSceneMetas({ scenes: [{
			id: 'toggle', version: 1, name: '켜기', kind: 'slide',
			fields: {
				on: { kind: 'boolean', label: '보이기', description: null },
				marks: { kind: 'list', description: null, item: { kind: 'boolean', label: '표시', description: '하나씩 켭니다.' } }
			},
			anchors: [], beats: null, beatDur: 800, continuable: false, variantOf: null
		}] });
		const read = (props: Record<string, unknown>) => {
			const deck = { v: 1, id: 'sample', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default',
				segments: [{ id: 'one', scene: 'toggle', sceneVersion: 1, seed: 0, props, beats: [] }] };
			const result = readDeck(JSON.stringify(deck), { id: 'sample', scenes });
			return result.ok ? [] : result.errors.map(({ path, message }) => [path, message]);
		};
		expect(read({ on: true, marks: [false, true] })).toEqual([]);
		expect(read({ on: false, marks: [] })).toEqual([]);
		for (const on of [0, 1, 'true', 'false', '', null]) {
			expect(read({ on, marks: [] }), JSON.stringify(on)).toEqual([['/segments/0/props/on', '이 칸의 값은 true 나 false 여야 한다']]);
		}
		expect(read({ on: true, marks: [true, 0] }).map(([path]) => path)).toEqual(['/segments/0/props/marks/1']);
	});

	it('결함이 아주 많아도 던지지 않고 모두 답한다', () => {
		// 결함 200000 개: 함수 인자로 펼치면 인자 수의 한도를 넘는다
		const grid = [Array.from({ length: 200000 }, () => -5)];
		expect(issues(props({ grid }))).toHaveLength(200000);
	});

	it('칸의 말은 고칠 수 있는 한국어 글이다', () => {
		const result = readDeck(
			JSON.stringify({
				v: 1,
				id: 'sample',
				title: '덱',
				canvas: { w: 1280, h: 720 },
				theme: 'default',
				segments: [segment({ props: { ...PROPS, align: 'center' } })]
			}),
			{ id: 'sample', scenes: SCENES }
		);
		const message = result.ok ? '' : (result.errors[0]?.message ?? '');
		expect(message).toContain('left');
		expect(message).toContain('right');
		expect(message).toMatch(/[가-힣]/);
	});
});

describe('선택한 갈래의 칸과 구간 안의 등장 번호', () => {
	const beat = { kind: 'beat', label: '등장', description: null };
	const field = { kind: 'variant', label: '상자', description: null, tag: 'role', cases: {
		text: {
			show: beat, body: { kind: 'text', label: '글', description: null },
			width: { kind: 'number', label: '폭', description: null, unit: null, min: Number.MIN_VALUE, max: null, step: null },
			font: { kind: 'select', label: '글꼴', description: null, options: ['--font-heading'] },
			ink: { kind: 'color', label: '색', description: null, options: COLORS }
		},
		constructor: { src: { kind: 'media', label: '그림·영상', description: null, pixels: false } },
		group: { items: { kind: 'list', description: null, item: { kind: 'variant', tag: 'style', label: '모양', description: null, cases: { dot: { show: beat } } } } }
	} };
	const scenes = readSceneMetas({ scenes: [{
		id: 'every-field', version: 1, name: '상자', kind: 'slide',
		fields: { boxes: { kind: 'list', description: null, item: field } }, beats: [0.17, 0.83, 1],
		anchors: [], beatDur: 800, variantOf: null, continuable: false
	}] });
	const text = { role: 'text', show: 1, body: '글', width: 0.5, font: '--font-heading', ink: COLORS[0] };
	/** 장면 기본 멈춤점보다 실제 구간의 멈춤점 수가 적은 경우다. */
	const paths = (boxes: unknown[], beats = [{ at: 0.83 }]) => {
		const deck = { v: 1, id: 'cards', title: '글', canvas: { w: 1280, h: 720 }, theme: 'default',
			segments: [segment({ range: [0.17, 1], beats, props: { boxes } })] };
		const read = readDeck(JSON.stringify(deck), { id: 'cards', scenes });
		return read.ok ? [] : read.errors.map(({ path }) => path);
	};

	it('선언한 제 열쇠만 판별값으로 받고 각 항목의 누락·여분·나쁜 값을 JSON 포인터로 한꺼번에 알린다', () => {
		expect(paths([text, { role: 'constructor', src: MEDIA }, { role: 'group', items: [{ style: 'dot', show: 1 }] }])).toEqual([]);
		expect(paths([null, {}, { role: 'toString' }, { role: 'constructor', body: '' },
			{ ...text, width: 0, font: 'Arial', ink: 'url(foo)', 'a~/b': 3 },
			{ role: 'constructor', src: 'https://example.invalid/' }, { role: 'group', items: [{ style: 'dot', show: 2 }] }
		])).toEqual([
			'0', '1/role', '2/role', '3/src', '3/body', '4/width', '4/font', '4/ink', '4/a~0~1b', '5/src', '6/items/0/show'
		].map((suffix) => '/segments/0/props/boxes/' + suffix));
	});

	it('멈춤점이 없으면 0만, 있으면 마지막 번호까지만 정수로 받는다', () => {
		expect(paths([{ ...text, show: 0 }], [])).toEqual([]);
		expect(paths([text], [])).toEqual(['/segments/0/props/boxes/0/show']);
		for (const show of [-1, 0.5, '0', null, 2, Number.MAX_SAFE_INTEGER]) {
			expect(paths([{ ...text, show }]), String(show)).toEqual(['/segments/0/props/boxes/0/show']);
		}
	});
});
