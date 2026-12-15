import { defineScene, media } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'missing-media',
	version: 1,
	name: '없는 그림을 가리키는 미리보기',
	kind: 'slide',
	props: {
		image: media({ label: '그림' })
	}
});
