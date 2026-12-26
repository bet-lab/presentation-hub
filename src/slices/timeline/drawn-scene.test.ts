// 모습이 적은 장면을 지금 세대의 어느 장면으로 그리는지 본다.
import { describe, expect, it } from 'vitest';
import { drawnScene } from './index.ts';

const at = '0a'.repeat(20);
const generation = {
	scenes: { edited: {}, [`edited@${at}`]: {}, same: {}, broken: {} },
	failedPins: [{ name: `broken@${at}` }]
};

describe('drawnScene', () => {
	it('at 이 없거나 이미 커밋에 묶은 이름이면 세대에 없어도 적힌 그대로다', () => {
		for (const scene of ['edited', 'gone', `edited@${at}`, `gone@${at}`]) expect(drawnScene({ scene }, generation)).toBe(scene);
		expect(drawnScene({ scene: `edited@${at}`, at: '1b'.repeat(20) }, generation)).toBe(`edited@${at}`);
	});

	it('그때의 코드로 지은 장면이 있으면 그것으로, 짓지 못했으면 지금 장면이 있어도 그리지 않는다', () => {
		expect(drawnScene({ scene: 'edited', at }, generation)).toBe(`edited@${at}`);
		expect(drawnScene({ scene: 'broken', at }, generation)).toBeNull();
	});

	it('둘 다 아니면 그때와 코드가 같으므로 지금 장면으로 그리고, 지금 장면도 없으면 그리지 않는다', () => {
		expect(drawnScene({ scene: 'same', at }, generation)).toBe('same');
		expect(drawnScene({ scene: 'edited', at: '1b'.repeat(20) }, generation)).toBe('edited');
		expect(drawnScene({ scene: 'gone', at }, generation)).toBeNull();
		expect(drawnScene({ scene: 'toString', at }, generation)).toBeNull();
	});
});
