import { defineScene, media } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'media-card',
	version: 1,
	name: '매체 카드',
	kind: 'slide',
	props: {
		image: media({ label: '그림', pixels: true }),
		clip: media({ label: '영상' })
	}
});
