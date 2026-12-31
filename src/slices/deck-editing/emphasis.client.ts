import type { LookJson } from './format.wire.ts';
import { formatsOf, movedMarks, toggled, type TextMark, type Emphasis, type TextStep } from './emphasis.values.ts';
export { hasBold, pressed, type Emphasis, type TextStep } from './emphasis.values.ts';

type Mark = NonNullable<LookJson['marks']>[number];
const read = (marks: readonly Mark[]) => marks.map(({ bold, accent, ...place }) =>
	({ ...place, style: (bold ? 1 : 0) | (accent ? 2 : 0) }));
const write = (marks: TextMark[]): Mark[] => marks.map(({ style, ...place }) =>
	({ ...place, ...(style & 1 && { bold: true }), ...(style & 2 && { accent: true }) }));

export const formats = (marks: readonly Mark[], at: string, text: string) => formatsOf(read(marks), at, text);
export const moveMarks = (marks: readonly Mark[], at: string, before: string, after: string, steps?: readonly TextStep[]) =>
	write(movedMarks(read(marks), at, before, after, steps));
export const toggleMark = (marks: readonly Mark[], at: string, text: string, start: number, end: number, style: Emphasis, mode?: 'toggle' | 'clear') =>
	write(toggled(read(marks), at, text, start, end, style, mode));

/** 브라우저가 여러 입력을 한 번에 되돌리기도 한다. 같은 글은 진행 방향에서 먼저 만나는 판을 쓴다. */
export function draftHistory() {
	const states: { text: string; steps: TextStep[] }[] = [];
	let index = -1;
	return {
		add(before: string, text: string, steps: TextStep[]) {
			if (index < 0) states[++index] = { text: before, steps: [] };
			states.length = index + 1;
			states[++index] = { text, steps };
		},
		restore(type: string, text: string) {
			const direction = type === 'historyUndo' ? -1 : type === 'historyRedo' ? 1 : 0;
			if (!direction) return;
			for (let i = index + direction; states[i]; i += direction) {
				if (states[i].text !== text) continue;
				index = i;
				return states[i].steps;
			}
		}
	};
}
