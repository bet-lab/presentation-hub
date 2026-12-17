import { describe, expect, it } from 'vitest';
import { createCardSight, type MakeObserver } from './card-sight.client.ts';

/** 시험이 몰아 주는 IntersectionObserver 대역 */
type FakeObserver = {
	readonly init: { rootMargin: string; threshold: number };
	readonly observed: Set<Element>;
	disconnected: boolean;
	observe(el: Element): void;
	unobserve(el: Element): void;
	disconnect(): void;
	/** 보이는 것과 보이지 않는 것을 알린다 */
	report(changes: [Element, boolean][]): void;
};

/** 대역 관찰자를 짓는 함수와, 지은 것 전부 */
const fakeObservers = (): { made: FakeObserver[]; make: MakeObserver } => {
	const made: FakeObserver[] = [];
	const make: MakeObserver = (callback, init) => {
		const fake: FakeObserver = {
			init,
			observed: new Set<Element>(),
			disconnected: false,
			observe: (el) => {
				fake.observed.add(el);
			},
			unobserve: (el) => {
				fake.observed.delete(el);
			},
			disconnect: () => {
				fake.disconnected = true;
				fake.observed.clear();
			},
			report: (changes) => callback(changes.map(([target, isIntersecting]) => ({ target, isIntersecting })))
		};
		made.push(fake);
		return fake;
	};
	return { made, make };
};

const element = (): Element => document.createElement('div');

const setup = (covered = 80) => {
	const fakes = fakeObservers();
	const seen: string[][] = [];
	const sight = createCardSight({
		observer: fakes.make,
		covered: () => covered,
		changed: (visible) => seen.push([...visible].sort())
	});
	return { fakes, seen, sight };
};

describe('카드의 그림 자리가 보이는지', () => {
	it('처음 볼 때 위에 붙은 줄들이 가리는 높이를 뺀 화면으로 하나의 관찰자를 만든다', () => {
		const { fakes, sight } = setup(80);
		expect(fakes.made).toHaveLength(0);
		const a = element();
		const b = element();
		sight.watch('a')(a);
		sight.watch('b')(b);
		expect(fakes.made).toHaveLength(1);
		expect(fakes.made[0]?.init).toEqual({ rootMargin: '-80px 0px 0px 0px', threshold: 0 });
		expect([...(fakes.made[0]?.observed ?? [])]).toEqual([a, b]);
	});

	it('보이게 된 카드와 보이지 않게 된 카드를 알린다', () => {
		const { fakes, seen, sight } = setup();
		const a = element();
		const b = element();
		sight.watch('a')(a);
		sight.watch('b')(b);
		fakes.made[0]?.report([
			[a, true],
			[b, true]
		]);
		fakes.made[0]?.report([[a, false]]);
		expect(seen).toEqual([['a', 'b'], ['b']]);
	});

	it('바뀐 것이 없는 알림은 다시 알리지 않는다', () => {
		const { fakes, seen, sight } = setup();
		const a = element();
		sight.watch('a')(a);
		fakes.made[0]?.report([[a, false]]);
		fakes.made[0]?.report([[a, true]]);
		fakes.made[0]?.report([[a, true]]);
		expect(seen).toEqual([['a']]);
	});

	it('그만 본 카드(화면에서 걷힌 카드)는 보이지 않는 것으로 알리고 관찰에서 뺀다', () => {
		const { fakes, seen, sight } = setup();
		const a = element();
		const b = element();
		const stopA = sight.watch('a')(a);
		sight.watch('b')(b);
		fakes.made[0]?.report([
			[a, true],
			[b, true]
		]);
		stopA();
		expect(seen.at(-1)).toEqual(['b']);
		expect(fakes.made[0]?.observed.has(a)).toBe(false);
		// 늦게 온 a 의 알림은 보지 않는다
		fakes.made[0]?.report([[a, true]]);
		expect(seen.at(-1)).toEqual(['b']);
	});

	it('같은 카드에는 늘 같은 attachment 를 돌려주어, 목록을 다시 받아도 화면이 그 카드를 다시 붙이지 않는다', () => {
		const { sight } = setup();
		expect(sight.watch('a')).toBe(sight.watch('a'));
		expect(sight.watch('a')).not.toBe(sight.watch('b'));
	});

	it('멈춘 뒤에는 관찰자를 끊고 더 알리지 않는다', () => {
		const { fakes, seen, sight } = setup();
		const a = element();
		const stopA = sight.watch('a')(a);
		fakes.made[0]?.report([[a, true]]);
		sight.stop();
		expect(fakes.made[0]?.disconnected).toBe(true);
		fakes.made[0]?.report([[a, false]]);
		stopA();
		expect(seen).toEqual([['a']]);
	});
});
