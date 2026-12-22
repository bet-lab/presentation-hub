import { defineScene, media, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'media-owner',
	version: 1,
	name: '매체를 직접 그리는 장면',
	kind: 'slide',
	props: {
		asset: media({ label: '매체', pixels: true }),
		usage: text({ label: '표시 방식' })
	}
});
