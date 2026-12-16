import { defineScene, list, media, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'two-column',
	version: 1,
	name: '두 단',
	kind: 'slide',
	props: {
		title: text({ label: '제목' }),
		points: list(text({ label: '요점' })),
		image: media({ label: '그림' }),
		caption: text({ label: '그림 설명' })
	}
});
