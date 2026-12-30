import * as v from 'valibot';

export const HUB_REQUEST_PATH = '/api/hub/request';
export const REPLY_BYTES = 64 * 1024;

export const REPLY_RESPONSE_BYTES = 4 * REPLY_BYTES;

export type ReplyUpdate = { status: 'open' | 'doing' } | { status: 'done'; reply: string };
export type ReplyCommandJson = {
	branch: string;
	repository: string;
	root: string;
	deck: string | null;
	id: string;
} & ({ action: 'read' } | ({ action: 'reply'; replace?: true } & ReplyUpdate));

const Text = v.pipe(v.string(), v.nonEmpty());
const Head = v.pipe(Text, v.regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/), v.check((id) => !/^0+$/.test(id)));
// readCommandBody가 JSON으로 해석한 본문이다. 파일의 칸은 배선으로 받은 요청 해석기가 검사한다.
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
const RecordJson = v.custom<Record<string, Json>>((raw) => typeof raw === 'object' && raw !== null && !Array.isArray(raw));
const Result = v.union([
	v.strictObject({ state: v.picklist(['read', 'saved']), head: Head, source: v.literal('commit') }),
	v.strictObject({ state: v.picklist(['read', 'saved']), head: Head, request: RecordJson }),
	v.strictObject({ state: v.picklist(['rejected', 'unknown']), code: Text, message: Text })
]);

export function readReplyResponse(raw: unknown) {
	const parsed = v.safeParse(Result, raw);
	return parsed.success ? parsed.output : null;
}
