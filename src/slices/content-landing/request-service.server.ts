/** 요청의 발급·답변은 기존 쓰기 큐에서 현재 파일과 같은 판의 대상을 확인한 뒤 한 파일만 커밋한다. */
import { randomUUID } from 'node:crypto';
import { catchupActive } from './catchup.server.ts';
import { bindCheckout } from './checkout.server.ts';
import { commandRepositoryId } from './command-checkout.server.ts';
import { readTransferFiles } from './committed-files.server.ts';
import { dropPending } from './drop.server.ts';
import { mediaPending } from './experiment-media.server.ts';
import type { ExperimentOwner } from './experiment-owner.server.ts';
import { localCommand, reject } from './experiment-request.server.ts';
import { validWorkspace } from './library.wire.ts';
import type { JsonValue, LibraryFile, RequestChange, RequestPorts, RequestRow, SourceIssue } from './ports.ts';
import { requestCommand, requestInput, type RequestCommandJson } from './request-input.wire.ts';
import { createRequestWithdrawal } from './request-withdrawal.server.ts';
import { readOnly, type Access, type ResourceAccess } from './resource-access.server.ts';
import { openWriteTransaction, type WriteTransaction } from './transaction.server.ts';
import type { WriterCheckout } from './writer-guard.server.ts';
import { decode, fileTag, jsonHeaders, limitedBody, refused, responseHeaders, stale } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';

type Target = { name?: string; deck?: string | null; id?: string };
type Site = { writer: WriterCheckout; tx: WriteTransaction; head: string };
type Destination = { name?: string; deck: string | null; id: string };
const limit = 64 * 1024;
const missing = () => refused(404, '요청을 찾지 못했습니다.');
const badInput = () => refused(400, '요청의 형식과 칸을 확인하세요.');
const unavailable = () => refused(503, '요청의 저장 결과를 확인할 수 없습니다.');
const paused = () => refused(409, '작업 사본의 변경과 중단 기록을 먼저 확인하세요.');
const invalid = (issues: SourceIssue[]) => Response.json({ message: '요청과 대상을 확인하세요.', issues }, {
	status: 422, headers: responseHeaders()
});

function condition(request: Request) {
	const tag = request.headers.get('if-match');
	if (tag === null) return refused(428, '먼저 요청을 읽고 확인하세요.');
	return /^"[0-9a-f]{64}"$/.test(tag) && !request.headers.has('if-none-match') ? tag : stale();
}

function show(workspace: string | null, { writable, held }: Access, path: string | null, files: readonly LibraryFile[], rows: RequestRow[]) {
	if (path) {
		const source = files.find((file) => file.path === path);
		return source ? new Response(Buffer.from(source.bytes), { headers: responseHeaders(fileTag(source.bytes)) }) : missing();
	}
	const requests = rows.map((row, i) => {
		const { bytes } = files[i];
		return { ...row, etag: fileTag(bytes), raw: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) };
	});
	return Response.json({ workspace, writable, held: held !== null, requests }, { headers: responseHeaders() });
}

async function processFile(
	access: ResourceAccess, ports: RequestPorts, site: Site, target: Destination, patch: RequestChange | null,
	tag: string | null, command?: RequestCommandJson
) {
	const { writer, tx, head } = site;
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
		return Response.json({ state: 'read', head, request: row.request }, { headers: responseHeaders(fileTag(source.bytes)) });
	}
	const next = await ports.change(name ?? null, files, path, patch);
	if (!next.ok) return invalid(next.issues);
	let saved = head;
	if (next.bytes) {
		const report = await tx.save({
			expected: head, changes: [{ path, bytes: next.bytes }],
			message: (creating ? '요청 등록 ' : patch.more === undefined ? '요청 상태와 답 저장 ' : '요청 다시 열기 ') + id, validate: access.validate
		});
		if (report.problem === 'journal' || (report.problem && report.head !== head)) return unavailable();
		const result = access.complete(head, report, name);
		if (!result.ok) return result;
		saved = report.head;
		if (name === undefined) ports.changed({ deck, id });
		else ports.workspaceChanged(name, { deck, id });
	}
	const bytes = next.bytes ?? source?.bytes;
	if (!bytes) return unavailable();
	const body = command ? { state: 'saved', request: next.request, head: saved } : next.request;
	return Response.json(body, { status: creating ? 201 : 200, headers: responseHeaders(fileTag(bytes)) });
}

