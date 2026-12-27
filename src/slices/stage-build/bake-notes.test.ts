import { expect, it } from 'vitest';
import { withoutNotes } from './bake-notes.wire.ts';

const SECRET = '발표자만 읽는 글';
const SHOWN = '화면에 나오는 글';

const baked = () => ({
	mode: 'inline',
	deck: {
		id: 'talk', title: '발표', segments: [
			{
				id: 'one', scene: 'card', props: { title: SHOWN, notes: SHOWN }, notes: SECRET, extra: { keep: 1 },
				beats: [{ at: 1, notes: SECRET, name: '첫 멈춤' }, { at: 2 }],
				takes: [{ id: 'old', notes: SECRET, props: { notes: SHOWN }, beats: [{ at: 1, notes: SECRET }] }, { id: 'now', use: true }]
			},
			{ id: 'two', scene: 'card', props: {}, beats: [] }
		]
	},
	sceneMetas: [{ id: 'card', props: { fields: { notes: { label: SHOWN } } } }],
	presenter: { title: '발표', stops: [{ segment: 0, beat: 0, notes: SECRET, beatNotes: null }, { segment: 0, beat: 1, notes: SECRET, beatNotes: SECRET }] }
});

it('발표자 노트만 빼고 화면에 나오는 글과 모르는 칸은 그대로 둔다', () => {
	const data = baked();
	const result = withoutNotes(data);
	expect(JSON.stringify(result)).not.toContain(SECRET);
	expect(result).toEqual({
		...data,
		deck: {
			...data.deck, segments: [
				{
					id: 'one', scene: 'card', props: { title: SHOWN, notes: SHOWN }, extra: { keep: 1 }, beats: [{ at: 1, name: '첫 멈춤' }, { at: 2 }],
					takes: [{ id: 'old', props: { notes: SHOWN }, beats: [{ at: 1 }] }, { id: 'now', use: true }]
				},
				data.deck.segments[1]
			]
		},
		presenter: { title: '발표', stops: [{ segment: 0, beat: 0, notes: null, beatNotes: null }, { segment: 0, beat: 1, notes: null, beatNotes: null }] }
	});
	// 받은 데이터는 고치지 않는다
	expect(data).toEqual(baked());
});

it('노트가 어디 있는지 모르는 데이터는 돌려주지 않는다', () => {
	const { presenter, ...alone } = baked();
	for (const data of [null, [], '글', {}, alone, { presenter }, { ...baked(), deck: { segments: [{ notes: SECRET }] } }, { ...baked(), presenter: { stops: [{ notes: SECRET }] } }]) {
		expect(withoutNotes(data)).toBeNull();
	}
});
