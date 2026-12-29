/** 작업 공간 메뉴에서 읽는 필드만 받는다. 같은 기기 명령의 응답이나 경로를 화면 동작으로 해석하지 않는다. */
import * as v from 'valibot';

const name = v.pipe(v.string(), v.maxLength(64), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/), v.check((s) => s !== 'main'));
const hash = v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/));
const commit = v.pipe(v.string(), v.regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/));
const text = v.pipe(v.string(), v.nonEmpty());
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const item = v.strictObject({
	id: hash, label: text, kind: v.picklist(['text', 'binary', 'rename', 'delete']),
	slides: v.optional(v.strictObject({ both: v.array(count), live: v.array(count), experiment: v.array(count) }))
});
const archive = v.strictObject({
	id: hash, name, commit, archivedAt: v.pipe(count, v.maxValue(8_640_000_000_000_000))
});
const status = v.variant('state', [
	v.strictObject({ state: v.literal('live'), base: hash, archives: v.array(archive) }),
	v.strictObject({
		state: v.literal('managed'), name, owner: v.picklist(['hub', 'files']), live: commit, commit,
		dirty: v.boolean(), parent: v.nullable(commit), items: v.array(item),
		/** 라이브에 없는 저장의 수(병합과 만들 때 넣은 설정은 빼고 센다)와, 갈라진 뒤 이 실험에서 바뀐 덱의 수 */
		unlanded: count, decks: count
	})
]);
const preview = v.strictObject({
	state: v.literal('preview'), token: hash, unlanded: count, changed: count, remote: v.nullable(commit)
});
const warning = v.strictObject({ state: v.literal('warning'), token: hash, message: text });
const result = v.union([
	warning,
	preview,
	v.strictObject({ state: v.literal('created'), name }),
	v.strictObject({ state: v.literal('restored'), name, commit }),
	v.strictObject({ state: v.literal('updated'), kept: v.optional(v.strictObject({ commit, files: count })) }),
	v.strictObject({
		state: v.literal('landed'), commit,
		kept: v.exactOptional(v.array(v.strictObject({ deck: text, segments: v.array(text) }))),
		unkept: v.exactOptional(v.array(v.strictObject({ deck: v.nullable(text), message: text })))
	}),
	v.strictObject({ state: v.literal('unchanged'), commit }),
	v.strictObject({ state: v.literal('dropped'), remote: v.picklist(['kept', 'deleted', 'failed']) })
]);

export type ExperimentMode = 'create' | 'manage' | 'restore';
export type ExperimentStatus = { tag: string; data: v.InferOutput<typeof status> };
export type DropPreview = v.InferOutput<typeof preview>;
export type ExperimentCommand =
	| { action: 'create'; base: string; name: string }
	| { action: 'restore'; archive: string }
	| { action: 'land'; name: string; confirmMissing?: string }
	| { action: 'take' | 'give' | 'catchup' | 'finish' | 'abort' | 'preview'; name: string }
	| { action: 'resolve'; name: string; item: string; choice: 'ours' | 'theirs' | 'current' | ('ours' | 'theirs')[] }
	| { action: 'drop'; name: string; token: string; remote: string | null };

export const validExperiment = (value: string) => v.is(name, value);

/**
 * 실험 이름으로 쓸 수 없으면 적은 것에 맞는 까닭을 준다. 쓸 수 있거나 아직 적는 중이면(빈 칸, `spring-`) null.
 * 글자 수는 입력 칸이 막는다
 */
export function experimentNameProblem(value: string): string | null {
	if (value === 'main') return 'main은 라이브가 쓰는 이름입니다. 예: spring-talk';
	if (/[\s\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/.test(value)) return '한글과 띄어쓰기는 쓸 수 없습니다. 예: spring-talk';
	if (/[A-Z]/.test(value)) return '대문자는 쓸 수 없습니다. 예: spring-talk';
	if (/[^a-z0-9-]/.test(value)) return '하이픈이 아닌 기호는 쓸 수 없습니다. 예: spring-talk';
	if (/^-|--/.test(value)) return '하이픈은 글자 사이에 하나씩만 넣을 수 있습니다. 예: spring-talk';
	return null;
}

export function parseStatus(raw: unknown, tag: string | null, target: string | null): ExperimentStatus | null {
	if (!tag || !/^"[a-f0-9]{64}"$/.test(tag)) return null;
	const parsed = v.safeParse(status, raw);
	if (!parsed.success) return null;
	const data = parsed.output;
	if ((data.state === 'live' ? null : data.name) !== target) return null;
	if (data.state === 'managed' && !data.parent && data.items.length) return null;
	return { data, tag };
}

export type ExperimentResult = v.InferOutput<typeof result>;

/** 다른 작업의 응답은 성공이나 합치기 확인으로 처리하지 않는다. */
export function parseResult(raw: unknown, command: ExperimentCommand) {
	const parsed = v.safeParse(result, raw);
	if (!parsed.success) return null;
	const data = parsed.output;
	switch (data.state) {
		case 'created': return command.action === 'create' && command.name === data.name ? data : null;
		case 'restored': return command.action === 'restore' ? data : null;
		case 'preview': return command.action === 'preview' ? data : null;
		case 'dropped': return command.action === 'drop' ? data : null;
		case 'warning':
		case 'landed': return command.action === 'land' ? data : null;
		case 'unchanged': return command.action === 'land' || command.action === 'catchup' ? data : null;
		case 'updated': return ['take', 'give', 'catchup', 'resolve', 'finish', 'abort'].includes(command.action) ? data : null;
	}
}
