import { describe, expect, it } from 'vitest';
import { changedValues, deckValues, wordMarks, type EditorNames, type SceneMeta, type ValueSegment } from './changed-values.wire.ts';

const text = (label: string) => ({ kind: 'text', label });
const scenes: SceneMeta[] = [
	{
		id: 'rule', name: '규칙 하나', fields: {
			title: text('제목'),
			points: { kind: 'list', item: text('줄') },
			picture: { kind: 'media', label: '그림' },
			ratio: { kind: 'number', label: '비중', unit: '%' },
			gap: { kind: 'number', label: '간격', unit: 'px' },
			dark: { kind: 'boolean', label: '어두운 바탕' },
			tone: { kind: 'color', label: '색' },
			when: { kind: 'beat', label: '나타나는 때' },
			boxes: {
				kind: 'list', item: {
					kind: 'variant', label: '상자', tag: 'type',
					cases: { text: { text: text('글'), size: { kind: 'number', label: '크기', unit: null } }, image: { src: { kind: 'media', label: '그림' } } }
				}
			}
		}
	},
	{ id: 'quote', name: '인용', fields: { title: text('인용한 글') } }
];
const names: EditorNames = {
	title: ({ scene, props }) => String(props.title ?? scene),
	element: (_segment, _scenes, item) => ({ name: item.text ?? '두 단', values: item.size === undefined ? '좌우 바꿈' : `글자 크기 ${item.size}px` }),
	option: (value) => value === 'accent' ? '강조' : value,
	entrance: (kind) => ({ cut: '바로 바꾸기', morph: '모핑' })[kind] ?? kind,
	setting: (key) => ({ title: '덱 제목', canvas: '화면 비율', theme: '테마', pageFrame: '쪽 번호와 출처 표시', type: '덱 전체 글자' })[key] ?? key,
	ratio: ({ h }) => h === 800 ? '16:10' : '16:9',
	madeWith: ({ h }) => h === 800 ? '16:10으로 만든' : '16:9로 만든',
	letters: (type) => type?.scale === undefined ? '' : `크기 ${Math.round(type.scale * 100)}%`
};
const segment = (more: Partial<ValueSegment> = {}): ValueSegment => ({
	id: 'one', scene: 'rule', sceneVersion: 1, seed: 1, props: { title: '첫 제목' }, beats: [], ...more
});
/** 실험만 고친 구간이면 다른 칸의 까닭이 모두 온다. */
const every = ['props', 'scene', 'adjust', 'canvas', 'beats', 'enter', 'source', 'pageFrame', 'notes'];
const withTakes = [...every, 'takes'];
const values = (before: Partial<ValueSegment>, after: Partial<ValueSegment>, numbers: [number, number] = [1, 1], moved = false) =>
	changedValues({ moved, both: false, causes: before.takes ?? after.takes ? withTakes : every, now: { number: numbers[0], segment: segment(before) }, next: { number: numbers[1], segment: segment(after) } }, scenes, names);
const props = (before: Record<string, unknown>, after: Record<string, unknown>) => values({ props: before }, { props: after });

