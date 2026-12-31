/** 같은 기기의 CLI 요청. 작업 사본의 위치는 요청에 싣지 않는다. */
import * as v from 'valibot';
import { WritePath } from './write.values.ts';

/** 명령 판 1의 이전 CLI는 확장 칸을 거절하므로 요청한 경우에만 출처 검사 결과를 덧붙인다. */
export const THEME_CATALOG_HEADER = 'x-hub-theme-catalog';
export const HUB_EXPERIMENT_PATH = '/api/hub/experiment';

const Text = v.pipe(v.string(), v.nonEmpty());
const Oid = v.pipe(Text, v.regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/), v.check((id) => !/^0+$/.test(id)));
const Id = v.pipe(Text, v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/));
const Name = v.pipe(Id, v.maxLength(64), v.check((name) => name !== 'main'));
const Path = v.pipe(Text, v.check((path) => WritePath.parse(path) !== null));
const Absolute = v.pipe(Text, v.check((path) => path.startsWith('/') && !path.includes('\0')));
const Here = {
	branch: Name,
	checkout: v.strictObject({ repository: v.pipe(Text, v.regex(/^[a-f0-9]{64}$/)), commit: Oid })
};
const simple = <A extends string>(action: A) => v.strictObject({ action: v.literal(action), ...Here });
const Command = v.variant('action', [
	v.strictObject({ action: v.literal('try'), name: Name }),
	simple('save'), simple('status'), simple('catchup'), simple('abort'), simple('check'), simple('scenes'), simple('themes'),
	v.strictObject({
		action: v.literal('resolve'), ...Here, path: Path, choice: v.picklist(['current', 'ours', 'theirs']), force: v.boolean()
	}),
	v.strictObject({
		action: v.literal('shot'), ...Here, deck: Id, stop: v.pipe(v.number(), v.safeInteger(), v.minValue(0))
	})
]);

// 세대 목록의 장면 메타. 원래의 선언 순서와 constructor 같은 입력 이름도 보존한다.
type FieldJson =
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
const Finite = v.pipe(v.number(), v.finite());
const Cases = v.custom<Record<string, Record<string, FieldJson>>>((raw) =>
	typeof raw === 'object' && raw !== null && !Array.isArray(raw) && Object.keys(raw).length > 0 &&
	Object.entries(raw).every(([key, fields]) =>
		key !== '' && key !== '__proto__' && typeof fields === 'object' && fields !== null && !Array.isArray(fields) &&
		Object.entries(fields).every(([name, field]) => name !== '__proto__' && v.is(Field, field))
	)
);

const Words = v.nullable(Text);
const Field: v.GenericSchema<FieldJson> = v.variant('kind', [
	v.strictObject({ kind: v.literal('text'), label: Text, description: Words, emphasis: v.exactOptional(v.literal(true)) }),
	v.strictObject({ kind: v.literal('media'), label: Text, description: Words, pixels: v.boolean() }),
	v.strictObject({ kind: v.literal('list'), description: Words, item: v.lazy(() => Field) }),
	v.strictObject({ kind: v.literal('beat'), label: Text, description: Words }),
	v.strictObject({ kind: v.literal('boolean'), label: Text, description: Words }),
	v.pipe(
		v.strictObject({ kind: v.literal('variant'), label: Text, description: Words, tag: Text, cases: Cases }),
		v.check(({ tag, cases }) => tag !== '__proto__' && Object.values(cases).every((fields) => !Object.hasOwn(fields, tag)))
	),
	v.strictObject({
		kind: v.literal('number'), label: Text, description: Words, unit: Words,
		min: v.nullable(Finite), max: v.nullable(Finite), step: v.nullable(Finite)
	}),
	v.strictObject({ kind: v.literal('color'), label: Text, description: Words, options: v.array(Text) }),
	v.strictObject({ kind: v.literal('select'), label: Text, description: Words, options: v.array(Text) })
]);
const Fields = v.custom<Record<string, FieldJson>>((raw) =>
	typeof raw === 'object' && raw !== null && !Array.isArray(raw) && Object.values(raw).every((item) => v.is(Field, item))
);
const Scene = v.strictObject({
	id: Text, version: v.pipe(v.number(), v.safeInteger(), v.minValue(1)), name: Text, kind: v.picklist(['continuous', 'slide']),
	fields: Fields, anchors: v.array(Text), beats: v.nullable(v.array(Finite)), beatDur: Finite,
	continuable: v.boolean(), variantOf: v.nullable(Text)
});
const Conflict = {
	active: v.boolean(),
	unresolved: v.array(v.strictObject({ path: Path, kind: v.picklist(['text', 'delete', 'binary', 'rename']) }))
};
// 명령을 막는 까닭이다. message만 읽어도 풀 수 있고, paths는 관련된 파일을 모두 담는다.
const Blocked = v.strictObject({ message: Text, paths: v.array(Text) });
const Kept = v.strictObject({ ref: Text, commit: Oid, paths: v.array(Path) });
const problem = <S extends string>(state: S) =>
	v.strictObject({ state: v.literal(state), code: Text, message: Text, commit: v.optional(Oid) });
