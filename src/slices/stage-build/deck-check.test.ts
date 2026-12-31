import { describe, expect, it } from 'vitest';
import { drawnFindings, stopTally, subtitleClearance, type DrawnStopJson } from './deck-check-stops.server.ts';
import { typeFindings, type TextSizesJson } from './deck-check-type.server.ts';
import { deckCheckJson, deckCheckText, deckIssueLines, type DeckFindingJson } from './deck-check.wire.ts';

const SEGMENTS = [
	{ id: 'cover', title: '표지', scene: 'title' },
	{ id: 'points', title: '규칙은 두 줄이다', scene: 'two-column' }
];
const finding = (over: Partial<DeckFindingJson>): DeckFindingJson => ({
	level: 'warning', rule: 'overflow', message: '글이 넘친다', segment: 1, stop: null, path: null, ...over
});
const report = (findings: DeckFindingJson[], over: object = {}) =>
	deckCheckJson({ deck: 'talk', segments: SEGMENTS, stops: 4, drawn: 4, clearance: [], findings, ...over });

describe('덱 검사의 보고', () => {
	it('구간이 있는 문제에는 번호와 이름, 칸과 멈춤점을 적고 덱 전체의 문제에는 구간을 적지 않는다', () => {
		const made = report([
			finding({ stop: 1 }),
			finding({ level: 'error', rule: 'prop-field', message: '글이어야 한다', path: '/props/points/1' }),
			finding({ level: 'error', rule: 'theme-missing', message: '테마가 없습니다', segment: null, path: '/theme' })
		]);
		expect(deckCheckText(made)).toEqual([
			'덱 talk · 구간 2개 · 정지 자리 4개',
			'오류 · 덱 전체 · /theme · 테마가 없습니다',
			'오류 · 2번 「규칙은 두 줄이다」 · /props/points/1 · 글이어야 한다',
			'경고 · 2번 「규칙은 두 줄이다」 · 멈춤점 1 · 글이 넘친다',
			'오류 2개 · 경고 1개'
		]);
		expect(made.issues[1]).toEqual({
			level: 'error', rule: 'prop-field', message: '글이어야 한다', path: '/props/points/1', stop: null,
			segment: { number: 2, id: 'points', title: '규칙은 두 줄이다', scene: 'two-column' }
		});
		expect(made.issues[0]?.segment).toBeNull();
		expect(made.issues[2]?.stop).toBe(1);
	});

	it('멈춤점은 편집기의 번호로 부른다. 0은 도착이고 1부터 멈춤점이다', () => {
		const made = report([finding({ stop: 0 }), finding({ stop: 2, message: '아래가 넘친다' })]);
		expect(made.issues.map(({ stop }) => stop)).toEqual([0, 2]);
		expect(deckCheckText(made).slice(1, 3)).toEqual([
			'경고 · 2번 「규칙은 두 줄이다」 · 도착 · 글이 넘친다',
			'경고 · 2번 「규칙은 두 줄이다」 · 멈춤점 2 · 아래가 넘친다'
		]);
	});

	it('같은 구간의 여러 멈춤점에서 나온 같은 문제는 첫 멈춤점에 한 번만 적는다', () => {
		const made = report([
			finding({ stop: 0 }), finding({ stop: 1 }), finding({ stop: 2 }),
			finding({ stop: 1, message: '다른 글이 넘친다' }),
			finding({ stop: 1, segment: 0 })
		]);
		expect(made.issues.map(({ segment, stop, message }) => [segment?.number, stop, message])).toEqual([
			[1, 1, '글이 넘친다'],
			[2, 0, '글이 넘친다 · 외 2곳'],
			[2, 1, '다른 글이 넘친다']
		]);
	});

	it('잰 자리만 다른 문제는 key로 묶고, 한 멈춤점에 둘이면 둘 다 남긴다', () => {
		const made = report([
			finding({ stop: 0, message: 'p 가 나간다(왼쪽 1)', key: 'p' }), finding({ stop: 0, message: 'p 가 나간다(왼쪽 9)', key: 'p' }),
			finding({ stop: 1, message: 'p 가 나간다(왼쪽 2)', key: 'p' }), finding({ stop: 1, message: 'p 가 나간다(왼쪽 8)', key: 'p' })
		]);
		expect(made.issues.map(({ message }) => message)).toEqual([
			'p 가 나간다(왼쪽 1) · 외 1곳', 'p 가 나간다(왼쪽 9) · 외 1곳'
		]);
	});

	it('이름과 까닭의 줄바꿈과 제어 문자는 한 줄에 빈칸으로 찍고 JSON에는 그대로 둔다', () => {
		const title = '첫 줄\n둘째\u001b[31m 줄';
		const made = report([finding({ message: '까닭\r\n하나', segment: 0 })], { segments: [{ id: 'cover', title, scene: 'title' }] });
		expect(deckCheckText(made)[1]).toBe('경고 · 1번 「첫 줄 둘째 [31m 줄」 · 까닭  하나');
		expect(made.issues[0]?.segment?.title).toBe(title);
	});

	it('긴 이름은 줄에서만 자르고, 이름이 없는 구간은 번호만 적는다', () => {
		const long = '가'.repeat(60);
		const made = report([finding({ segment: 0 }), finding({ segment: 1 })], {
			segments: [{ id: 'a', title: long, scene: 'title' }, { id: '', title: '', scene: '' }]
		});
		expect(deckCheckText(made).slice(1, 3)).toEqual([`경고 · 1번 「${'가'.repeat(40)}…」 · 글이 넘친다`, '경고 · 2번 구간 · 글이 넘친다']);
		expect(made.issues[0]?.segment?.title).toBe(long);
	});

	it('그려 보지 않은 정지 자리가 있으면 첫 줄에 그려 본 수를 적는다', () => {
		expect(deckCheckText(report([], { drawn: 0 })))
			.toEqual(['덱 talk · 구간 2개 · 정지 자리 4개 · 그려 본 정지 자리 0개', '오류 0개 · 경고 0개']);
	});
});

