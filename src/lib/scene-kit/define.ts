import * as v from 'valibot';
import type { Field } from './fields.ts';
import { SCENE_ID } from './types.ts';

export type SceneDef = {
	id: string;
	version: number;
	name: string;
	kind: 'continuous' | 'slide';
	props: Record<string, Field>;
	anchors?: string[];
	beats?: number[];
	beatDur?: number;
	continuable?: boolean;
	variantOf?: string;
	migrate?: (props: Record<string, unknown>, from: number) => Record<string, unknown>;
};

export class SceneDefError extends Error {}

const FieldSchema = v.variant('kind', [
	v.object({ kind: v.literal('text'), label: v.string(), multiline: v.optional(v.boolean()) }),
	v.object({ kind: v.literal('media'), label: v.string(), pixels: v.optional(v.boolean()) })
]);

// beats 는 0 초과 1 이하이며 늘어나기만 한다.
const BeatsSchema = v.pipe(
	v.array(v.pipe(v.number(), v.gtValue(0), v.maxValue(1))),
	v.check((a) => a.every((x, i) => i === 0 || x > a[i - 1]!), 'beats 는 늘어나야 한다')
);

const SceneDefSchema = v.object({
	id: v.pipe(v.string(), v.regex(SCENE_ID)),
	version: v.pipe(v.number(), v.integer(), v.minValue(1)),
	name: v.pipe(v.string(), v.minLength(1)),
	kind: v.picklist(['continuous', 'slide']),
	props: v.record(v.string(), FieldSchema),
	anchors: v.optional(v.array(v.string())),
	beats: v.optional(BeatsSchema),
	beatDur: v.optional(v.pipe(v.number(), v.gtValue(0))),
	continuable: v.optional(v.boolean()),
	variantOf: v.optional(v.string()),
	migrate: v.optional(v.function())
});

// 모양을 검사하고 그대로 돌려준다.
export function defineScene(def: SceneDef): SceneDef {
	const r = v.safeParse(SceneDefSchema, def);
	if (!r.success) {
		const msg = r.issues.map((i) => i.message).join('; ');
		throw new SceneDefError(`장면 정의가 올바르지 않다: ${msg}`);
	}
	// 변형 id(`기본--변형`)와 variantOf 는 함께 있어야 하고 앞부분이 같아야 한다.
	const sep = def.id.indexOf('--');
	if (sep === -1) {
		if (def.variantOf !== undefined) throw new SceneDefError('variantOf 는 변형 id(--)에만 쓴다');
	} else if (def.variantOf !== def.id.slice(0, sep)) {
		throw new SceneDefError('변형 id 의 앞부분과 variantOf 가 같아야 한다');
	}
	return def;
}
