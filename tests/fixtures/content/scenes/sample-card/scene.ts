import { defineScene, media, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'sample-card',
	version: 1,
	name: '카드',
	kind: 'slide',
	props: {
		title: text({ label: '제목' }),
		image: media({ label: '그림' })
	}
});
