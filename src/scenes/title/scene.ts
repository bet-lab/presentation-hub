import { defineScene, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'title',
	version: 1,
	name: '제목',
	kind: 'slide',
	props: {
		title: text({ label: '제목', emphasis: true })
	},
	// 제목 글. 같은 이름을 선언한 장면(pan-board 의 제목)과 모핑으로 짝을 맞춘다
	anchors: ['heading']
});
