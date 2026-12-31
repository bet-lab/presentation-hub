// stage/message.wire.ts의 편집기 계약. 두 슬라이스의 꼴은 tests/contract/player-messages.test.ts에서 대조한다.
import * as v from 'valibot';

export type PreviewTargetJson = { segment: string } & ({ beat: number } | { progress: number } | { t: number });
/** 그 슬라이드를 이어서 보인다. from이 null이면 앞 슬라이드에서 넘어오는 것부터고, arrival은 들어오는 전환까지만 본다 */
export type PlayRequestJson = { segment: string; from: number | null; until: 'arrival' | 'end' };
type Address = { generation: string; seq: number };
export type PreviewMessageJson =
	| (Address & { type: 'preview-connect' })
	| (Address & { type: 'preview-close'; document: string })
	| (Address & {
			type: 'preview'; document: string; load: number; target: PreviewTargetJson;
			input?: {
				deck: unknown; sceneMetas: unknown;
				scenes: Record<string, { js: string; css: string[] }>;
				themes: Record<string, { css: string; fonts: string[] }>;
				files?: Record<string, Blob>;
			};
		})
	| (Address & { type: 'preview-play'; document: string; load: number } & PlayRequestJson);

const text = v.pipe(v.string(), v.nonEmpty());
const counter = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const number = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const finite = v.pipe(v.number(), v.finite());
const positive = v.pipe(v.number(), v.finite(), v.gtValue(0));
const address = {
	generation: v.pipe(v.string(), v.regex(/^[a-f0-9]{16}$/)),
	document: v.pipe(v.string(), v.regex(/^[a-f0-9]{32}$/)),
	seq: counter
};
const stamp = { ...address, load: counter };
const share = v.pipe(v.number(), v.minValue(0), v.maxValue(1));
const place = v.union([
	v.strictObject({ segment: text, beat: number }), v.strictObject({ segment: text, progress: share }), v.strictObject({ segment: text, t: share })
]);
const layout = v.object({ batch: counter, s: positive, ox: finite, oy: finite, width: positive, height: positive, dpr: positive });
const transition = v.object({
	type: v.literal('transition'), seq: counter, move: counter, segment: text,
	requested: v.picklist(['morph', 'continue']), actual: v.picklist(['morph', 'continue', 'crossfade']),
	matched: v.array(text), excluded: v.array(v.object({ name: text, reason: text })), reason: v.nullable(text)
});
const shape = v.variant('type', [
	v.object({ type: v.literal('preview-ready'), ...address }),
	v.object({ type: v.literal('preview-failed'), ...stamp, message: text }),
	v.object({ type: v.literal('preview-layout'), ...stamp, layout }),
	v.object({ type: v.literal('preview-playing'), ...stamp, place }),
	v.object({ type: v.literal('preview-played'), ...stamp, place }),
	v.object({
		type: v.literal('values-missing'), ...stamp,
		missing: v.array(v.object({ link: v.optional(number), segment: v.nullable(number), item: v.nullable(number), font: v.nullable(text) }))
	}),
	v.object({
		type: v.literal('preview-drawn'), ...stamp, layout, segment: text,
		at: number, progress: share,
		time: v.pipe(v.number(), v.finite(), v.minValue(0)), transition: v.nullable(transition),
		warnings: v.array(v.object({ segment: text, message: text }))
	})
]);
export type PreviewReplyJson = v.InferOutput<typeof shape>;
export type PreviewLayoutJson = v.InferOutput<typeof layout>;
export type MissingValueJson = Extract<PreviewReplyJson, { type: 'values-missing' }>['missing'][number];
export type PreviewResultJson = Extract<PreviewReplyJson, { type: 'preview-drawn' }>;

/** 세대와 그림의 겉봉 외에 전환의 구간·순번과 실제 짝의 일관성도 확인한다. */
export function readPreviewReply(data: unknown): PreviewReplyJson | null {
	const parsed = v.safeParse(shape, data);
	if (!parsed.success) return null;
	const reply = parsed.output;
	if ('load' in reply && reply.load > reply.seq) return null;
	if (reply.type !== 'preview-drawn' || !reply.transition) return reply;
	const t = reply.transition;
	if (t.segment !== reply.segment || t.seq !== reply.seq || t.move < reply.load || t.move > reply.seq) return null;
	if (t.actual !== 'crossfade' && t.requested !== t.actual) return null;
	if ((t.actual === 'crossfade') !== (t.reason !== null) || (t.actual === 'morph') !== (t.matched.length > 0)) return null;
	if (t.requested === 'continue' && t.excluded.length) return null;
	const names = [...t.matched, ...t.excluded.map(({ name }) => name)];
	return new Set(names).size === names.length ? reply : null;
}