it('덧씌운 값을 걸지 못한 까닭이 요소가 없어서인지, 어느 글의 값인지 잃어서인지 가려 적는다', () => {
	const adjust = [{ at: '9', tag: 'img', width: 200 }, { at: '1/2', text: '가', tag: 'p', of: 0, size: 40 }];
	const missing = [0, 1].map((item) => ({ segment: 0, item, font: null }));
	const found = drawnFindings({ segments: [{ adjust }] }, [{ segment: 0 }], [{ at: 0, ok: true, findings: [], missing }], new Set());
	expect(found.map(({ rule, path }) => [rule, path])).toEqual([['adjust-not-applied', '/adjust/0'], ['adjust-not-applied', '/adjust/1']]);
	expect(found.map(({ message }) => message.includes('어느 글의 값인지 잃었습니다'))).toEqual([false, true]);
});

describe('본문의 세로 균형', () => {
	const stops = [{ segment: 0 }, { segment: 0 }];
	const found = (body?: { above: number; below: number }) =>
		drawnFindings({ segments: [{}] }, stops, [{ at: 1, ok: true, findings: [], missing: [], ...(body && { body }) }], new Set());

	it('위나 아래로 쏠린 거리를 잰 멈춤점의 경고로 적고, 그대로 두거나 표시하는 길을 알린다', () => {
		expect(found({ above: 40, below: 120 })).toEqual([{
			level: 'warning', rule: 'body-off-center', segment: 0, stop: 1, path: null,
			message: '본문 위 40px, 아래 120px로 위로 40px 쏠렸습니다. 의도한 배치면 그대로 두세요. '
				+ '장면의 요소에 data-off-center를 달면 다시 알리지 않습니다.'
		}]);
		expect(found({ above: 130.4, below: 70 })[0]?.message).toContain('본문 위 130px, 아래 70px로 아래로 30px 쏠렸습니다.');
	});

	it('위아래의 차이가 32px까지이거나 재지 않은 자리면 알리지 않는다', () => {
		expect([found({ above: 60, below: 92 }), found({ above: 92, below: 60 }), found()]).toEqual([[], [], []]);
		expect(found({ above: 60, below: 93 })).toHaveLength(1);
	});
});

