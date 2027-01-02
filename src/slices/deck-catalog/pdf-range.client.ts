import * as v from 'valibot';
import { missingSlide } from './list.wire.ts';

const positive = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const runs = v.array(v.object({ id: v.string(), name: v.string() }));
export const readOutlineProblem = (raw: unknown) => v.parse(v.object({ message: v.string(), runs }), raw);
const outline = v.object({
	tag: v.pipe(v.string(), v.regex(/^"[a-f0-9]{64}"$/)), generation: v.pipe(v.string(), v.regex(/^[a-f0-9]{16}$/)),
	runs, excluded: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
	slides: v.array(v.object({ id: v.string(), number: positive, title: v.string(), stops: positive, lines: v.exactOptional(positive) })),
	missing: v.array(missingSlide)
});
export type PdfOutline = v.InferOutput<typeof outline>;
export const readOutline = (raw: unknown) => v.parse(outline, raw);

/** 짧은 구성에서도 실제로 입력할 수 있는 번호를 예로 든다. */
export function pageExample(slides: PdfOutline['slides']) {
	const [first, second, third, fourth] = slides;
	if (fourth) return `${first.number},${third.number}-${fourth.number}`;
	return second ? `${first.number}-${second.number}` : String(first.number);
}

/** 긴 범위를 먼저 펼치지 않는다. 제외해서 비는 번호도 건너뛰지 않고 잘못 쓴 항목을 알려 준다. */
export function parsePages(text: string, slides: PdfOutline['slides']) {
	if (!slides.length) return { error: '출력할 수 있는 슬라이드가 없습니다.' };
	if (!text.trim()) return { error: '출력할 쪽 번호를 입력해 주세요.' };
	const available = new Set(slides.map(row => row.number));
	const numbers = new Set<number>();
	for (const [at, part] of text.split(',').entries()) {
		const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part.trim());
		const start = Number(match?.[1]);
		const end = Number(match?.[2] ?? start);
		if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) {
			return { error: `${at + 1}번째 항목을 확인하세요. ${pageExample(slides)}처럼 적어 주세요.` };
		}
		for (let number = start; number <= end; number++) {
			if (!available.has(number)) {
				const first = slides[0]?.number;
				const last = slides.at(-1)?.number;
				const guide = first === last ? `${first}번만 선택할 수 있습니다.` : `${first}번부터 ${last}번까지 입력하세요.`;
				return { error: `${at + 1}번째 항목의 ${number}번은 발표 범위 밖입니다. ${guide}` };
			}
			numbers.add(number);
		}
	}
	return { rows: slides.filter(row => numbers.has(row.number)) };
}
