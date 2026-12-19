import { defineScene, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'section',
	version: 1,
	name: '간지',
	kind: 'slide',
	props: {
		index: text({ label: '번호' }),
		title: text({ label: '제목' }),
		subtitle: text({ label: '부제' })
	}
});
