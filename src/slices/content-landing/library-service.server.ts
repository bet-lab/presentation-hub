/** 요청 본문은 큐 밖에서 받는다. 그 외의 목록·원문·수정은 한 차례에 확인한 소유권과 같은 판에서 처리한다. */
import { lstatSync } from 'node:fs';
import { basename, join } from 'node:path';
import { inWriteQueue } from '../../platform/write-queue.server.ts';
import { catchupActive } from './catchup.server.ts';
import { bindCheckout } from './checkout.server.ts';
import { readLibraryFiles } from './committed-files.server.ts';
import { dropPending } from './drop.server.ts';
import { mediaPending } from './experiment-media.server.ts';
import type { ExperimentOwner } from './experiment-owner.server.ts';
import { inspectWorkspaceHold } from './experiment-service.server.ts';
import { libraryResource, type LibraryTarget } from './library.wire.ts';
import type { CanvasTarget, LibraryFile, LibraryPorts, LibraryResult, ValidateWrite } from './ports.ts';
import { openWriteTransaction, type WriteTransaction } from './transaction.server.ts';
import { conditionalJson, fileTag, invalid, refused, responseHeaders, stale } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';
import type { WriterCheckout, WriterReadOnly } from './writer-guard.server.ts';
import type { WriteReport } from './write.wire.ts';

type ReadTarget = string | null | CanvasTarget;
type Opening = { tx: WriteTransaction; writer: WriterCheckout } | null | undefined;
type Turn = (tx: WriteTransaction, live: WriterCheckout) => Promise<Response>;
type Service = {
	ports?: LibraryPorts;
	contentRoot: string;
	localOrigin?: string;
	openingWriter: Promise<Opening>;
	inspectWriter(): Promise<WriterCheckout | WriterReadOnly>;
	interrupted(): boolean;
	byName?: ExperimentOwner['byName'];
	authorize(apply: Turn): Promise<Response>;
	validate: ValidateWrite;
	complete(before: string, report: WriteReport, name?: string): Response;
};

const missing = () => refused(404, '참고 자료를 찾지 못했습니다.');
const readOnly = () => refused(403, '읽기 전용입니다.');
const paused = () => refused(409, '외부 변경이나 중단 기록을 먼저 확인해 주세요.');
const unavailable = () => refused(503, '참고 자료의 현재 상태를 확인할 수 없습니다.');

function rejected(result: Extract<LibraryResult<unknown>, { ok: false }>) {
	return Response.json({ message: '참고 자료를 확인해 주세요.', issues: result.issues }, {
		status: 422, headers: responseHeaders()
	});
}

/** held는 쓸 수 있는 곳이 외부 변경 때문에 잠시 잠겼다는 뜻이다. 풀려도 알림이 없으므로 화면이 다시 읽어 확인한다. */
type Access = { writable: boolean; held: boolean };

/** 목록과 파일 모두 전체 관계를 먼저 검사한다. 태그는 직렬화한 목록이 아니라 응답에 쓰는 원문과 짝이다. */
function present(ports: LibraryPorts, files: readonly LibraryFile[], path: ReadTarget, access: Access) {
	const catalog = ports.read(files);
	if (!catalog.ok) return rejected(catalog);
	if (path && typeof path !== 'string') {
		const canvas = ports.canvas?.(files, path);
		return canvas ? new Response(canvas.body, { status: canvas.status, headers: canvas.headers }) : missing();
	}
	if (!path) {
		const statementTags: { id: string; tag: string }[] = [];
		for (const file of files) {
			const match = /^library\/statements\/([^/]+)\.json$/.exec(file.path);
			if (match) statementTags.push({ id: match[1], tag: fileTag(file.bytes) });
		}
		return Response.json({ ...catalog.value, statementTags, ...access }, { headers: responseHeaders() });
	}
	const source = files.find((file) => file.path === path);
	return source ? new Response(Buffer.from(source.bytes), { headers: responseHeaders(fileTag(source.bytes)) }) : missing();
}

async function fromFolder(ports: LibraryPorts, root: string, path: ReadTarget) {
	const files = await ports.folder(root);
	return files.ok ? present(ports, files.value, path, { writable: false, held: false }) : rejected(files);
}

/** 목록에서 열 수 있다고 확인한 폴더만 읽는다. 주소의 이름으로 폴더를 만들지 않는다. */
async function workspace(ports: LibraryPorts, contentRoot: string, name: string) {
	const list = await ports.listWorkspaces(contentRoot);
	if (!list) throw new Error('작업 공간 목록을 읽을 수 없습니다.');
	return list.workspaces.find((entry) => entry.openable && entry.name === name)?.path;
}

