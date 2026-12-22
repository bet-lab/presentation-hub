import * as v from 'valibot';
import { confirmStatement, initialStatement, rejectStatement } from './statement.decide.ts';
import {
	ConfirmedStatement, Guess, OpenStatement, RejectedStatement, Said, type TasteStatement
} from './statement.model.ts';
import { Sentence } from './statement.values.ts';
import { fieldMessage, shapeIssues, slug, type TasteIssueJson } from './taste.values.ts';

const options = { abortPipeEarly: true, message: fieldMessage };
const sentence = v.pipe(v.string(), v.transform(Sentence.parse),
	v.custom<Sentence>((value) => value instanceof Sentence, '빈 취향 진술은 쓸 수 없다'));

const fields = (file: string, sets: readonly string[]) => ({
	v: v.literal(1, '취향 진술의 판은 1이다'),
	id: v.pipe(v.string(), v.regex(slug, '진술 id를 확인한다'),
		v.check((id) => file === `library/statements/${id}.json`, '진술 경로와 id가 다르다')),
	text: sentence,
	basis: v.picklist(['said', 'guess'], '말한 것인지 짐작한 것인지 적는다'),
	from: v.exactOptional(v.string()),
	scope: v.exactOptional(v.pipe(v.string(), v.regex(slug, '범위에 묶음 id를 적는다'),
		v.check((id) => sets.includes(id), '범위로 지정한 묶음이 없다')))
});

const schema = (file: string, sets: readonly string[]) => v.strictObject({
	...fields(file, sets),
	state: v.picklist(['open', 'confirmed', 'rejected'], '진술의 상태를 확인한다')
});

export type TasteStatementJson = v.InferInput<ReturnType<typeof schema>>;
type Document = v.InferOutput<ReturnType<typeof schema>>;
export type TasteResult<T> = { ok: true; value: T } | { ok: false; issues: TasteIssueJson[] };
type StatementResult = TasteResult<TasteStatementJson>;

function stateOf(statement: TasteStatement): TasteStatementJson['state'] {
	if (statement instanceof OpenStatement) return 'open';
	if (statement instanceof ConfirmedStatement) return 'confirmed';
	if (statement instanceof RejectedStatement) return 'rejected';
	const unreachable: never = statement;
	return unreachable;
}

function written(source: Omit<Document, 'state'>, statement: TasteStatement): StatementResult {
	return { ok: true, value: { ...source, text: statement.sentence.text, state: stateOf(statement) } };
}

export function createTasteStatement(file: string, raw: unknown, sets: readonly string[]): StatementResult {
	const parsed = v.safeParse(v.strictObject(fields(file, sets)), raw, options);
	if (!parsed.success) return { ok: false, issues: shapeIssues(file, parsed.issues) };
	const { basis, text } = parsed.output;
	return written(parsed.output, initialStatement(basis === 'guess' ? new Guess() : new Said(), text));
}

/** 읽을 때는 확인·거절한 짐작의 상태를 초기화하지 않는다. */
function read(file: string, raw: unknown, sets: readonly string[]): TasteResult<{ source: Document; statement: TasteStatement }> {
	const parsed = v.safeParse(schema(file, sets), raw, options);
	if (!parsed.success) return { ok: false, issues: shapeIssues(file, parsed.issues) };
	const source = parsed.output;
	const basis = source.basis === 'guess' ? new Guess() : new Said();
	if (source.state === 'open') {
		if (basis instanceof Said) return { ok: false, issues: [{
			file, path: '/state', rule: 'said-open', message: '사람이 말한 진술을 열린 짐작으로 둘 수 없다'
		}] };
		return { ok: true, value: { source, statement: new OpenStatement(basis, source.text) } };
	}
	const statement = source.state === 'confirmed'
		? new ConfirmedStatement(basis, source.text)
		: new RejectedStatement(basis, source.text);
	return { ok: true, value: { source, statement } };
}

export function readTasteStatement(file: string, raw: unknown, sets: readonly string[]): StatementResult {
	const result = read(file, raw, sets);
	return result.ok ? written(result.value.source, result.value.statement) : result;
}

export function editTasteStatement(file: string, raw: unknown, patch: unknown, sets: readonly string[]): StatementResult {
	const result = read(file, raw, sets);
	if (!result.ok) return result;
	const { source, statement } = result.value;
	if (patch && typeof patch === 'object' && 'text' in patch) {
		const change = v.safeParse(v.strictObject({ text: sentence }), patch, options);
		if (!change.success) return { ok: false, issues: shapeIssues(file, change.issues) };
		return written(source, confirmStatement(statement, change.output.text));
	}
	const change = v.safeParse(v.strictObject({ state: v.picklist(['confirmed', 'rejected'], '확인 또는 거절만 할 수 있다') }), patch, options);
	if (!change.success) return { ok: false, issues: shapeIssues(file, change.issues) };
	return written(source, change.output.state === 'confirmed' ? confirmStatement(statement) : rejectStatement(statement));
}
