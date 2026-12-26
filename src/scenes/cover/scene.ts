import { defineScene, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'cover',
	version: 1,
	name: '표지',
	kind: 'slide',
	props: {
		title: text({ label: '제목' }),
		subtitle: text({ label: '부제', description: '비워 두면 자리를 차지하지 않습니다. 발표자, 소속, 날짜도 같습니다.' }),
		speaker: text({ label: '발표자' }),
		affiliation: text({ label: '소속' }),
		date: text({ label: '날짜' })
	},
	// 제목 글. 같은 이름을 선언한 장면(title, pan-board 의 제목)과 모핑으로 짝을 맞춘다
	anchors: ['heading']
});
