import type { SpecimenLanguage } from './specimen-layouts.values.ts';

const BLUE = '#205467';
const RED = '#bb593a';
type Dot = { x: number; y: number; fill: string };

const picture = (width: number, height: number, radius: number, dots: readonly Dot[]) =>
	`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<rect width="${width}" height="${height}" fill="#f4efe5"/>
${dots.map(({ x, y, fill }) => `<circle cx="${x}" cy="${y}" r="${radius}" fill="${fill}"/>`).join('\n')}
</svg>`;

/** 왼쪽 위의 점에서 시작해 줄마다 length(줄 번호)개를 놓는다. */
const rowsOf = (rows: number, length: (row: number) => number, at: { x: number; y: number; step: number }, fill: (row: number, column: number) => string): Dot[] =>
	Array.from({ length: rows }, (_, row) => Array.from({ length: length(row) }, (_, column) => ({
		x: at.x + column * at.step, y: at.y + row * at.step, fill: fill(row, column)
	}))).flat();

// 점을 한 줄씩 늘려 만든 삼각형과 그 사본을 이어 붙인다. 여섯 줄에는 21개씩, 직사각형에는 42개가 든다.
const dots = Array.from({ length: 42 }, (_, index) => {
	const row = Math.floor(index / 7);
	const column = index % 7;
	return { row, column };
});
const counts = [1, 2, 3, 4, 5, 6];
const triangular = (n: number) => n * (n + 1) / 2;
const grouped = (n: number) => n.toLocaleString('en-US');
const SMALL = { x: 71, y: 65, step: 58 };

/** 장면이 요구하는 그림. 내용 폴더의 매체나 글꼴 없이도 같은 그림을 읽도록 도형만 담고 글은 넣지 않는다. */
export const specimenPictures = {
	joined: picture(964, 484, 26, dots.map(({ row, column }) => ({ x: 272 + column * 70, y: 67 + row * 70, fill: column <= row ? BLUE : RED }))),
	// n번째 삼각형은 앞 삼각형들의 폭과 두 칸씩의 틈 뒤에서 시작하고, 모두 아래 줄을 맞춘다. 마지막 줄만 붉다.
	growth: picture(1120, 380, 13, counts.flatMap((n) =>
		rowsOf(n, (row) => row + 1, { x: 74 + (triangular(n - 1) + (n - 1)) * 38.9, y: 287 - (n - 1) * 38.9, step: 38.9 }, (row) => row === n - 1 ? RED : BLUE))),
	triangle: picture(490, 420, 22, rowsOf(6, (row) => row + 1, { ...SMALL, x: 100 }, () => BLUE)),
	square: picture(490, 420, 22, rowsOf(6, () => 6, { ...SMALL, x: 100 }, (row, column) => Math.max(row, column) % 2 ? RED : BLUE)),
	rectangle: picture(490, 420, 22, rowsOf(6, () => 7, SMALL, (row, column) => column <= row ? BLUE : RED))
} as const;
export type SpecimenPictures = Readonly<Record<keyof typeof specimenPictures, string>>;

/** 두 말의 견본은 낱말만 다르고 구성과 수가 같다. */
const KOREAN = {
	cover: { title: '점으로 그리는 삼각수', subtitle: '줄마다 하나씩 늘어나는 점을 빠르게 세는 방법' },
	pair: {
		title: '삼각수를 세는 두 가지 방법',
		points: [
			'첫 줄에 점을 하나 놓고 줄마다 하나씩 늘린다.',
			'여섯 줄을 차례로 더하면 점은 모두 21개다.',
			'같은 삼각형을 뒤집어 붙이면 점이 42개인 직사각형이 된다.'
		],
		caption: '파란 점 21개와 붉은 점 21개가 이룬 직사각형', source: '여섯 번째 삼각수  ·  1 + 2 + 3 + 4 + 5 + 6'
	},
	hundred: { unit: '개', description: '한 줄에 하나씩 늘려 100줄까지 놓은 점의 수', source: '100번째 삼각수  ·  100 × 101 ÷ 2' },
	rows: {
		title: '직사각형에 들어가는 점의 수', category: (n: number) => `${n}줄`, series: (n: number) => `줄마다 ${n}개`,
		source: '점의 수  =  한 줄의 점 개수 × 줄 수'
	},
	growth: { title: '줄 수에 따른 점의 증가', series: ['정사각형', '삼각형'], source: '줄 수 n  ·  정사각형 n²  ·  삼각형 n(n + 1) ÷ 2' },
	figure: { caption: '1, 3, 6, 10, 15, 21. 새로 놓은 붉은 줄의 점만큼 늘어난다', source: '첫 번째부터 여섯 번째까지의 삼각수' },
	shapes: {
		title: '똑같이 여섯 줄이어도 모양마다 점의 수가 다르다', captions: ['삼각형, 21개', '정사각형, 36개', '직사각형, 42개'],
		source: '줄 수 n = 6  ·  n(n + 1) ÷ 2,  n²,  n(n + 1)'
	},
	ways: {
		title: '줄이 많아질수록 이어 붙이기가 빠르다',
		left: { name: '차례로 더하기', text: '첫 줄부터 마지막 줄까지 점의 수를 하나씩 더한다.', conclusion: '100줄이면 덧셈 99번' },
		right: { name: '이어 붙이기', text: '같은 삼각형을 붙여 직사각형을 만들고 반으로 나눈다.', conclusion: '100줄이면 100 × 101 ÷ 2' },
		source: '삼각수  =  줄 수 × (줄 수 + 1) ÷ 2'
	},
	counts: {
		title: '줄 수와 점의 수', columns: ['줄 수', '삼각형', '정사각형', '직사각형'],
		caption: '직사각형은 같은 삼각형 두 개를 이어 붙인 모양이다', source: '줄 수 n  ·  n(n + 1) ÷ 2,  n²,  n(n + 1)'
	},
	steps: {
		title: '점을 놓고 세는 네 단계', now: '지금', date: (n: number) => `${n}단계`,
		items: [
			['줄 놓기', '줄마다 점을 하나씩 늘린다'], ['뒤집기', '같은 삼각형을 하나 더 만든다'],
			['이어 붙이기', '7개씩 여섯 줄이 된다'], ['반으로 나누기', '42개를 둘로 나누면 21개다']
		],
		source: '여섯 번째 삼각수  ·  6 × 7 ÷ 2'
	},
	sum: { title: '삼각형 두 개를 이어 붙이면', joined: '한 줄에 7개씩 모두 6줄', source: '삼각수  =  직사각형의 점 개수 ÷ 2' }
};

