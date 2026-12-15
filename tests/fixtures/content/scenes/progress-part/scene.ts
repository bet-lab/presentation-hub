import { defineScene, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'progress-part',
	version: 1,
	name: '진행도로 차는 막대',
	kind: 'continuous',
	props: {
		title: text({ label: '제목' })
	}
});
