import { defineScene, media } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'raw-canvas',
	version: 1,
	name: '캔버스',
	kind: 'continuous',
	props: {
		background: media({ label: '배경', pixels: true })
	}
});
