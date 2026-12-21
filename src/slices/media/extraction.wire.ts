/** 참고 덱 추출 파일 v1만 문서로 받는다. 항목·판정 등 다른 JSON 파일은 매체가 아니다. */
import * as v from 'valibot';

/** 추출기와 같은 크기 범위다. 이보다 큰 원본은 다시 잴 수 없다. */
export const MAX_PDF_PAGES = 256;
export const MAX_PAGE_HEIGHT = 4096;

const finite = v.pipe(v.number(), v.finite());
const extent = v.pipe(finite, v.minValue(0));
const positive = v.pipe(finite, v.gtValue(0));
const color = v.pipe(v.string(), v.regex(/^#[a-f0-9]{6}$/));
const point = { x: finite, y: finite };
const box = v.strictObject({ ...point, width: extent, height: extent });
const shape = { box, area: extent };
const text = v.strictObject({
	text: v.string(), font: v.string(), weight: positive, italic: v.boolean(), size: positive,
	color, box, baseline: v.strictObject(point), angle: finite
});
const line = v.strictObject({
	...shape, color, thickness: extent, direction: v.picklist(['horizontal', 'vertical', 'diagonal']),
	x1: finite, y1: finite, x2: finite, y2: finite
});
const page = v.strictObject({
	page: v.number(), width: v.literal(1280), height: v.pipe(positive, v.safeInteger(), v.maxValue(MAX_PAGE_HEIGHT)), aspectRatio: positive,
	background: v.nullable(color), texts: v.array(text), fills: v.array(v.strictObject({ ...shape, color })),
	lines: v.array(line), images: v.array(v.strictObject(shape))
});
const extraction = v.strictObject({
	v: v.literal(1),
	pages: v.pipe(v.array(page), v.nonEmpty(), v.maxLength(MAX_PDF_PAGES), v.check((pages) => pages.every((p, i) => p.page === i + 1)))
});

/** 문자열 안의 기호는 건너뛴다. 판 1의 가장 깊은 상자는 글 묶음 안의 좌표다. */
function fieldsBeforeParsing(raw: string): number {
	let count = 0;
	let depth = 0;
	let quoted = false;
	for (let i = 0; i < raw.length; i++) {
		const c = raw[i];
		if (quoted && c === '\\') i++;
		else if (c === '"') quoted = !quoted;
		else if (!quoted) {
			if (c === ':') count++;
			if (c === '[' || c === '{') depth++;
			if (c === ']' || c === '}') depth--;
			if (depth > 6) return -1;
		}
	}
	return count;
}

/** UTF-8과 구조를 전부 확인하고, JSON.parse가 하나로 합쳐 버린 중복 필드도 거절한다. */
export function isExtraction(bytes: Uint8Array): boolean {
	try {
		const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
		const expected = fieldsBeforeParsing(raw);
		if (expected <= 0) return false;
		let count = 0;
		const parsed: unknown = JSON.parse(raw, (_key, value: unknown) => {
			if (value && typeof value === 'object' && !Array.isArray(value)) count += Object.keys(value).length;
			return value;
		});
		return count === expected && v.is(extraction, parsed);
	} catch {
		return false;
	}
}
