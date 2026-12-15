import { defineScene } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'css-once',
	version: 1,
	name: '한 번 오르는 막대',
	kind: 'continuous',
	props: {},
	beats: [0.25, 0.5, 1],
	beatDur: 1000
});
