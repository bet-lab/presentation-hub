import { expect, it } from 'vitest';
import { specimenDeck, specimenDiagram } from './specimen.values.ts';

it('두 삼각형과 막대·선의 수치는 같은 줄 수에서 나온다', () => {
	const image = 'media:' + 'a'.repeat(64);
	const { text } = specimenDeck(720, image);
	const { segments } = JSON.parse(text);
	expect(segments[1].props.image).toBe(image);
	expect(specimenDiagram.match(/<circle /g)).toHaveLength(42);
	expect(segments[2].props.value).toBe('5,050');
	const bars = segments[3].props;
	expect(bars.form).toBe('bar');
	expect(bars.series).toHaveLength(6);
	expect(bars.values[5]).toEqual([6, 12, 18, 24]);
	const lines = segments[4].props;
	expect(lines.form).toBe('line');
	expect(lines.values).toEqual([[1, 4, 9, 16, 25, 36], [1, 3, 6, 10, 15, 21]]);
	const boxes = segments[5].props.boxes;
	for (const appear of [0, 1]) {
		expect(boxes.filter((b: { kind: string; appear: number }) => b.kind === 'shape' && b.appear === appear)).toHaveLength(21);
	}
	expect(boxes.at(-1)).toMatchObject({ appear: 2, text: '42 ÷ 2 = 21' });
});

it('다른 비율과 매체로 열어도 원래 견본이 바뀌지 않는다', () => {
	const initial = specimenDeck(720, 'media:' + '1'.repeat(64));
	const wide = specimenDeck(800, 'media:' + '2'.repeat(64));
	expect(JSON.parse(wide.text)).toMatchObject({ theme: 'default', canvas: { w: 1280, h: 800 } });
	expect(specimenDeck(720, 'media:' + '1'.repeat(64))).toEqual(initial);
});
