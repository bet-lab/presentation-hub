// 숫자를 누르고 Enter 를 누르면 그 번호의 슬라이드로 간다. 번호는 정지 자리가 아니라 청중 화면에 찍히는 쪽 번호다.
// 청중 화면에는 누른 숫자를 보이지 않는다. 그래서 잠깐 쉬면 지워, 앞에 잘못 누른 숫자가 다음 번호에 붙지 않게 한다.

/** 이만큼 쉬면 누른 숫자를 지운다(ms) */
export const TYPING_MS = 3000;
const DIGIT = /^(?:Digit|Numpad)(\d)$/;
const ENTER = new Set(['Enter', 'NumpadEnter']);
const LONGEST = 4;

export type SlideNumber = {
	/** 이 키가 번호의 것인지. Enter 는 숫자를 누른 뒤에만 그렇다 */
	handles(code: string): boolean;
	/** 키를 넣는다. Enter 로 번호가 정해지면 그 수를 돌려준다. 다른 키가 오면 누른 숫자를 지운다 */
	press(code: string): number | null;
};

export function createSlideNumber(now: () => number, extended = false): SlideNumber {
	const limit = extended ? String(Number.MAX_SAFE_INTEGER).length : LONGEST;
	let digits = '';
	let typedAt = 0;
	const typing = (): boolean => digits !== '' && now() - typedAt < TYPING_MS;
	return {
		handles: (code) => DIGIT.test(code) || (ENTER.has(code) && typing()),
		press: (code) => {
			const before = typing() ? digits : '';
			const digit = DIGIT.exec(code)?.[1];
			digits = digit === undefined ? '' : (before + digit).slice(-limit);
			typedAt = now();
			return ENTER.has(code) && before !== '' ? Number(before) : null;
		}
	};
}
