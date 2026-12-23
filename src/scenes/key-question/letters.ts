import { ease } from '@presentation-hub/scene-kit';

// 질문의 글자. 문장을 글자(자소 묶음)로 나누고, 진행도에서 글자마다 얼마나 선명한지를 구한다.

const segmenter = new Intl.Segmenter('ko', { granularity: 'grapheme' });

/** 화면에 한 글자로 보이는 묶음. 겹친 부호와 이모지를 쪼개지 않는다 */
export function lettersOf(sentence: string): string[] {
	return Array.from(segmenter.segment(sentence.trim()), ({ segment }) => segment);
}

/** 낱말마다 묶은 글자의 차례(index). 낱말 뒤의 빈칸은 그 낱말에 둔다 */
export function wordsOf(letters: readonly string[]): number[][] {
	const words: number[][] = [];
	for (const [i, letter] of letters.entries()) {
		const starts = i === 0 || (letter.trim() !== '' && letters[i - 1]?.trim() === '');
		if (starts) words.push([i]);
		else words.at(-1)?.push(i);
	}
	return words;
}

/** 함께 선명해지는 글자의 수. 물결이 이만큼의 폭으로 지나간다 */
const WAVE = 6;

/** 글자 index 의 선명함(0~1). 진행도 0에서 모두 0이고 1에서 모두 1이다. 앞 글자부터 차례로 오른다 */
export function litAt(progress: number, index: number, count: number): number {
	const front = progress * (count - 1 + WAVE);
	return ease('ease-out', (front - index) / WAVE);
}

/** 문장의 길이. 한글과 한자 한 글자를 1, 라틴 글자와 숫자와 빈칸을 그 절반으로 센다 */
function lengthOf(letters: readonly string[]): number {
	return letters.reduce((sum, letter) => sum + (/^[ᄀ-ᇿ⺀-鿿ꥠ-꥿가-힣豈-﫿＀-｠]/.test(letter) ? 1 : 0.5), 0);
}

/** 길이에 맞춘 글자 크기의 단계. 두 줄 안팎이 되게 짧은 문장은 크게, 긴 문장은 작게 놓는다 */
export function sizeOf(letters: readonly string[]): 'short' | 'medium' | 'long' {
	const length = lengthOf(letters);
	if (length <= 28) return 'short';
	return length <= 42 ? 'medium' : 'long';
}
