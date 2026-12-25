/** 멈춘 그림 두 장이 같은지, 어느 멈춤점부터 다른지를 가른다. */
import { expect, it, vi } from 'vitest';
import { firstDifference, samePicture, samePixels } from './same-picture.client.ts';

const picture = (paint: (data: Uint8ClampedArray) => void = () => {}, width = 40, height = 40) => {
	const data = new Uint8ClampedArray(width * height * 4).fill(100);
	paint(data);
	return { width, height, data };
};

it('다시 그릴 때 생기는 옅은 차이만 같은 그림으로 본다', () => {
	expect(samePixels(picture(), picture())).toBe(true);
	expect(samePixels(picture(), picture((data) => { data[0] = 104; }))).toBe(true);
	// 한 화소라도 눈에 띄게 다르면 다른 그림이다
	expect(samePixels(picture(), picture((data) => { data[4001] = 105; }))).toBe(false);
	expect(samePixels(picture(), picture((data) => { data[3] = 0; }))).toBe(false);
	// 옅어도 넓게 달라졌으면 바탕색을 바꾼 것이다
	const pale = (count: number) => picture((data) => { for (let at = 0; at < count; at++) data[at * 4] = 101; });
	expect(samePixels(picture(), pale(128))).toBe(true);
	expect(samePixels(picture(), pale(129))).toBe(false);
	expect(samePixels(picture(), picture(undefined, 40, 41))).toBe(false);
});

it('바이트가 같으면 풀지 않고, 다르면 화소로 견준다', async () => {
	const decode = vi.fn(async ({ size }: Blob) => picture((data) => { data[0] = size; }));
	expect(await samePicture(new Blob(['abc']), new Blob(['abc']), decode)).toBe(true);
	expect(decode).not.toHaveBeenCalled();
	expect(await samePicture(new Blob(['abc']), new Blob(['abd']), decode)).toBe(true);
	expect(await samePicture(new Blob(['abc']), new Blob(['a'.repeat(30)]), decode)).toBe(false);
});

it('멈춤점을 차례로 견줘 처음 다른 곳에서 멈춘다. 견주지 못했으면 모른다고 한다', async () => {
	const seen: number[] = [];
	const look = (answers: (boolean | null)[]) => async (stop: number) => { seen.push(stop); return answers[stop]; };
	expect(await firstDifference(3, look([true, true, true]))).toBe('same');
	expect(seen.splice(0)).toEqual([0, 1, 2]);
	expect(await firstDifference(3, look([true, false, true]))).toBe(1);
	expect(seen.splice(0)).toEqual([0, 1]);
	expect(await firstDifference(3, look([true, null, true]))).toBe('unknown');
	expect(seen.splice(0)).toEqual([0, 1]);
});
