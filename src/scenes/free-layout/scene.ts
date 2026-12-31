import {
	beat, color, defineScene, list, media, number, select, text, THEME_FONT_FAMILY_NAMES, variant, type PropsOf
} from '@presentation-hub/scene-kit';

const common = {
	x: number({ label: '가로 위치', unit: 'px' }),
	y: number({ label: '세로 위치', unit: 'px' }),
	width: number({ label: '폭', unit: 'px', min: Number.MIN_VALUE }),
	height: number({ label: '높이', unit: 'px', min: Number.MIN_VALUE }),
	rotation: number({ label: '회전각', unit: '°' }),
	appear: beat({ label: '등장' }),
	group: number({ label: '묶음 번호', min: 0, step: 1 })
};

const box = variant({
	label: '상자',
	tag: 'kind',
	cases: {
		text: {
			...common,
			text: text({ label: '글' }),
			color: color({ label: '글자색' }),
			font: select({ label: '글꼴 역할', options: THEME_FONT_FAMILY_NAMES })
		},
		image: {
			...common,
			src: media({ label: '그림' }),
			alt: text({ label: '설명', description: '그림을 볼 수 없을 때 대신 읽는 글입니다.' }),
			fit: select({
				label: '그림 맞춤',
				description: '‘전체 보이기’는 그림을 자르지 않고 상자 안에 놓습니다. ‘채우기’는 상자를 빈틈없이 채우고 넘치는 부분을 잘라 냅니다.',
				options: ['whole', 'fill']
			}),
			// 채울 때의 구도. 중심은 원본 너비와 높이에 대한 비율이다
			zoom: number({ label: '확대 배율', min: 1, max: 8 }),
			centerX: number({ label: '가로 중심', min: 0, max: 1 }),
			centerY: number({ label: '세로 중심', min: 0, max: 1 })
		},
		shape: {
			...common,
			shape: select({ label: '모양', options: ['rect', 'ellipse'] }),
			fill: color({ label: '채움' }),
			stroke: color({ label: '선' })
		},
		video: {
			...common,
			src: media({ label: '영상' }),
			alt: text({ label: '설명', description: '영상을 볼 수 없을 때 대신 읽는 글입니다.' })
		}
	}
});

const props = { boxes: list(box) };
export type Props = PropsOf<typeof props>;

export default defineScene({
	id: 'free-layout',
	version: 3,
	name: '자유 배치',
	kind: 'slide',
	props,
	beats: [0.17, 0.83, 1],
	// 버전 1의 그림 상자에는 맞춤이 없었고 늘 전체를 보였다
	migrate: (props, from) => ({
		...props,
		boxes: Array.isArray(props.boxes)
			? props.boxes.map((item) => ({
				...item, group: 0,
				...(from < 2 && item?.kind === 'image' ? { fit: 'whole', zoom: 1, centerX: 0.5, centerY: 0.5 } : {})
			}))
			: props.boxes
	})
});
