import { defineScene, media, select, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'full-image',
	version: 2,
	name: '큰 그림',
	kind: 'slide',
	props: {
		image: media({ label: '그림' }),
		caption: text({ label: '그림 설명' }),
		fit: select({
			label: '그림 맞춤',
			description: '‘채우기’는 그림을 위와 양옆 끝까지 키우고 넘치는 부분을 잘라 냅니다. ‘전체 보이기’는 그림을 자르지 않고 여백 안에 놓습니다.',
			options: ['fill', 'whole']
		})
	},
	// 버전 1에는 그림 맞춤이 없었고 늘 채웠다
	migrate: (props) => ({ ...props, fit: 'fill' })
});
