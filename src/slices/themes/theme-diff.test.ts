import { expect, it } from 'vitest';
import { compareLayouts, type Layout } from './theme-diff.client.ts';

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
