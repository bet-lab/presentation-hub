/** 요청의 발급·답변은 기존 쓰기 큐에서 현재 파일과 같은 판의 대상을 확인한 뒤 한 파일만 커밋한다. */
import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { editorAccount, type EditorAccount } from '../../platform/editor-account.server.ts';
import { gitText } from '../../platform/git.server.ts';
import { bindCheckout } from './checkout.server.ts';
import { commandRepositoryId } from './command-checkout.server.ts';
import { REPLY_RESPONSE_BYTES } from './command-reply.wire.ts';
import { readTransferFiles } from './committed-files.server.ts';
import type { Place as HistoryPlace } from './deck-history.server.ts';
import type { ManagedExperiment } from './experiment-owner.server.ts';
import { localCommand, reject } from './experiment-request.server.ts';
import type { createExperimentService } from './experiment-service.server.ts';
import { validWorkspace } from './library.wire.ts';
import type { DeckSavePorts, JsonValue, LibraryFile, RequestChange, RequestPorts, RequestRow, SourceIssue } from './ports.ts';
import { inboxTrailer, requestInbox } from './request-inbox.server.ts';
import { requestCommand, requestInput, type RequestCommandJson } from './request-input.wire.ts';
import { createRequestWithdrawal } from './request-withdrawal.server.ts';
import { readOnly, type ResourceAccess } from './resource-access.server.ts';
import { openWriteTransaction, type WriteTransaction } from './transaction.server.ts';
import type { WriteReport } from './write.wire.ts';
import type { WriterCheckout } from './writer-guard.server.ts';
import { decode, fileTag, jsonHeaders, limitedBody, refused, responseHeaders, stale } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';

type Target = { name?: string; deck?: string | null; id?: string };
type Site = { writer: WriterCheckout; tx: WriteTransaction; head: string };
/** 읽을 커밋과, 그 커밋 위에 파일 하나를 저장하는 길이다. */
type Place = { writer: WriterCheckout; head: string; save(change: LibraryFile, message: string): Promise<WriteReport> };
/** 파일로 고치는 실험에 저장하는 길이다. */
type Experiments = Pick<ReturnType<typeof createExperimentService>, 'byName' | 'recover' | 'settle' | 'put'>;
/** 등록과 본문 수정에만 보낸 사람의 헤더를 쓴다. */
type Destination = { name?: string; deck: string | null; id: string; picture?: string; editor?: Headers; takeSignal?: AbortSignal };
/** 라이브에서만 Git을 열고, 수동 작업 사본도 그 저장소의 등록된 판을 읽는다. */
type Inbox = { live: string; commonDir(): Promise<string | undefined>; difference?: DeckSavePorts['difference'] };
type InboxPlace = HistoryPlace & { commonDir: string };
/** 원문과 별도로 요청함에만 덧붙일 정보다. */
type Personal = { viewer: EditorAccount | null; details: Awaited<ReturnType<typeof requestInbox>> };
const limit = 64 * 1024;
const missing = () => refused(404, '요청을 찾지 못했습니다.');
const badInput = () => refused(400, '요청의 형식과 칸을 확인하세요.');
const unavailable = () => refused(503, '요청의 저장 결과를 확인할 수 없습니다.');
const cancelled = () => refused(409, '명령과 연결이 끊겨 요청을 받지 않았습니다.');
const paused = () => refused(409, '작업 사본의 변경과 중단 기록을 먼저 확인하세요.');
/** 일반 충돌과 달리 열려 있는 발표를 새로 불러야 한다. 발표 화면은 이 규칙을 보고 초안 안내를 붙인다. */
const pictureConflict = (file: string, message: string) => Response.json({
	message: message + ' 발표를 다시 열고 대상을 다시 가리켜 주세요.',
	issues: [{ file, path: '/picture', rule: 'request-picture', message }]
}, { status: 409, headers: responseHeaders() });
/** 요청을 그대로 둔 채 다시 고를 수 있도록 가리킨 물체가 달라진 까닭을 첫 문장에도 남긴다. */
const invalid = (issues: SourceIssue[]) => Response.json({
	message: issues.find(({ rule, path }) => rule === 'request-target' && path.endsWith('/object/from'))?.message ?? '요청과 대상을 확인하세요.', issues
}, {
	status: 422, headers: responseHeaders()
});

