import { expect, it } from 'vitest';
import { parsePages } from './pdf-range.client.ts';

const slides = [14, 12, 15].map(number => ({ id: String(number), number, stops: number === 14 ? 3 : 1, title: String(number) }));

it('쪽 번호를 섞어 적어도 구성 순서대로 한 번만 담는다', () => {
	expect(parsePages(' 12, 14 - 15, 14 ', slides)).toEqual({ rows: slides });
});

it('비거나 틀린 항목, 제외한 장과 지나치게 큰 범위를 알린다', () => {
	for (const text of ['', '12,', '12,,14', '15-14', '13', '11', '14.1', '12-14', '1-99999999999999999']) {
		expect(parsePages(text, slides), text).toMatchObject({ error: expect.any(String) });
	}
});

it('첫 쪽이 11번인 두 장의 구성에서 범위와 형식을 현재 번호로 안내한다', () => {
	const short = [11, 12].map(number => ({ ...slides[0], number }));
	expect(parsePages('1', short).error).toContain('11번부터 12번까지');
	expect(parsePages('11-', short).error).toContain('11-12');
});
