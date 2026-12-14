import { defineScene, media } from '@presentation-hub/scene-kit';

// 오프라인 발표 시험의 탐침. 영상 하나를 장면 시각으로 탐색하고, 그림 하나를 WebGL 텍스처로 그린다.
export default defineScene({
	id: 'probe-media',
	version: 1,
	name: '매체 탐침',
	kind: 'continuous',
	props: {
		clip: media({ label: '영상' }),
		texture: media({ label: '텍스처', pixels: true })
	}
});
