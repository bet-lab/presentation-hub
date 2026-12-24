import { defineScene, media, text } from '@presentation-hub/scene-kit';

export default defineScene({
	id: 'still-move',
	version: 1,
	name: 'Move between two stills',
	kind: 'slide',
	props: {
		title: text({ label: 'Title' }),
		first: media({ label: 'Image before the move' }),
		last: media({ label: 'Image after the move' }),
		clip: media({ label: 'Video of the move' })
	},
	beats: [1],
	// The length of the clip in milliseconds
	beatDur: 2000
});
