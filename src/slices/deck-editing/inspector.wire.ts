import * as v from 'valibot';

// 같은 공간의 library 응답에서 실제로 칸에 넣을 수 있는 항목만 꺼낸다.
const text = v.pipe(v.string(), v.nonEmpty());
const item = v.object({ id: text, title: text });
const asset = v.object({
	id: v.pipe(text, v.regex(/^asset-[a-z0-9]+(?:-[a-z0-9]+)*$/)),
	kind: v.literal('asset'), title: text, from: text,
	rights: v.object({ note: v.string(), license: v.optional(v.string()) }),
	detail: v.object({
		kind: v.picklist(['image', 'svg', 'video']),
		value: v.pipe(v.string(), v.regex(/^media:[0-9a-f]{64}$/))
	})
});
const themes = v.array(v.object({
	id: text, name: text, status: v.picklist(['adopted', 'candidate', 'retired']), languages: v.optional(v.array(v.picklist(['ko', 'en'])))
}));
const listing = v.object({ items: v.array(v.unknown()), themes });
const themeListing = v.object({ themes });

/** 테마 목록(/api/themes)에서 언어를 견줄 테마만 읽는다. 꼴이 틀리면 null이다 */
export function readInspectorThemes(data: unknown) {
	const read = v.safeParse(themeListing, data);
	return read.success ? read.output.themes : null;
}
export type InspectorTheme = v.InferOutput<typeof themes>[number];

export function readInspectorLibrary(data: unknown) {
	const { items, themes } = v.parse(listing, data);
	const names = new Map(items.filter((row) => v.is(item, row)).map((row) => [row.id, row.title]));
	const assets = items.flatMap((row) => {
		const parsed = v.safeParse(asset, row);
		if (!parsed.success) return [];
		const { id, title, from, rights, detail } = parsed.output;
		return [{ id, title, source: names.get(from) ?? from, rights, kind: detail.kind, ref: detail.value }];
	});
	return { assets, themes };
}
export type InspectorLibrary = ReturnType<typeof readInspectorLibrary>;
export type InspectorAsset = InspectorLibrary['assets'][number];
