import { defineScene, list, media, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'two-column',
	version: 1,
	name: '두 단',
	kind: 'slide',
	props: {
		title: text({ label: '제목', emphasis: true }),
		points: list(text({ label: '요점', emphasis: true })),
		image: media({ label: '그림' }),
		caption: text({ label: '그림 설명' })
	}
});
