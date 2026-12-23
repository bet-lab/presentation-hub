import { defineScene, list, text, variant } from '@presentation-hub/scene-kit';

const entry = {
	date: text({ label: '날짜' }),
	name: text({ label: '이름' }),
	text: text({ label: '설명' })
};

export default defineScene({
	id: 'timeline',
	version: 1,
	name: '타임라인',
	kind: 'slide',
	props: {
		title: text({ label: '제목' }),
		// 적은 차례대로 왼쪽부터 놓인다. 지금 표시는 지난 일의 마지막 항목 다음에 선다
		items: list(variant({ label: '항목', tag: 'kind', cases: { done: { ...entry }, ahead: { ...entry } } })),
		now: text({ label: '지금 표시' })
	},
	beats: [1],
	beatDur: 1800
});