describe('글자 크기', () => {
	const steps = [14, 17, 22, 26, 32, 40, 52, 64, 84].map((px, index) => ({ name: `--font-size-${index}`, px }));
	const read = (...texts: [number, string][]) => ({ steps, texts: texts.map(([px, text]) => ({ px, text, plot: false })), plot: [], heavy: 600 });
	const found = (...types: (ReturnType<typeof read> | null)[]) =>
		typeFindings(types.map(() => ({ segment: 0 })), types.map((type, at) => ({ at, type })));
	const keep = '의도한 크기면 그대로 두세요. 장면의 요소에 data-free-size를 달면 그 안의 글은 다시 알리지 않습니다.';

	it('작은 글과 테마에 없는 크기를 구간마다 한 줄로 모아 처음 나온 멈춤점에 적는다', () => {
		expect(found(read([40, '제목']), read([40, '제목'], [12, '이름'], [12, '다른 이름'], [11, '값']), read([12, '이름'], [30, '설명'], [24, '문장']))).toEqual([
			{
				level: 'warning', rule: 'text-too-small', segment: 0, stop: 1, path: null,
				message: `글자가 작아 뒷자리에서 읽기 어렵습니다: 11px 「값」, 12px 「이름」. ${keep}`
			},
			{
				level: 'warning', rule: 'font-size-off-scale', segment: 0, stop: 2, path: null,
				message: '테마의 글자 크기에 없는 값입니다: 24px 「문장」(가까운 크기는 --font-size-2 22px), '
					+ `30px 「설명」(가까운 크기는 --font-size-4 32px). ${keep}`
			}
		]);
	});

	it('보기는 셋까지만 적고 나머지는 가짓수로 줄인다', () => {
		expect(found(read([8, 'ㄱ'], [9, 'ㄴ'], [10, 'ㄷ'], [11, 'ㄹ'], [12, 'ㅁ']))[0]?.message).toContain('8px 「ㄱ」, 9px 「ㄴ」, 10px 「ㄷ」 외 2가지.');
	});

	it('64px보다 큰 글자, 눈으로 가릴 수 없는 차이, 테마의 가장 작은 크기는 알리지 않는다', () => {
		expect(found(read([64.1, '6'], [65, '7'], [126, '0.20'], [200, '84'], [40.9, '제목'], [22.5, '본문'], [13.5, '눈금']))).toEqual([]);
		expect(found(read([61, '큰 제목']))).toHaveLength(1);
		const small = { ...read([12, '눈금']), steps: [{ name: '--font-size-xs', px: 12 }, ...steps] };
		expect(typeFindings([{ segment: 0 }], [{ at: 0, type: small }])).toEqual([]);
	});

	it('한 화면의 크기가 여섯 가지부터 알리고, 눈금 크기와 64px보다 큰 글자는 세지 않는다', () => {
		const five: [number, string][] = [[14, '눈금'], [17, '가'], [22, '나'], [22.4, '다'], [32, '라'], [40, '마'], [52, '바'], [84, '9'], [160, '7']];
		// 멈춤점마다 다섯 가지면, 모아서 여섯 가지여도 한 화면의 일이 아니다
		expect(found(read(...five), read([26, '사']))).toEqual([]);
		expect(found(read(...five), read(...five, [65, '자']))).toEqual([]);
		// 여러 화면이 넘치면 처음 넘친 화면에 적는다
		expect(found(read(...five), read(...five, [26, '사']), read(...five, [26, '사'], [64, '아']))).toEqual([{
			level: 'warning', rule: 'too-many-font-sizes', segment: 0, stop: 1, path: null,
			message: `한 화면에 글자 크기가 6가지입니다(17, 22, 26, 32, 40, 52px). 역할이 같은 글은 크기를 맞춰 5가지까지로 줄이세요. ${keep}`
		}]);
	});

	it('테마에 없는 크기도 눈으로 가릴 수 없는 만큼만 다르면 한 가지로 센다', () => {
		const many = (...texts: [number, string][]) => found(read([17, '가'], [22, '나'], [26, '다'], [32, '라'], ...texts)).map(({ rule }) => rule);
		expect(many([45.4, '마'], [45.6, '바'])).toEqual(['font-size-off-scale']);
		expect(many([45.4, '마'], [47.6, '바'])).toEqual(['font-size-off-scale', 'too-many-font-sizes']);
	});

	it('읽지 않은 자리는 건너뛰고, 멈춤점은 그 구간에서 센다', () => {
		const stops = [{ segment: 0 }, { segment: 1 }, { segment: 1 }];
		const made = typeFindings(stops, [{ at: 0, type: null }, { at: 1, type: read([22, '본문']) }, { at: 2, type: read([12, '이름']) }]);
		expect(made.map(({ segment, stop, rule }) => [segment, stop, rule])).toEqual([[1, 1, 'text-too-small']]);
	});
});

