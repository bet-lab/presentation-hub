/** RGBA 한 채널만 다를 때도 세고, 다시 그리기에만 두 한도를 적용한다. */
import { expect, it } from 'vitest';
import { PixelChange } from './pixel-change.values.ts';

it('알파만 달라도 최종 대조는 실패하고, 다시 그리기는 128화소와 채널 차 4까지 허용한다', () => {
	const base = new Uint8Array(129 * 4);
	const after = base.slice();
	const measure = () => PixelChange.between(base, after);
	expect(measure().identical).toBe(true);
	after[3] = 1;
	expect(measure().identical).toBe(false);
	after.fill(4, 0, 128 * 4);
	expect(measure().stable).toBe(true);
	after[128 * 4] = 1;
	expect(measure().stable).toBe(false);
	after.fill(0);
	after[2] = 5;
	expect(measure().stable).toBe(false);
});

it('채널별 차가 겹쳐도 한 화소로 세며 비교 방향에 무관하다', () => {
	const base = new Uint8Array(200 * 4).fill(50);
	for (let n = 1; n <= 200; n++) {
		const other = base.slice();
		for (let i = 0; i < n; i++) other.fill(50 + i + 1, 4 * i, 4 * i + 1 + (i % 4));
		const measured = PixelChange.between(base, other);
		expect([measured.pixels, measured.channel]).toEqual([n, n]);
		expect(PixelChange.between(other, base)).toEqual(measured);
	}
});

it('화소가 비었거나 채널 수 또는 화면 크기가 어긋난 바이트를 거부한다', () => {
	for (const [one, two] of [[0, 0], [3, 3], [4, 8]] as const)
		expect(() => PixelChange.between(new Uint8Array(one), new Uint8Array(two))).toThrow();
});
