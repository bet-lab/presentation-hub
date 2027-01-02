import { expect, it } from 'vitest';
import { scriptLengths, scriptSlides } from './script.server.ts';

it('장면에만 쓴 노트도 포함하고 빈 칸과 다른 버전의 글은 건너뛴다', () => {
	const deck = {
		firstPage: 8,
		segments: [
			{ id: 'empty', notes: '  ', beats: [{ notes: '\n' }], takes: [{ notes: '다른 버전' }] },
			{ id: 'step', beats: [{}, { notes: '첫 줄\r\n\r\n다음 문단' }] },
			{ id: 'whole', notes: '요약', beats: [{ notes: ' 요약 ' }, {}, { notes: '마지막' }] }
		]
	};
	expect(scriptLengths(deck)).toEqual([0, 4, 4]);
	expect(scriptSlides(deck, 'noted')).toEqual([
		{ id: 'step', number: 9, text: '장면 3\n첫 줄\n\n다음 문단' },
		{ id: 'whole', number: 10, text: '요약\n\n장면 4\n마지막' }
	]);
	expect(scriptSlides(deck, 'all', new Set(['empty']))).toEqual([{ id: 'empty', number: 8, text: '' }]);
});