describe('안내 상자로 그려진 구간', () => {
	const box = '슬라이드를 그리지 못했습니다: bad-migrate. 옮기는 함수(migrate)가 던졌다: 깨졌다';
	const stops = [{ segment: 0 }, { segment: 1 }, { segment: 1 }, { segment: 2 }];
	const ok = (at: number): DrawnStopJson => ({ at, ok: true, findings: [], missing: [] });
	const drawn = [ok(0), { ...ok(1), unmigrated: box }, { ...ok(2), unmigrated: box }, ok(3)];

	it('구간마다 오류 한 줄로 적는다', () => {
		expect(drawnFindings({ segments: [{}, {}, {}] }, stops, drawn, new Set())).toEqual([
			{ level: 'error', rule: 'scene-not-migrated', message: box, segment: 1, stop: null, path: '/props' }
		]);
	});

	it('그려 본 수에 넣지 않고, 그려 보지 못했다는 줄도 덧붙이지 않는다', () => {
		expect(stopTally(stops, [[0], [1, 2], [3]], drawn)).toEqual({ drawn: 2, findings: [] });
	});
});

describe('그려 보지 못한 자리', () => {
	const stops = [0, 0, 0, 1, 2, 2, 3].map((segment) => ({ segment }));
	const drawn: DrawnStopJson[] = [{ at: 0, ok: false, message: 'ready-timeout' }, { at: 3, ok: true, findings: [], missing: [] }];
	const line = (segment: number | null, message: string) =>
		({ level: 'error', rule: 'stops-not-drawn', segment, stop: null, path: null, message });

	it('열어 본 구간은 구간마다 적고, 열어 보지 못한 구간은 덱 전체의 한 줄로 묶는다', () => {
		expect(stopTally(stops, [[0, 1, 2], [3], [4, 5], [6]], drawn)).toEqual({
			drawn: 1,
			findings: [
				line(0, '이 구간의 정지 자리 2개를 그려 보지 못했습니다. 앞의 오류를 먼저 고치고 다시 검사하세요.'),
				line(null, '정지 자리 3개를 그려 보지 못했습니다. 잇달아 실패한 구간을 먼저 고치고 다시 검사하세요.')
			]
		});
	});

	it('구간의 줄은 그 구간에서 준비하지 못한 화면의 오류 뒤에 둔다', () => {
		const made = report([
			finding({ level: 'error', rule: 'stops-not-drawn', message: '그려 보지 못했습니다' }),
			finding({ level: 'error', rule: 'stop-not-ready', message: '준비하지 못했습니다', stop: 0 }),
			finding({ message: '넘친다', stop: 1 })
		]);
		expect(made.issues.map(({ rule }) => rule)).toEqual(['stop-not-ready', 'stops-not-drawn', 'overflow']);
	});
});

describe('읽지 못한 덱의 줄', () => {
	const wrong = (n: number) => ({ rule: 'prop-field', path: `/segments/2/props/points/${n}`, message: '글이어야 한다' });

	it('구간 번호는 경로에서 읽어 1부터 세고, 덱 전체의 문제는 구간을 적지 않는다', () => {
		expect(deckIssueLines('talk', [
			wrong(1), { rule: 'deck-shape', path: '', message: 'JSON 으로\n읽을 수 없다' }, { rule: 'deck-shape', path: '/theme', message: '글이어야 한다' }
		])).toEqual([
			'덱 talk · 3번 구간 · /props/points/1 · 글이어야 한다',
			'덱 talk · JSON 으로 읽을 수 없다',
			'덱 talk · /theme · 글이어야 한다'
		]);
	});

	it('덱마다 다섯 줄까지 적고 나머지는 덱 검사로 보낸다', () => {
		const lines = deckIssueLines('talk', Array.from({ length: 8 }, (_, n) => wrong(n)));
		expect(lines).toHaveLength(6);
		expect(lines.at(-1)).toBe('덱 talk · 외 3건은 hub deck check talk로 보세요.');
		expect(deckIssueLines('talk', Array.from({ length: 5 }, (_, n) => wrong(n)))).toHaveLength(5);
	});
});

