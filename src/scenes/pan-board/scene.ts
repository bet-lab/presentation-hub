import { defineScene, list, media, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'pan-board',
	version: 1,
	name: '패닝 보드',
	kind: 'continuous',
	props: {
		title: text({ label: '제목' }),
		steps: list(text({ label: '단계' })),
		clip: media({ label: '영상' }),
		caption: text({ label: '영상 설명' })
	},
	// 제목 글. 같은 이름을 선언한 장면(title)과 모핑으로 짝을 맞춘다
	anchors: ['heading'],
	// 단계 다섯과 영상 한 칸을 한 칸씩 지나는 멈춤점
	beats: [0.2, 0.4, 0.6, 0.8, 1],
	beatDur: 900,
	// 진행도의 한 범위만 맡은 구간을 둘로 나눠도 뒤 구간이 앞 구간의 자리에서 이어 간다
	continuable: true
});
