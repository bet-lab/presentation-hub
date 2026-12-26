/** 읽은 JSON 값이 같은지 본다. */

/** 열쇠를 적은 차례만 다른 값은 같은 글이 된다. 없는 값은 빈 글이다. */
export const canonical = (value: unknown): string => JSON.stringify(value, (_, entry: unknown) =>
	entry && typeof entry === 'object' && !Array.isArray(entry)
		? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1))) : entry) ?? '';

export const same = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);