describe('내용', () => {
	it('장면이 선언한 칸의 이름으로 바뀐 칸만 적는다', () => {
		expect(props({ title: '앞', ratio: 20, gap: 8, dark: false, tone: 'accent', when: 0 }, { title: '뒤', ratio: 35, gap: 12, dark: true, tone: 'muted', when: 2 }))
			.toEqual([
				{ label: '제목', before: '앞', after: '뒤' },
				{ label: '비중', before: '20%', after: '35%' },
				{ label: '간격', before: '8 px', after: '12 px' },
				{ label: '어두운 바탕', before: '꺼짐', after: '켜짐' },
				{ label: '색', before: '강조', after: 'muted' },
				{ label: '나타나는 때', before: '첫 장면', after: '3번째 장면' }
			]);
	});

	it('목록의 앞에 한 줄을 더하면 그 줄만 적는다', () => {
		expect(props({ points: ['둘째', '셋째'] }, { points: ['첫째', '둘째', '셋째'] })).toEqual([{ label: '줄 1', before: null, after: '첫째' }]);
	});

	it('목록에서 고친 줄과 뺀 줄은 저마다 그 자리의 번호로 적는다', () => {
		expect(props({ points: ['가', '나', '다', '라'] }, { points: ['가', '나 고침', '다'] })).toEqual([
			{ label: '줄 2', before: '나', after: '나 고침' }, { label: '줄 4', before: '라', after: null }
		]);
	});

	it('목록 안의 상자는 달라진 칸까지 내려가 적고, 갈래가 바뀐 상자는 통째로 적는다', () => {
		const kept = { type: 'text', text: '그대로', size: 20 };
		expect(props({ boxes: [kept, { type: 'text', text: '앞', size: 20 }] }, { boxes: [kept, { type: 'text', text: '앞', size: 32 }] }))
			.toEqual([{ label: '상자 2 · 크기', before: '20', after: '32' }]);
		expect(props({ boxes: [{ type: 'text', text: '앞', size: 20 }] }, { boxes: [{ type: 'image', src: 'media:a' }] }))
			.toEqual([{ label: '상자 1', before: '앞 · 20', after: '그림·영상' }]);
	});

	it('매체와 이름 모르는 칸도 값이 달라졌다고 적고, 칸의 영어 이름을 보이지 않는다', () => {
		expect(props({ picture: 'media:a' }, { picture: 'media:b' })).toEqual([{ label: '그림', before: '이전 파일', after: '새 파일' }]);
		expect(props({ picture: '' }, { picture: 'media:b' })).toEqual([{ label: '그림', before: null, after: '그림·영상' }]);
		expect(props({ hidden: { x: 1 } }, { hidden: { x: 2 } })).toEqual([{ label: '내용', before: '1', after: '2' }]);
	});
});

