/** 항목과 테마에서 같이 쓰는 판정 까닭을 한 파일에서 읽는다. */
import * as v from 'valibot';
import { issue, jsonTree, pointer, REASONS_PATH } from './file.values.ts';
import { ReasonBook } from './item.model.ts';
import { ReasonWord } from './item.values.ts';

const words = v.pipe(
	v.array(v.pipe(v.string(), v.check((word) => ReasonWord.parse(word) !== null))),
	v.check((list) => new Set(list).size === list.length)
);
const schema = v.strictObject({ v: v.literal(1), like: words, dislike: words });

/** 파일에 있는 두 목록과 각 목록 안의 순서를 그대로 내보낸다. */
export type ReasonsJson = v.InferOutput<typeof schema>;

/** 파일 경로와 판을 함께 본다. 까닭을 읽지 못하면 빈 목록으로 고쳐 쓰지 않는다. */
export function readReasons(file: string, raw: unknown) {
	const issues = [];
	if (file !== REASONS_PATH) issues.push(issue(file, '', 'reasons-file', '까닭은 library/reasons.json에 둔다.'));
	const parsed = v.safeParse(schema, raw);
	if (!parsed.success) {
		for (const error of parsed.issues) {
			issues.push(issue(file, pointer(error.path), 'reasons-format', '판은 1이고 like와 dislike는 중복 없는 낱말 목록이어야 한다.'));
		}
	} else if (!jsonTree(raw)) {
		issues.push(issue(file, '', 'json', '올바른 JSON 값이어야 한다.'));
	} else if (!issues.length) {
		return { ok: true as const, value: parsed.output };
	}
	return { ok: false as const, issues };
}

/** 스키마를 통과한 두 목록만 판정에 넘긴다. */
export function reasonBook(reasons: ReasonsJson): ReasonBook {
	return new ReasonBook(reasons.like.map(wordOf), reasons.dislike.map(wordOf));
}

/** 경계 검사와 값 생성이 같은 낱말 조건을 사용한다. */
function wordOf(text: string): ReasonWord {
	const word = ReasonWord.parse(text);
	if (word === null) throw new Error('검사를 통과한 까닭이어야 한다.');
	return word;
}