describe('그래프 글자의 강약', () => {
	type Item = [role: string, text: string, weight: number, contrast: number | null, px?: number | null];
	const read = (plot: Item[], heavy = 600) =>
		({ steps: [], texts: [], heavy, plot: plot.map(([role, text, weight, contrast, px = 20]) => ({ role, text, px, weight, contrast })) });
	const found = (...types: TextSizesJson[]) => typeFindings(types.map(() => ({ segment: 0 })), types.map((type, at) => ({ at, type })));
	const rules = (plot: Item[], heavy?: number) => found(read(plot, heavy)).map(({ rule }) => rule);
	const axis: Item = ['axis-name', '열수요 (kW)', 400, 7.7];

	it('정한 강약대로 그린 그래프와, 굵게 적은 결과 값은 알리지 않는다', () => {
		expect(rules([axis, ['tick', '80', 400, 4.8], ['legend', '측정', 400, 4.8, 18], ['name', '예측', 400, 4.8, 18], ['value', '12.4', 400, 7.7], ['value-strong', '6.2', 600, 17.7]])).toEqual([]);
		// 강조한 계열의 이름은 축 이름만큼까지 올려도 된다
		expect(rules([axis, ['legend', '측정', 400, 7.7]])).toEqual([]);
	});

	it('굵은 보조 글을 한 줄로 모아 처음 나온 멈춤점에 적고, 같은 글을 강약 규칙으로 다시 알리지 않는다', () => {
		const bold: Item[] = [axis, ['legend', '측정', 600, 17.7], ['tick', '80', 700, 4.8]];
		expect(found(read([axis]), read(bold), read(bold))).toEqual([{
			level: 'warning', rule: 'plot-text-bold', segment: 0, stop: 1, path: null,
			message: '그래프에서 거드는 글이 굵습니다: 범례 「측정」, 눈금 「80」. '
				+ '보통 굵기로 낮추세요. 그래프가 말하려는 값이면 역할을 value-strong으로 적으세요.'
		}]);
	});

	it('굵기는 테마가 정한 굵은 글자와 견준다', () => {
		const medium: Item[] = [['axis-name', '열수요', 500, 7.7], ['legend', '측정', 500, 4.8]];
		expect(rules(medium)).toEqual([]);
		expect(rules(medium, 500)).toEqual(['plot-text-bold']);
	});

	it('범례나 선의 이름이 화면에서 가장 센 축 이름보다 짙거나 굵으면 알린다', () => {
		expect(rules([axis, ['legend', '측정', 400, 17.7]])).toEqual(['plot-legend-over-axis']);
		expect(rules([axis, ['name', '예측', 500, 4.8]])).toEqual(['plot-legend-over-axis']);
		expect(rules([axis, ['axis-name', '시각', 400, 17.7], ['legend', '측정', 400, 17.7]])).toEqual([]);
	});

	it('범례가 축 이름보다 크면 알리고, 크기를 말할 수 없으면 견주지 않는다', () => {
		expect(rules([axis, ['legend', '측정', 400, 4.8, 24]])).toEqual(['plot-legend-over-axis']);
		expect(rules([axis, ['legend', '측정', 400, 4.8, 20.4]])).toEqual([]);
		expect(rules([axis, ['legend', '측정', 400, 4.8, null]])).toEqual([]);
		expect(rules([['axis-name', '열수요', 400, 7.7, null], ['legend', '측정', 400, 4.8, 24]])).toEqual([]);
	});

	it('축 이름부터 범례까지 조금씩 작아지는 크기는 한 화면의 가짓수에 세지 않는다', () => {
		const sizes = (...px: number[]) => px.map((size) => ({ px: size, text: `${size}`, plot: false }));
		const steps = [16, 18, 20, 22, 24, 28, 32, 36, 40].map((px) => ({ name: `--font-size-${px}`, px }));
		const ladder = [22, 20, 18].map((px) => ({ px, text: `${px}`, plot: true }));
		const five = sizes(24, 28, 32, 36, 40);
		expect(found({ ...read([]), steps, texts: [...five, ...ladder] })).toEqual([]);
		expect(found({ ...read([]), steps, texts: [...five, ...sizes(20)] }).map(({ rule }) => rule)).toEqual(['too-many-font-sizes']);
	});

	it('견줄 축 이름이 없거나, 색이나 바탕 때문에 짙기를 말할 수 없으면 알리지 않는다', () => {
		expect(rules([['legend', '측정', 400, 17.7]])).toEqual([]);
		expect(rules([axis, ['legend', '측정', 400, null]])).toEqual([]);
		expect(rules([['axis-name', '열수요', 400, null], ['legend', '측정', 400, 17.7]])).toEqual([]);
		// 눈으로 가릴 수 없는 차이
		expect(rules([axis, ['legend', '측정', 400, 8.2]])).toEqual([]);
	});

	it('모르는 역할은 쓸 수 있는 이름과 함께 알린다', () => {
		expect(found(read([['legends', '측정', 700, 17.7]]))).toMatchObject([{
			rule: 'plot-text-role', message: 'data-plot-text에 없는 역할입니다: legends 「측정」. '
				+ '쓸 수 있는 역할은 axis-name, tick, legend, name, value, value-strong입니다.'
		}]);
	});
});

