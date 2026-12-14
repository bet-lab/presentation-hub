// 값 클래스의 불변식. 생성자가 지키므로 범위 밖의 값으로는 만들 수 없다.
import { describe, expect, it } from 'vitest';
import { DeckId, InvalidValue, SceneId, ThemeId } from './deck-id.values.ts';
import { Canvas, Millis, Progress, ProgressRange, Seed } from './progress.values.ts';
import { nonFiniteSteps, PropValue } from './props.values.ts';

const ok = (value: unknown): boolean => !(value instanceof InvalidValue);

describe('id', () => {
	it('덱 id 는 소문자·숫자 덩어리를 하이픈 하나로 잇고 변형(--)을 받지 않는다. 테마 id 도 그 꼴을 받는다', () => {
		for (const raw of ['demo', 'talk-2026', 'a1-b2']) expect([ok(DeckId.parse(raw)), ok(ThemeId.parse(raw))], raw).toEqual([true, true]);
		for (const raw of ['', 'Demo', 'a--b', '-a', 'a-', '../x', 'a b', 'a/b', 3]) expect(ok(DeckId.parse(raw)), String(raw)).toBe(false);
	});

	it('장면 id 는 변형(<원본>--<변형>)을 한 번 받는다', () => {
		expect(ok(SceneId.parse('bar-chart--stacked'))).toBe(true);
		expect(ok(SceneId.parse('a--b--c'))).toBe(false);
	});

	it('테마 id 는 세대 빌드가 받는 테마 폴더 이름과 같은 꼴이라 변형(--)을 한 번 받는다(R18)', () => {
		for (const raw of ['default', 'brand--dark', 'brand-2--high-contrast']) expect(ok(ThemeId.parse(raw)), raw).toBe(true);
		for (const raw of ['', 'a--b--c', 'Brand', 'brand--', '--dark', 'a---b', '../x', 'a/b', 'a b', 3]) {
			expect(ok(ThemeId.parse(raw)), String(raw)).toBe(false);
		}
	});
});

describe('수', () => {
	it('Seed 는 0 이상 2³²−1 이하의 정수다(R13)', () => {
		for (const raw of [0, 1, 4294967295]) expect(ok(Seed.parse(raw)), String(raw)).toBe(true);
		for (const raw of [-1, 4294967296, 1.5, Number.NaN, '1']) expect(ok(Seed.parse(raw)), String(raw)).toBe(false);
	});

	it('Progress 는 0 이상 1 이하, Millis 는 0 이상 Number.MAX_SAFE_INTEGER 이하다', () => {
		expect([0, 0.5, 1].map((n) => ok(Progress.parse(n)))).toEqual([true, true, true]);
		expect([-0.1, 1.1, Number.POSITIVE_INFINITY].map((n) => ok(Progress.parse(n)))).toEqual([false, false, false]);
		expect([0, 250.5, Number.MAX_SAFE_INTEGER].map((n) => ok(Millis.parse(n)))).toEqual([true, true, true]);
		expect([-1, Number.MAX_SAFE_INTEGER + 2, 1e308, Number.POSITIVE_INFINITY].map((n) => ok(Millis.parse(n)))).toEqual([
			false,
			false,
			false,
			false
		]);
	});

	it('nonFiniteSteps 는 값 안의 유한하지 않은 수의 자리를 모두 돌려준다', () => {
		expect(nonFiniteSteps({ a: 1, b: [Infinity, { c: Number.NaN }], d: '1e400' })).toEqual([['b', 0], ['b', 1, 'c']]);
		expect(nonFiniteSteps(-Infinity)).toEqual([[]]);
		expect(nonFiniteSteps({ list: [Number.MAX_VALUE, null, true] })).toEqual([]);
	});

	it('nonFiniteSteps 는 깊이 겹친 값도 호출 스택을 넘기지 않고 본다', () => {
		// 배열과 객체를 번갈아 20000 겹 싼다
		const nest = (leaf: unknown): unknown => {
			let value = leaf;
			for (let depth = 0; depth < 20000; depth += 1) value = depth % 2 === 0 ? [value] : { k: value };
			return value;
		};
		expect(nonFiniteSteps(nest(1))).toEqual([]);
		const found = nonFiniteSteps(nest(Infinity));
		expect(found.map((steps) => [steps.length, steps.slice(0, 3)])).toEqual([[20000, ['k', 0, 'k']]]);
	});

	it('ProgressRange 는 시작이 끝보다 크지 않다', () => {
		expect(ok(ProgressRange.parse(0.2, 0.2))).toBe(true);
		expect(ok(ProgressRange.parse(0.6, 0.2))).toBe(false);
		const full = ProgressRange.full();
		expect([full.start.value, full.end.value]).toEqual([0, 1]);
	});

	it('Canvas 는 1280×720 과 1280×800 뿐이다', () => {
		expect([ok(Canvas.parse(1280, 720)), ok(Canvas.parse(1280, 800)), ok(Canvas.parse(1280, 960)), ok(Canvas.parse(1920, 1080))]).toEqual([
			true,
			true,
			false,
			false
		]);
	});
});

describe('PropValue', () => {
	it('매체 참조는 media: 와 소문자 16진수 64자다', () => {
		expect(PropValue.of(`media:${'f'.repeat(64)}`).isMediaRef()).toBe(true);
		expect(PropValue.of(`media:${'f'.repeat(63)}`).isMediaRef()).toBe(false);
		expect(PropValue.of(`media:${'F'.repeat(64)}`).isMediaRef()).toBe(false);
		expect(PropValue.of(1).isMediaRef()).toBe(false);
	});
});
