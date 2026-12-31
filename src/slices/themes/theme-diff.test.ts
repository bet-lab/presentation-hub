import { expect, it, vi } from 'vitest';
import { compareLayouts, visibleTime, type Layout } from './theme-diff.client.ts';

const lines = [{ at: 2, text: '같은 제목', name: '제목', count: 1 }];
const issue = (id: string, text = id) => ({ id, text });
const before: Layout = { lines, problems: [issue('overflow:1'), issue('body', '위 20px'), issue('font:0')] };

it('수치가 바뀐 같은 문제와 다른 요소에 생긴 문제를 구분하고 줄바꿈은 따로 센다', () => {
	const after = { lines: [{ ...lines[0], count: 2 }], problems: [issue('body', '위 30px'), issue('overflow:2')] };
	expect(compareLayouts(before, after)).toEqual([
		{ kind: '전부터 있음', text: '위 30px' }, { kind: '새로 생김', text: 'overflow:2' },
		{ kind: '풀림', text: 'overflow:1' }, { kind: '풀림', text: 'font:0' },
		{ kind: '달라짐', text: '제목 「같은 제목」 1줄에서 2줄로', at: 2 }
	]);
});

it('한쪽을 읽지 못하면 문제의 해소로 세지 않는다', () => {
	expect(compareLayouts(before, '글꼴')).toEqual([{ kind: '확인하지 못함', text: '후보 테마 · 글꼴' }]);
	expect(compareLayouts('그림', before)).toEqual([{ kind: '확인하지 못함', text: '현재 테마 · 그림' }]);
});

it('같은 이름과 글의 등장 순서로 짝짓고 한쪽에만 있는 글도 알린다', () => {
	const line = lines[0];
	const earlier = { lines: [{ ...line, text: '사라진 제목' }, { ...line, at: 3 }, { ...line, at: 4 }], problems: [] };
	const next = { lines: [line, { ...line, at: 3, count: 2 }, { ...line, at: 5, text: '생긴 제목' }], problems: [] };
	const changes = compareLayouts(earlier, next);
	expect(changes).toHaveLength(3);
	expect(changes).toContainEqual({ kind: '달라짐', text: '제목 「같은 제목」 1줄에서 2줄로', at: 3 });
	expect(changes.map(({ text }) => text).join(' ')).toMatch(/생긴 제목.*후보 테마에만 있음/);
	expect(changes.map(({ text }) => text).join(' ')).toMatch(/사라진 제목.*현재 테마에만 있음/);
});

it('한쪽 본문을 못 재도 넘침은 남기고 쏠림과 간격의 해소로 세지 않는다', () => {
	const unread = { lines, problems: [issue('overflow:1')], balanceMiss: 'pixels' as const };
	const read = { ...before, problems: [...before.problems, issue('gap', '부제 8px')] };
	expect(compareLayouts(read, unread).map(({ text }) => text)).toEqual(['overflow:1', 'font:0']);
});

it('숨은 시간은 세지 않고 다시 보일 때 남은 시간만 기다린다', async () => {
	vi.useFakeTimers();
	const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
	const show = (visible: boolean) => {
		hidden.mockReturnValue(!visible);
		document.dispatchEvent(new Event('visibilitychange'));
	};
	try {
		const pending = Promise.withResolvers<void>();
		const read = visibleTime(new AbortController().signal, () => pending.promise);
		const result = vi.fn();
		const done = read.catch(result);
		await vi.advanceTimersByTimeAsync(5_000);
		show(false);
		await vi.advanceTimersByTimeAsync(24_000);
		show(true);
		await vi.advanceTimersByTimeAsync(14_999);
		expect(result).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		await done;
		expect(result).toHaveBeenCalledWith(new Error('시간 초과'));
	} finally {
		hidden.mockRestore();
		vi.useRealTimers();
	}
});
