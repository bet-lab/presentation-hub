import { describe, expect, it } from 'vitest';
import { createListSync } from './list-sync.client.ts';

// 다시 받기는 시험이 끝내라고 할 때 끝난다. 끝날 때 화면이 아는 세대도 시험이 정한다.

const harness = (start: string | null): {
	sync: ReturnType<typeof createListSync>;
	/** 지금까지 시작한 다시 받기의 수 */
	refreshes(): number;
	/** 화면이 지금 아는 세대 */
	known(): string | null;
	/** 가장 먼저 시작해 아직 안 끝난 다시 받기를 끝낸다. 끝난 화면은 그 세대를 안다 */
	finish(known: string | null): Promise<void>;
	/** 가장 먼저 시작해 아직 안 끝난 다시 받기를 실패로 끝낸다 */
	fail(): Promise<void>;
	/** 화면에서 이동이 한 번 시작됐다(거르개에 글자를 친 것처럼) */
	move(): void;
	/** 다른 페이지로 가는 이동이 시작돼 끝나지 않고 있다. 화면은 이 이동의 시작을 들었다 */
	hang(): void;
	/** 끝나지 않은 이동 위에 다른 이동이 겹쳐 시작됐다. 화면은 이 이동의 시작을 듣지 못하고, 진행 중인 이동만 바뀐다 */
	overlap(): void;
	/** 끝나지 않은 이동 위에 얕은 이동이 겹쳐 시작돼 끝났다. 화면은 이 이동의 시작을 듣지 못하고, 진행 중인 이동이 없어진다 */
	settle(): void;
} => {
	let known = start;
	let count = 0;
	let moves = 0;
	let underway: object | null = null;
	const pending: { resolve(): void; reject(error: Error): void }[] = [];
	const sync = createListSync({
		known: () => known,
		moves: () => moves,
		pending: () => underway,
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
		known: () => known,
		finish: async (next) => {
			known = next;
			pending.shift()?.resolve();
			await drain();
		},
		fail: async () => {
			pending.shift()?.reject(new Error('끊김'));
			await drain();
		},
		move: () => {
			moves += 1;
		},
		hang: () => {
			moves += 1;
			underway = {};
		},
		overlap: () => {
			underway = {};
		},
		settle: () => {
			underway = null;
		}
	};
};

describe('새 세대 알림에 목록 다시 받기', () => {
	it('연결 직후의 알림이 화면이 아는 세대와 같으면 다시 받지 않는다', () => {
		const h = harness('A');
		h.sync.built('A');
		expect(h.refreshes()).toBe(0);
	});

	it('화면이 아는 세대와 다른 세대가 오면 한 번 다시 받는다', async () => {
		const h = harness('A');
		h.sync.built('B');
		expect(h.refreshes()).toBe(1);
		await h.finish('B');
		expect(h.refreshes()).toBe(1);
	});

	it('다시 받는 동안 세대가 되돌아가면, 다 받은 뒤 다시 받아 마지막으로 알린 세대에 맞춘다', async () => {
		const h = harness('A');
		h.sync.built('B');
		expect(h.refreshes()).toBe(1);
		// A 를 아는 중이지만 마지막으로 알린 세대는 A 다. 도는 다시 받기가 B 를 가져올 수 있다
		h.sync.built('A');
		expect(h.refreshes()).toBe(1);
		await h.finish('B');
		expect(h.refreshes()).toBe(2);
		await h.finish('A');
		expect(h.refreshes()).toBe(2);
	});

	it('다시 받는 동안 새 알림이 여럿 와도 끝난 뒤 한 번만 더 받는다', async () => {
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

	it('A 를 알며 B 를 받는 동안 A 와 B 가 차례로 오고 받기가 A 로 끝나면, 한 번 더 받아 B 를 안다', async () => {
		const h = harness('A');
		h.sync.built('B');
		h.sync.built('A');
		h.sync.built('B');
		expect(h.refreshes()).toBe(1);
		await h.finish('A');
		expect(h.refreshes()).toBe(2);
		await h.finish('B');
		expect(h.refreshes()).toBe(2);
		expect(h.known()).toBe('B');
	});

	it('다시 받아도 아는 세대가 그대로면 네 번까지만 받고 다음 알림을 기다린다(끝없이 돌지 않는다)', async () => {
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

	it('다시 받은 것이 쓰이지 않아 아는 세대가 그대로면 다시 받아 알린 세대를 안다', async () => {
		const h = harness('A');
		h.sync.built('B');
		await h.finish('A');
		expect(h.refreshes()).toBe(2);
		await h.finish('B');
		expect(h.refreshes()).toBe(2);
		expect(h.known()).toBe('B');
	});

	it('받는 동안 이동이 있었던 받기는 횟수에 세지 않고, 이동이 멈춘 뒤의 받기로 알린 세대를 안다', async () => {
		const h = harness('A');
		h.sync.built('B');
		for (let n = 1; n <= 6; n++) {
			expect(h.refreshes()).toBe(n);
			// 받는 동안의 얕은 이동이 이 받기를 버린다. 아는 세대는 그대로다
			h.move();
			await h.finish('A');
		}
		expect(h.refreshes()).toBe(7);
		await h.finish('B');
		expect(h.refreshes()).toBe(7);
		expect(h.known()).toBe('B');
	});

	it('한 받기 동안 갔다가 되돌아와 주소가 받기 전과 같아도, 그 받기는 횟수에 세지 않는다', async () => {
		const h = harness('A');
		h.sync.built('B');
		for (let n = 1; n <= 6; n++) {
			expect(h.refreshes()).toBe(n);
			// 글자를 쳤다가 지웠다. 두 이동 모두 이 받기를 버린다
			h.move();
			h.move();
			await h.finish('A');
		}
		expect(h.refreshes()).toBe(7);
		await h.finish('B');
		expect(h.refreshes()).toBe(7);
		expect(h.known()).toBe('B');
	});

	it('끝나지 않은 이동 위에 겹쳐 시작된 이동은 화면이 시작을 듣지 못해도, 그 받기는 횟수에 세지 않는다', async () => {
		const h = harness('A');
		// 사이드바의 다른 페이지를 눌렀고 그 이동이 끝나지 않는다
		h.hang();
		h.sync.built('B');
		for (let n = 1; n <= 3; n++) {
			expect(h.refreshes()).toBe(n);
			// 같은 링크를 다시 눌렀다. 새 이동이 이 받기를 버린다
			h.overlap();
			await h.finish('A');
		}
		expect(h.refreshes()).toBe(4);
		// 거르개에 글자를 쳤다. 얕은 이동이 앞 이동을 밀어내고 끝나며 이 받기를 버린다
		h.settle();
		await h.finish('A');
		expect(h.refreshes()).toBe(5);
		await h.finish('B');
		expect(h.refreshes()).toBe(5);
		expect(h.known()).toBe('B');
	});

	it('이동 하나가 끝나지 않고 멈춰 있기만 하면 받기는 네 번까지다(끝없이 돌지 않는다)', async () => {
		const h = harness('A');
		h.hang();
		h.sync.built('B');
		for (let n = 1; n <= 4; n++) {
			expect(h.refreshes()).toBe(n);
			await h.finish('A');
		}
		expect(h.refreshes()).toBe(4);
	});

	it('이동이 있었던 받기가 섞여도 이동 없는 받기는 네 번까지다', async () => {
		const h = harness('A');
		h.sync.built('B');
		h.move();
		await h.finish('A');
		h.move();
		await h.finish('A');
		for (let n = 3; n <= 6; n++) {
			expect(h.refreshes()).toBe(n);
			await h.finish('A');
		}
		expect(h.refreshes()).toBe(6);
	});

	it('이동이 있었던 받기는 아는 세대가 알린 세대도 앞 세대도 아닌 것으로 끝나도 한 번 더 받는다', async () => {
		const h = harness('A');
		h.sync.built('C');
		h.move();
		await h.finish('B');
		expect(h.refreshes()).toBe(2);
		await h.finish('C');
		expect(h.refreshes()).toBe(2);
		expect(h.known()).toBe('C');
	});

	it('다시 받는 동안 새 알림이 오면, 끝났을 때 아는 세대가 알린 세대와 같아도 한 번 더 받는다', async () => {
		const h = harness('A');
		h.sync.built('B');
		h.sync.built('C');
		await h.finish('C');
		// 함께 받은 덱 목록은 앞 세대로 지어졌을 수 있다
		expect(h.refreshes()).toBe(2);
		await h.finish('C');
		expect(h.refreshes()).toBe(2);
	});

	it('다시 받은 뒤 아는 세대가 알린 세대도 앞 세대도 아닌 것으로 바뀌면 다음 알림을 기다린다', async () => {
		const h = harness('A');
		h.sync.built('C');
		await h.finish('B');
		expect(h.refreshes()).toBe(1);
		h.sync.built('C');
		expect(h.refreshes()).toBe(2);
	});

	it('멈춘 뒤에 온 알림에는 다시 받지 않는다', () => {
		const h = harness('A');
		h.sync.stop();
		h.sync.built('B');
		expect(h.refreshes()).toBe(0);
	});

	it('다시 받는 동안 멈추면, 그 사이 새 알림이 와 있어도 끝난 뒤 더 받지 않는다', async () => {
		const h = harness('A');
		h.sync.built('B');
		h.sync.built('C');
		expect(h.refreshes()).toBe(1);
		h.sync.stop();
		await h.finish('B');
		expect(h.refreshes()).toBe(1);
	});

	it('다시 받기가 던져도 다음 알림에 다시 받는다', async () => {
		const h = harness('A');
		h.sync.built('B');
		await h.fail();
		expect(h.refreshes()).toBe(1);
		h.sync.built('B');
		expect(h.refreshes()).toBe(2);
		await h.finish('B');
		expect(h.refreshes()).toBe(2);
	});

	it('던진 다시 받기가 도는 동안 새 알림이 와 있었으면 한 번 다시 받는다', async () => {
		const h = harness('A');
		h.sync.built('B');
		h.sync.built('C');
		expect(h.refreshes()).toBe(1);
		await h.fail();
		expect(h.refreshes()).toBe(2);
		await h.finish('C');
		expect(h.refreshes()).toBe(2);
		expect(h.known()).toBe('C');
	});

	it('던진 다시 받기가 도는 동안 세대가 되돌아와 알린 세대가 아는 세대와 같아도 한 번 다시 받는다', async () => {
		const h = harness('A');
		h.sync.built('B');
		h.sync.built('A');
		expect(h.refreshes()).toBe(1);
		// 던진 받기가 목록만 B 의 것으로 바꿔 놓았을 수 있다
		await h.fail();
		expect(h.refreshes()).toBe(2);
		await h.finish('A');
		expect(h.refreshes()).toBe(2);
		expect(h.known()).toBe('A');
	});

	it('그렇게 다시 받은 것도 던지면 다음 알림을 기다린다', async () => {
		const h = harness('A');
		h.sync.built('B');
		h.sync.built('C');
		await h.fail();
		expect(h.refreshes()).toBe(2);
		await h.fail();
		expect(h.refreshes()).toBe(2);
		h.sync.built('C');
		expect(h.refreshes()).toBe(3);
	});

	it('던진 다시 받기가 도는 동안 멈췄으면, 새 알림이 와 있었어도 다시 받지 않는다', async () => {
		const h = harness('A');
		h.sync.built('B');
		h.sync.built('C');
		h.sync.stop();
		await h.fail();
		expect(h.refreshes()).toBe(1);
	});
});
