import { defineScene, list, number, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'named-bars',
	version: 1,
	name: 'Bars drawn on a canvas',
	kind: 'slide',
	props: {
		title: text({ label: 'Title' }),
		labels: list(text({ label: 'Label' })),
		values: list(number({ label: 'Value', min: 0 }))
	}
});