function condition(request: Request) {
	const tag = request.headers.get('if-match');
	if (tag === null) return refused(428, '먼저 요청을 읽고 확인하세요.');
	return /^"[0-9a-f]{64}"$/.test(tag) && !request.headers.has('if-none-match') ? tag : stale();
}

/** 새 요청만 받는 사본에서는 기존 요청을 고칠 권한과 구별해 canCreate를 보낸다. */
type RequestAccess = { writable: boolean; held: boolean; canCreate?: boolean };

/** 개별 파일은 항상 원본 바이트로, 목록은 조회할 때의 권한과 이벤트 판으로 보낸다. */
function show(
	workspace: string | null, state: RequestAccess, path: string | null, files: readonly LibraryFile[], rows: RequestRow[],
	personal?: Personal, headers = responseHeaders()
) {
	if (path) {
		const source = files.find((file) => file.path === path);
		return source ? new Response(Buffer.from(source.bytes), { headers: responseHeaders(fileTag(source.bytes)) }) : missing();
	}
	const requests = rows.map((row, i) => {
		const { bytes } = files[i];
		return { ...row, ...personal?.details[i], etag: fileTag(bytes), raw: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) };
	});
	return Response.json({ workspace, ...state, requests, ...(personal && { viewer: personal.viewer }) }, { headers });
}

const place = ({ writer, tx, head }: Site, { validate }: ResourceAccess): Place => ({
	writer, head, save: (change, message) => tx.save({ expected: head, changes: [change], message, validate })
});
/** 파일로 고치는 실험에는 자동 저장처럼 내용 전체를 검사하지 않고 저장한다. 그 검사는 라이브에 반영할 때 한다. */
const filesPlace = (tree: ManagedExperiment, head: string, { put }: Experiments): Place => ({
	writer: tree, head, save: (change, message) => put(tree, head, [change], message)
});

/** 같은 기기의 명령은 큰 요청을 응답에 싣지 않고 이 커밋에서 원문을 꺼내 태그를 대조한다. */
function commandResult(state: 'read' | 'saved', head: string, request: NonNullable<RequestRow['request']>, bytes: Uint8Array) {
	const body = JSON.stringify({ state, head, request });
	const headers = responseHeaders(fileTag(bytes));
	return Buffer.byteLength(body) > REPLY_RESPONSE_BYTES
		? Response.json({ state, head, source: 'commit' }, { headers })
		: new Response(body, { headers });
}

