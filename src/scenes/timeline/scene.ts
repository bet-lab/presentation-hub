import { defineScene, list, text, variant } from '@presentation-hub/scene-kit';

const entry = {
	date: text({ label: '날짜', description: '‘1983’이나 ‘다음 주’처럼 글로 적습니다.' }),
	name: text({ label: '이름' }),
	text: text({ label: '설명', description: '비워 두면 날짜와 이름만 놓입니다.' })
};

export default defineScene({
	id: 'timeline',
	version: 1,
	name: '타임라인',
	kind: 'slide',
	props: {
		title: text({ label: '제목' }),
		items: list(
			variant({ label: '항목', tag: 'kind', cases: { done: { ...entry }, ahead: { ...entry } } }),
			{ description: '적은 차례대로 왼쪽부터 놓입니다. ‘지금’ 표시는 마지막 지난 일 다음에 섭니다.' }
		),
		now: text({ label: '지금 표시 글', description: '‘지금’이나 ‘오늘’처럼 한두 낱말로 적습니다.' })
	},
	beats: [1],
	beatDur: 1800
});
