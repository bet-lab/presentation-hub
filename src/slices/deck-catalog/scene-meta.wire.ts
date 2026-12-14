// 경계. 배선이 넘긴 장면 메타 목록(JSON)을 도메인 값으로 읽는다. 꼴의 정본은 scene-kit 의 meta.ts 이고,
// 이 슬라이스는 scene-kit 을 import하지 않으므로 같은 꼴을 여기 다시 적는다(ports.ts 의 SceneMetaListJson).
// 계약 시험(tests/contract/scene-meta.test.ts)이 빌더가 낸 목록을 이 parser 에 넣어 둘이 같은지 본다.
import * as v from 'valibot';
import { InvalidValue, SceneId } from './deck-id.values.ts';
import { Choices, FieldName, NumberBounds } from './props.values.ts';
import {
	ColorField,
	DeclaredField,
	ListField,
	MediaField,
	NumberField,
	SceneMeta,
	SceneMetas,
	SelectField,
	TextField,
	type Field
} from './scene-meta.model.ts';
import { SceneVersion } from './version.values.ts';

const NonEmpty = v.pipe(v.string(), v.minLength(1));
const Finite = v.pipe(v.number(), v.finite());
const Options = v.array(NonEmpty);

// 칸 이름을 열쇠로 둔 표. valibot 의 record 는 __proto__ 같은 열쇠를 버리므로 객체인지만 보고 항목은 하나씩 읽는다
const Table = v.custom<Record<string, unknown>>((input) => typeof input === 'object' && input !== null && !Array.isArray(input));

// 열쇠는 적힌 것만 받는다. 모르는 열쇠가 있으면 만든 쪽과 읽는 쪽의 판이 어긋난 것이다
type FieldShapeOut =
	| { kind: 'text'; label: string }
	| { kind: 'media'; label: string; pixels: boolean }
	| { kind: 'list'; item: FieldShapeOut }
	| { kind: 'number'; label: string; min: number | null; max: number | null; step: number | null }
	| { kind: 'color' | 'select'; label: string; options: string[] };

const FieldShape: v.GenericSchema<FieldShapeOut> = v.variant('kind', [
	v.strictObject({ kind: v.literal('text'), label: NonEmpty }),
	v.strictObject({ kind: v.literal('media'), label: NonEmpty, pixels: v.boolean() }),
	v.strictObject({ kind: v.literal('list'), item: v.lazy(() => FieldShape) }),
	v.strictObject({
		kind: v.literal('number'),
		label: NonEmpty,
		min: v.nullable(Finite),
		max: v.nullable(Finite),
		step: v.nullable(v.pipe(Finite, v.gtValue(0)))
	}),
	v.strictObject({ kind: v.picklist(['color', 'select']), label: NonEmpty, options: Options })
]);

const SceneMetaShape = v.strictObject({
	id: v.string(),
	version: v.number(),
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

const fieldOf = (raw: FieldShapeOut): Field => {
	switch (raw.kind) {
		case 'text':
			return new TextField();
		case 'media':
			return new MediaField();
		case 'list':
			return new ListField(fieldOf(raw.item));
		case 'number':
			return new NumberField(must(NumberBounds.parse(raw.min, raw.max), 'number 칸의 min 이 max 보다 크다'));
		case 'color':
			return new ColorField(must(Choices.parse(raw.options), 'color 칸의 options 가 비었거나 겹친다'));
		case 'select':
			return new SelectField(must(Choices.parse(raw.options), 'select 칸의 options 가 비었거나 겹친다'));
	}
};

const declaredFields = (table: Record<string, unknown>): DeclaredField[] =>
	Object.entries(table).map(([name, raw]) => {
		const field = v.safeParse(FieldShape, raw);
		if (!field.success) throw bad(`칸 ${JSON.stringify(name)}`);
		return new DeclaredField(FieldName.of(name), fieldOf(field.output));
	});

/**
 * 장면 메타 목록을 읽는다. 목록은 빌더가 이미 엄격하게 검사한 것을 배선이 넘기므로, 꼴이 맞지 않으면
 * 사용자의 덱이 아니라 배선이나 판의 결함이다. 그래서 거절 값이 아니라 던진다.
 */
export function readSceneMetas(data: unknown): SceneMetas {
	const list = v.safeParse(ListShape, data);
	if (!list.success) throw bad(list.issues.map((i) => v.getDotPath(i) ?? '(목록)').join(', '));
	const scenes = list.output.scenes.map(
		(raw) =>
			new SceneMeta(
				must(SceneId.parse(raw.id), `장면 id ${JSON.stringify(raw.id)}`),
				must(SceneVersion.parse(raw.version), `장면 ${raw.id} 의 판`),
				declaredFields(raw.fields)
			)
	);
	if (new Set(scenes.map((s) => s.id.text)).size !== scenes.length) throw bad('같은 장면 id 가 두 번 있다');
	return new SceneMetas(scenes);
}
