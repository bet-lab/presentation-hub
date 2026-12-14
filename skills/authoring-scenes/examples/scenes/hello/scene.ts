import { defineScene, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'hello',
	version: 1,
	name: '인사',
	kind: 'slide',
	props: {
		title: text({ label: '제목' }),
		note: text({ label: '부제' })
	}
});
