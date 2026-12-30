import { boolean, defineScene, list, number, select, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'chart',
	version: 4,
	name: '차트',
	kind: 'slide',
	props: {
		title: text({ label: '제목' }),
		form: select({ label: '꼴', options: ['bar', 'line'] }),
		categories: list(text({ label: '범주' })),
		series: list(text({ label: '계열 이름' })),
		values: list(list(number({ label: '값' })), { description: '계열마다 한 줄씩 쓰고, 값은 범주 순서대로 적습니다.' }),
		showValues: boolean({ label: '값 표시', description: '막대 끝이나 점 옆에 값을 적습니다. 자리가 좁으면 작게 적고, 겹치는 값은 적지 않습니다.' }),
		focus: number({ label: '강조할 계열', description: '첫 계열부터 1, 2, 3으로 셉니다. 나머지 계열은 옅어집니다. 0이면 강조하지 않습니다.', min: 0 }),
		xName: text({ label: '가로축 이름', description: '비워 두면 자리를 차지하지 않습니다. 세로축 이름과 단위도 같습니다.' }),
		yName: text({ label: '세로축 이름' }),
		unit: text({ label: '단위', description: '세로축 이름 뒤 괄호 안에 놓입니다.' }),
		yNamePlace: select({
			label: '세로축 이름 자리',
			description: '자동은 눈금 옆에 세로로 적고, 이름이 그림의 높이보다 길면 축 위에 가로로 적습니다.',
			options: ['auto', 'beside', 'above']
		}),
		legendPlace: select({
			label: '범례 자리',
			description: '위에 두면 그래프가 넓어지고, 오른쪽에 두면 높아집니다. 슬라이드의 배치에 맞는 쪽을 고릅니다.',
			options: ['top', 'right']
		})
	},
	// 버전 1에는 값 표시, 강조, 축 이름과 단위가 없었다. 버전 2까지는 세로축 이름을 늘 축 위에 가로로 적었다. 버전 3까지는 범례 자리를 고르지 못했다
	migrate: (props, from) => ({
		...props,
		...(from < 2 ? { showValues: false, focus: 0, xName: '', yName: '', unit: '' } : {}),
		...(from < 3 ? { yNamePlace: 'above' } : {}),
		legendPlace: 'top'
	})
});
