import { defineScene, media, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'full-image',
	version: 1,
	name: '큰 그림',
	kind: 'slide',
	props: {
		image: media({ label: '그림' }),
		caption: text({ label: '그림 설명' })
	}
});