const Response = v.variant('state', [
	v.strictObject({
		state: v.literal('ready'), branch: Name, commit: Oid, root: Absolute, owner: v.picklist(['files', 'hub']),
		// 매체 추가가 끊긴 사본은 저장된 것처럼 보여도 쓸 수 없다. 이 값이 없는 응답은 쓰기 허가로 읽지 않는다.
		dirty: v.boolean(), ...Conflict, mediaPending: v.boolean(), errors: v.array(Text),
		// 지난 자동 정리를 미룬 까닭과 경로. 실험이 아니라 이 기기의 상태다.
		cleanupHeld: v.array(Text),
		edited: v.optional(v.array(Text)), blocked: v.optional(Blocked)
	}),
	v.strictObject({ state: v.literal('updated'), commit: Oid, ...Conflict, kept: v.optional(Kept) }),
	v.strictObject({ state: v.literal('checked'), commit: Oid, errors: v.array(Text) }),
	v.strictObject({ state: v.literal('shot'), commit: Oid, file: Absolute }),
	v.strictObject({
		state: v.literal('scenes'), commit: Oid, scenes: v.array(Scene),
		// 버전을 바꾸는 명령이 화면과 같은 장면을 고르게, 짓지 못한 묶은 장면과 지금 장면과 같다고 판정한 이름도 준다.
		failedPins: v.array(v.strictObject({ name: Text, message: Text, against: v.exactOptional(Text) })), samePins: v.array(Text)
	}),
	v.strictObject({
		state: v.literal('themes'), commit: Oid, themes: v.array(Text),
		themeErrors: v.array(v.strictObject({ theme: Text, rule: Text, message: Text })),
		catalog: v.exactOptional(v.strictObject({
			statuses: v.array(v.strictObject({ id: Text, status: v.picklist(['adopted', 'candidate', 'retired']) })),
			issues: v.array(v.strictObject({ file: Text, path: v.string(), rule: Text }))
		}))
	}),
	problem('rejected'), problem('unknown')
]);
export type ExperimentCommandJson = v.InferOutput<typeof Command>;
export type ExperimentCommandResponseJson = v.InferOutput<typeof Response>;

export const validDeckId = (id: string): boolean => v.is(Id, id);

export function readExperimentCommand(value: unknown): ExperimentCommandJson | null {
	const parsed = v.safeParse(Command, value);
	return parsed.success ? parsed.output : null;
}

export function readExperimentCommandResponse(value: unknown): ExperimentCommandResponseJson | null {
	const parsed = v.safeParse(Response, value);
	if (!parsed.success) return null;
	const result = parsed.output;
	if ('active' in result && !result.active && result.unresolved.length) return null;
	return result;
}
