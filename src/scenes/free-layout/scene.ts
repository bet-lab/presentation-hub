import {
	beat, color, defineScene, list, media, number, select, text, THEME_FONT_FAMILY_NAMES, variant, type PropsOf
} from '@presentation-hub/scene-kit';

const common = {
	x: number({ label: '가로 위치' }),
	y: number({ label: '세로 위치' }),
	width: number({ label: '폭', min: Number.MIN_VALUE }),
	height: number({ label: '높이', min: Number.MIN_VALUE }),
	rotation: number({ label: '회전각' }),
	appear: beat({ label: '등장' })
};

const box = variant({
	label: '상자',
	tag: 'kind',
	cases: {
		text: {
			...common,
			text: text({ label: '글' }),
			color: color({ label: '글자색' }),
			font: select({ label: '글꼴', options: THEME_FONT_FAMILY_NAMES })
		},
		image: { ...common, src: media({ label: '그림' }), alt: text({ label: '설명' }) },
		shape: {
			...common,
			shape: select({ label: '모양', options: ['rect', 'ellipse'] }),
			fill: color({ label: '채움' }),
			stroke: color({ label: '선' })
		},
		video: { ...common, src: media({ label: '영상' }), alt: text({ label: '설명' }) }
	}
});

const props = { boxes: list(box) };
export type Props = PropsOf<typeof props>;

export default defineScene({
	id: 'free-layout',
	version: 1,
	name: '자유 배치',
	kind: 'slide',
	props,
	beats: [0.17, 0.83, 1]
});
