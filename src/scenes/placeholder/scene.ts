import { defineScene, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'placeholder',
	version: 1,
	name: '들어갈 자리',
	kind: 'slide',
	props: {
		name: text({ label: '들어갈 것' }),
		note: text({ label: '설명' })
	}
});