/** 요청 하나를 읽거나 저장한다. 대상 자체의 오류를 먼저 알리고, 그 뒤 표시와 그림을 저장할 판에서 대조한다. */
async function processFile(
	access: ResourceAccess, ports: RequestPorts, site: Place, target: Destination, patch: RequestChange | null,
	tag: string | null, command?: RequestCommandJson
) {
	const { writer, head } = site;
	const { name, deck, id } = target;
	const path = ports.path(deck, id);
	if (!path) return missing();
	const creating = patch && 'target' in patch;
	const files = await readTransferFiles(await bindCheckout(writer), head, 'requests');
	const source = files.requests.find((file) => file.path === path);
	if (creating && source) return stale();
	if (!creating && !source) return missing();
	if (tag && (!source || tag !== fileTag(source.bytes))) return stale();
	if (!patch) {
		const rows = await ports.read(name ?? null, files);
		const row = rows.find((entry) => entry.file === path);
		if (!row || !source) return missing();
		if (!row.request) return invalid(row.issues);
		return commandResult('read', head, row.request, source.bytes);
	}
	const next = await ports.change(name ?? null, files, path, patch);
	if (!next.ok) return invalid(next.issues);
	if (command?.action === 'reply' && next.bytes && next.previousStatus === 'done' && !command.replace) {
		return refused(409, '기존 답을 바꾸거나 지우려면 --replace를 붙이세요.');
	}
	if (target.picture !== undefined) {
		const at = next.request.target;
		if (!deck || !at || typeof at !== 'object' || !('segment' in at) || typeof at.segment !== 'string'
			|| !('marks' in at) || !Array.isArray(at.marks) || !at.marks.length) return badInput();
		const file = files.decks.find(({ path }) => path === `decks/${deck}/deck.json`);
		const current = file && await ports.picture?.(name ?? null, deck, new TextDecoder().decode(file.bytes), at.segment).catch(() => null);
		if (!current) return pictureConflict(path, '저장된 그림을 확인할 수 없습니다.');
		if (current !== target.picture) return pictureConflict(path, '발표를 연 뒤 그림이 바뀌었습니다.');
	}
	let saved = head;
	if (next.bytes) {
		const title = (creating ? '요청 등록 ' : 'text' in patch ? '요청 글 수정 ' : patch.more === undefined ? '요청 상태와 답 저장 ' : '요청 다시 열기 ') + id;
		const trailer = 'text' in patch && target.editor ? inboxTrailer(creating ? 'request' : 'edit', target.editor, writer.commonDir) : '';
		// 쓰기 차례나 파일 검사를 기다리다 끊긴 받기가 뒤늦게 진행 중으로 남지 않게 한다. 시작한 저장은 끝까지 마친다.
		if (target.takeSignal?.aborted) return cancelled();
		const report = await site.save({ path, bytes: next.bytes }, title + trailer);
		if (report.problem === 'journal' || (report.problem && report.head !== head)) return unavailable();
		const result = access.complete(head, report, name);
		if (!result.ok) return result;
		saved = report.head;
		if (name === undefined) ports.changed({ deck, id });
		else ports.workspaceChanged(name, { deck, id });
	}
	const bytes = next.bytes ?? source?.bytes;
	if (!bytes) return unavailable();
	if (command) return commandResult('saved', saved, next.request, bytes);
	return Response.json(next.request, { status: creating ? 201 : 200, headers: responseHeaders(fileTag(bytes)) });
}

/** 에이전트가 고치던 파일부터 자동 저장과 똑같이 저장한다. 요청과 답은 그 내용 위의 커밋이 된다. */
async function settled(tree: ManagedExperiment, { recover, settle }: Experiments): Promise<{ commit: string } | Response> {
	const catchup = await recover(tree);
	if (catchup?.active || catchup?.problem) return paused();
	// 중단된 저장이 남아 있으면 그것부터 풀어야 한다. 아직 무엇이 저장됐는지 모른다
	if ((await (await openWriteTransaction(tree)).inspect()).problem === 'journal') return unavailable();
	const saved = await settle(tree);
	return 'message' in saved ? refused(409, saved.message) : saved;
}

/** 명령의 root는 서버가 고른 폴더와 대조할 때만 사용한다. CLI가 가리킨 폴더를 직접 열지 않는다. */
const sentFrom = ({ branch, root, repository }: RequestCommandJson, writer: WriterCheckout) =>
	root === writer.root && branch === writer.branch && repository === commandRepositoryId(writer.commonDir);

/** 명령이 읽거나 답할, 파일로 고치는 실험의 자리다. */
async function commandPlace(tree: ManagedExperiment, command: RequestCommandJson, experiments: Experiments): Promise<Place | Response> {
	if (!sentFrom(command, tree)) return readOnly();
	if (command.action === 'reply') {
		const saved = await settled(tree, experiments);
		return saved instanceof Response ? saved : filesPlace(tree, saved.commit, experiments);
	}
	// 고치던 파일이 있어도 요청은 마지막 커밋에서 읽는다. 답하기 직전에 그 파일을 저장한다.
	const { head, problem } = await (await openWriteTransaction(tree)).inspect();
	return problem === 'journal' ? unavailable() : filesPlace(tree, head, experiments);
}