describe('내용 밖의 까닭', () => {
	it('장면을 바꾸면 새 장면의 칸 이름으로 적고, 앞 장면에만 있던 칸은 앞 장면의 이름과 단위로 적는다', () => {
		expect(values({ props: { title: '첫 제목', points: ['하나', '둘'], gap: 8 } }, { scene: 'quote', props: { title: '새 제목' } })).toEqual([
			{ label: '모양', before: '규칙 하나', after: '인용' }, { label: '인용한 글', before: '첫 제목', after: '새 제목' },
			{ label: '줄', before: '하나, 둘', after: null }, { label: '간격', before: '8 px', after: null }
		]);
		expect(values({}, { sceneVersion: 2, seed: 7 })).toEqual([
			{ label: '슬라이드 코드 버전', before: '1', after: '2' }, { label: '무작위 값', before: '1', after: '7' }
		]);
	});

	it('덧씌운 값은 편집기가 부르는 이름으로 요소마다 적는다', () => {
		const item = (text: string, size: number, at = '/title') => ({ at, text, size });
		expect(values({ adjust: [item('제목', 40)] }, { adjust: [item('제목', 52), item('둘째', 20, '/points/1')] })).toEqual([
			{ label: '제목', before: '글자 크기 40px', after: '글자 크기 52px' },
			{ label: '둘째', before: '손대지 않음', after: '글자 크기 20px' }
		]);
		expect(values({ adjust: [item('제목', 40)] }, {})).toEqual([{ label: '제목', before: '글자 크기 40px', after: '손대지 않음' }]);
	});

	it('목록의 줄이 밀려 자리만 따라간 덧씌운 값은 바뀐 값으로 적지 않는다', () => {
		expect(values(
			{ props: { points: ['둘째'] }, adjust: [{ at: '/points/0', text: '둘째', size: 20 }] },
			{ props: { points: ['첫째', '둘째'] }, adjust: [{ at: '/points/1', text: '둘째', size: 20 }] }
		)).toEqual([{ label: '줄 1', before: null, after: '첫째' }]);
	});

	it('같은 글이 두 칸에 있을 때 값을 다른 칸으로 옮겨 달면 두 칸을 모두 적는다', () => {
		const props = { title: '같은  글\n둘째 줄', points: ['같은 글'] };
		expect(values(
			{ props, adjust: [{ at: '/title', text: '같은 글', size: 20 }] }, { props, adjust: [{ at: '/points/0', text: '같은 글', size: 20 }] }
		)).toEqual([
			{ label: '같은 글', before: '손대지 않음', after: '글자 크기 20px' }, { label: '같은 글', before: '글자 크기 20px', after: '손대지 않음' }
		]);
	});

	it('비율, 전환, 이어진 슬라이드, 출처, 쪽 번호를 적는다', () => {
		expect(values({}, { canvas: { w: 1280, h: 720 } })).toEqual([{ label: '화면 맞춤', before: '덱의 비율', after: '16:9로 만든 모양 그대로' }]);
		expect(values({ canvas: { w: 1280, h: 720 } }, { canvas: { w: 1280, h: 720, fit: 'redraw' } }))
			.toEqual([{ label: '화면 맞춤', before: '16:9로 만든 모양 그대로', after: '덱의 비율로 다시 그리기' }]);
		expect(values({}, { enter: { kind: 'morph', dur: 800, ease: 'linear' } })).toEqual([{ label: '들어오는 전환', before: '바로 바꾸기', after: '모핑 · 0.8초 · linear' }]);
		expect(values({}, { part: 'a', source: '통계청', pageFrame: false })).toEqual([
			{ label: '이어진 슬라이드', before: null, after: '같은 그림에서 이어짐' }, { label: '출처', before: null, after: '통계청' },
			{ label: '쪽 번호와 출처', before: '덱 설정을 따름', after: '이 슬라이드만 끔' }
		]);
	});

	it('멈춤점의 자리와 시간, 범위를 적는다', () => {
		expect(values({ beats: [{ at: 0.3 }] }, { beats: [{ at: 0.3 }, { at: 0.725 }], range: [0, 0.8] })).toEqual([
			{ label: '슬라이드 범위', before: '0%–100%', after: '0%–80%' }, { label: '멈춤 지점', before: '1개 · 30%', after: '2개 · 30%, 72.5%' }
		]);
		expect(values({ beats: [{ at: 0.3 }] }, { beats: [{ at: 0.3, dur: 600, ease: 'ease', auto: 2000 }] }))
			.toEqual([{ label: '2번째 장면', before: '기본값', after: '이동 0.6초 · 이징 ease · 자동 넘김 2초' }]);
	});

	it('노트는 구간의 것과 멈춤점의 것을 가른다. 멈춤점을 더해 밀린 노트는 적지 않는다', () => {
		expect(values({ notes: '앞', beats: [{ at: 0.5, notes: '가' }] }, { notes: '뒤', beats: [{ at: 0.5, notes: '나' }] })).toEqual([
			{ label: '슬라이드 노트', before: '앞', after: '뒤' }, { label: '2번째 장면 노트', before: '가', after: '나' }
		]);
		expect(values({ beats: [{ at: 0.5, notes: '가' }] }, { beats: [{ at: 0.2 }, { at: 0.5, notes: '가' }] }))
			.toEqual([{ label: '멈춤 지점', before: '1개 · 50%', after: '2개 · 20%, 50%' }]);
	});

	it('버전은 쓰는 것과 이름의 목록을 적고, 이름표가 그대로면 쓰지 않는 버전의 내용이 달라졌다고 적는다', () => {
		const [one, two] = [{ id: 'a', name: '버전 1' }, { id: 'b', name: '버전 2' }];
		const takes = (used: string) => ({ takes: [one, two].map((take) => take.id === used ? { ...take, use: true as const } : take) });
		expect(values({}, takes('b'))).toEqual([{ label: '쓰는 버전', before: null, after: '버전 2' }, { label: '버전', before: null, after: '버전 1, 버전 2' }]);
		expect(values(takes('a'), takes('b'))).toEqual([{ label: '쓰는 버전', before: '버전 1', after: '버전 2' }]);
		expect(values(takes('a'), takes('a'))).toEqual([{ label: '쓰지 않는 버전', before: '이전 내용', after: '새 내용' }]);
		const alone = { number: 1, segment: segment() };
		expect(changedValues({ moved: false, both: false, causes: withTakes, now: alone, next: alone }, scenes, names))
			.toEqual([{ label: '쓰는 버전', before: '이전 버전', after: '새 버전' }]);
	});

	it('까닭이 버전이 아니면 양쪽에서 고친 구간에도 쓰지 않는 버전의 내용이 달라졌다고 적지 않는다', () => {
		const side = (notes: string) => ({ number: 1, segment: segment({ notes, takes: [{ id: 'a', name: '버전 1' }, { id: 'b', name: '버전 2', use: true }] }) });
		expect(changedValues({ moved: false, both: true, causes: ['notes'], now: side('앞'), next: side('뒤') }, scenes, names))
			.toEqual([{ label: '슬라이드 노트', before: '앞', after: '뒤' }]);
	});

	it('번호는 옮긴 구간에만 적는다. 앞이 늘어 밀린 구간에는 적지 않는다', () => {
		expect(values({}, {}, [2, 5], true)).toEqual([{ label: '순서', before: '2번째', after: '5번째' }]);
		expect(values({}, {}, [2, 3])).toEqual([]);
	});

	it('한쪽이 없는 구간에는 견줄 값이 없다', () => {
		expect(changedValues({ moved: false, both: false, causes: every, now: null, next: { number: 1, segment: segment() } }, scenes, names)).toEqual([]);
	});

	it('승인해도 그대로 남을 라이브의 값은 적지 않는다. 양쪽에서 고친 구간이면 두 쪽의 차이를 모두 적는다', () => {
		const row = {
			moved: true, now: { number: 2, segment: segment({ props: { title: '라이브에서 고친 제목' }, notes: '앞' }) },
			next: { number: 1, segment: segment({ notes: '뒤' }) }
		};
		expect(changedValues({ ...row, both: false, causes: ['code', 'notes'] }, scenes, names)).toEqual([
			{ label: '순서', before: '2번째', after: '1번째' }, { label: '슬라이드 노트', before: '앞', after: '뒤' }
		]);
		expect(changedValues({ ...row, both: true, causes: ['notes'] }, scenes, names).map(({ label }) => label)).toEqual(['제목', '순서', '슬라이드 노트']);
	});

	it('읽는 말로 가릴 수 없는 차이도 바뀌었다고 적는다', () => {
		expect(values({ enter: { kind: 'push', params: { side: 'left' } } }, { enter: { kind: 'push', params: { side: 'right' } } }))
			.toEqual([{ label: '들어오는 전환', before: 'push · 이전 설정', after: 'push · 새 설정' }]);
	});
});

