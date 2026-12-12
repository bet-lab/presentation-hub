import { defineScene, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'lerp-card',
	version: 1,
	name: '색이 바뀌는 카드',
	kind: 'continuous',
	props: {
		title: text({ label: '제목' })
	}
});
