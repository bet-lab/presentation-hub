import { describe, expect, it } from 'vitest';
import { drawObject, type ObjectLabel } from './draw-object.ts';

// 이름을 받는 쪽은 stage 에 있다. 장면 묶음마다 kit 사본이 따로 들어, 두 쪽은 이 이름의 심벌로만 만난다
const OBJECT = Symbol.for('presentation-hub.object');
const label: ObjectLabel = { name: '막대', id: 3, data: { 값: 42 }, from: '/values/2' };

describe('drawObject', () => {
	it('화면에 그릴 때는 draw 를 한 번 부르기만 한다', () => {
		let drawn = 0;
		drawObject({} as CanvasRenderingContext2D, label, () => { drawn += 1; });
		expect(drawn).toBe(1);
	});

	it('컨텍스트가 이름을 받으면 그 컨텍스트의 함수로 이름과 draw 를 넘기고, 그리는 일은 받은 쪽에 맡긴다', () => {
		const taken: unknown[] = [];
		const context = {
			[OBJECT](this: unknown, ...given: unknown[]) { taken.push(this, ...given); }
		};
		const draw = (): void => { taken.push('그렸다'); };
		drawObject(context as unknown as CanvasRenderingContext2D, label, draw);
		expect(taken).toEqual([context, label, draw]);
		expect(taken[0]).toBe(context);
	});
});
