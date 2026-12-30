import { defineScene, media, number, select, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'full-image',
	version: 3,
	name: '큰 그림',
	kind: 'slide',
	props: {
		image: media({ label: '그림' }),
		caption: text({ label: '그림 설명' }),
		fit: select({
			label: '그림 맞춤',
			description: '‘채우기’는 그림을 위와 양옆 끝까지 키우고 넘치는 부분을 잘라 냅니다. ‘전체 보이기’는 그림을 자르지 않고 여백 안에 놓습니다.',
			options: ['fill', 'whole']
		}),
		// 채울 때의 구도. 중심은 원본 너비와 높이에 대한 비율이다
		zoom: number({ label: '확대 배율', min: 1, max: 8 }),
		centerX: number({ label: '가로 중심', min: 0, max: 1 }),
		centerY: number({ label: '세로 중심', min: 0, max: 1 })
	},
	// 버전 1에는 그림 맞춤이 없었고 늘 채웠다. 버전 2까지는 늘 가운데를 남기고 잘랐다
	migrate: (props, from) => ({ ...props, ...(from < 2 ? { fit: 'fill' } : {}), zoom: 1, centerX: 0.5, centerY: 0.5 })
});
