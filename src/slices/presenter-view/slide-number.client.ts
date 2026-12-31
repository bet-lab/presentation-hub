// 숫자를 누르고 Enter 를 누르면 그 번호의 슬라이드로 간다. 발표 화면의 키(stage 의 slide-number.client.ts)와 같은 규칙이고, 여기서는
// 누르는 동안 어느 슬라이드로 가는지를 이음 상태의 자리에 적는다. 잠깐 쉬면 지운다.

/** 이만큼 쉬면 누른 숫자를 지운다(ms) */
export const TYPING_MS = 3000;
const DIGIT = /^(?:Digit|Numpad)(\d)$/;
const ENTER = new Set(['Enter', 'NumpadEnter']);

export type SlideNumber = {
	/** 이 키가 번호의 것인지. Enter 는 숫자를 누른 뒤에만 그렇다 */
	handles(code: string): boolean;
	press(code: string): void;
	/** 다른 키나 단추를 눌렀다. 누른 숫자를 지운다 */
	clear(): void;
	/** 누르는 중이면 알릴 글, 아니면 빈 글 */
	hint(): string;
};

/** total 은 슬라이드 수, go 는 그 번호의 슬라이드로 가는 일, changed 는 알릴 글이 바뀌었다는 알림이다 */
export function createSlideNumber(o: { first: number; total: number; now(): number; go(slide: number): void; changed(): void }): SlideNumber {
	let digits = '';
	let typedAt = 0;
	let attempted = false;
	const typing = (): boolean => digits !== '' && o.now() - typedAt < TYPING_MS;
	const last = o.first + (o.total - 1);
	const known = (slide: number): boolean => slide >= o.first && slide <= last;
	const longest = o.first === 1 ? 4 : String(Number.MAX_SAFE_INTEGER).length;
	const set = (next: string): void => {
		digits = next;
		attempted = false;
		typedAt = o.now();
		o.changed();
	};
	return {
		handles: (code) => DIGIT.test(code) || (ENTER.has(code) && typing()),
		press: (code) => {
			// 시작 번호보다 작은 수는 아직 입력 중일 수 있다.
			const before = typing() && !attempted && Number(digits) > 0 && Number(digits) <= last ? digits : '';
			const digit = DIGIT.exec(code)?.[1];
			if (digit !== undefined) {
				set((before + digit).slice(-longest));
				return;
			}
			const slide = Number(before);
			// 없는 번호면 그 글을 남겨 둔다. 쉬면 지워진다
			if (!known(slide)) {
				attempted = true;
				return;
			}
			set('');
			o.go(slide);
		},
		clear: () => {
			if (digits !== '') set('');
		},
		hint: () => {
			if (!typing()) return '';
			const slide = Number(digits);
			if (known(slide)) return `${slide}번 슬라이드로 가려면 Enter를 누르세요`;
			if (o.first !== 1) return `입력한 번호 ${slide} · ${o.first}번부터 ${last}번까지 갈 수 있습니다`;
			return `${slide}번 슬라이드는 없습니다. 모두 ${o.total}장입니다`;
		}
	};
}
