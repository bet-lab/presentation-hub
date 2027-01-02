import * as v from 'valibot';

/** 창에서 확인한 순서와 판. 빈 run은 전체 슬라이드다. */
export const exportSelection = v.strictObject({
	run: v.string(), tag: v.pipe(v.string(), v.regex(/^"[a-f0-9]{64}"$/)),
	generation: v.pipe(v.string(), v.regex(/^[a-f0-9]{16}$/))
});
export type ExportSelectionJson = v.InferOutput<typeof exportSelection>;

export const handout = v.strictObject({
	paper: v.picklist(['A4', 'Letter']), perPage: v.picklist([2, 3, 4, 6]), ruled: v.boolean()
});
export type HandoutJson = v.InferOutput<typeof handout>;

export const script = v.strictObject({
	mode: v.literal('script'), paper: handout.entries.paper, notes: v.picklist(['all', 'noted'])
});
export type ScriptJson = v.InferOutput<typeof script>;
