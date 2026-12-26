/** 미리 마련하는 일은 한 번이고, 그 결과와 상관없이 저장마다의 검사는 그대로 한다. */
import { expect, it, vi } from 'vitest';
import { warmedCheck } from './warmed-check.server.ts';

const settle = () => new Promise((resolve) => { setTimeout(resolve); });

it('마련하는 동안 온 검사는 기다렸다가 하고, 마련하지 못해도 검사는 한다', async () => {
	for (const end of ['resolve', 'reject'] as const) {
		const gate = Promise.withResolvers<void>();
		const prepare = vi.fn(() => gate.promise);
		const check = vi.fn(async (commit: string) => commit === 'good');
		const warmed = warmedCheck({ prepare, check });
		warmed.warm();
		warmed.warm();
		const answers = Promise.all([warmed.validate('good'), warmed.validate('bad')]);
		await settle();
		expect(check).not.toHaveBeenCalled();
		gate[end]();
		expect(await answers).toEqual([true, false]);
		expect(prepare).toHaveBeenCalledOnce();
	}
});

it('켤 때는 첫 빌드가 끝난 뒤에 마련하고, 껐거나 첫 빌드를 하지 못했으면 하지 않는다', async () => {
	const prepare = vi.fn(async () => {});
	const first = Promise.withResolvers<void>();
	const make = () => warmedCheck({ prepare, check: async () => true });
	make().warmAfter(false, async () => {});
	make().warmAfter(true, () => Promise.reject(new Error('첫 빌드 없음')));
	make().warmAfter(true, () => first.promise);
	await settle();
	expect(prepare).not.toHaveBeenCalled();
	first.resolve();
	await settle();
	expect(prepare).toHaveBeenCalledOnce();
});
