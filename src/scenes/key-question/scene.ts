import { defineScene, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'key-question',
	version: 1,
	name: '핵심 질문',
	kind: 'slide',
	props: {
		label: text({ label: '머리글', description: '비워 두면 질문만 놓입니다.' }),
		question: text({ label: '질문' })
	},
	beats: [1],
	beatDur: 2200
});
