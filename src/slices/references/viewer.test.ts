/** 크게 보기의 배율과 누른 자리의 고정을 화면 없이 확인한다. */
import { expect, it } from 'vitest';
import { enlarged, fitScale, keepPoint, nextScale } from './viewer.client.ts';

it('창보다 작은 그림은 채우게 키우고 큰 그림은 전체가 들어가게 줄인다', () => {
	expect(fitScale({ width: 1280, height: 720 }, { width: 1440, height: 859 })).toBe(1.125);
	expect(fitScale({ width: 1280, height: 720 }, { width: 390, height: 700 })).toBeCloseTo(0.3047, 4);
	expect(fitScale({ width: 900, height: 4000 }, { width: 1440, height: 800 })).toBe(0.2);
	// 그림을 받기 전에는 크기를 모른다.
	expect(fitScale({ width: 0, height: 0 }, { width: 390, height: 700 })).toBe(1);
});

it('확대와 축소는 창에 맞춘 배율과 원래 크기를 빠뜨리지 않고 같은 단계를 오간다', () => {
	const fit = 0.3;
	const up = [fit];
	while (nextScale(up[up.length - 1], fit, true) > up[up.length - 1]) up.push(nextScale(up[up.length - 1], fit, true));
	expect(up).toEqual([0.3, 0.5, 1, 1.5, 2, 3, 4]);
	const down = [4];
	while (nextScale(down[down.length - 1], fit, false) < down[down.length - 1]) down.push(nextScale(down[down.length - 1], fit, false));
	expect(down).toEqual([...up].reverse());
	// 창에 맞춘 그림이 이미 원래 크기보다 크면 그보다 작은 단계는 없다.
	expect(nextScale(1.5, 1.125, false)).toBe(1.125);
});

it('누르면 휴대폰에서는 원래 크기로, 이미 원래보다 크게 맞춘 화면에서는 두 배로 키운다', () => {
	expect(enlarged(0.3047)).toBe(1);
	expect(enlarged(1.125)).toBe(2.25);
});

it('배율을 바꾼 뒤에도 누른 자리의 그림이 손끝에 남는다', () => {
	// 390px 창에 맞춘 1280px 그림의 4분의 1 자리를 누르고 원래 크기로 키운다.
	const scroll = keepPoint({ at: 97.5, scroll: 0, frame: 390, before: 390, after: 1280 });
	expect((scroll + 97.5) / 1280).toBeCloseTo(0.25, 10);
	// 창보다 낮아 가운데 놓인 그림의 바깥을 눌러도 그림 끝에 머문다.
	expect(keepPoint({ at: 10, scroll: 0, frame: 700, before: 220, after: 720 })).toBe(0);
	expect(keepPoint({ at: 690, scroll: 0, frame: 700, before: 220, after: 720 })).toBe(30);
});
