import { defineScene, list, text } from '@presentation-hub/scene-kit';

// A continuous scene that can resume after an intervening slide.
export default defineScene({
	id: 'steps-path',
	version: 1,
	name: 'Step path',
	kind: 'continuous',
	props: {
		title: text({ label: 'Title' }),
		steps: list(text({ label: 'Step' }))
	},
	beats: [0.5, 1],
	beatDur: 700,
	continuable: true
});
