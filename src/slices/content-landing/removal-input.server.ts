/** 여러 자료를 한 번에 지우거나 그 커밋을 되돌리는 요청을 읽는다. 애셋과 장면이 같은 본문을 쓴다. */
import * as v from 'valibot';
import { decode, jsonHeaders, limitedBody, refused } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';

const BODY_LIMIT = 256 * 1024;
/** 한 번에 지울 수 있는 수다. 한 목록에 쌓이는 자료보다 넉넉하게 둔다. */
const MOST = 1000;
/** tag는 화면이 본 판의 태그다. 그 뒤에 바뀐 자료는 지우지 않는다. */
export type Chosen = { id: string; tag: string };

const ChosenShape = v.strictObject({ id: v.string(), tag: v.pipe(v.string(), v.regex(/^"[0-9a-f]{64}"$/)) });
const RemovalShape = v.union([
	v.strictObject({
		remove: v.pipe(v.array(ChosenShape), v.minLength(1), v.maxLength(MOST), v.check((rows) => new Set(rows.map(({ id }) => id)).size === rows.length))
	}),
	v.strictObject({ undelete: v.pipe(v.string(), v.regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)) })
]);

/** 쓰는 곳이 있어 모두 남겼을 때의 글이다. used는 자료의 이름과, 그것을 쓰는 곳의 이름이다. */
export const usedMessage = (used: readonly (readonly [name: string, users: string])[]) =>
	'쓰는 곳이 있어 삭제하지 않았습니다. ' + used.map(([name, users]) => `「${name}」(${users})`).join(', ');

/** 같은 칸을 두 번 적었거나 꼴이 틀리면 message로 거절한다. id의 꼴은 자료마다 다르므로 받은 쪽이 본다. */
export async function removalInput(request: Request, localOrigin: string | undefined, message: string) {
	const problem = jsonHeaders(request, localOrigin);
	if (problem) return problem;
	const body = await limitedBody(request, BODY_LIMIT);
	if (body instanceof Response) return body;
	const text = decode(body);
	const parsed = text !== null && uniqueLibraryFields(text) ? v.safeParse(RemovalShape, JSON.parse(text)) : null;
	return parsed?.success ? parsed.output : refused(400, message);
}