const ENGLISH: typeof KOREAN = {
	cover: { title: 'Triangular numbers in dots', subtitle: 'A quick way to count rows that grow by one dot' },
	pair: {
		title: 'Two ways to count a triangle of dots',
		points: [
			'Start with one dot and add one more in every row.',
			'Add up six rows and the triangle holds 21 dots.',
			'Join a flipped copy and the rectangle holds 42 dots.'
		],
		caption: '21 blue dots and 21 red dots form one rectangle', source: 'The sixth triangular number  ·  1 + 2 + 3 + 4 + 5 + 6'
	},
	hundred: { unit: 'dots', description: 'The total after 100 rows, each one dot longer than the last', source: 'The 100th triangular number  ·  100 × 101 ÷ 2' },
	rows: {
		title: 'Dots that fill a rectangle', category: (n: number) => n === 1 ? '1 row' : `${n} rows`, series: (n: number) => `${n} per row`,
		source: 'Dots  =  dots per row × rows'
	},
	growth: { title: 'How the dots grow with every row', series: ['Square', 'Triangle'], source: 'Rows n  ·  square n²  ·  triangle n(n + 1) ÷ 2' },
	figure: { caption: '1, 3, 6, 10, 15, 21. Each step adds the red row', source: 'The first six triangular numbers' },
	shapes: {
		title: 'Six rows hold a different number of dots in each shape', captions: ['Triangle, 21 dots', 'Square, 36 dots', 'Rectangle, 42 dots'],
		source: 'Rows n = 6  ·  n(n + 1) ÷ 2,  n²,  n(n + 1)'
	},
	ways: {
		title: 'Joining wins as the rows add up',
		left: { name: 'Add row by row', text: 'Add the dots in each row, from the first to the last.', conclusion: '99 additions for 100 rows' },
		right: { name: 'Join two triangles', text: 'Make a rectangle from two equal triangles, then halve it.', conclusion: '100 × 101 ÷ 2 for 100 rows' },
		source: 'Triangular number  =  rows × (rows + 1) ÷ 2'
	},
	counts: {
		title: 'Rows and dots', columns: ['Rows', 'Triangle', 'Square', 'Rectangle'],
		caption: 'The rectangle is two equal triangles joined together', source: 'Rows n  ·  n(n + 1) ÷ 2,  n²,  n(n + 1)'
	},
	steps: {
		title: 'Four steps to count the dots', now: 'Now', date: (n: number) => `Step ${n}`,
		items: [
			['Lay the rows', 'Add one dot in every row'], ['Flip', 'Make a second equal triangle'],
			['Join', 'Six rows now hold 7 dots each'], ['Halve', 'Half of 42 dots is 21']
		],
		source: 'The sixth triangular number  ·  6 × 7 ÷ 2'
	},
	sum: { title: 'Join two equal triangles', joined: '6 rows of 7 dots', source: 'Triangular number  =  dots in the rectangle ÷ 2' }
};
const WORDS: Readonly<Record<SpecimenLanguage, typeof KOREAN>> = { ko: KOREAN, en: ENGLISH };

