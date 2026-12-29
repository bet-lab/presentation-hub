import { describe, expect, it, vi } from 'vitest';
import { PictureAddress } from './boot.values.ts';
import { createPictureLine, fetchPictures } from './pictures.client.ts';

it.each([['first', 1], ['second', 2]] as const)('409를 받은 뒤 확인한 비교값이 %s이면 %i번만 요청한다', async (after, count) => {
	const address = PictureAddress.parse('/decks/demo/thumbnails/{at}?generation=original&comparison=first', window.location.href);
	if (!(address instanceof PictureAddress)) throw new Error('그림 주소를 읽지 못했다');
	const fetch = vi.spyOn(window, 'fetch').mockImplementation(async () => new Response(null, { status: 409 }));
	try {
		const saved = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue(after);
		expect(await fetchPictures(window, address, saved)(3, new AbortController().signal)).toBe('stale');
		expect(fetch).toHaveBeenCalledTimes(count);
		expect(fetch.mock.calls.at(-1)?.[0]).toBe(address.of(3).replace('first', after));
	} finally {
		fetch.mockRestore();
	}
});

type Got = HTMLImageElement | 'missing' | 'stale';

/** 자리 넷의 줄을 만들고, 받는 일을 손으로 끝낸다 */
function line(stops = 4) {
	const asked: number[] = [];
	const shown: number[] = [];
	const waiting: { at: number; signal: AbortSignal; finish(got: Got): void; fail(): void }[] = [];
	const made = createPictureLine(
		stops,
		(at, signal) => {
			asked.push(at);
			return new Promise<Got>((resolve, reject) => {
				waiting.push({ at, signal, finish: resolve, fail: () => reject(new Error('끊김')) });
			});
		},
		(at) => shown.push(at)
	);
	const settle = async (act: (request: (typeof waiting)[number]) => void): Promise<void> => {
		const request = waiting.shift();
		if (request === undefined) throw new Error('받는 중인 그림이 없다');
		act(request);
		await new Promise((done) => setTimeout(done));
	};
	return {
		line: made, asked, shown, waiting,
		arrive: () => settle((request) => request.finish(document.createElement('img'))),
		answer: (got: Got) => settle((request) => request.finish(got)),
		fail: () => settle((request) => request.fail())
	};
}

describe('전체 보기의 그림 줄', () => {
	it('한 번에 하나씩, 지금 자리에서 가까운 차례로 받는다', async () => {
		const v = line(5);
		v.line.open(3);
		expect(v.asked).toEqual([3]);
		for (let i = 0; i < 5; i += 1) await v.arrive();
		expect(v.asked).toEqual([3, 2, 4, 1, 0]);
		expect(v.shown).toEqual([3, 2, 4, 1, 0]);
	});

	it('보이는 칸을 먼저 받는다', async () => {
		const v = line(6);
		v.line.open(0);
		v.line.see(1, true);
		v.line.see(1, false);
		v.line.see(4, true);
		v.line.see(5, true);
		for (let i = 0; i < 3; i += 1) await v.arrive();
		expect(v.asked).toEqual([0, 4, 5, 1]);
	});

	it('닫으면 받던 요청을 거두고 더 청하지 않으며, 다시 열면 받지 못한 자리만 청한다', async () => {
		const v = line();
		v.line.open(0);
		await v.arrive();
		const cut = v.waiting[0];
		v.line.close();
		expect(cut?.signal.aborted).toBe(true);
		await v.arrive();
		expect(v.shown).toEqual([0]);
		expect(v.asked).toEqual([0, 1]);
		v.line.open(0);
		for (let i = 0; i < 3; i += 1) await v.arrive();
		expect(v.asked).toEqual([0, 1, 1, 2, 3]);
	});

	it('한 자리를 받지 못하면 다음 자리로 가고, 다시 열 때 그 자리를 또 청한다', async () => {
		const v = line(3);
		v.line.open(0);
		await v.answer('missing');
		await v.fail();
		await v.arrive();
		expect(v.shown).toEqual([2]);
		v.line.open(0);
		expect(v.asked).toEqual([0, 1, 2, 0]);
	});

	it('이 문서의 판이 지나갔으면 나머지를 청하지 않는다', async () => {
		const v = line();
		v.line.open(0);
		await v.answer('stale');
		expect(v.asked).toEqual([0]);
	});
});
