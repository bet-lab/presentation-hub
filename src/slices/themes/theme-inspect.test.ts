/** 잰 값을 적는 글과, 마우스가 가리키는 요소를 고르는 차례. */
import { expect, it } from 'vitest';
import { elementUnder, guideRows, sourceText } from './theme-inspect.client.ts';

const guide = (drawn: number, theme: number | null) => ({ drawn, token: '--layout-margin-top', theme });

it('테마와 같은 여백은 같다고만 적고, 다르거나 읽지 못하면 그렇게 적는다', () => {
	const margins = { top: guide(56.02, 56), right: guide(62, 64), bottom: guide(271.24, null), left: guide(64, 64) };
	expect(guideRows({ margins, title: { box: { x: 0, y: 0, w: 1, h: 1 }, baselines: [88.04, 130] }, columns: null }).map(({ value, theme }) => [value, theme])).toEqual([
		['56px', '같음'], ['62px', '64px'], ['271.2px', '읽을 수 없음'], ['64px', '같음'], ['88px, 130px', '–']
	]);
	expect(guideRows({ margins: null, title: null, columns: null })).toEqual([]);
});

it('출처를 찾지 못한 값은 모른다고 적고, 테마의 값으로 셈한 것은 그 이름과 함께 적는다', () => {
	expect(sourceText({ kind: 'unknown' })).toEqual({ owner: '출처 알 수 없음', tokens: [], computed: false });
	expect(sourceText({ kind: 'deck', tokens: ['--font-size-xl'], exact: false })).toEqual({ owner: '덱 전체 글자', tokens: ['--font-size-xl'], computed: true });
});

it('겹친 자리에서는 작은 글을 그림보다 먼저 고르고 보이지 않는 요소는 건너뛴다', () => {
	const elements = [
		{ name: '글', text: '큰 글', box: { x: 0, y: 0, w: 100, h: 100 } }, { name: '그림', text: '', box: { x: 0, y: 0, w: 10, h: 10 } },
		{ name: '글', text: '작은 글', box: { x: 0, y: 0, w: 50, h: 50 } }, { name: '글', text: '숨은 글', box: { x: 0, y: 0, w: 0, h: 0 } }
	];
	expect(elementUnder(elements, { x: 5, y: 5 })).toBe(2);
	expect(elementUnder(elements, { x: 80, y: 80 })).toBe(0);
	expect(elementUnder(elements, { x: 200, y: 5 })).toBe(-1);
});
