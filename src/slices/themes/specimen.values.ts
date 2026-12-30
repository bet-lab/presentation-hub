// 점을 한 줄씩 늘려 만든 삼각형과 그 사본을 이어 붙인다. 여섯 줄에는 21개씩, 직사각형에는 42개가 든다.
const dots = Array.from({ length: 42 }, (_, index) => {
	const row = Math.floor(index / 7);
	const column = index % 7;
	return { row, column };
});

// 두 단 장면은 그림을 요구한다. 내용 폴더의 매체나 글꼴 없이도 같은 그림을 읽도록 도형만 담는다.
export const specimenDiagram = `<svg xmlns="http://www.w3.org/2000/svg" width="964" height="484" viewBox="0 0 964 484">
<rect width="964" height="484" fill="#f4efe5"/>
${dots.map(({ row, column }) =>
	`<circle cx="${272 + column * 70}" cy="${67 + row * 70}" r="26" fill="${column <= row ? '#205467' : '#bb593a'}"/>`
).join('\n')}
</svg>`;

const counts = [1, 2, 3, 4, 5, 6];
const triangular = (n: number) => n * (n + 1) / 2;

/** 내용 덱과 같은 파일 형식으로 낸다. 내용 덱의 이름과 겹쳐도 읽는 곳은 캡처와 견주기뿐이다. */
export function specimenDeck(height: 720 | 800, image: string) {
	const boxes = [
		{ kind: 'text', x: 112, y: 80, width: 1080, height: 106, rotation: 0, appear: 0,
			text: '삼각형 두 개를 이어 붙이면', font: '--font-heading', color: '--color-text-primary' },
		...dots.map(({ row, column }) => {
			const color = column <= row ? '--color-accent' : '--color-text-secondary';
			return {
				kind: 'shape', x: 116 + column * 65, y: 214 + row * 65, width: 48, height: 48,
				rotation: 0, appear: column <= row ? 0 : 1, shape: 'ellipse', fill: color, stroke: color
			};
		}),
		{ kind: 'text', x: 678, y: 253, width: 550, height: 90, rotation: 0, appear: 0,
			text: '1 + 2 + 3 + 4 + 5 + 6', font: '--font-sans', color: '--color-text-primary' },
		{ kind: 'text', x: 678, y: 337, width: 550, height: 90, rotation: 0, appear: 1,
			text: '한 줄에 7개씩 모두 6줄', font: '--font-sans', color: '--color-text-secondary' },
		{ kind: 'text', x: 678, y: 436, width: 550, height: 110, rotation: 0, appear: 2,
			text: '42 ÷ 2 = 21', font: '--font-heading', color: '--color-accent' }
	];
	const id = 'specimen';
	const text = JSON.stringify({
		v: 1, id, title: '테마 견본 덱', theme: 'default',
		canvas: { w: 1280, h: height }, pageFrame: true,
		segments: [
			{
				id: 'cover', scene: 'title', sceneVersion: 1, seed: 1, beats: [], pageFrame: false,
				props: { title: '점으로 그리는 삼각수' }
			},
			{
				id: 'pair', scene: 'two-column', sceneVersion: 1, seed: 2, beats: [],
				props: {
					title: '삼각수를 세는 두 가지 방법',
					points: [
						'첫 줄에 점을 하나 놓고 줄마다 하나씩 늘린다.',
						'여섯 줄을 차례로 더하면 점은 모두 21개다.',
						'같은 삼각형을 뒤집어 붙이면 점이 42개인 직사각형이 된다.'
					],
					image, caption: '파란 점 21개와 붉은 점 21개가 이룬 직사각형'
				},
				source: '여섯 번째 삼각수  ·  1 + 2 + 3 + 4 + 5 + 6'
			},
			{
				id: 'hundred', scene: 'big-number', sceneVersion: 1, seed: 3, beats: [],
				props: { value: '5,050', unit: '개', description: '한 줄에 하나씩 늘려 100줄까지 놓은 점의 수' },
				source: '100번째 삼각수  ·  100 × 101 ÷ 2'
			},
			{
				id: 'rows', scene: 'chart', sceneVersion: 4, seed: 4, beats: [],
				props: {
					title: '직사각형에 들어가는 점의 수', form: 'bar',
					categories: ['1줄', '2줄', '3줄', '4줄'],
					series: counts.map((n) => `줄마다 ${n}개`),
					values: counts.map((n) => [n, n * 2, n * 3, n * 4]),
					showValues: false, focus: 0, xName: '', yName: '', unit: '', yNamePlace: 'auto', legendPlace: 'top'
				},
				source: '점의 수  =  한 줄의 점 개수 × 줄 수'
			},
			{
				id: 'growth', scene: 'chart', sceneVersion: 4, seed: 5, beats: [],
				props: {
					title: '줄 수에 따른 점의 증가', form: 'line',
					categories: counts.map((n) => `${n}줄`), series: ['정사각형', '삼각형'],
					values: [counts.map((n) => n * n), counts.map(triangular)],
					showValues: false, focus: 0, xName: '', yName: '', unit: '', yNamePlace: 'auto', legendPlace: 'top'
				},
				source: '줄 수 n  ·  정사각형 n²  ·  삼각형 n(n + 1) ÷ 2'
			},
			{
				id: 'sum', scene: 'free-layout', sceneVersion: 1, seed: 6, beats: [{ at: 0.5 }, { at: 1 }],
				props: { boxes }, source: '삼각수  =  직사각형의 점 개수 ÷ 2'
			}
		]
	});
	return { id, text };
}
