/** 목록과 개별 파일의 HTTP 응답. 요청 본문과 경로는 저장 때와 같은 파일 판독기로 확인한다. */
import * as v from 'valibot';
import { placeSchema, type RequestPlaceJson } from './place.wire.ts';
import {
	continued, formatRequest, parseRequestPath, readRequest, requestPath,
	type RequestIssueJson, type RequestJson, type RequestLocationJson, type RequestTargetJson
} from './request.wire.ts';

/** 요청함에 표시할 이름과 비교에만 쓰는 식별값이다. */
export type RequestPerson = v.InferOutput<typeof account>;

/** 요청 파일과 그 파일을 조회할 때의 표시 정보다. 표시 정보는 저장 본문에 넣지 않는다. */
export type RequestRow = {
	requester?: RequestPerson | v.InferOutput<typeof legacy> | null;
	lastEditor?: RequestPerson;
	recentEdit?: 'slide' | 'deck';
	workspace: string | null;
	file: string;
	deck: string | null;
	id: string | null;
	etag: string;
	raw: string;
	request: RequestJson | null;
	issues: RequestIssueJson[];
	/** 대상을 사람이 부르는 이름. 대상이 없어졌으면 null이다 */
	place?: RequestPlaceJson | null;
	/** 저장 직후 목록에서 그림을 대조할 때까지만 화면이 붙인다. */
	checkingPlace?: true;
};
export type RequestDraft = { deck: string | null; target: RequestTargetJson; text: string };
/** more는 완료한 요청을 다시 열 때 더 필요한 점이다. 서버가 이전 답과 함께 요청 글 뒤에 잇는다. */
export type RequestChange = { status: 'open' | 'doing' } | { status: 'open'; more: string } | { status: 'done'; reply: string };
export type RequestOutcome =
	| { ok: true; request: RequestJson; etag: string }
	| { ok: false; status: number; message: string; issues: RequestIssueJson[]; unknown: boolean };

const nullableName = v.nullable(v.string());
const tag = v.pipe(v.string(), v.regex(/^"[a-f0-9]{64}"$/));
const issue = v.object({ file: v.string(), path: v.string(), rule: v.string(), message: v.string() });
const error = v.object({ message: v.string(), issues: v.optional(v.array(issue), []) });
const location = v.strictObject({ deck: nullableName, id: v.string() });
// 계정에는 출처를 받지 않는다. 출처가 빠진 옛 식별값이나 모르는 출처를 계정으로 해석하지 않는다.
const displayName = v.pipe(v.string(), v.nonEmpty(), v.check((name) => name.trim() === name && !/[\p{C}<>@]/u.test(name)));
const account = v.object({
	id: v.pipe(v.string(), v.regex(/^[a-zA-Z0-9_-]+$/)), name: displayName, source: v.optional(v.never())
});
const legacy = v.object({
	id: v.pipe(v.string(), v.regex(/^legacy:[a-f0-9]{64}$/)), name: displayName, source: v.picklist(['git', 'assigned'])
});
// 이전 서버나 일부 표시 정보의 실패는 요청 파일의 판독을 막지 않는다.
const listing = v.object({
	viewer: v.optional(v.fallback(v.nullable(account), null), null),
	workspace: nullableName, writable: v.boolean(), canCreate: v.optional(v.boolean()), held: v.boolean(),
	requests: v.array(v.object({
		requester: v.optional(v.fallback(v.nullable(v.union([account, legacy])), null)),
		lastEditor: v.fallback(v.optional(account), undefined),
		recentEdit: v.fallback(v.optional(v.picklist(['slide', 'deck'])), undefined),
		file: v.string(), deck: nullableName, id: nullableName, etag: tag, raw: v.string(),
		request: v.unknown(), issues: v.array(issue), place: v.optional(v.nullable(placeSchema), null)
	}))
});

/** 문자열 안의 콜론을 빼고 세면 JSON.parse가 같은 이름의 칸을 하나로 합쳤는지 알 수 있다. */
function fields(text: string) {
	let count = 0;
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		if (quoted && text[i] === '\\') i++;
		else if (text[i] === '"') quoted = !quoted;
		else if (!quoted && text[i] === ':') count++;
	}
	return count;
}

function json(text: string): unknown {
	const raw: unknown = JSON.parse(text);
	if (fields(text) !== fields(JSON.stringify(raw))) throw new Error('요청 파일에 중복된 칸이 있습니다.');
	return raw;
}

