/** 발표자 노트 요청의 명령과 응답. 대상·판과 제안만 주고받고 덱 저장은 발표자 보기에서 따로 한다. */
import * as v from 'valibot';

export const NOTE_REQUEST_PATH = '/api/hub/note-request';
export const NOTE_COMMAND_BYTES = 64 * 1024;
export const NOTE_RESPONSE_BYTES = 4 * 1024 * 1024;
export const NoteIdSchema = v.pipe(v.string(), v.regex(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/));
const Count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const Revision = v.pipe(Count, v.minValue(1));
const StringValue = v.pipe(v.string(), v.check((s) => s.isWellFormed()));
const Text = v.pipe(StringValue, v.check((s) => s.trim().length > 0));
const Target = {
	segment: Count, beat: Count, field: v.picklist(['notes', 'beatNotes']), start: Count, end: Count
};
const Draft = {
	...Target, scope: v.picklist(['both', 'note', 'screen']), prompt: v.pipe(Text, v.maxLength(8192)), parent: v.optional(NoteIdSchema)
};

/** 도착에는 구간 노트만 있고 선택하지 않은 범위는 [0, 0)으로 나타낸다. */
export type NoteTarget = v.InferOutput<typeof TargetObject>;
const TargetObject = v.strictObject(Target);
/** 원문과 맞는지, 선택이 문자 중간을 자르는지는 서버가 실제 덱을 읽은 뒤 검사한다. */
function validTarget({ beat, field, start, end }: NoteTarget): boolean {
	return (beat > 0 || field === 'notes') && (start === 0 && end === 0 || start < end);
}
export const NoteTargetSchema = v.pipe(TargetObject, v.check((target) => validTarget(target)));
export const NoteDraftSchema = v.pipe(v.strictObject(Draft), v.check((target) => validTarget(target)));
/** 보낸 사람과 원문은 요청자가 지정하지 않고 서버에서 붙인다. */
export type NoteDraft = v.InferOutput<typeof NoteDraftSchema>;

// v.record는 일부 키를 조용히 거르므로 원래의 키를 모두 확인한다.
const Props = v.custom<Record<string, string>>((value) =>
	typeof value === 'object' && value !== null && !Array.isArray(value) &&
	Object.entries(value).every(([key, text]) => !['__proto__', 'prototype', 'constructor'].includes(key) && key.isWellFormed() && typeof text === 'string' && text.isWellFormed()));
const Change = { note: v.optional(StringValue), props: v.optional(Props) };
export const AcceptedSchema = v.strictObject(Change);
/** 직접 고친 뒤 승인한 노트는 선택을 반영한 전문이고, 화면 글은 승인한 칸만 담는다. */
export type Accepted = v.InferOutput<typeof AcceptedSchema>;
const Context = v.pipe(v.strictObject({ before: v.optional(Text), after: v.optional(Text) }),
	v.check(({ before, after }) => before !== undefined || after !== undefined));
export const NoteProposalSchema = v.pipe(
	v.strictObject({
		...Change, reason: Text, context: v.optional(Context), outcome: v.optional(v.picklist(['unchanged', 'question']))
	}),
	v.check(({ note, props, outcome }) => outcome ? note === undefined && props === undefined :
		note !== undefined || Object.keys(props ?? {}).length > 0)
);
/** 답할 때 note는 교체할 글이고, 저장한 답을 읽을 때는 교체한 뒤의 노트 전체다. */
export type NoteProposal = v.InferOutput<typeof NoteProposalSchema>;

export const NoteRequestSchema = v.pipe(v.strictObject({
	...Draft, id: NoteIdSchema, revision: Revision, state: v.picklist(['pending', 'doing', 'reply', 'applied', 'deleted']),
	title: StringValue, source: StringValue, props: Props, proposal: v.optional(NoteProposalSchema), stale: v.boolean(),
	segmentId: v.optional(StringValue), progress: v.optional(v.pipe(v.number(), v.minValue(0), v.maxValue(1))), missing: v.optional(v.boolean()),
	applied: v.optional(v.picklist(['note', 'screen', 'both'])), author: v.optional(v.string()),
	tag: v.pipe(v.string(), v.regex(/^"[a-f0-9]{64}"$/))
}), v.check((row) => validTarget(row) && row.end <= row.source.length && row.source.slice(row.start, row.end).isWellFormed()));
/** 한 사람이 한 덱에서 남긴 요청의 현재 판과 요청 당시의 원문이다. */
export type NoteRequest = v.InferOutput<typeof NoteRequestSchema>;

const Slug = v.pipe(v.string(), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/));
const Here = {
	root: v.pipe(Text, v.check((path) => path.startsWith('/') && !path.includes('\0'))),
	branch: v.pipe(Slug, v.maxLength(64)), repository: v.pipe(Text, v.regex(/^[a-f0-9]{64}$/)),
	deck: Slug
};
const Command = v.variant('action', [
	v.strictObject({ ...Here, action: v.literal('peek'), id: v.optional(NoteIdSchema) }),
	v.strictObject({ ...Here, action: v.literal('take'), id: v.optional(NoteIdSchema) }),
	v.strictObject({ ...Here, action: v.literal('show'), id: NoteIdSchema }),
	v.strictObject({ ...Here, action: v.literal('reply'), id: NoteIdSchema, revision: Revision, proposal: NoteProposalSchema })
]);
/** 사본·덱을 생략하거나 다른 동작의 인자를 섞을 수 없다. */
export type NoteRequestCommand = v.InferOutput<typeof Command>;
/** 구조가 맞지 않는 명령은 허브에 넘기지 않는다. */
export function parseNoteRequestCommand(value: unknown): NoteRequestCommand | null {
	const parsed = v.safeParse(Command, value);
	return parsed.success ? parsed.output : null;
}

const Result = v.union([
	v.strictObject({ item: v.nullable(NoteRequestSchema) }),
	v.object({ message: v.string() })
]);
/** 잘못된 응답은 대기열이 비었다는 응답({ item: null })과 구분한다. */
export function readNoteResponse(value: unknown) {
	const parsed = v.safeParse(Result, value);
	return parsed.success ? parsed.output : null;
}
