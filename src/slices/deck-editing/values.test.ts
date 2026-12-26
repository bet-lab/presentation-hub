// 값 클래스의 불변식. 생성자가 지키므로 범위 밖의 값으로는 만들 수 없다.
import { describe, expect, it } from 'vitest';
import { DeckId, InvalidValue, SceneId, ThemeId } from './deck-id.values.ts';
import { Canvas, Millis, Progress, ProgressRange, Seed } from './progress.values.ts';
import { MAX_NESTING, PropValue, scanValue } from './props.values.ts';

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

	it('장면 id 는 커밋에 묶은 이름(<장면>@<커밋 40자>)을 받고, 덱과 테마 id 는 받지 않는다', () => {
		const commit = '0a'.repeat(20);
		for (const raw of [`title@${commit}`, `bar-chart--stacked@${commit}`]) {
			expect([ok(SceneId.parse(raw)), ok(ThemeId.parse(raw)), ok(DeckId.parse(raw))], raw).toEqual([true, false, false]);
		}
		for (const raw of ['title@', `title@${commit.slice(1)}`, `title@${commit}0`, `title@${commit.toUpperCase()}`, `@${commit}`, 'title@main']) {
			expect(ok(SceneId.parse(raw)), raw).toBe(false);
		}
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

	it('scanValue 는 값 안의 유한하지 않은 수의 자리를 모두 돌려준다', () => {
		expect(scanValue({ a: 1, b: [Infinity, { c: Number.NaN }], d: '1e400' })).toEqual({ nonFinite: [['b', 0], ['b', 1, 'c']], tooDeep: [] });
		expect(scanValue(-Infinity)).toEqual({ nonFinite: [[]], tooDeep: [] });
		expect(scanValue({ list: [Number.MAX_VALUE, null, true] })).toEqual({ nonFinite: [], tooDeep: [] });
		// 구멍 난 배열의 빈 자리는 값이 아니다
		const holes: unknown[] = [];
		holes[5] = Infinity;
		expect(scanValue(holes).nonFinite).toEqual([[5]]);
	});

	it('scanValue 는 MAX_NESTING 겹까지 내려가고, 더 깊은 값은 처음 만난 자리 하나만 알린다', () => {
		expect(MAX_NESTING).toBe(64);
		// 배열과 객체를 번갈아 싼다. 맨 바깥(첫 겹)은 배열이다
		const nest = (leaf: unknown, depth: number): unknown => {
			let value = leaf;
			for (let n = depth; n > 0; n -= 1) value = n % 2 === 0 ? { k: value } : [value];
			return value;
		};
		// 64 겹 안의 수는 본다
		const atLimit = scanValue(nest(Infinity, 64));
		expect(atLimit.tooDeep).toEqual([]);
		expect(atLimit.nonFinite.map((steps) => [steps.length, steps.slice(0, 3)])).toEqual([[64, [0, 'k', 0]]]);
		// 65 겹째 배열·객체에서 멈춘다. 그 아래의 수는 보지 않는다
		const over = scanValue(nest(Infinity, 65));
		expect(over.nonFinite).toEqual([]);
		expect(over.tooDeep.map((steps) => steps.length)).toEqual([64]);
		// 아주 깊은 값(20000 겹)도 호출 스택을 넘기지 않고, 넓고 깊은 값도 자리는 하나다
		expect(scanValue(nest(1, 20000)).tooDeep).toHaveLength(1);
		expect(scanValue([nest(1, 65), Infinity, nest(1, 65)])).toMatchObject({ nonFinite: [[1]], tooDeep: [expect.any(Array)] });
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
