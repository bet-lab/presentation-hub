import { defineScene, list, text } from '@presentation-hub/scene-kit';

// 나눠서 쓰는 이어지는 장면의 예. 진행도를 따라 길이 그려지고 단계가 하나씩 나온다
export default defineScene({
	id: 'steps-path',
	version: 1,
	name: '단계 길',
	kind: 'continuous',
	props: {
		title: text({ label: '제목' }),
		steps: list(text({ label: '단계' }))
	},
	beats: [0.5, 1],
	beatDur: 700,
	continuable: true
});
