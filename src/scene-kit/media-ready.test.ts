import { describe, expect, it } from 'vitest';
import { mediaReady } from './media-ready.ts';

// 매체를 읽는 장면이 읽기 실패를 알리는 꼴. 캡처에서는 준비 약속이 거절되어 캡처 창구의 ready() 가 실패로 끝나고,
// 발표와 편집에서는 거절하지 않고 읽지 못했다는 답을 돌려줘 장면이 그 자리에 자리 표시를 그리게 한다.
describe('mediaReady', () => {
	it.each(['present', 'edit', 'capture'] as const)('읽었으면 %s 에서 true 로 끝난다', async (mode) => {
		await expect(mediaReady(Promise.resolve(), mode)).resolves.toBe(true);
	});

	it.each(['present', 'edit'] as const)('읽지 못하면 %s 에서는 거절하지 않고 false 로 끝난다', async (mode) => {
		await expect(mediaReady(Promise.reject(new Error('풀지 못했다')), mode)).resolves.toBe(false);
	});

	it('읽지 못하면 capture 에서는 거절되고, 까닭을 cause 로 싣는다', async () => {
		const cause = new Error('풀지 못했다');
		const failure: unknown = await mediaReady(Promise.reject(cause), 'capture').then(
			() => null,
			(e: unknown) => e
		);
		expect(failure).toBeInstanceOf(Error);
		expect(failure).toMatchObject({ message: '매체를 읽지 못했다', cause });
	});

	it('읽는 약속이 끝나기 전에는 끝나지 않는다', async () => {
		let finish: () => void = () => {};
		const loading = new Promise<void>((resolve) => {
			finish = resolve;
		});
		let settled = false;
		const ready = mediaReady(loading, 'present').then((ok) => {
			settled = true;
			return ok;
		});
		await Promise.resolve();
		expect(settled).toBe(false);
		finish();
		await expect(ready).resolves.toBe(true);
	});
});
