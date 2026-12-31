import * as v from 'valibot';
import { missingSlide } from './list.wire.ts';

const positive = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const outline = v.object({
	tag: v.pipe(v.string(), v.regex(/^"[a-f0-9]{64}"$/)), generation: v.pipe(v.string(), v.regex(/^[a-f0-9]{16}$/)),
	runs: v.array(v.object({ id: v.string(), name: v.string() })),
	slides: v.array(v.object({ id: v.string(), number: positive, title: v.string(), stops: positive })),
	missing: v.array(missingSlide)
});
export type PdfOutline = v.InferOutput<typeof outline>;
export const readOutline = (raw: unknown) => v.parse(outline, raw);

/** 긴 범위를 먼저 펼치지 않는다. 제외해서 비는 번호도 건너뛰지 않고 잘못 쓴 항목을 알려 준다. */
export function parsePages(text: string, slides: PdfOutline['slides']) {
	if (!text.trim()) return { error: '출력할 쪽 번호를 입력해 주세요.' };
	const available = new Set(slides.map(row => row.number));
	const numbers = new Set<number>();
	for (const [at, part] of text.split(',').entries()) {
		const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part.trim());
		const start = Number(match?.[1]);
		const end = Number(match?.[2] ?? start);
		if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) {
			return { error: `${at + 1}번째 항목을 1 또는 3-4처럼 적어 주세요.` };
		}
		for (let number = start; number <= end; number++) {
			if (!available.has(number)) return { error: `${at + 1}번째 항목의 ${number}번은 제외되었거나 발표 범위에 없습니다. 쪽 번호를 고쳐 주세요.` };
			numbers.add(number);
		}
	}
	return { rows: slides.filter(row => numbers.has(row.number)) };
}
