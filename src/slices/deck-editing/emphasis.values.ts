// 선택 범위와 문자열의 자리 모두 입력 칸과 같은 UTF-16 단위다. 파일에는 글과 차례만 남긴다.
export type TextMark = { at: string; text: string; nth?: number; style: number };
export type TextStep = { start: number; end: number; insert: string };
export type TextSteps = { at: string; steps: TextStep[]; tail?: string };
export class TextEdits {
	declare private readonly nominal: void;
	constructor(readonly at: string, readonly steps: TextStep[], readonly tail?: string) {}
}
const styles = { bold: 1, accent: 2 };
export type Emphasis = keyof typeof styles;

function offset(text: string, mark: TextMark) {
	let start = -1;
	for (let left = mark.nth ?? 1; left > 0; left--) {
		start = text.indexOf(mark.text, start + 1);
		if (start < 0) break;
	}
	return start;
}

/** 겹치는 부분은 두 서식을 합친다. 밖에서 사라진 글은 다른 자리에 붙이지 않는다. */
export function formatsOf(marks: readonly TextMark[], at: string, text: string) {
	const values = new Uint8Array(text.length);
	for (const mark of marks) {
		if (mark.at !== at) continue;
		const start = offset(text, mark);
		if (start < 0) continue;
		const style = mark.style;
		for (let i = start; i < start + mark.text.length; i++) values[i] |= style;
	}
	return values;
}

/** 서식별로 이웃한 범위를 잇고, 두 서식의 자리가 같을 때만 한 항목으로 쓴다. */
function encoded(at: string, text: string, values: Uint8Array) {
	const items = new Map<string, TextMark>();
	for (const style of ['bold', 'accent'] as const) {
		for (let i = 0; i < text.length;) {
			if (!(values[i] & styles[style])) { i++; continue; }
			const start = i;
			while (i < text.length && values[i] & styles[style]) i++;
			const word = text.slice(start, i);
			if (!word.trim()) continue;
			let nth = 1;
			for (let pos = text.indexOf(word); pos < start; pos = text.indexOf(word, pos + 1)) nth++;
			const key = start + ':' + i;
			items.set(key, { at, text: word, ...(nth > 1 && { nth }), style: (items.get(key)?.style ?? 0) | styles[style] });
		}
	}
	return [...items.values()];
}

/** 고친 칸의 첫 자리에 다시 적는다. 다른 칸과 원래부터 찾지 못한 강조의 순서는 그대로 둔다. */
function updated(marks: readonly TextMark[], at: string, before: string, after: string, values: Uint8Array) {
	const next = encoded(at, after, values);
	const kept = [];
	let placed = false;
	for (const mark of marks) {
		if (mark.at !== at || (offset(before, mark) < 0 && offset(after, mark) < 0)) kept.push(mark);
		else if (!placed) {
			kept.push(...next);
			placed = true;
		}
	}
	return placed ? kept : [...kept, ...next];
}

export function hasBold(values: Uint8Array, start: number, end: number) {
	return values.subarray(start, end).some(value => value & styles.bold);
}

export function pressed(values: Uint8Array, start: number, end: number, style: Emphasis) {
	return start < end && values.subarray(start, end).every((value) => value & styles[style]);
}

export function toggled(marks: readonly TextMark[], at: string, text: string, start: number, end: number, style: Emphasis, mode: 'toggle' | 'clear' = 'toggle') {
	const values = formatsOf(marks, at, text);
	const clear = mode === 'clear' || pressed(values, start, end, style);
	for (let i = start; i < end; i++) values[i] = clear ? values[i] & ~styles[style] : values[i] | styles[style];
	return updated(marks, at, text, text, values);
}

/** 커서 앞뒤로 같은 글이 이어질 때는 실제 선택한 위치를 먼저 쓴다. */
export function textStep(before: string, after: string, selection?: { start: number; end: number }): TextStep {
	let start = 0, end = before.length, to = after.length;
	while (start < Math.min(selection?.start ?? before.length, before.length, after.length) && before[start] === after[start]) start++;
	while (end > Math.max(selection?.end ?? start, start) && to > start && before[end - 1] === after[to - 1]) { end--; to--; }
	return { start, end, insert: after.slice(start, to) };
}

/** 바꾼 범위 전체에 공통인 서식만 잇는다. 삽입은 양옆에 같은 서식이 있을 때만 안쪽이다. */
function shift(values: Uint8Array, { start, end, insert }: TextStep) {
	const common = start === end ? values[start - 1] & values[end] :
		values.subarray(start, end).reduce((a, b) => a & b);
	const next = new Uint8Array(values.length + insert.length - (end - start));
	next.set(values.subarray(0, start));
	next.fill(common, start, start + insert.length);
	next.set(values.subarray(end), start + insert.length);
	return next;
}

/** 다른 창에서 바꾼 서식을 추측으로 덮거나, 실제 입력을 따라가도 잃는 경우는 사람이 고른다. */
export function carriesChanges(before: string, after: string, changes: Uint8Array, steps?: readonly TextStep[]) {
	let current = before;
	for (const step of steps ?? [textStep(before, after)]) {
		const { start, end, insert } = step;
		if (start < 0 || start > end || end > current.length) return false;
		const replaced = changes.subarray(start, end);
		if (replaced.some(Boolean) && (!steps || !insert.trim() || !replaced.every(value => value === replaced[0]))) return false;
		changes = shift(changes, step);
		current = current.slice(0, start) + insert + current.slice(end);
	}
	return current === after;
}

export function movedMarks(marks: readonly TextMark[], at: string, before: string, after: string, steps?: readonly TextStep[]): TextMark[] {
	if ((before === after && !steps) || !marks.some((mark) => mark.at === at)) return [...marks];
	let values = formatsOf(marks, at, before);
	let current = before;
	for (const step of steps ?? [textStep(before, after)]) {
		const { start, end, insert } = step;
		if (start < 0 || start > end || end > current.length) return movedMarks(marks, at, before, after);
		values = shift(values, step);
		current = current.slice(0, start) + insert + current.slice(end);
	}
	if (current !== after) return movedMarks(marks, at, before, after);
	return updated(marks, at, before, after, values);
}

/** 여러 줄 붙여넣기. 고른 범위는 지우고 원래 글의 양쪽을 각각 첫 줄과 마지막 줄에 남긴다. */
export function splitMarks(marks: readonly TextMark[], at: string, tail: string, before: string, first: string, last: string, step: TextStep) {
	const { start, end } = step;
	const cut = last.length - (before.length - end);
	const left = movedMarks(marks, at, before, first, [
		{ start, end: before.length, insert: '' }, { start, end: start, insert: first.slice(start) }
	]);
	const right = movedMarks(marks.filter(mark => offset(before, mark) >= 0), at, before, last, [
		{ start: 0, end, insert: '' }, { start: 0, end: 0, insert: last.slice(0, cut) }
	]);
	return [...left, ...right.map(mark => ({ ...mark, at: tail }))];
}