/** 내용 덱과 같은 파일 형식으로 낸다. 내용 덱의 이름과 겹쳐도 읽는 곳은 캡처와 견주기뿐이다. */
export function specimenDeck(height: 720 | 800, images: SpecimenPictures, language: SpecimenLanguage) {
	const words = WORDS[language];
	const label = (y: number, height: number, appear: number, text: string, font: string, color: string) =>
		({ kind: 'text', x: 678, y, width: 550, height, rotation: 0, appear, text, font, color });
	const boxes = [
		{ kind: 'text', x: 112, y: 80, width: 1080, height: 106, rotation: 0, appear: 0,
			text: words.sum.title, font: '--font-heading', color: '--color-text-primary' },
		...dots.map(({ row, column }) => {
			const color = column <= row ? '--color-accent' : '--color-text-secondary';
			return {
				kind: 'shape', x: 116 + column * 65, y: 214 + row * 65, width: 48, height: 48,
				rotation: 0, appear: column <= row ? 0 : 1, shape: 'ellipse', fill: color, stroke: color
			};
		}),
		label(253, 90, 0, '1 + 2 + 3 + 4 + 5 + 6', '--font-sans', '--color-text-primary'),
		label(337, 90, 1, words.sum.joined, '--font-sans', '--color-text-secondary'),
		label(436, 110, 2, '42 ÷ 2 = 21', '--font-heading', '--color-accent')
	];
	const chart = {
		showValues: false, focus: 0, xName: '', yName: '', unit: '', yNamePlace: 'auto', legendPlace: 'top'
	};
	const side = (name: 'left' | 'right', color: string) => ({
		[name + 'Name']: words.ways[name].name, [name + 'Text']: words.ways[name].text, [name + 'Picture']: { kind: 'none' },
		[name + 'Conclusion']: words.ways[name].conclusion, [name + 'Color']: color
	});
	const id = 'specimen';
	const text = JSON.stringify({
		v: 1, id, title: '테마 견본 덱', theme: 'default',
		canvas: { w: 1280, h: height }, pageFrame: true,
		segments: [
			{
				id: 'cover', scene: 'cover', sceneVersion: 1, seed: 1, beats: [], pageFrame: false,
				props: { ...words.cover, speaker: '', affiliation: '', date: '' }
			},
			{
				id: 'pair', scene: 'two-column', sceneVersion: 1, seed: 2, beats: [],
				props: { title: words.pair.title, points: words.pair.points, image: images.joined, caption: words.pair.caption },
				source: words.pair.source
			},
			{
				id: 'hundred', scene: 'big-number', sceneVersion: 1, seed: 3, beats: [],
				props: { value: grouped(triangular(100)), unit: words.hundred.unit, description: words.hundred.description },
				source: words.hundred.source
			},
			{
				id: 'rows', scene: 'chart', sceneVersion: 4, seed: 4, beats: [],
				props: {
					title: words.rows.title, form: 'bar',
					categories: counts.slice(0, 4).map(words.rows.category),
					series: counts.map(words.rows.series),
					values: counts.map((n) => [n, n * 2, n * 3, n * 4]), ...chart
				},
				source: words.rows.source
			},
			{
				id: 'growth', scene: 'chart', sceneVersion: 4, seed: 5, beats: [],
				props: {
					title: words.growth.title, form: 'line',
					categories: counts.map(words.rows.category), series: words.growth.series,
					values: [counts.map((n) => n * n), counts.map(triangular)], ...chart
				},
				source: words.growth.source
			},
			{
				id: 'sum', scene: 'free-layout', sceneVersion: 3, seed: 6, beats: [{ at: 0.5 }, { at: 1 }],
				props: { boxes: boxes.map((box) => ({ ...box, group: 0 })) }, source: words.sum.source
			},
			{
				id: 'figure', scene: 'full-image', sceneVersion: 3, seed: 7, beats: [],
				props: { image: images.growth, caption: words.figure.caption, fit: 'whole', zoom: 1, centerX: 0.5, centerY: 0.5 }, source: words.figure.source
			},
			{
				id: 'shapes', scene: 'image-grid', sceneVersion: 1, seed: 8, beats: [],
				props: {
					title: words.shapes.title,
					pictures: [images.triangle, images.square, images.rectangle].map((src, index) =>
						({ kind: 'image', src, caption: words.shapes.captions[index] }))
				},
				source: words.shapes.source
			},
			{
				id: 'ways', scene: 'comparison', sceneVersion: 1, seed: 9, beats: [],
				props: { title: words.ways.title, ...side('left', '--color-text-secondary'), ...side('right', '--color-accent') },
				source: words.ways.source
			},
			{
				id: 'counts', scene: 'table', sceneVersion: 1, seed: 10, beats: [],
				props: {
					title: words.counts.title, columns: words.counts.columns,
					rows: [2, 4, 6, 8, 10, 100].map((n) => [n, triangular(n), n * n, n * (n + 1)].map(grouped)),
					focusRow: 3, focusColumn: 0, caption: words.counts.caption
				},
				source: words.counts.source
			},
			{
				id: 'steps', scene: 'timeline', sceneVersion: 1, seed: 11, beats: [{ at: 1 }],
				props: {
					title: words.steps.title, now: words.steps.now,
					items: words.steps.items.map(([name, text], index) =>
						({ kind: index < 2 ? 'done' : 'ahead', date: words.steps.date(index + 1), name, text }))
				},
				source: words.steps.source
			}
		]
	});
	return { id, text };
}