/** GET은 복구나 인수를 하지 않는다. 직접 만든 작업 공간과 파일 편집자의 사본에는 미커밋 변경도 보인다. */
async function read(
	o: Service, ports: LibraryPorts, opened: Opening, name: string | undefined, path: ReadTarget
) {
	if (opened === undefined || o.interrupted()) return unavailable();
	if (name !== undefined && opened && dropPending(opened.writer, name)) return unavailable();
	const root = name === undefined ? o.contentRoot : await workspace(ports, o.contentRoot, name);
	if (!root) return missing();
	if (opened === null) {
		// 쓰기가 꺼져도 작업 사본의 일부만 노출할 수 없다. 연결된 사본 자체를 내용 경로로 연 경우도 같다.
		if (name !== undefined || lstatSync(join(root, '.git'), { throwIfNoEntry: false })?.isFile()) {
			const { gitDir, paused } = await inspectWorkspaceHold(name ?? basename(root), root);
			if (paused || lstatSync(join(gitDir, 'hub-write.json'), { throwIfNoEntry: false })) return unavailable();
		}
		return fromFolder(ports, root, path);
	}
	const current = await opened.tx.inspect();
	if (current.problem && current.problem !== 'external') return unavailable();
	const live = await o.inspectWriter();
	if (name === undefined) {
		// 훅이 사라져도 처음 고정한 트리의 현재 커밋을 읽는다. GET이 훅을 다시 설치하지 않는다.
		const files = await readLibraryFiles(await bindCheckout(opened.writer), current.head);
		const allowed = !('message' in live);
		return present(ports, files, path, { writable: allowed && !current.problem, held: allowed && !!current.problem });
	}

	if ('message' in live) return unavailable();
	const tree = await o.byName?.(live, name);
	if (!tree) return fromFolder(ports, root, path);
	if ('message' in tree || tree.root !== root || mediaPending(tree) || catchupActive(tree)) return unavailable();
	if (tree.owner === 'files') return fromFolder(ports, root, path);
	const inspection = await (await openWriteTransaction(tree)).inspect();
	if (inspection.problem && inspection.problem !== 'external') return unavailable();
	const files = await readLibraryFiles(await bindCheckout(tree), inspection.head);
	const held = !!current.problem || !!inspection.problem;
	return present(ports, files, path, { writable: !held, held });
}

export function createLibraryService(o: Service) {
	return async (request: Request, target: LibraryTarget): Promise<Response> => {
		const { ports } = o;
		const resource = libraryResource(target);
		if (!ports || !resource) return missing();
		const { name } = target;
		const { path } = resource;
		if (request.method === 'GET' || request.method === 'HEAD') {
			const opened = await o.openingWriter;
			const view = resource.canvas ? { ...resource.canvas, url: request.url } : path;
			return inWriteQueue(async () => {
				// 조회를 끝낸 뒤의 판을 붙이면 그 사이에 온 변경까지 읽었다고 오인한다.
				if (view !== null) return read(o, ports, opened, name, view);
				const revision = name === undefined ? ports.eventRevision() : ports.workspaceEventRevision(name);
				const response = await read(o, ports, opened, name, view);
				if (revision) response.headers.set('X-Hub-Event-Revision', revision);
				return response;
			}).catch(unavailable);
		}
		if (request.method !== 'PUT' || !path || !resource.editable) return refused(405, '허용하지 않는 요청입니다.');
		const input = await conditionalJson(request, 64 * 1024, o.localOrigin);
		if (input instanceof Response) return input;
		if (!uniqueLibraryFields(input.text)) return refused(400, '중복된 칸이 없는 JSON을 입력해 주세요.');

		if (await o.openingWriter === undefined) return unavailable();
		return o.authorize(async (tx, live) => {
			let writer = live;
			let current = await tx.recover();
			if (current.problem) return paused();
			if (name !== undefined) {
				if (dropPending(live, name)) return paused();
				const root = await workspace(ports, o.contentRoot, name);
				if (!root) return missing();
				const tree = await o.byName?.(live, name);
				if (!tree || 'message' in tree || tree.root !== root || tree.owner !== 'hub') return readOnly();
				if (mediaPending(tree) || catchupActive(tree)) return paused();
				writer = tree;
				tx = await openWriteTransaction(tree);
				current = await tx.recover();
				if (current.problem) return paused();
			}
			// 다른 파일만 먼저 저장했으면 그 커밋의 까닭·묶음·진술로 다시 검사한다.
			const files = await readLibraryFiles(await bindCheckout(writer), current.head);
			const source = files.find((file) => file.path === path);
			if (!source || fileTag(source.bytes) !== input.tag) return stale();
			const result = ports.edit(files, path, input.bytes);
			if (!result.ok) return rejected(result);
			if (result.value.path !== path) return invalid();
			// 소유권, 태그와 편집 규칙을 모두 확인한 뒤에만 빈 커밋과 변경 알림을 생략한다.
			if (Buffer.compare(source.bytes, result.value.bytes) === 0) return new Response(null, { status: 204, headers: responseHeaders() });
			const report = await tx.save({
				expected: current.head, changes: [{ path, bytes: result.value.bytes }],
				message: (target.collection === 'items' ? '참고 항목 판정과 즐겨찾기 저장 ' : '취향 진술 저장 ') + target.id,
				validate: o.validate
			});
			const response = o.complete(current.head, report, name);
			if (response.ok) {
				if (name === undefined) ports.changed();
				else ports.workspaceChanged(name);
			}
			return response;
		});
	};
}
