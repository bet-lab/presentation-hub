import type { LookJson } from './format.wire.ts';
import { formatsOf, movedMarks, toggled, type TextMark, type Emphasis, type TextStep } from './emphasis.values.ts';
export { pressed, type Emphasis, type TextStep } from './emphasis.values.ts';

type Mark = NonNullable<LookJson['marks']>[number];
const read = (marks: readonly Mark[]) => marks.map(({ bold, accent, ...place }) =>
	({ ...place, style: (bold ? 1 : 0) | (accent ? 2 : 0) }));
const write = (marks: TextMark[]): Mark[] => marks.map(({ style, ...place }) =>
	({ ...place, ...(style & 1 && { bold: true }), ...(style & 2 && { accent: true }) }));

export const formats = (marks: readonly Mark[], at: string, text: string) => formatsOf(read(marks), at, text);
export const moveMarks = (marks: readonly Mark[], at: string, before: string, after: string, steps?: readonly TextStep[]) =>
	write(movedMarks(read(marks), at, before, after, steps));
export const toggleMark = (marks: readonly Mark[], at: string, text: string, start: number, end: number, style: Emphasis) =>
	write(toggled(read(marks), at, text, start, end, style));
