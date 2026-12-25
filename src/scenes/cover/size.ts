// 표지 제목의 글자 크기. 제목의 어림 길이에서 테마의 큰 글자 세 단계 가운데 하나를 고른다.

const WIDE = /[ᄀ-ᇿ⺀-鿿ꥠ-꥿가-힣豈-﫿＀-｠]/;
/** 글의 어림 너비. 글자 크기를 1 로 보고 한글과 한자는 0.9, 빈칸은 0.3, 나머지는 0.55 로 센다 */
const widthOf = (text: string): number =>
	Array.from(text).reduce((sum, letter) => sum + (WIDE.test(letter) ? 0.9 : letter === ' ' ? 0.3 : 0.55), 0);

/**
 * 제목의 단계. 서너 줄 안에 들도록 짧으면 크게, 길면 작게 놓는다. 줄을 나눈 제목은 가장 긴 줄이 그 줄에 들어야 하므로 그 줄의 두 배를
 * 길이로 본다
 */
export function sizeOf(title: string): 'short' | 'medium' | 'long' {
	const lines = title.split('\n').map((line) => widthOf(line.trim()));
	const length = lines.length === 1 ? (lines[0] ?? 0) : Math.max(lines.reduce((sum, line) => sum + line, 0), 2 * Math.max(...lines));
	if (length <= 18) return 'short';
	return length <= 30 ? 'medium' : 'long';
}