/** 명령 결과를 잃었으면 새 요청을 보내지 않고 파일과 HEAD를 확인한다. */
async function commandResponse(result: Response) {
	if (result.ok) return result;
	if (result.status >= 500) return Response.json({
		state: 'unknown', code: 'recovery-needed', message: '저장 결과를 확인하지 못했습니다. 요청 파일과 HEAD를 확인하세요.'
	}, { status: 503, headers: responseHeaders() });
	const problem = await result.json();
	return reject('request', problem.message, result.status);
}

/** 접근 검사에서 고른 폴더가 라이브의 등록 한 곳과 일치할 때만 그 HEAD를 쓴다. 분리된 HEAD도 마찬가지다. */
async function readOnlyPlace(root: string, inbox: Inbox): Promise<InboxPlace | null> {
	const commonDir = await inbox.commonDir();
	if (!commonDir || realpathSync.native(root) !== root || realpathSync.native(commonDir) !== commonDir) return null;
	const marker = join(root, '.git');
	const info = lstatSync(marker);
	if (marker === commonDir ? !info.isDirectory() : !info.isFile() || info.nlink !== 1) return null;
	const listing = await gitText(inbox.live, ['worktree', 'list', '--porcelain', '-z']);
	const matches = listing.split('\0\0').filter((block) => block.startsWith('worktree ' + root + '\0'));
	if (matches.length !== 1) return null;
	const lines = matches[0].split('\0');
	const head = /^HEAD ([0-9a-f]{40}|[0-9a-f]{64})$/.exec(lines[1])?.[1];
	if (!head || lines.some((line) => line.startsWith('prunable'))) return null;
	return { root: inbox.live, head, commonDir };
}

