// 경계. 배선이 넘긴 장면 메타 목록(JSON)을 읽는다. 꼴의 정본은 scene-kit 의 meta.ts 이고,
// 이 슬라이스는 scene-kit 을 import할 수 없으므로 같은 꼴을 여기 다시 적는다. 펴기가 쓰는 것은 장면 id, beatDur, continuable, anchors 뿐이지만,
// 만든 쪽과 판이 어긋난 것을 알아차리도록 모든 열쇠를 엄격하게 본다. 계약 시험(tests/contract/scene-meta.test.ts)이
// 이 타입이 scene-kit 의 것과 같은지와, 빌더가 낸 목록을 이 parser 가 받는지 본다.
import * as v from 'valibot';
import { Continuable, NotContinuable, SceneMeta, SceneMetas } from './plan.model.ts';
import { InvalidValue, Millis } from './progress.values.ts';
import { AnchorName, SceneId } from './segment.values.ts';

/** 장면이 선언한 칸. 적지 않은 열쇠는 빠지지 않고 null·false 로 채워져 있다 */
export type FieldJson =
	| { kind: 'text'; label: string; description: string | null; emphasis?: true }
	| { kind: 'media'; label: string; description: string | null; pixels: boolean }
	| { kind: 'list'; description: string | null; item: FieldJson }
	| { kind: 'beat'; label: string; description: string | null }
	| { kind: 'variant'; label: string; description: string | null; tag: string; cases: Record<string, Record<string, FieldJson>> }
	| {
		kind: 'number'; label: string; description: string | null; unit: string | null;
		min: number | null; max: number | null; step: number | null;
	}
	| { kind: 'boolean'; label: string; description: string | null }
	| { kind: 'color'; label: string; description: string | null; options: string[] }
	| { kind: 'select'; label: string; description: string | null; options: string[] };

/** 장면 메타 하나. fields 의 열쇠 차례는 선언한 차례다 */
export type SceneMetaJson = {
	id: string;
	version: number;
	name: string;
	kind: 'continuous' | 'slide';
	fields: Record<string, FieldJson>;
	anchors: string[];
	beats: number[] | null;
	beatDur: number;
	continuable: boolean;
	variantOf: string | null;
};

/** 한 세대의 장면 메타 전부. id 순이다 */
export type SceneMetaListJson = { scenes: SceneMetaJson[] };

const NonEmpty = v.pipe(v.string(), v.minLength(1));
const Finite = v.pipe(v.number(), v.finite());

// 칸 이름을 열쇠로 둔 표. valibot 의 record 는 __proto__ 같은 열쇠를 버리므로 객체인지만 보고 항목은 하나씩 본다
const Table = v.custom<Record<string, unknown>>((input) => typeof input === 'object' && input !== null && !Array.isArray(input));

// 열쇠는 적힌 것만 받는다. 모르는 열쇠가 있으면 만든 쪽과 읽는 쪽의 판이 어긋난 것이다
// record 는 constructor·prototype 열쇠를 잃을 수 있다. 표의 제 열쇠를 그대로 읽고 안쪽 선언도 엄격하게 본다.
const Cases = v.custom<Record<string, Record<string, FieldJson>>>((raw) =>
	v.is(Table, raw) && Object.keys(raw).length > 0 &&
	Object.entries(raw).every(([key, fields]) =>
		key !== '' && key !== '__proto__' && v.is(Table, fields) &&
		Object.entries(fields).every(([name, field]) => name !== '__proto__' && v.is(FieldShape, field))
	)
);

// 적지 않은 설명과 단위는 null 이다
const Words = v.nullable(NonEmpty);

const FieldShape: v.GenericSchema<unknown> = v.variant('kind', [
	v.strictObject({ kind: v.literal('text'), label: NonEmpty, description: Words, emphasis: v.exactOptional(v.literal(true)) }),
	v.strictObject({ kind: v.literal('media'), label: NonEmpty, description: Words, pixels: v.boolean() }),
	v.strictObject({ kind: v.literal('list'), description: Words, item: v.lazy(() => FieldShape) }),
	v.strictObject({ kind: v.literal('beat'), label: NonEmpty, description: Words }),
	v.strictObject({ kind: v.literal('boolean'), label: NonEmpty, description: Words }),
	v.pipe(
		v.strictObject({ kind: v.literal('variant'), label: NonEmpty, description: Words, tag: NonEmpty, cases: Cases }),
		v.check(({ tag, cases }) => tag !== '__proto__' && Object.values(cases).every((fields) => !Object.hasOwn(fields, tag)))
	),
	v.pipe(v.strictObject({
		kind: v.literal('number'),
		label: NonEmpty,
		description: Words,
		unit: Words,
		min: v.nullable(Finite),
		max: v.nullable(Finite),
		step: v.nullable(v.pipe(Finite, v.gtValue(0)))
	}), v.check(({ min, max }) => min === null || max === null || min <= max)),
	v.strictObject({
		kind: v.picklist(['color', 'select']), label: NonEmpty, description: Words,
		options: v.pipe(v.array(NonEmpty), v.minLength(1), v.check((items) => new Set(items).size === items.length))
	})
]);

const SceneMetaShape = v.strictObject({
	id: v.string(),
	version: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
	name: NonEmpty,
	kind: v.picklist(['continuous', 'slide']),
	fields: Table,
	anchors: v.array(NonEmpty),
	beats: v.nullable(v.array(Finite)),
	beatDur: v.pipe(Finite, v.gtValue(0), v.maxValue(Number.MAX_SAFE_INTEGER)),
	continuable: v.boolean(),
	variantOf: v.nullable(NonEmpty)
});

const ListShape = v.strictObject({ scenes: v.array(SceneMetaShape) });

const bad = (what: string): Error => new Error(`장면 메타 목록의 꼴이 맞지 않는다: ${what}`);

const must = <T>(value: T | InvalidValue, what: string): T => {
	if (value instanceof InvalidValue) throw bad(what);
	return value;
};

/**
 * 장면 메타 목록을 읽는다. 목록은 빌더가 이미 엄격하게 검사한 것을 배선이 넘기므로, 꼴이 맞지 않으면
 * 덱이 아니라 배선이나 판의 결함이다. 그래서 거절 값이 아니라 던진다.
 */
export function readSceneMetas(data: unknown): SceneMetas {
	const list = v.safeParse(ListShape, data);
	if (!list.success) throw bad(list.issues.map((i) => v.getDotPath(i) ?? '(목록)').join(', '));
	const scenes = list.output.scenes.map((raw) => {
		for (const [name, field] of Object.entries(raw.fields)) {
			if (!v.safeParse(FieldShape, field).success) throw bad(`장면 ${raw.id} 의 칸 ${JSON.stringify(name)}`);
		}
		if (new Set(raw.anchors).size !== raw.anchors.length) throw bad(`장면 ${raw.id} 의 anchors 에 같은 이름이 두 번 있다`);
		return new SceneMeta(
			must(SceneId.parse(raw.id), `장면 id ${JSON.stringify(raw.id)}`),
			must(Millis.parse(raw.beatDur), `장면 ${raw.id} 의 beatDur`),
			raw.continuable ? new Continuable() : new NotContinuable(),
			raw.anchors.map((name) => must(AnchorName.parse(name), `장면 ${raw.id} 의 anchors`))
		);
	});
	if (new Set(scenes.map((s) => s.id.text)).size !== scenes.length) throw bad('같은 장면 id 가 두 번 있다');
	return new SceneMetas(scenes);
}
