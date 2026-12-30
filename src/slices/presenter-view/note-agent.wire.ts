/** 발표자 요청 전용 HTTP 계약. 명령을 만들거나 덱을 저장하기 전에 서버에서 읽은 글과 범위를 확인한다. */
import * as v from 'valibot';

const id = v.pipe(v.string(), v.regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/));
const index = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const text = v.pipe(v.string(), v.check((s) => s.isWellFormed()));
const required = v.pipe(text, v.check((s) => !!s.trim()));
const scope = v.picklist(['both', 'note', 'screen']);
const target = v.object({ segment: index, beat: index, field: v.picklist(['notes', 'beatNotes']), start: index, end: index });
const draft = v.object({
	...target.entries, scope, prompt: v.pipe(required, v.maxLength(8192)), parent: v.exactOptional(id)
});
const props = v.custom<Record<string, string>>((value) =>
	typeof value === 'object' && !!value && !Array.isArray(value) && Object.entries(value).every(([key, item]) =>
		!['__proto__', 'constructor', 'prototype'].includes(key) && key.isWellFormed() &&
		typeof item === 'string' && item.isWellFormed() && !item.startsWith('media:')
	)
);
const tag = v.pipe(v.string(), v.regex(/^"[0-9a-f]{64}"$/));
const revision = v.pipe(index, v.minValue(1));
const progress = v.pipe(v.number(), v.finite(), v.minValue(0), v.maxValue(1));
const accepted = v.strictObject({ note: v.exactOptional(text), props: v.exactOptional(props) });
const proposal = v.strictObject({
	...accepted.entries, reason: required, outcome: v.exactOptional(v.picklist(['unchanged', 'question'])),
	context: v.exactOptional(v.pipe(
		v.strictObject({ before: v.exactOptional(required), after: v.exactOptional(required) }),
		v.check(value => value.before !== undefined || value.after !== undefined)
	))
});
const request = v.strictObject({
	...draft.entries, id, revision, segmentId: v.exactOptional(required), missing: v.exactOptional(v.boolean()),
	progress: v.exactOptional(progress),
	state: v.picklist(['pending', 'doing', 'reply', 'applied', 'deleted']),
	title: text, source: text, props, proposal: v.exactOptional(proposal), stale: v.boolean(),
	applied: v.exactOptional(scope), author: v.exactOptional(text), tag
});
const list = v.strictObject({
	items: v.array(request), titles: v.exactOptional(v.array(text)), fields: v.exactOptional(v.array(props))
});

/** 0은 도착이고 글의 위치는 UTF-16 기준이다. 선택이 없으면 두 끝이 모두 0이다. */
export type NoteTarget = v.InferOutput<typeof target>;
/** 화면에 보인 판을 보관할 수 있다. 전송 때는 서버의 tag 칸으로만 보낸다. */
export type NoteDraft = v.InferOutput<typeof draft> & { tag?: string };
/** 제안의 note는 선택한 부분을 교체한 뒤의 전체 칸이고 props는 달라진 화면 글자뿐이다. */
export type NoteRequest = v.InferOutput<typeof request> & { unconfirmed?: boolean };
/** 검토 중 직접 다듬은 노트 전문과 실제로 선택한 화면 글만 보낸다. */
export type NoteAccepted = v.InferOutput<typeof accepted>;

const receipt = v.strictObject({ id, revision, tag, applied: scope, custom: v.boolean() });
/** 같은 탭을 새로고침해도 저장한 글을 남기지 않고 그 판의 확인만 다시 청한다. */
export type NoteReceipt = v.InferOutput<typeof receipt>;

/** 이 탭에서 이어 쓸 글과 위치만 허용한다. 전송할 요청과 원문은 열린 덱과 최신 목록에서 다시 읽는다. */
const savedDraft = v.pipe(v.strictObject({
	segmentId: required, progress, tag: v.exactOptional(tag),
	field: target.entries.field, start: index, end: index, scope,
	prompt: v.pipe(text, v.maxLength(8192)), needsSelection: v.boolean(),
	previous: v.exactOptional(v.strictObject({ id, revision, edit: v.boolean(), stale: v.boolean() }))
}), v.check(row => (row.start < row.end || !row.start && !row.end) && !!(row.prompt.trim() || row.end)));

