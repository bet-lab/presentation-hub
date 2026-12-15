import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SceneInput } from './contract.ts';
import EffectProbe from './__fixtures__/effect-probe.svelte';
import HoldProbe from './__fixtures__/hold-probe.svelte';
import InitThrowProbe from './__fixtures__/init-throw-probe.svelte';
import StrayHoldProbe from './__fixtures__/stray-hold-probe.svelte';
import { stray } from './__fixtures__/stray.svelte.ts';
import TeardownProbe from './__fixtures__/teardown-probe.svelte';
import Probe from './__fixtures__/probe.svelte';
import { svelteScene } from './svelte-scene.svelte.ts';

function input<P>(over: Partial<SceneInput<P>> & { props?: P } = {}): SceneInput<P> {
	return {
		progress: 0,
		time: 0,
		props: {} as P,
		phase: 'active',
		mode: 'present',
		seed: 1,
		canvas: { width: 1280, height: 720 },
		...over
	};
}

type HoldProps = {
	label: string;
	holds: Promise<void>[];
	onHold?: (hold: (pending: Promise<void>) => void) => void;
	fail?: boolean;
};
const holdInput = (props: Partial<HoldProps> = {}) =>
	input<HoldProps>({ props: { label: 'x', holds: [], ...props } });

function deferred() {
	let resolve!: () => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<void>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

// 약속이 아직 끝나지 않았는지 한 턴 돌려 본다
async function isPending(p: Promise<unknown>): Promise<boolean> {
	let settled = false;
	p.then(
		() => (settled = true),
		() => (settled = true)
	);
	await Promise.resolve();
	await new Promise((r) => setTimeout(r, 0));
	return !settled;
}

let target: HTMLElement;
beforeEach(() => {
	target = document.createElement('div');
	document.body.append(target);
});
afterEach(() => {
	target.remove();
	stray.count = 0;
	flushSync();
});

describe('svelteScene', () => {
	it('mount 는 컴포넌트를 target 에 그리고 update 는 같은 인스턴스의 입력을 바꾼다', () => {
		const scene = svelteScene(Probe)(target, input({ progress: 0 }));
		expect(target.textContent).toBe('0');
		scene.update(input({ progress: 0.5 }));
		expect(target.textContent).toBe('0.5');
		scene.destroy();
		expect(target.childNodes.length).toBe(0);
	});

	it('hold 를 부르지 않으면 update 는 아무것도 돌려주지 않고 ready 는 이미 끝나 있다', async () => {
		const scene = svelteScene(HoldProbe)(target, holdInput());
		expect(scene.update(holdInput({ label: 'y' }))).toBeUndefined();
		expect(await isPending(scene.ready!)).toBe(false);
		scene.destroy();
	});

	it('효과 안에서 hold(약속) 을 부르면 update 가 그 약속이 끝난 뒤 끝나는 약속을 돌려준다', async () => {
		const scene = svelteScene(HoldProbe)(target, holdInput());
		const d = deferred();
		const done = scene.update(holdInput({ label: 'y', holds: [d.promise] }));
		expect(done).toBeInstanceOf(Promise);
		expect(target.textContent).toBe('y');
		expect(await isPending(done as Promise<void>)).toBe(true);
		d.resolve();
		await expect(done).resolves.toBeUndefined();
		scene.destroy();
	});

	it('첫 그리기에서 부른 hold 는 ready 에 들어간다', async () => {
		const d = deferred();
		const scene = svelteScene(HoldProbe)(target, holdInput({ holds: [d.promise] }));
		expect(target.textContent).toBe('x');
		expect(await isPending(scene.ready!)).toBe(true);
		d.resolve();
		await expect(scene.ready).resolves.toBeUndefined();
		scene.destroy();
	});

	it('한 update 에서 hold 를 여러 번 부르면 모두 끝나야 끝나고, 하나가 거절되면 거절된다', async () => {
		const scene = svelteScene(HoldProbe)(target, holdInput());
		const a = deferred();
		const b = deferred();
		const done = scene.update(holdInput({ label: 'all', holds: [a.promise, b.promise] }));
		a.resolve();
		expect(await isPending(done as Promise<void>)).toBe(true);
		b.resolve();
		await expect(done).resolves.toBeUndefined();

		const c = deferred();
		const d = deferred();
		const failed = scene.update(holdInput({ label: 'fail', holds: [c.promise, d.promise] }));
		const caught = expect(failed).rejects.toThrow('boom');
		c.reject(new Error('boom'));
		await caught;
		d.resolve();
		scene.destroy();
	});

	it('두 장면을 같은 턴에 update 해도 저마다의 hold 는 저마다의 약속에만 들어간다', async () => {
		const targetB = document.createElement('div');
		document.body.append(targetB);
		const a = svelteScene(HoldProbe)(target, holdInput());
		const b = svelteScene(HoldProbe)(targetB, holdInput());
		const da = deferred();
		const db = deferred();
		const doneA = a.update(holdInput({ label: 'A', holds: [da.promise] })) as Promise<void>;
		const doneB = b.update(holdInput({ label: 'B', holds: [db.promise] })) as Promise<void>;

		db.resolve();
		await doneB;
		expect(await isPending(doneA)).toBe(true);
		da.resolve();
		await doneA;
		a.destroy();
		b.destroy();
		targetB.remove();
	});

	it('A 의 update 약속이 B 보다 늦게 끝나는 경우를 실제로 만든다', async () => {
		const scene = svelteScene(HoldProbe)(target, holdInput());
		const da = deferred();
		const db = deferred();
		const doneA = scene.update(holdInput({ label: 'A', holds: [da.promise] })) as Promise<void>;
		const doneB = scene.update(holdInput({ label: 'B', holds: [db.promise] })) as Promise<void>;
		db.resolve();
		await doneB;
		// B 가 끝난 때 A 는 아직 끝나지 않았다(시험이 쥔 약속이 A 를 열어 둔다)
		expect(await isPending(doneA)).toBe(true);
		da.resolve();
		await doneA;
		// 늦게 끝난 A 가 화면을 앞 값으로 돌리지 않는다
		expect(target.textContent).toBe('B');
		scene.destroy();
	});

	it('mount·update 밖에서 부른 hold 는 그 자리에서 던지지 않고, 그 장면의 다음 update 가 그 오류로 실패한다', async () => {
		let hold!: (pending: Promise<void>) => void;
		const scene = svelteScene(HoldProbe)(
			target,
			holdInput({ onHold: (h) => (hold = h) })
		);
		expect(() => hold(Promise.resolve())).not.toThrow();
		expect(() => scene.update(holdInput({ label: 'y' }))).toThrow(
			'hold 는 mount·update 가 도는 동안에만 부를 수 있다'
		);
		// 그 update 는 입력을 넣지 않았다. 알린 잘못은 지워져 다음 update 는 그린다
		expect(target.textContent).toBe('x');
		expect(scene.update(holdInput({ label: 'z' }))).toBeUndefined();
		expect(target.textContent).toBe('z');

		// 받아 두지 않은 약속이 거절돼도 처리되지 않은 거절로 새지 않는다
		const seen: unknown[] = [];
		const on = (reason: unknown) => seen.push(reason);
		process.on('unhandledRejection', on);
		try {
			hold(Promise.reject(new Error('받아 두지 않은 약속')));
			await new Promise((r) => setTimeout(r, 20));
		} finally {
			process.off('unhandledRejection', on);
		}
		expect(seen).toEqual([]);
		expect(() => scene.update(holdInput({ label: 'w' }))).toThrow();
		scene.destroy();
	});

	it('B 의 잘못된 useHold 는 A 의 update 가 아니라 B 의 오류로 알린다', () => {
		const targetB = document.createElement('div');
		document.body.append(targetB);
		const a = svelteScene(HoldProbe)(target, holdInput({ label: 'A' }));
		const b = svelteScene(StrayHoldProbe)(targetB, input({ props: { label: 'B' } }));
		// B 의 효과를 깨운다. 그 효과는 다음 flush 에서 돌고, 그때 B 의 등록은 닫혀 있다
		stray.count += 1;
		// A 의 update 가 전역 flushSync 로 B 의 밀린 효과까지 돌린다. A 는 제 그리기를 마친다
		expect(() => a.update(holdInput({ label: 'A2' }))).not.toThrow();
		expect(target.textContent).toBe('A2');
		// 잘못은 B 의 다음 그리기에서 B 의 오류로 나온다
		expect(() => b.update(input({ props: { label: 'B2' } }))).toThrow(
			'hold 는 mount·update 가 도는 동안에만 부를 수 있다'
		);
		expect(() => b.update(input({ props: { label: 'B3' } }))).not.toThrow();
		expect(targetB.textContent).toBe('B3');
		a.destroy();
		b.destroy();
		targetB.remove();
	});

	it('같은 props 객체로 진행도만 바꾸는 update 는 props 를 읽는 효과를 다시 돌리지 않는다', () => {
		let runs = 0;
		const props = { src: 'a.mp4', onRun: () => runs++ };
		const scene = svelteScene(EffectProbe)(target, input({ props }));
		expect(runs).toBe(1);
		scene.update(input({ progress: 0.25, props }));
		scene.update(input({ progress: 0.5, props }));
		expect(runs).toBe(1);
		expect(target.textContent).toBe('0.5');

		// 새 props 객체면 다시 돈다
		scene.update(input({ progress: 0.5, props: { ...props, src: 'b.mp4' } }));
		expect(runs).toBe(2);
		scene.destroy();
	});

	it('같은 값의 canvas 를 새 객체로 넘겨도 효과를 다시 돌리지 않는다', () => {
		let runs = 0;
		const props = { src: 'a.mp4', onRun: () => runs++ };
		const scene = svelteScene(EffectProbe)(target, input({ props }));
		scene.update(input({ progress: 0.5, props, canvas: { width: 1280, height: 720 } }));
		expect(runs).toBe(1);
		scene.destroy();
	});

	it('효과가 던져 update 가 던진 뒤, 다음 update 는 앞의 약속을 이어받지 않는다', async () => {
		const scene = svelteScene(HoldProbe)(target, holdInput());
		const never = new Promise<void>(() => {});
		expect(() => scene.update(holdInput({ holds: [never], fail: true }))).toThrow();

		expect(scene.update(holdInput({ label: 'ok' }))).toBeUndefined();

		const d = deferred();
		const done = scene.update(holdInput({ label: 'own', holds: [d.promise] })) as Promise<void>;
		d.resolve();
		await expect(done).resolves.toBeUndefined();
		scene.destroy();
	});

	it('새 props 객체로 제목을 바꾸면 DOM 이 새 값을 보인다', () => {
		const scene = svelteScene(HoldProbe)(target, holdInput({ label: 'first' }));
		expect(target.textContent).toBe('first');
		scene.update(holdInput({ label: 'second' }));
		expect(target.textContent).toBe('second');
		scene.destroy();
	});

	describe('던질 때', () => {
		// 버려진 약속의 거절이 처리되지 않은 거절로 새지 않는지 한 턴 흘려 본다
		async function unhandled(run: () => void): Promise<unknown[]> {
			const seen: unknown[] = [];
			const on = (reason: unknown) => seen.push(reason);
			process.on('unhandledRejection', on);
			try {
				run();
				await new Promise((r) => setTimeout(r, 20));
			} finally {
				process.off('unhandledRejection', on);
			}
			return seen;
		}

		it('던진 update 가 버린 약속이 거절돼도 처리되지 않은 거절이 나지 않는다', async () => {
			const scene = svelteScene(HoldProbe)(target, holdInput());
			const seen = await unhandled(() => {
				const rejected = Promise.reject(new Error('버려진 약속'));
				expect(() => scene.update(holdInput({ holds: [rejected], fail: true }))).toThrow();
			});
			expect(seen).toEqual([]);
			scene.destroy();
		});

		it('첫 그리기가 던지면 target 을 비우고 약속의 거절도 새지 않는다', async () => {
			const seen = await unhandled(() => {
				const rejected = Promise.reject(new Error('버려진 약속'));
				expect(() =>
					svelteScene(HoldProbe)(target, holdInput({ holds: [rejected], fail: true }))
				).toThrow();
			});
			expect(seen).toEqual([]);
			expect(target.childNodes.length).toBe(0);
		});

		it('mount 도중 던지면 그때까지 만든 효과도 걷는다', () => {
			// 견줄 거리: 던지지 않고 올린 같은 장면의 효과는 읽던 값이 바뀌면 다시 돈다(효과 둘이 한 번씩)
			let alive = 0;
			const ok = svelteScene(InitThrowProbe)(
				target,
				input({ props: { onRun: () => alive++, failInit: false } })
			);
			const mounted = alive;
			stray.count += 1;
			flushSync();
			expect(alive).toBe(mounted + 2);
			ok.destroy();

			let runs = 0;
			expect(() =>
				svelteScene(InitThrowProbe)(
					target,
					input({ props: { onRun: () => runs++, failInit: true } })
				)
			).toThrow('자식의 초기화가 던졌다');
			expect(target.childNodes.length).toBe(0);
			const after = runs;
			stray.count += 1;
			flushSync();
			stray.count += 1;
			flushSync();
			expect(runs).toBe(after);
		});

		it('target 에 있던 다른 노드는 첫 그리기가 던져도 남긴다', () => {
			const keep = document.createElement('span');
			target.append(keep);
			expect(() => svelteScene(HoldProbe)(target, holdInput({ fail: true }))).toThrow();
			expect([...target.childNodes]).toEqual([keep]);
		});

		it('첫 그리기가 던지고 내려가다도 던져도 처음 오류만 알리고 처리되지 않은 거절이 나지 않는다', async () => {
			let error: unknown;
			const seen = await unhandled(() => {
				try {
					svelteScene(TeardownProbe)(
						target,
						input({ props: { failEffect: true, failDestroy: true } })
					);
				} catch (e) {
					error = e;
				}
			});
			expect(String(error)).toContain('효과가 던졌다');
			expect(seen).toEqual([]);
			expect(target.childNodes.length).toBe(0);
		});

		it('destroy 중 onDestroy 가 던져도 처리되지 않은 거절이 나지 않는다', async () => {
			const scene = svelteScene(TeardownProbe)(target, input({ props: { failDestroy: true } }));
			const seen = await unhandled(() => scene.destroy());
			expect(seen).toEqual([]);
			expect(target.childNodes.length).toBe(0);
		});
	});

	describe('내릴 때 남의 노드', () => {
		const failing = () => input({ props: { failDestroy: true } });

		it('mount 뒤에 target 에 붙인 노드는 destroy 뒤에도 남는다', () => {
			const scene = svelteScene(Probe)(target, input());
			const overlay = document.createElement('aside');
			target.append(overlay);
			scene.destroy();
			expect([...target.childNodes]).toEqual([overlay]);
		});

		it('mount 뒤에 target 에 붙인 노드는 내려가다 던져도 남는다', async () => {
			const scene = svelteScene(TeardownProbe)(target, failing());
			const overlay = document.createElement('aside');
			target.append(overlay);
			scene.destroy();
			await new Promise((r) => setTimeout(r, 0));
			expect([...target.childNodes]).toEqual([overlay]);
		});

		it('mount 전부터 target 에 있던 노드는 destroy 와 내려가다 던지는 destroy 뒤에도 남는다', () => {
			const keep = document.createElement('span');
			target.append(keep);
			svelteScene(Probe)(target, input()).destroy();
			expect([...target.childNodes]).toEqual([keep]);
			svelteScene(TeardownProbe)(target, failing()).destroy();
			expect([...target.childNodes]).toEqual([keep]);
		});

		it('같은 target 의 두 장면에서 앞 장면을 내려도 뒤 장면의 DOM 은 남는다', () => {
			const first = svelteScene(HoldProbe)(target, holdInput({ label: 'A' }));
			const second = svelteScene(HoldProbe)(target, holdInput({ label: 'B' }));
			first.destroy();
			expect(target.textContent).toBe('B');
			second.update(holdInput({ label: 'C' }));
			expect(target.textContent).toBe('C');
			second.destroy();
			expect(target.childNodes.length).toBe(0);
		});

		it('같은 target 의 두 장면에서 앞 장면이 내려가다 던져도 뒤 장면의 DOM 은 남는다', () => {
			const first = svelteScene(TeardownProbe)(target, failing());
			const second = svelteScene(HoldProbe)(target, holdInput({ label: 'B' }));
			first.destroy();
			expect(target.textContent).toBe('B');
			second.update(holdInput({ label: 'C' }));
			expect(target.textContent).toBe('C');
			second.destroy();
			expect(target.childNodes.length).toBe(0);
		});

		it('destroy 를 두 번 불러도 두 번째는 아무것도 하지 않는다', () => {
			const scene = svelteScene(TeardownProbe)(target, failing());
			scene.destroy();
			const overlay = document.createElement('aside');
			target.append(overlay);
			expect(() => scene.destroy()).not.toThrow();
			expect([...target.childNodes]).toEqual([overlay]);
		});
	});
});
