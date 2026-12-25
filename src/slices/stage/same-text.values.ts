// 적어 둔 글과 내용의 글, 화면의 글이 같은 글인지 견준다. 편집기(deck-editing)와 무대(stage)의 답이 다르면 값이 다른 글로 옮겨 가는데 두
// 조각은 서로 부를 수 없어, 같은 파일을 저마다 둔다. 두 답이 같은지는 tests/contract/adjust-follow.test.ts 가 본다.

export const WRITTEN_LENGTH = 80;

/** 화면에 보이지 않는 글자를 뺀 글. 장면이 줄바꿈을 막거나 허락하려고 그릴 때 끼우는 것이라 내용의 글에는 없다 */
const withoutUnseen = (text: string): string => text.replace(/[\u00AD\u200B-\u200D\u2060]+/g, '');
/** 자리에 적는 꼴. 보이지 않는 글자를 빼고, 빈칸은 하나로 줄이고, 앞 80자만 적는다 */
export const writtenAs = (text: string): string => {
	const plain = withoutUnseen(text).replace(/\s+/g, ' ').trim();
	// 80자가 못 되면 나누지 않는다. 진행도마다 화면의 글을 모두 읽는다
	return plain.length <= WRITTEN_LENGTH ? plain : [...plain].slice(0, WRITTEN_LENGTH).join('').trimEnd();
};
/** 적어 둔 글이 잘렸을 수 있는지. 자른 끝의 빈칸은 떼고 적는다 */
export const mayBeCut = (written: string): boolean => written.length >= WRITTEN_LENGTH - 1 && [...written].length >= WRITTEN_LENGTH - 1;

/** 견주는 꼴. 장면은 글을 낱말이나 글자로 쪼개 그리고 보이지 않는 글자를 끼우므로, 빈칸과 함께 보지 않는다 */
export const keyOf = (text: string): string => withoutUnseen(text).replace(/\s+/g, '');
/** 장면이 그리지 않고 걷어 내는 표시를 뺀 글: **강조**, [강조], {강조}, $수식$. $5 나 ~5% 처럼 짝이 없는 기호는 글이다 */
export const bareOf = (text: string): string =>
	text.replace(/\$([^$]+)\$/g, (_, formula: string) => formula.replace(/[_^{}~]/g, ''))
		.replace(/\*\*(.+?)\*\*/gs, '$1').replace(/\[([^\]]+)\]|\{([^}]+)\}/g, '$1$2');

/** 글 하나를 견주는 꼴. 적은 그대로가 먼저이고, 장면이 걷어 낼 표시가 있으면 그것을 뺀 꼴이 뒤에 온다 */
export type Forms = readonly string[];
const formsOf = (text: string, bare: string): Forms => [...new Set([keyOf(text), keyOf(bare)])].filter((key) => key !== '');
export const writtenForms = (written: string): Forms => formsOf(written, bareOf(written));

/** 내용의 글 하나의 꼴. whole 은 온 글, lines 는 여러 줄인 글의 줄마다다 */
export type Shapes = { readonly whole: Forms; readonly lines: readonly Forms[] };
export const shapesOf = (text: string): Shapes => {
	const bare = bareOf(text);
	const lines = bare.split('\n');
	return { whole: formsOf(text, bare), lines: lines.length === 1 ? [] : text.split('\n').map((line, index) => formsOf(line, lines[index] ?? '')) };
};

/** 쪼개 그린 글을 알아보는 꼴. 장면은 강조 표시와 괄호를 걷어 내고 그리고 목록의 글 앞에 번호를 붙이므로, 기호와 앞 번호를 뺀다 */
export const plainOf = (key: string): string => key.replace(/[^\p{L}\p{N}]+/gu, '').replace(/^\p{N}+(?=\p{L})/u, '') || key;

/**
 * 장면이 앞에 붙인 번호와 기호, 뒤에 붙인 기호를 떼어 본 꼴들. 번호가 글과 붙어 있거나(「3분기」), 떼고 남은 글이 수의 한 토막이면
 * (「3,200억」, 「-5%」) 붙인 것이 아니다
 */
export const undressedOf = (text: string): Forms => {
	const whole = withoutUnseen(text).trim();
	const front = /^[^\p{L}]{0,12}/u.exec(whole)?.[0].length ?? 0;
	const back = /[^\p{L}\p{N}]{0,6}$/u.exec(whole)?.[0].length ?? 0;
	const isStart = (at: number): boolean =>
		at === 0 || (/^\p{N}/u.test(whole.slice(at)) ? /[\s\p{Ps}\p{Pi}"']$/u : /\P{N}$/u).test(whole.slice(0, at));
	const keys = new Set<string>();
	for (let start = 0; start <= front; start++) {
		for (let end = 0; isStart(start) && end <= back; end++) keys.add(keyOf(whole.slice(start, whole.length - end)));
	}
	keys.delete('');
	keys.delete(keyOf(whole));
	return [...keys];
};

/** 꼴 하나가 적어 둔 글의 꼴 가운데 하나인지. 잘렸을 수 있는 글은 앞부분이 같으면 같은 글이다 */
export const matching = (forms: Forms, written: string): ((key: string) => boolean) => {
	const wanted = new Set(forms);
	const cut = mayBeCut(written) ? [...wanted] : [];
	return (key) => wanted.has(key) || cut.some((form) => key.startsWith(form));
};

/** 글이 든 칸, 또는 여러 줄인 글의 한 줄 */
export type Holder<Cell> = { readonly cell: Cell; readonly line: number | null };
/** 적어 둔 글이 든 칸. 앞의 목록이 비었을 때만 뒤의 것을 찾는다 */
export type Holders<Cell> = {
	/** 똑같은 글이 든 칸 */
	readonly exact: readonly Holder<Cell>[];
	/** 장면이 번호나 따옴표를 붙여 그린 글이 든 칸 */
	readonly dressed: readonly Holder<Cell>[];
	/** 기호와 앞 번호를 빼면 같은 글이 든 칸. 숫자만 다른 글일 수 있다 */
	readonly alike: readonly Holder<Cell>[];
};
export function holdersOf<Cell extends Shapes>(cells: readonly Cell[], written: string): Holders<Cell> {
	// 온 글이 같으면 그 줄은 세지 않는다
	const holding = (matches: (key: string) => boolean): Holder<Cell>[] => cells.flatMap((cell): Holder<Cell>[] =>
		cell.whole.some(matches) ? [{ cell, line: null }] : cell.lines.flatMap((forms, line) => (forms.some(matches) ? [{ cell, line }] : [])));
	const exact = holding(matching(writtenForms(written), written));
	const dressed = exact.length > 0 ? [] : holding(matching(undressedOf(written), written));
	if (exact.length > 0 || dressed.length > 0) return { exact, dressed, alike: [] };
	const isAlike = matching([plainOf(keyOf(written))], written);
	return { exact, dressed, alike: holding((key) => isAlike(plainOf(key))) };
}
