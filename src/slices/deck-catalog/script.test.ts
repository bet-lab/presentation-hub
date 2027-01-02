import { expect, it } from 'vitest';
import { scriptSheets } from './script.wire.ts';

it('노트가 없는 장과 짧은 장을 함께 놓고 긴 노트가 끝난 쪽의 남은 자리도 쓴다', () => {
	expect(scriptSheets([], 'A4')).toBe(0);
	expect(scriptSheets([{}, { lines: 2 }, {}, { lines: 8 }], 'Letter')).toBe(1);
	expect(scriptSheets([{ lines: 42 }], 'A4')).toBe(1);
	expect(scriptSheets([{ lines: 42 }], 'Letter')).toBe(2);
	expect(scriptSheets([{ lines: 75 }, {}], 'A4')).toBe(2);
	expect(scriptSheets([{ lines: 76 }, {}], 'A4')).toBe(3);
});
