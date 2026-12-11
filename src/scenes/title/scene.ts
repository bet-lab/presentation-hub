import { defineScene, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'title',
	version: 1,
	name: '제목',
	kind: 'slide',
	props: {
		title: text({ label: '제목' })
	}
});