it('덱의 설정은 편집기의 이름으로 앞뒤 값을 적는다', () => {
	const now = { title: '앞', canvas: { w: 1280, h: 720 }, theme: 'default' };
	const next = { title: '뒤', canvas: { w: 1280, h: 800 }, theme: 'neon', pageFrame: true, type: { scale: 1.1 } };
	expect(deckValues(now, next, ['title', 'canvas', 'theme', 'pageFrame', 'type'], names, (id) => id === 'neon' ? '네온' : '기본')).toEqual([
		{ label: '덱 제목', before: '앞', after: '뒤' }, { label: '화면 비율', before: '16:9', after: '16:10' },
		{ label: '테마', before: '기본', after: '네온' }, { label: '쪽 번호와 출처 표시', before: '꺼짐', after: '켜짐' },
		{ label: '덱 전체 글자', before: null, after: '크기 110%' }
	]);
});

it('두 글에서 앞뒤로 같은 낱말을 빼고 달라진 곳만 표시한다', () => {
	expect(wordMarks('한 장에 한 가지', '한 장에 두 가지')).toEqual({ before: ['한 장에 ', '한', ' 가지'], after: ['한 장에 ', '두', ' 가지'] });
	expect(wordMarks('그대로', '그대로 늘림')).toEqual({ before: ['', '그대로', ''], after: ['', '그대로 늘림', ''] });
	expect(wordMarks(null, '새 글')).toEqual({ before: ['', '', ''], after: ['새 글', '', ''] });
});
