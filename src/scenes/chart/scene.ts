import { defineScene, list, number, select, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'chart',
	version: 1,
	name: '차트',
	kind: 'slide',
	props: {
		title: text({ label: '제목' }),
		form: select({ label: '꼴', options: ['bar', 'line'] }),
		categories: list(text({ label: '범주' })),
		series: list(text({ label: '계열 이름' })),
		values: list(list(number({ label: '값' })), { description: '계열마다 한 줄씩 쓰고, 값은 범주 순서대로 적습니다.' })
	}
});
