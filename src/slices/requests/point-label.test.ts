/** 요청 글의 번호와 그 옆의 이름은 자료 순서나 같은 값에 기대지 않는다. */
import { expect, it } from 'vitest';
import { markName } from './object.values.ts';
import { marksInText, nextMarkNumber, pointLabel } from './point-label.client.ts';

const region = { x: 0, y: 0, w: 5, h: 5 };
const marks = Array.from({ length: 20 }, (_, i) => ({ n: i + 1, region }));

it('같은 값도 계열과 범주로 가르고 글과 영역만 남은 곳은 달리 부른다', () => {
	const dot = { name: '점', id: '2-1', data: { 값: '52.7', 범주: '20세대', 계열: '규칙 30' } };
	expect(pointLabel({ n: 1, object: dot, region })).toBe('① 규칙 30 · 20세대 · 52.7');
	expect(pointLabel({ n: 2, region })).toBe('② 영역만 표시');
	expect(pointLabel({ n: 3, object: { name: '글', data: { text: '제목 원문' } }, region })).toBe('③ 글 · 제목 원문');
	expect(pointLabel({ n: 20, object: { name: '그림', id: '2' }, region })).toBe('⑳ 그림 2');
});

it('같은 글이 여러 행에 있어도 행과 열로 구별하고 날짜·이름과 그림의 설명도 함께 쓴다', () => {
	const label = (name: string, data: Record<string, string>) => pointLabel({ n: 1, object: { name, data }, region });
	expect(label('표 셀', { text: '같음', 열: '봄', 행: '가' })).toBe('① 표 셀 · 가 · 봄 · 같음');
	expect(label('표 셀', { text: '같음', 열: '봄', 행: '나' })).toBe('① 표 셀 · 나 · 봄 · 같음');
	expect(label('항목 설명', { 이름: '착공', 날짜: '5월', text: '서울' })).toBe('① 항목 설명 · 5월 · 착공 · 서울');
	expect(label('그림', { text: '북쪽', 설명: '북쪽', 표시: 'A', 제목: '입면도' })).toBe('① 그림 · A · 입면도 · 북쪽');
});

it('마지막 번호가 ⑳보다 작으면 그 다음, ⑳까지 쓰면 남은 첫 번호를 붙인다', () => {
	expect(nextMarkNumber('첫 문장')).toBe(1);
	expect(nextMarkNumber('③, ①과 ①')).toBe(4);
	const all = marks.map(({ n }) => markName(n)).join('');
	expect(nextMarkNumber(all)).toBeNull();
	for (const { n } of marks) expect(nextMarkNumber(all.replace(markName(n), ''))).toBe(n);
});

it('번호를 섞고 일부를 여러 번 써도 남은 표시가 한 번씩 번호순으로 나온다', () => {
	let seed = 12345;
	const reverse = marks.toReversed();
	for (let i = 0; i < 256; i++) {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		const subset = marks.filter(({ n }) => seed & (1 << n));
		const text = subset.toReversed().map(({ n }) => markName(n).repeat(1 + n % 3)).join(' · ');
		expect(marksInText(text, reverse), String(seed)).toEqual(subset);
		const next = nextMarkNumber(text);
		if (next !== null) expect(text).not.toContain(markName(next));
		else expect(subset).toHaveLength(20);
	}
	expect(reverse[0].n).toBe(20);
});
