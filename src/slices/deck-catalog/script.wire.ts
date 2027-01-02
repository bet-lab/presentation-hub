export type ScriptJson = { mode: 'script'; paper: 'A4' | 'Letter'; notes: 'all' | 'noted' };
export const defaultScript = (): ScriptJson => ({ mode: 'script', paper: 'A4', notes: 'all' });

/** 18pt 본문 기준으로 번호와 그림에 8줄, 장 사이에 한 줄을 둔다. 이어지는 쪽에는 그림이 없다. */
export function scriptSheets(rows: readonly { lines?: number }[], paper: ScriptJson['paper']) {
	const capacity = paper === 'A4' ? 42 : 39;
	let sheets = 0;
	let left = 0;
	for (const row of rows) {
		if (left < 9) {
			sheets++;
			left = capacity;
		} else left--;
		left -= Math.max(8, row.lines ?? 0);
		if (left < 0) {
			const more = Math.ceil(-left / capacity);
			sheets += more;
			left += more * capacity;
		}
	}
	return sheets;
}
