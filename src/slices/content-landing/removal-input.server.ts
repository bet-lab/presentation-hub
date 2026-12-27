/** 여러 자료를 한 번에 지우거나 그 커밋을 되돌리는 요청을 읽고, 답을 잃은 화면에 삭제했는지 알려 준다. 애셋과 장면이 같은 본문을 쓴다. */
import * as v from 'valibot';
import { bindCheckout, type Checkout } from './checkout.server.ts';
import { readOnly, type ResourceAccess } from './resource-access.server.ts';
import { decode, jsonHeaders, limitedBody, refused, responseHeaders } from './write-request.server.ts';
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

/**
 * JSON이 아니거나 같은 칸을 두 번 적은 덱의 경로다. JSON.parse는 두 번 적은 칸의 앞쪽 값을 버린다. 어느 쪽이 맞는지 알 수 없으므로, 이런 덱이
 * 있으면 쓰는 곳이 없다고 하지 않는다.
 */
export const unreadDeck = (decks: readonly { path: string; bytes: Uint8Array }[]): string | null =>
	decks.find(({ bytes }) => !uniqueLibraryFields(decode(bytes) ?? ''))?.path ?? null;
export const unreadMessage = (path: string) => '읽지 못한 파일이 있어 삭제하지 않았습니다: ' + path;

/** 같은 삭제를 다시 하라는 것이 아니라 앞의 삭제를 마쳤는지만 묻는 요청이다. 화면은 답을 잃은 뒤에 이 머리글을 붙여 보낸다. */
export const asksRemoval = (request: Request) => request.headers.get('x-hub-removal-check') === '1';

/**
 * 앞의 삭제를 마쳤으면 그 커밋을, 아니면 412를 답한다. 아무것도 지우지 않는다. 그 사이 다른 창이 되돌린 자료를 자동으로 보낸 요청이 또 지우면 안
 * 되기 때문이다. 쓰기 큐에 서므로 도는 중인 삭제가 끝난 뒤의 판에서 찾는다. 그 판을 읽을 수 없으면 412가 아닌 답으로 결과를 모른다고 알린다.
 */
export function answerRemoval(
	access: ResourceAccess, request: Request, name: string | undefined, find: (site: Checkout, head: string) => Promise<string | null>
): Promise<Response> {
	return access.read(request, name, {
		kind: 'removal-check', readOnly: async () => readOnly(),
		committed: async ({ writer, head }) => {
			const commit = await find(await bindCheckout(writer), head);
			return commit ? Response.json({ commit }, { headers: responseHeaders() }) : refused(412, '삭제되지 않았습니다. 목록을 확인해 주세요.');
		}
	});
}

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
