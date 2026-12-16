import { defineScene } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'forbidden-svelte-transition',
	version: 1,
	name: 'Svelte 전환 지시자',
	kind: 'continuous',
	props: {},
	beats: [0.5, 1]
});
