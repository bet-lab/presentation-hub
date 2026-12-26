import { expect, it } from 'vitest';
import { lengthText, madeText, sizeText, todayName } from './final-text.client.ts';

// 시간대를 적지 않은 글은 보는 기기의 시간대로 읽는다
const at = (text: string) => new Date(text).getTime();
const now = at('2026-12-28T14:12:00');

it('보관한 때는 날짜와 시각을 적고, 올해가 아니면 해도 적는다', () => {
	expect(madeText(new Date('2026-12-05T09:07:00').toISOString(), now)).toBe('12월 5일 09:07');
	expect(madeText(new Date('2025-12-28T00:00:00').toISOString(), now)).toBe('2025년 12월 28일 00:00');
});

it('이름 칸에는 오늘 날짜를 적고, 같은 이름의 최종본이 있으면 다음 차례를 붙인다', () => {
	expect(todayName(now, [])).toBe('12월 28일');
	expect(todayName(now, ['12월 28일', '학회 발표'])).toBe('12월 28일 (2)');
	expect(todayName(now, ['12월 28일', '12월 28일 (2)'])).toBe('12월 28일 (3)');
	expect(todayName(now, ['12월 28일 (2)'])).toBe('12월 28일');
});

it('길이와 크기를 읽기 쉬운 단위로 적는다', () => {
	expect(lengthText({ slides: 26, stops: 60 })).toBe('슬라이드 26장 · 화면 60개');
	expect([13_902_113, 1_000_000, 999_400, 300].map(sizeText)).toEqual(['13.9MB', '1.0MB', '999KB', '1KB']);
});
