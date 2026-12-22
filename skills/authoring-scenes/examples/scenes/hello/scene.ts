import { defineScene, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'hello',
	version: 1,
	name: 'Greeting',
	kind: 'slide',
	props: {
		title: text({ label: 'Title' }),
		note: text({ label: 'Subtitle' })
	}
});