/** 명령의 root는 서버가 고른 폴더와 대조할 때만 사용한다. CLI가 가리킨 폴더를 직접 열지 않는다. */
async function commandSite(live: Site, command: RequestCommandJson, byName?: ExperimentOwner['byName']): Promise<Site | Response> {
	const { branch, root, repository } = command;
	const { writer } = live;
	if (repository !== commandRepositoryId(writer.commonDir)) return readOnly();
	if (branch === 'main') return root === writer.root && writer.branch === branch ? live : readOnly();
	if (dropPending(writer, branch)) return paused();
	const tree = await byName?.(writer, branch);
	if (!tree || 'message' in tree || tree.owner !== 'files' || tree.root !== root || tree.branch !== branch ||
		tree.name !== branch || tree.commonDir !== writer.commonDir) return readOnly();
	if (catchupActive(tree) || mediaPending(tree)) return paused();
	const tx = await openWriteTransaction(tree);
	const current = await tx.inspect();
	if (current.problem === 'journal') return unavailable();
	if (current.problem) return paused();
	return { writer: tree, tx, head: current.head };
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

export function createRequestService(access: ResourceAccess, ports?: RequestPorts, byName?: ExperimentOwner['byName']) {
	const withdrawal = ports && createRequestWithdrawal(access, ports);
	async function requests(request: Request, { name, deck = null, id }: Target) {
		if (!ports || !withdrawal || !validWorkspace(name)) return missing();
		const path = id === undefined ? null : ports.path(deck, id);
		if (id !== undefined && !path) return missing();
		const workspace = name ?? null;
		if (request.method === 'GET' || request.method === 'HEAD') {
			return access.read(request, name, {
				kind: 'requests',
				resource: 'requests',
				revision: path ? undefined : () => name === undefined ? ports.eventRevision?.() : ports.workspaceEventRevision?.(name),
				readOnly: async (root) => {
					const { requests, rows } = await ports.folder(workspace, root);
					return show(workspace, { writable: false, held: null }, path, requests, rows);
				},
				committed: async ({ writer, head }, state) => {
					const files = await readTransferFiles(await bindCheckout(writer), head, 'requests');
					const rows = path || !files.requests.length ? [] : await ports.read(workspace, files);
					return show(workspace, state, path, files.requests, rows);
				}
			});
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
		return access.write(name, ['requests'], async (site) => {
			if ('deck' in input) {
				if (!raw || typeof raw !== 'object' || !('target' in raw)) return badInput();
				const { deck, text } = input;
				return processFile(access, ports, site, { name, deck, id: randomUUID() }, { text, target: raw.target }, null);
			}
			if (id === undefined) return badInput();
			return processFile(access, ports, site, { name, deck, id }, input, tag);
		});
	}

	async function requestReply(request: Request) {
		const command = await localCommand(request, access.localOrigin, requestCommand, limit);
		if (command instanceof Response) return command;
		if (!ports) return commandResponse(readOnly());
		const tag = command.action === 'reply' ? condition(request) : null;
		if (tag instanceof Response) return commandResponse(tag);
		const { branch, deck, id } = command;
		const name = branch === 'main' ? undefined : branch;
		return commandResponse(await access.write(undefined, ['requests'], async (live) => {
			const site = await commandSite(live, command, byName);
			if (site instanceof Response) return site;
			const patch = command.action === 'read' ? null : {
				status: command.status, ...(command.reply !== undefined && { reply: command.reply })
			};
			return processFile(access, ports, site, { name, deck, id }, patch, tag, command);
		}));
	}
	return { requests, requestReply };
}
