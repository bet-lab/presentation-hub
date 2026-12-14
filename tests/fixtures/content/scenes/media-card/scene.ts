import { defineScene, media, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'media-card',
	version: 1,
	name: '그림 카드',
	kind: 'slide',
	props: {
		title: text({ label: '제목' }),
		image: media({ label: '그림' })
	}
});