/** 승인된 저장 경로와 같은 판에서만 요청함의 이력을 읽는다. */
export function createRequestService(access: ResourceAccess, inbox: Inbox, ports?: RequestPorts, experiments?: Experiments) {
	const withdrawal = ports && createRequestWithdrawal(access, ports);
	/** 요청함의 GET만 판을 고정한 뒤 쓰기 큐 밖에서 이력을 읽는다. */
	async function requests(request: Request, { name, deck = null, id }: Target) {
		if (!ports || !withdrawal || !validWorkspace(name)) return missing();
		const path = id === undefined ? null : ports.path(deck, id);
		if (id !== undefined && !path) return missing();
		const workspace = name ?? null;
		if (request.method === 'GET' || request.method === 'HEAD') {
			const { sameRequest, matchesEdit } = ports;
			const accessOnly = !path && new URL(request.url).searchParams.get('access') === '1';
			const personal = !accessOnly && !path && request.method === 'GET' && new URL(request.url).searchParams.get('inbox') === '1';
			let finish: ((headers: Headers) => Promise<Response>) | undefined;
			/** 큐 안에서는 원문과 이벤트 판을 확보하고 이력만 뒤로 미룬다. */
			function snapshot(state: RequestAccess, files: readonly LibraryFile[], rows: RequestRow[], place: InboxPlace | null) {
				if (!personal || request.signal.aborted) return show(workspace, state, path, files, rows);
				finish = async (headers) => {
					const viewer = editorAccount(request.headers, place?.commonDir, state.writable ? 'create' : 'read');
					const details = await requestInbox(place, rows, viewer, { sameRequest, matchesEdit }, inbox.difference);
					return show(workspace, state, null, files, rows, { viewer, details }, headers);
				};
				return new Response(null, { headers: responseHeaders() });
			}
			const response = await access.read(request, name, {
				kind: 'requests',
				resource: 'requests',
				revision: path || accessOnly ? undefined : () => name === undefined ? ports.eventRevision?.() : ports.workspaceEventRevision?.(name),
				readOnly: async (root, owner) => {
					const state = { writable: false, held: false, ...(owner === 'files' && experiments && { canCreate: true }) };
					if (accessOnly) return Response.json(state, { headers: responseHeaders() });
					const place = personal ? await readOnlyPlace(root, inbox).catch(() => null) : null;
					const { requests, rows } = await ports.folder(workspace, root, path ? undefined : 'HEAD');
					return snapshot(state, requests, rows, place);
				},
				committed: async ({ writer, head }, { writable, held }) => {
					const state = { writable, held: held !== null };
					if (accessOnly) return Response.json(state, { headers: responseHeaders() });
					const files = await readTransferFiles(await bindCheckout(writer), head, 'requests');
					const rows = path || !files.requests.length ? [] : await ports.read(workspace, files, { root: writer.root, head });
					const result = snapshot(state, files.requests, rows, { root: writer.root, head, commonDir: writer.commonDir });
					return path ? withdrawal.mark(name, path, result) : result;
				}
			});
			return response.ok && finish ? finish(response.headers) : response;
		}
		if (id !== undefined && path) {
			if (request.method === 'DELETE') return withdrawal.withdraw(request, { name, deck, id, path });
			if (request.method === 'POST') return withdrawal.restore(request, { name, deck, id, path });
		}
		if (request.method !== (path ? 'PUT' : 'POST')) return refused(405, '허용하지 않는 요청입니다.');
		const problem = jsonHeaders(request, access.localOrigin);
		if (problem) return problem;
		const tag = path ? condition(request) : null;
		if (tag instanceof Response) return tag;
		const bytes = await limitedBody(request, limit);
		if (bytes instanceof Response) return bytes;
		const text = decode(bytes);
		if (!text || !uniqueLibraryFields(text)) return badInput();
		const raw: JsonValue = JSON.parse(text);
		const input = requestInput(raw, !path);
		if (!input) return badInput();
		if (!('deck' in input)) return access.write(name, ['requests'], async (site) => id === undefined ? badInput()
			: processFile(access, ports, place(site, access), { name, deck, id, editor: request.headers }, input, tag));
		if (!raw || typeof raw !== 'object' || !('target' in raw)) return badInput();
		if (raw.target && typeof raw.target === 'object' && 'reference' in raw.target) {
			return refused(422, '라이브 참고 표시는 비교 화면에서 실험과 라이브를 함께 확인한 뒤 남겨 주세요.');
		}
		const created: Destination = { name, deck: input.deck, id: randomUUID(), picture: input.picture, editor: request.headers };
		const patch = { text: input.text, target: raw.target };
		const create = (site: Place) => processFile(access, ports, site, created, patch, null);
		return access.write(name, ['requests'], (site) => create(place(site, access)), experiments && (async (tree) => {
			const saved = await settled(tree, experiments);
			return saved instanceof Response ? saved : create(filesPlace(tree, saved.commit, experiments));
		}));
	}

	async function requestReply(request: Request) {
		const command = await localCommand(request, access.localOrigin, requestCommand, limit);
		if (command instanceof Response) return command;
		if (!ports) return commandResponse(readOnly());
		const tag = command.action === 'reply' ? condition(request) : null;
		if (tag instanceof Response) return commandResponse(tag);
		const { branch, deck, id } = command;
		const name = branch === 'main' ? undefined : branch;
		const patch = command.action === 'read' ? null : {
			status: command.status, ...(command.reply !== undefined && { reply: command.reply })
		};
		const takeSignal = command.action === 'reply' && command.status === 'doing' ? request.signal : undefined;
		let opened = false;
		const run = (site: Place | Response) => {
			if (site instanceof Response) return site;
			opened = true;
			return processFile(access, ports, site, { name, deck, id, takeSignal }, patch, tag, command);
		};
		// 허브가 맡은 실험은 화면에서 답한다
		const result = await access.write(name, ['requests'], async (site) =>
			name === undefined && sentFrom(command, site.writer) ? run(place(site, access)) : readOnly(),
		experiments && (async (tree) => takeSignal?.aborted ? cancelled() : run(await commandPlace(tree, command, experiments))));
		// 없는 실험을 없는 요청으로 알리면 명령이 요청자가 거둔 것으로 읽는다
		return commandResponse(result.status === 404 && !opened ? readOnly() : result);
	}
	return { requests, requestReply };
}
