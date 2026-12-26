import { defineScene, list, media, text, variant } from '@presentation-hub/scene-kit';

const picture = variant({
	label: '그림',
	tag: 'kind',
	cases: {
		image: {
			src: media({ label: '그림' }),
			caption: text({ label: '그림 설명', description: '그림 아래에 (a), (b) 표시와 함께 놓입니다. 비워 두면 표시만 남습니다.' })
		}
	}
});

export default defineScene({
	id: 'image-grid',
	version: 1,
	name: '그림 여러 장',
	kind: 'slide',
	props: {
		title: text({ label: '제목' }),
		pictures: list(picture, { description: '2장에서 4장까지 알맞습니다. 그림의 비율을 보고 한 줄이나 두 줄로 놓습니다.' })
	}
});
