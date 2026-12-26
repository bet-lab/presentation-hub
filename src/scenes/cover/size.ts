// 표지 제목의 글자 크기. 제목의 어림 길이에서 테마의 글자 두 단계 가운데 하나를 고른다.

const WIDE = /[ᄀ-ᇿ⺀-鿿ꥠ-꥿가-힣豈-﫿＀-｠]/;
/** 글의 어림 너비. 글자 크기를 1 로 보고 한글과 한자는 0.9, 빈칸은 0.3, 나머지는 0.55 로 센다 */
const widthOf = (text: string): number =>
	Array.from(text).reduce((sum, letter) => sum + (WIDE.test(letter) ? 0.9 : letter === ' ' ? 0.3 : 0.55), 0);

/** 큰 단계의 글자로 한 줄에 드는 길이와, 네 줄에 드는 길이 */
const LINE = 16;
const FOUR_LINES = 50;

/** 제목의 단계. 네 줄에 들지 않는 제목과, 직접 나눈 줄이 한 줄에 들지 않는 제목만 작게 놓는다 */
export function sizeOf(title: string): 'short' | 'long' {
	const lines = title.split('\n').map((line) => widthOf(line.trim()));
	const broken = lines.length > 1 && Math.max(...lines) > LINE;
	return broken || lines.reduce((sum, line) => sum + line, 0) > FOUR_LINES ? 'long' : 'short';
}