async function body(response: Response) {
	const bytes = await response.arrayBuffer();
	return json(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
}

/** 요청과 덱이 바뀐 것을 알리는 주소다. 라이브의 workspace는 null이다. */
export function eventsUrl(base: string, workspace: string | null) {
	return base + (workspace === null ? '' : '/w/' + encodeURIComponent(workspace)) + '/events';
}

/** base는 허브를 둔 폴더의 주소다. 라이브의 workspace는 null이다. */
export function requestsUrl(base: string, workspace: string | null) {
	return base + '/api' + (workspace === null ? '' : '/w/' + encodeURIComponent(workspace)) + '/requests';
}


export function requestUrl(base: string, workspace: string | null, { deck, id }: RequestLocationJson) {
	const folder = deck === null ? '/library/' : '/decks/' + encodeURIComponent(deck) + '/';
	return requestsUrl(base, workspace) + folder + encodeURIComponent(id);
}

export function requestNotice(data: string) {
	try {
		const item = v.parse(location, json(data));
		return requestPath(item.deck, item.id);
	} catch {
		return null;
	}
}

/** 해석이 안 되는 파일은 서버의 원문과 진단을 함께 보존한다. 대상만 없어진 줄은 본문도 남긴다. */
function readRow(workspace: string | null, row: v.InferOutput<typeof listing>['requests'][number]): RequestRow | null {
	const { file, deck, id, raw, issues } = row;
	const path = parseRequestPath(file);
	if ((path?.deck ?? null) !== deck || (path?.id ?? null) !== id || issues.some((problem) => problem.file !== file)) return null;
	if (row.request === null && issues.length) return { ...row, workspace, request: null };
	const request = readRequest(file, json(raw));
	const listed = readRequest(file, row.request);
	if (!request.ok || !listed.ok || formatRequest(request.value) !== formatRequest(listed.value)) return null;
	return { ...row, workspace, request: request.value };
}

/** 요청 id 1개가 여러 덱에 있을 수 있다. 바뀌지 않은 줄은 열려 있는 답과 초점을 위해 그대로 돌려준다. */
export async function readList(response: Response, workspace: string | null, previous: readonly RequestRow[]) {
	const data = v.parse(listing, await body(response));
	if (data.workspace !== workspace) return null;
	const old = new Map(previous.map((row) => [row.file, row]));
	// 이름과 자리는 요청 파일이 그대로여도 덱이나 참고가 바뀌면 달라진다.
	const seenAs = ({ issues, place, requester, lastEditor, recentEdit }: RequestRow) => JSON.stringify([issues, place, requester, lastEditor, recentEdit]);
	const seen = new Set<string>();
	const requests: RequestRow[] = [];
	for (const raw of data.requests) {
		const row = readRow(workspace, raw);
		if (!row || seen.has(row.file)) return null;
		seen.add(row.file);
		const before = old.get(row.file);
		requests.push(before && !before.checkingPlace && before.etag === row.etag && before.raw === row.raw &&
			seenAs(before) === seenAs(row) ? before : row);
	}
	const same = previous.length === requests.length && requests.every((row, i) => previous[i] === row);
	// 권한만 바뀐 목록도 이전 값에 덧씌운다. 이번에 빠진 canCreate는 undefined로 지운다.
	return { viewer: data.viewer?.id === 'local' ? null : data.viewer, writable: data.writable, canCreate: data.canCreate, held: data.held, requests: same ? previous : requests };
}

export function failure(message: string, status = 0, unknown = false, issues: RequestIssueJson[] = []) {
	return { ok: false as const, message, status, unknown, issues };
}

/** 서버가 까닭을 주지 않은 답에 붙이는 글. 덧붙여 보일 것이 없다. */
export const unexplained = '요청을 처리하지 못했습니다.';

export async function problem(response: Response, writing: boolean) {
	const parsed = v.safeParse(error, await body(response).catch(() => null));
	const unknown = writing && response.status >= 500;
	const fallback = unknown ? '저장 결과를 확인할 수 없습니다. 요청 목록을 확인해 주세요.' : unexplained;
	return parsed.success
		? failure(parsed.output.message, response.status, unknown, parsed.output.issues)
		: failure(fallback, response.status, unknown);
}

/** POST는 서버가 발급한 id·시각을 받는다. PUT에서는 원래 글·대상과 보낸 상태·답도 함께 대조한다. */
export async function outcome(
	response: Response, address: RequestLocationJson | RequestDraft, sent?: { body: string; old?: RequestJson }
) {
	const etag = response.headers.get('etag');
	if (!v.is(tag, etag)) return null;
	const raw = await body(response);
	const id = 'id' in address ? address.id : v.parse(v.object({ id: v.string() }), raw).id;
	const file = requestPath(address.deck, id);
	if (!file) return null;
	const result = readRequest(file, raw);
	if (!result.ok) return null;
	const request = result.value;
	if (sent) {
		const { more, ...input } = v.parse(v.record(v.string(), v.unknown()), json(sent.body));
		const { old } = sent;
		const expected = readRequest(file, old
			? { id, at: old.at, target: old.target, text: typeof more === 'string' ? continued(old.text, old.reply ?? '', more) : old.text, ...input }
			: { id, at: request.at, target: input.target, text: input.text, status: 'open' });
		if (!expected.ok || formatRequest(expected.value) !== formatRequest(request)) return null;
	}
	return { ok: true as const, request, etag };
}
