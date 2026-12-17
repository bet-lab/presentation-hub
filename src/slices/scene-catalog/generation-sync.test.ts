import { describe, expect, it } from 'vitest';
import { createGenerationSync } from './generation-sync.client.ts';

// 다시 읽기(invalidateAll)는 시험이 끝내라고 할 때 끝난다. 끝날 때 화면이 그리는 세대도 시험이 정한다.

const harness = (start: string | null): {
	sync: ReturnType<typeof createGenerationSync>;
	/** 지금까지 시작한 다시 읽기의 수 */
	refreshes(): number;
	/** 화면이 지금 그리는 세대 */
	rendered(): string | null;
	/** 가장 먼저 시작해 아직 안 끝난 다시 읽기를 끝낸다. 끝난 화면은 그 세대를 그린다 */
	finish(rendered: string | null): Promise<void>;
	/** 가장 먼저 시작해 아직 안 끝난 다시 읽기를 실패로 끝낸다 */
	fail(): Promise<void>;
} => {
	let rendered = start;
	let count = 0;
	const pending: { resolve(): void; reject(error: Error): void }[] = [];
	const sync = createGenerationSync({
		rendered: () => rendered,
		refresh: () => {
			count += 1;
			return new Promise<void>((resolve, reject) => pending.push({ resolve, reject }));
		}
	});
	const drain = async (): Promise<void> => {
		for (let i = 0; i < 5; i++) await Promise.resolve();
	};
	return {
		sync,
		refreshes: () => count,
		rendered: () => rendered,
		finish: async (next) => {
			rendered = next;
			pending.shift()?.resolve();
			await drain();
		},
		fail: async () => {
			pending.shift()?.reject(new Error('끊김'));
			await drain();
		}
	};
};

describe('createGenerationSync', () => {
	it('그리는 세대와 같은 세대가 오면 다시 읽지 않는다', () => {
		const h = harness('A');
		h.sync.built('A');
		expect(h.refreshes()).toBe(0);
	});

	it('다시 읽는 동안 세대가 되돌아가면, 다 읽은 뒤 다시 읽어 마지막으로 알린 세대에 맞춘다', async () => {
		const h = harness('A');
		h.sync.built('B');
		expect(h.refreshes()).toBe(1);
		// A 를 그리는 중이지만 마지막으로 알린 세대는 A 다. 도는 다시 읽기가 B 를 가져올 수 있다
		h.sync.built('A');
		expect(h.refreshes()).toBe(1);
		await h.finish('B');
		expect(h.refreshes()).toBe(2);
		await h.finish('A');
		expect(h.refreshes()).toBe(2);
	});

	it('다시 읽는 동안 새 세대가 여럿 와도 도는 것이 끝난 뒤 한 번만 더 읽는다', async () => {
		const h = harness('A');
		h.sync.built('B');
		h.sync.built('C');
		h.sync.built('D');
		expect(h.refreshes()).toBe(1);
		await h.finish('B');
		expect(h.refreshes()).toBe(2);
		await h.finish('D');
		expect(h.refreshes()).toBe(2);
	});

	it('A 를 그리며 B 를 읽는 동안 A 와 B 가 차례로 오고 읽기가 A 로 끝나면, 한 번 더 읽어 B 를 그린다', async () => {
		const h = harness('A');
		h.sync.built('B');
		expect(h.refreshes()).toBe(1);
		// 도는 다시 읽기가 서버에서 A 를 읽은 사이에 B 가 다시 빌드됐다
		h.sync.built('A');
		h.sync.built('B');
		expect(h.refreshes()).toBe(1);
		await h.finish('A');
		expect(h.refreshes()).toBe(2);
		await h.finish('B');
		expect(h.refreshes()).toBe(2);
		expect(h.rendered()).toBe('B');
	});

	it('다시 읽어도 그리는 세대가 그대로면 네 번까지만 읽고 다음 알림을 기다린다(끝없이 돌지 않는다)', async () => {
		const h = harness('A');
		h.sync.built('B');
		for (let n = 1; n <= 4; n++) {
			expect(h.refreshes()).toBe(n);
			await h.finish('A');
		}
		expect(h.refreshes()).toBe(4);
		h.sync.built('B');
		expect(h.refreshes()).toBe(5);
		await h.finish('B');
		expect(h.refreshes()).toBe(5);
	});

	it('다시 읽은 것이 쓰이지 않아 그리는 세대가 그대로면 다시 읽어 알린 세대를 그린다', async () => {
		const h = harness('A');
		h.sync.built('B');
		await h.finish('A');
		expect(h.refreshes()).toBe(2);
		await h.finish('B');
		expect(h.refreshes()).toBe(2);
		expect(h.rendered()).toBe('B');
	});

	it('다시 읽는 동안 새 알림이 오면, 끝났을 때 그리는 세대가 알린 세대와 같아도 한 번 더 읽는다', async () => {
		const h = harness('A');
		h.sync.built('B');
		h.sync.built('C');
		await h.finish('C');
		expect(h.refreshes()).toBe(2);
		await h.finish('C');
		expect(h.refreshes()).toBe(2);
	});

	it('다시 읽은 뒤 그리는 세대가 알린 세대도 앞 세대도 아닌 것으로 바뀌면 다음 알림을 기다린다', async () => {
		const h = harness('A');
		h.sync.built('C');
		await h.finish('B');
		expect(h.refreshes()).toBe(1);
		h.sync.built('C');
		expect(h.refreshes()).toBe(2);
	});

	it('멈춘 뒤에 온 알림에는 다시 읽지 않는다', () => {
		const h = harness('A');
		h.sync.stop();
		h.sync.built('B');
		expect(h.refreshes()).toBe(0);
	});

	it('다시 읽는 동안 멈추면, 그 사이 새 알림이 와 있어도 끝난 뒤 더 읽지 않는다', async () => {
		const h = harness('A');
		h.sync.built('B');
		h.sync.built('C');
		expect(h.refreshes()).toBe(1);
		h.sync.stop();
		await h.finish('B');
		expect(h.refreshes()).toBe(1);
	});

	it('다시 읽기가 던져도 다음 알림에 다시 읽는다', async () => {
		const h = harness('A');
		h.sync.built('B');
		await h.fail();
		expect(h.refreshes()).toBe(1);
		h.sync.built('B');
		expect(h.refreshes()).toBe(2);
		await h.finish('B');
		expect(h.refreshes()).toBe(2);
	});
});
