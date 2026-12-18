import { describe, expect, it } from 'vitest';
import { chooseEviction } from './evict.decide.ts';
import { EvictWorkspace, NoRoom, OpenedWorkspace, RoomLeft } from './evict.model.ts';
import { OpenTurn, WatchLimit } from './evict.values.ts';
import { InvalidValue, WorkspaceName } from './workspace-name.values.ts';

const parsed = <T>(value: T | InvalidValue): T => {
	if (value instanceof InvalidValue) throw new Error('값을 읽지 못했다');
	return value;
};

/** 이름마다 연 차례. 차례는 1 부터다 */
const opened = (turns: Record<string, number>): OpenedWorkspace[] =>
	Object.entries(turns).map(([name, count]) => {
		let turn = OpenTurn.NONE;
		for (let i = 0; i < count; i += 1) turn = turn.next();
		return new OpenedWorkspace(parsed(WorkspaceName.parse(name)), turn);
	});

/** 고른 이름. 멈출 것이 없으면 null, 자리가 날 수 없으면 '자리 없음' 이다. unstopped 는 멈추지 못한 감시의 이름이다 */
const chosen = (turns: Record<string, number>, limit: number, unstopped: string[] = []): string | null => {
	const eviction = chooseEviction({
		opened: opened(turns),
		unstopped: unstopped.map((name) => parsed(WorkspaceName.parse(name))),
		limit: parsed(WatchLimit.parse(limit))
	});
	if (eviction instanceof EvictWorkspace) return eviction.name.text;
	if (eviction instanceof RoomLeft) return null;
	if (eviction instanceof NoRoom) return '자리 없음';
	const unreachable: never = eviction;
	return unreachable;
};

describe('여는 차례와 감시 한도', () => {
	it('여는 차례는 하나씩 오르고 앞선 차례를 가린다', () => {
		const first = OpenTurn.NONE.next();
		const second = first.next();
		expect(first.isBefore(second)).toBe(true);
		expect(second.isBefore(first)).toBe(false);
		expect(first.isBefore(first)).toBe(false);
	});

	it('감시 한도는 1 이상의 정수이고, 연 수가 한도에 닿으면 찼다', () => {
		for (const raw of [0, -1, 1.5, Number.NaN, '4', null]) expect(WatchLimit.parse(raw), String(raw)).toBeInstanceOf(InvalidValue);
		const limit = WatchLimit.parse(4);
		if (!(limit instanceof WatchLimit)) throw new Error('한도를 읽지 못했다');
		expect(limit.isFullAt(3)).toBe(false);
		expect(limit.isFullAt(4)).toBe(true);
		expect(limit.isFullAt(5)).toBe(true);
	});
});

describe('밀어낼 작업 공간 고르기', () => {
	it('연 수가 한도보다 적으면 멈출 것이 없다', () => {
		expect(chosen({}, 1)).toBeNull();
		expect(chosen({ a: 1, b: 2, c: 3 }, 4)).toBeNull();
	});

	it('한도에 찼으면 마지막으로 연 차례가 가장 이른 것을 고른다', () => {
		expect(chosen({ a: 1, b: 2, c: 3, d: 4 }, 4)).toBe('a');
		// 다시 연 것은 차례가 오른다
		expect(chosen({ a: 5, b: 2, c: 3, d: 4 }, 4)).toBe('b');
		// 고르는 것은 넣은 차례가 아니라 여는 차례다
		expect(chosen({ d: 4, c: 3, b: 2, a: 6 }, 4)).toBe('b');
	});

	it('한도가 1 이면 열려 있는 하나를 고른다', () => {
		expect(chosen({ only: 9 }, 1)).toBe('only');
	});

	it('한도보다 많이 열려 있어도 가장 이른 것부터 고른다', () => {
		expect(chosen({ a: 3, b: 1, c: 2 }, 2)).toBe('b');
	});

	it('멈추지 못한 감시도 자리를 차지한다', () => {
		expect(chosen({ a: 1 }, 2, ['x'])).toBe('a');
		expect(chosen({ a: 1, b: 2 }, 4, ['x'])).toBeNull();
		expect(chosen({ a: 1, b: 2 }, 3, ['x'])).toBe('a');
	});

	it('멈추지 못한 감시만으로 한도에 찼으면 연 것을 밀어내지 않고 자리가 없다', () => {
		expect(chosen({ a: 1 }, 1, ['x'])).toBe('자리 없음');
		expect(chosen({}, 1, ['x'])).toBe('자리 없음');
		expect(chosen({ a: 1, b: 2 }, 2, ['x', 'y'])).toBe('자리 없음');
	});
});
