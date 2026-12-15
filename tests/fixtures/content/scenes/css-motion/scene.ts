import { defineScene, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'css-motion',
	version: 1,
	name: 'CSS 로 도는 도형',
	kind: 'continuous',
	props: {
		title: text({ label: '제목' })
	},
	beats: [0.25, 0.5, 1],
	beatDur: 1000
});
