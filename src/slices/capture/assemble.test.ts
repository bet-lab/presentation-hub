import { describe, expect, it } from 'vitest';
import { imagePages, joinPages, pageCount } from './assemble.server.ts';

// 찍은 쪽을 묶는 일. 1×1 PNG 로 쪽을 만든다.
const PNG = Uint8Array.from(
	atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='),
	(c) => c.charCodeAt(0)
);
const CANVAS = { w: 1280, h: 720 };
const about = (title: string) => ({ title, lang: 'ko' });

describe('찍은 쪽을 묶는다', () => {
	it('그림마다 한 쪽을 깐다(쪽의 크기와 제목, 언어는 e2e 가 PDF 를 읽어 본다)', async () => {
		expect(await pageCount(await imagePages([PNG, PNG, PNG], CANVAS, about('덱')))).toBe(3);
	});

	it('한 쪽짜리 PDF 들을 차례로 잇고, 한 쪽이 아닌 조각은 몇 번째인지 적고 던진다', async () => {
		const one = await imagePages([PNG], CANVAS, about('하나'));
		const two = await imagePages([PNG, PNG], CANVAS, about('둘'));
		expect(await pageCount(await joinPages([one, one, one], about('덱')))).toBe(3);
		await expect(joinPages([one, two], about('덱'))).rejects.toThrow('2번째 조각이 한 쪽이 아니다(2쪽)');
	});
});
