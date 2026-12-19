import { defineScene, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'big-number',
	version: 1,
	name: '큰 숫자',
	kind: 'slide',
	props: {
		value: text({ label: '숫자' }),
		unit: text({ label: '단위' }),
		description: text({ label: '설명' })
	}
});
