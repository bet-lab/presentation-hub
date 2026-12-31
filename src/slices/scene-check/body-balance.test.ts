import { describe, expect, it } from 'vitest';
import { measureBody } from './body-balance.server.ts';
import { InvalidValue, Screen } from './check.values.ts';
import { loadPngCodec } from './png.server.ts';

type Block = { top: number; height: number; left?: number; width?: number; color?: readonly [number, number, number] };
const [W, H] = [40, 200];

/** 흰 바탕의 본문 자리에 네모들을 그린 그림 */
async function body(...blocks: Block[]): Promise<Uint8Array> {
	const rgba = new Uint8Array(W * H * 4).fill(255);
	for (const { top, height, left = 5, width = 10, color = [0, 0, 0] } of blocks) {
		for (let y = top; y < top + height; y += 1) for (let x = left; x < left + width; x += 1) rgba.set(color, (y * W + x) * 4);
	}
	const screen = Screen.parse(W, H, rgba);
	if (screen instanceof InvalidValue) throw new Error(screen.what);
	return (await loadPngCodec()).encode(screen);
}

async function bodyGaps(png: Uint8Array, { scale }: { scale: number }) {
	const result = await measureBody.measure(png, { x: 0, y: 0, width: W, height: H, scale, balance: 0, clearance: { reason: 'no-subtitle' } });
	return result.body ?? null;
}

describe('본문의 위아래 빈자리', () => {
	it('여러 조각이면 맨 위 조각의 위와 맨 아래 조각의 아래를 잰다', async () => {
		expect(await bodyGaps(await body({ top: 30, height: 20 }, { top: 100, height: 40 }), { scale: 1 })).toEqual({ above: 30, below: 60 });
	});

	it('줄여 놓은 구간은 만든 캔버스의 px로 적는다', async () => {
		expect(await bodyGaps(await body({ top: 30, height: 110 }), { scale: 2 })).toEqual({ above: 60, below: 120 });
	});

	it('한 줄에 화소 하나뿐인 점과 바탕과 거의 같은 색은 그림으로 세지 않는다', async () => {
		const png = await body({ top: 80, height: 20 }, { top: 20, height: 1, width: 1 }, { top: 40, height: 5, color: [250, 250, 250] });
		expect(await bodyGaps(png, { scale: 1 })).toEqual({ above: 80, below: 100 });
	});

	it('맨 위에 홀로 있는 얇은 선은 제목 밑줄일 때와 그림의 윗선일 때 가운데 덜 치우친 쪽으로 읽는다', async () => {
		const line = { top: 12, height: 2, left: 0, width: W };
		expect(await bodyGaps(await body(line, { top: 74, height: 60 }), { scale: 1 })).toEqual({ above: 60, below: 66 });
		expect(await bodyGaps(await body(line, { top: 74, height: 116 }), { scale: 1 })).toEqual({ above: 12, below: 10 });
		// 제목에서 멀거나 두꺼우면 그림이다
		expect(await bodyGaps(await body({ ...line, top: 30 }, { top: 90, height: 50 }), { scale: 1 })).toEqual({ above: 30, below: 60 });
		expect(await bodyGaps(await body({ ...line, height: 6 }, { top: 74, height: 60 }), { scale: 1 })).toEqual({ above: 12, below: 66 });
	});

	it.each<[string, Block[]]>([
		['본문이 비었다', []],
		['위 끝에 닿는다', [{ top: 3, height: 60 }]],
		['아래 끝에 닿는다', [{ top: 60, height: H - 60 }]],
		['화면을 채운다', [{ top: 0, height: H, left: 0, width: W }]],
		['바탕이 두 색이다', [{ top: 0, height: H, left: 20, width: 20, color: [230, 230, 240] }, { top: 40, height: 20 }]]
	])('재지 않는다: %s', async (_, blocks) => {
		expect(await bodyGaps(await body(...blocks), { scale: 1 })).toBeNull();
	});
});

describe('부제 아래 빈자리', () => {
	it('부제 폭 밖의 옆 단을 빼고 각 열의 바탕색을 따로 읽는다', async () => {
		const png = await body(
			{ top: 0, height: H, left: 6, width: 4, color: [220, 220, 220] },
			{ top: 10, height: 150, left: 20, width: 20 }, { top: 60, height: 80 }
		);
		const result = await measureBody.measure(png, {
			x: 0, y: 0, width: W, height: H, scale: 1, balance: null,
			clearance: { minimum: 16, left: 4, right: 15, origin: 1, before: 0, first: 1 }
		});
		expect(result.clearance).toEqual({ gap: 59, minimum: 16 });
	});

	it('부제 위부터 색이 그대로인 바탕과 부제 뒤에서 시작한 그림을 가른다', async () => {
		const png = await body({ top: 0, height: H, left: 0, width: 4 }, { top: 8, height: 100 });
		const result = await measureBody.measure(png, {
			x: 0, y: 0, width: W, height: H, scale: 1, balance: 10,
			clearance: { minimum: 16, left: 0, right: W, origin: 10, before: 0, first: 10 }
		});
		expect(result.clearance).toEqual({ gap: 0, minimum: 16 });
	});

	it('쏠림을 재려고 제목 띠가 끝나기 전부터 찍어도 띠 아래의 바탕부터 비교한다', async () => {
		const png = await body({ top: 0, height: 12, left: 0, width: W }, { top: 77, height: 60 });
		const result = await measureBody.measure(png, {
			x: 0, y: 0, width: W, height: H, scale: 1, balance: 0,
			clearance: { minimum: 16, left: 0, right: W, origin: 0, before: 12, first: 13 }
		});
		expect(result.clearance).toEqual({ gap: 77, minimum: 16 });
	});

	it('표본에 부제의 끝 획이 남아도 그 아래가 비었으면 그림으로 세지 않는다', async () => {
		const png = await body({ top: 0, height: 1, width: 3 }, { top: 17, height: 40 });
		const result = await measureBody.measure(png, {
			x: 0, y: 0, width: W, height: H, scale: 1, balance: null,
			clearance: { minimum: 16, left: 0, right: W, origin: 1, before: 0, first: 1 }
		});
		expect(result.clearance).toEqual({ gap: 16, minimum: 16 });
	});

	it.each([0, 1, 3, 5, 15, 16, 17])('위아래가 모두 %ipx여도 간격을 잰다', async (gap) => {
		const png = await body({ top: gap + 1, height: H - 1 - 2 * gap });
		const result = await measureBody.measure(png, { x: 0, y: 0, width: W, height: H, scale: 1, balance: 1, clearance: { minimum: 16, left: 0, right: W, origin: 1, before: 0, first: 1 } });
		expect(result.clearance).toEqual({ gap, minimum: 16 });
		if (gap < 6) expect(result.body).toBeUndefined();
	});

	it.each([0, 1, 2])('폭을 채운 그림의 위쪽 %ipx도 바탕과 구별한다', async (gap) => {
		const png = await body({ top: gap + 1, height: 100, left: 0, width: W });
		const result = await measureBody.measure(png, { x: 0, y: 0, width: W, height: H, scale: 1, balance: null, clearance: { minimum: 16, left: 0, right: W, origin: 1, before: 0, first: 1 } });
		expect(result.clearance).toEqual({ gap, minimum: 16 });
	});
});
