import { describe, expect, it } from 'vitest';
import { lettersOf, litAt, sizeOf, wordsOf } from './letters.ts';

// 핵심 질문의 글자 나누기, 진행도에서의 선명함, 길이에 맞춘 크기 단계를 값으로 본다.

describe('lettersOf', () => {
	it('겹친 부호, 이어 붙인 이모지, 국기, 풀어 쓴 한글 자모를 한 글자로 둔다', () => {
		const accented = 'e\u0301';
		const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
		const flag = '\u{1F1F0}\u{1F1F7}';
		const jamo = '한'.normalize('NFD');
		expect(jamo).toHaveLength(3);
		expect(lettersOf(`${accented}${family}${flag}${jamo}?`)).toEqual([accented, family, flag, jamo, '?']);
	});

	it('앞뒤의 빈칸은 버리고 사이의 빈칸은 글자로 둔다. 이어 붙이면 원래 문장이다', () => {
		expect(lettersOf('  왜 그럴까  ')).toEqual(['왜', ' ', '그', '럴', '까']);
		expect(lettersOf('   ')).toEqual([]);
	});
});

describe('wordsOf', () => {
	it('글자의 차례를 낱말마다 묶고 뒤의 빈칸은 앞 낱말에 둔다. 이으면 모든 글자가 한 번씩 차례대로 나온다', () => {
		const letters = lettersOf('왜  그럴까 정말?');
		const words = wordsOf(letters);
		expect(words.map((word) => word.map((i) => letters[i]).join(''))).toEqual(['왜  ', '그럴까 ', '정말?']);
		expect(words.flat()).toEqual(letters.map((_, i) => i));
		expect(wordsOf([])).toEqual([]);
	});
});

describe('litAt', () => {
	const lit = (progress: number, count: number): number[] => Array.from({ length: count }, (_, i) => litAt(progress, i, count));

	it.each([1, 2, 6, 40])('글자 %i개: 진행도 0에서 모두 0이고 1에서 모두 1이다', (count) => {
		expect(lit(0, count)).toEqual(Array.from({ length: count }, () => 0));
		expect(lit(1, count)).toEqual(Array.from({ length: count }, () => 1));
	});

	it('앞 글자부터 차례로 선명해지고, 진행도가 오르는 동안 흐려지는 글자가 없다', () => {
		const count = 30;
		let before = lit(0, count);
		for (let step = 1; step <= 100; step++) {
			const now = lit(step / 100, count);
			for (const [i, value] of now.entries()) {
				expect(value).toBeGreaterThanOrEqual(before[i] ?? 0);
				expect(value).toBeLessThanOrEqual(i === 0 ? 1 : (now[i - 1] ?? 0));
			}
			before = now;
		}
		const half = lit(0.5, count);
		expect(half[0]).toBe(1);
		expect(half.at(-1)).toBe(0);
	});
});

describe('sizeOf', () => {
	const size = (sentence: string) => sizeOf(lettersOf(sentence));

	it('한글은 1로 세어 28까지 short, 42까지 medium, 그보다 길면 long 이다', () => {
		expect(size('가'.repeat(28))).toBe('short');
		expect(size(`${'가'.repeat(28)}.`)).toBe('medium');
		expect(size('가'.repeat(42))).toBe('medium');
		expect(size(`${'가'.repeat(42)}.`)).toBe('long');
	});

	it('라틴 글자와 숫자와 빈칸은 절반으로 센다', () => {
		expect(size('a'.repeat(56))).toBe('short');
		expect(size('a'.repeat(57))).toBe('medium');
		expect(size('1'.repeat(84))).toBe('medium');
		expect(size('1'.repeat(85))).toBe('long');
		// 한글 19개와 사이의 빈칸 18개는 28이고, 한 글자를 더하면 29.5다
		expect(size('가 '.repeat(19))).toBe('short');
		expect(size('가 '.repeat(20))).toBe('medium');
	});

	it('풀어 쓴 한글도 한 글자를 1로 센다', () => {
		expect(size('가'.repeat(29).normalize('NFD'))).toBe('medium');
	});
});
