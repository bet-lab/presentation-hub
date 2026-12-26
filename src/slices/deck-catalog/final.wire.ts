// 경계. 최종본 목록(/finals.json)과 보관 요청(POST /api/finals)의 답을 읽는다. 최종본은 라이브 덱의 한 순간을 이름을 붙여 보관한 것이고,
// 파일의 형식은 docs/handbook/domain.md 에 있다. 짓는 쪽은 content-landing 이고, 두 쪽의 꼴은 tests/contract/finals.test.ts 가 맞춰 본다.
import * as v from 'valibot';

export type FinalRow = {
	id: string;
	name: string;
	/** 보관한 때(UTC) */
	made: string;
	/** 보관할 때의 id 와 제목. exists 는 그 id 의 덱이 지금 라이브에 있는지다 */
	deck: { id: string; title: string; exists: boolean };
	slides: number;
	stops: number;
	/** 구운 HTML 의 바이트 수 */
	size: number;
	cover: boolean;
	/** final.json 의 태그. 이름 바꾸기와 지우기의 If-Match 다 */
	etag: string;
};

/** 새것이 먼저다. unreadable 은 폴더는 있으나 기록이나 파일이 맞지 않아 열 수 없는 최종본이다 */
export type FinalListJson = { writable: boolean; finals: FinalRow[]; unreadable: { id: string; message: string }[] };

/**
 * 보관 요청의 답. checking 이면 지금 저장된 덱으로 구운 파일이 아직 없으므로 잠시 뒤 같은 요청을 다시 보낸다. sha256 은 거절한 까닭이
 * 걸린 구운 파일의 해시이고, 그것을 anyway 로 다시 보내면 그 파일을 그대로 보관한다. 없으면 보관할 수 없다. stops 는 1부터 센 정지 자리다
 */
export type KeepAnswer =
	| { state: 'kept'; final: FinalRow }
	| { state: 'checking' }
	| { state: 'refused'; code: 'differs' | 'placeholder' | 'failed' | 'empty' | 'too-large'; message: string; stops?: number[]; sha256?: string };

const Count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const RowShape = v.object({
	id: v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/)),
	name: v.string(),
	made: v.pipe(v.string(), v.isoTimestamp()),
	deck: v.object({ id: v.string(), title: v.string(), exists: v.boolean() }),
	slides: Count,
	stops: Count,
	size: Count,
	cover: v.boolean(),
	etag: v.pipe(v.string(), v.regex(/^"[0-9a-f]{64}"$/))
});
const ListShape = v.object({
	writable: v.boolean(),
	finals: v.array(RowShape),
	unreadable: v.array(v.object({ id: v.string(), message: v.string() }))
});
const KeepShape = v.variant('state', [
	v.object({ state: v.literal('kept'), final: RowShape }),
	v.object({ state: v.literal('checking') }),
	v.object({
		state: v.literal('refused'),
		code: v.picklist(['differs', 'placeholder', 'failed', 'empty', 'too-large']),
		message: v.string(),
		stops: v.optional(v.array(v.pipe(v.number(), v.safeInteger(), v.minValue(1)))),
		sha256: v.optional(v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)))
	})
]);

/** 받은 목록을 읽는다. 꼴이 틀리면 null 이다. 모르는 칸은 버린다 */
export function readFinalList(value: unknown): FinalListJson | null {
	const parsed = v.safeParse(ListShape, value);
	if (!parsed.success) return null;
	// 읽은 값은 목록의 꼴에 맞는다. 둘이 어긋나면 여기서 타입 검사가 실패한다
	const list: FinalListJson = parsed.output;
	return list;
}

/** 이름을 바꾸거나 되돌린 답에서 최종본 하나를 읽는다. 꼴이 틀리면 null 이다 */
export function readFinal(value: unknown): FinalRow | null {
	const parsed = v.safeParse(v.object({ final: RowShape }), value);
	return parsed.success ? parsed.output.final : null;
}

/** 보관 요청의 답을 읽는다. 저장 자체의 실패({ message }만 있는 답)와 꼴이 틀린 답은 null 이다 */
export function readKeepAnswer(value: unknown): KeepAnswer | null {
	const parsed = v.safeParse(KeepShape, value);
	if (!parsed.success) return null;
	const answer: KeepAnswer = parsed.output;
	return answer;
}
