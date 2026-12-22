/** 팔레트는 제목과 태그로 찾고, 검증한 항목 이름 하나만 주소에 싣는다. */
import * as v from 'valibot';

const entry = v.object({
	id: v.pipe(v.string(), v.regex(/^(site|deck|effect|asset|taste)(-[a-z0-9]+)+$/)),
	title: v.string(),
	tags: v.array(v.string())
});

/** 목록의 나머지 값은 팝업이 보관하지 않는다. */
export type PaletteItem = v.InferOutput<typeof entry>;

/** 잘못된 응답은 빈 라이브러리와 구별한다. */
export function readPaletteCatalog(raw: unknown) {
	const parsed = v.safeParse(v.object({ items: v.array(entry), writable: v.optional(v.boolean(), false) }), raw);
	return parsed.success ? parsed.output : null;
}

/** 참고만 쓰는 호출은 권한이 빠진 이전 목록도 읽을 수 있다. */
export function readPaletteItems(raw: unknown): PaletteItem[] | null {
	return readPaletteCatalog(raw)?.items ?? null;
}