export function readSavedDrafts(raw: string | null): v.InferOutput<typeof savedDraft>[] {
	try {
		const rows: unknown = raw && JSON.parse(raw);
		if (Array.isArray(rows)) return rows.filter(row => v.is(savedDraft, row));
	} catch {
		// 손상된 기록은 쓰지 않는다.
	}
	return [];
}

/** 다른 판이거나 손상된 기록은 복구에 쓰지 않는다. */
export function readNoteReceipt(raw: string | null, current: string | undefined): NoteReceipt | undefined {
	if (!raw || raw.length > 512) return;
	try {
		const result = v.safeParse(receipt, JSON.parse(raw));
		if (result.success && result.output.tag === current) return result.output;
	} catch {
		// 저장소가 깨져도 발표는 계속한다.
	}
}

/** 원문 밖이나 글자 중간에서 자른 범위와 도착 화면의 멈춤점 노트는 보내지 않는다. */
export function inSource({ beat, field, start, end }: NoteTarget, source: string): boolean {
	return (beat > 0 || field === 'notes') && (start === 0 && end === 0 || start < end && end <= source.length
		&& source.slice(start, end).isWellFormed());
}

/** 수정·재요청을 만들 때 화면에 얹은 원문이나 답변, 신원 등은 보내지 않는다. */
export function readNoteDraft(value: unknown, source: string) {
	const parsed = v.safeParse(draft, value);
	return parsed.success && inSource(parsed.output, source) ? parsed.output : null;
}

/** 선택 영역 밖을 바꾸거나 원문에 없던 화면 속성을 추가한 답은 비교·저장하지 않는다. */
function fits(item: NoteRequest): boolean {
	if ((item.missing && !item.stale) || !inSource(item, item.source) || (item.state === 'applied') !== !!item.applied) return false;
	if (!item.proposal) return item.state !== 'reply' && item.state !== 'applied';
	if (item.state !== 'reply' && item.state !== 'applied') return false;
	const { note, props, outcome } = item.proposal;
	if (outcome) return item.state === 'reply' && note === undefined && props === undefined;
	if (note !== undefined) {
		if (item.scope === 'screen' || note === item.source) return false;
		const prefix = item.source.slice(0, item.start);
		const suffix = item.end ? item.source.slice(item.end) : '';
		if (note === '' ? !!(prefix + suffix).trim() :
			note.length < prefix.length + suffix.length || !note.startsWith(prefix) || !note.endsWith(suffix)) return false;
	}
	if (props !== undefined && (item.scope === 'note' || !Object.keys(props).every((key) =>
		Object.hasOwn(item.props, key) && item.props[key] !== props[key]))) return false;
	return note !== undefined || Object.keys(props ?? {}).length > 0;
}

/** 같은 id가 두 번 나오는 목록은 어느 답을 확인한 것인지 가릴 수 없어 버린다. */
export function readNoteList(value: unknown) {
	const parsed = v.safeParse(list, value);
	if (!parsed.success) return null;
	const { items } = parsed.output;
	if (!items.every(fits) || new Set(items.map((item) => item.id)).size !== items.length) return null;
	return parsed.output;
}

/** 원안 또는 다듬은 값에서 고른 칸만 쓴다. 선택 영역 밖과 제안하지 않은 칸은 직접 수정해도 반영할 수 없다. */
export function readNoteApproval(item: NoteRequest, choice: NoteDraft['scope'], edited?: NoteAccepted): NoteAccepted | null {
	const proposed = item.proposal;
	if (!proposed || proposed.outcome || item.state !== 'reply' || item.stale || item.unconfirmed || !fits(item)) return null;
	const useNote = choice !== 'screen';
	const useProps = choice !== 'note';
	if (edited !== undefined) {
		if (!v.is(accepted, edited) || (edited.note !== undefined) !== useNote || (edited.props !== undefined) !== useProps ||
			!fits({ ...item, proposal: { ...edited, reason: proposed.reason } })) return null;
	}
	const { note, props } = edited ?? proposed;
	const change: NoteAccepted = {};
	if (useNote) {
		if (proposed.note === undefined || note === undefined || (note && !note.trim())) return null;
		change.note = note;
	}
	if (useProps) {
		if (!props || !Object.keys(props).length || !Object.keys(props).every(key => Object.hasOwn(proposed.props ?? {}, key))) return null;
		change.props = props;
	}
	return change;
}