describe('부제와 그림 사이', () => {
	it('부제인지 불확실한 자리 수는 경고에 더하지 않고 끝에 한 번 적는다', () => {
		const clearance = [0, 1, 2].map((stop) => ({ segment: 1, stop, status: 'unmeasured', reason: 'uncertain-subtitle' }));
		const lines = deckCheckText(report([], { clearance: [...clearance, { segment: 2, stop: 0, status: 'unmeasured' }] }));
		expect(lines.slice(1)).toEqual(['오류 0개 · 경고 0개', '부제인지 확실하지 않아 간격을 재지 않은 자리 3곳(자세한 내용은 --json)']);
		expect(deckCheckText(report([]))).toHaveLength(2);
	});

	it('측정 실패만 경고하고 부제 후보와 빈 본문은 사유를 남긴다', () => {
		const readings = [null, { reason: 'uncertain-subtitle' }, { reason: 'no-figure' }] as const;
		const drawn = readings.map((clearance, at) => ({ at, ok: true as const, findings: [], missing: [], clearance }));
		const result = subtitleClearance(readings.map(() => ({ segment: 0 })), drawn, new Set());
		expect(result.clearance).toMatchObject([
			{ status: 'unmeasured' }, { status: 'unmeasured', reason: 'uncertain-subtitle' }, { status: 'not-applicable', reason: 'no-figure' }
		]);
		expect(result.findings).toMatchObject([{ rule: 'subtitle-gap-unmeasured', stop: 0 }]);
	});

	it('최솟값보다 좁은 자리만 구간별로 묶어 가장 좁은 멈춤과 개수를 적는다', () => {
		const gaps = [16, 15, 3, 17, 16, 17];
		const stops = gaps.map((_, at) => ({ segment: at < 4 ? 0 : 1 }));
		const drawn = gaps.map((gap, at) => ({ at, ok: true as const, findings: [], missing: [], clearance: { gap, minimum: 16 } }));
		const { clearance, findings: found } = subtitleClearance(stops, drawn, new Set([0]));
		expect(clearance.map(({ status }) => status)).toEqual(['pass', 'warning', 'warning', 'pass', 'pass', 'pass']);
		expect(found).toEqual([{
			level: 'warning', rule: 'subtitle-gap', segment: 0, stop: 2, path: null,
			message: expect.stringMatching(/3px.*16px.*2곳/)
		}]);
	});
});
