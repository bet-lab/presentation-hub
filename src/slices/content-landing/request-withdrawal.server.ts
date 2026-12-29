/** 아직 시작하지 않은 요청 하나를 커밋 하나로 지우고, 그 커밋을 지목해 되돌린다. 덱의 삭제와 같은 쓰기 길을 쓴다. */
import { bindCheckout, type Checkout } from './checkout.server.ts';
import { readTransferFiles } from './committed-files.server.ts';
import { removedBy } from './folder-removal.server.ts';
import { readCommitted } from './objects.server.ts';
import type { RequestPorts } from './ports.ts';
import { notifyRequests } from './request-notices.server.ts';
import { createUndoNotices } from './request-undo.server.ts';
import { saveProblem, type ResourceAccess } from './resource-access.server.ts';
import { checkOrigin, conditionalJson, fileTag, refused, responseHeaders, writeTag } from './write-request.server.ts';
import { singleStringField } from './write-request.wire.ts';

/** path는 요청 파일의 경로다. name이 없으면 라이브다. */
type Target = { name?: string; deck: string | null; id: string; path: string };

const missing = () => refused(404, '요청을 찾지 못했습니다.');
const badInput = () => refused(400, '되돌릴 커밋을 확인해 주세요.');
const UNDO = 'X-Hub-Request-Undo';

/** 이 요청 파일만 지운 커밋이면 그 앞의 원문이다. 합친 커밋과 다른 파일까지 바꾼 커밋은 되돌리지 않는다. */
async function beforeRemoval(site: Checkout, head: string, input: string, path: string): Promise<Uint8Array | null> {
	const removed = await removedBy(site, head, input);
	return removed?.paths.length === 1 && removed.paths[0] === path ? (await readCommitted(site, removed.parent, path)).bytes : null;
}

export function createRequestWithdrawal(access: ResourceAccess, ports: RequestPorts) {
	const notices = createUndoNotices((name, path) => notifyRequests(ports, [path], name));
	/** 발표 창에는 되돌리기를 기다리라는 표시만 보낸다. 삭제 커밋은 삭제한 창에만 준다. */
	function mark(name: string | undefined, path: string, response: Response) {
		if (response.status === 404 && notices.open(name, path)) response.headers.set(UNDO, 'open');
		return response;
	}

	/** 화면이 읽은 판의 열린 요청만 지운다. 에이전트가 시작했거나 답한 요청은 그 기록과 함께 남긴다. 다시 연 요청은 글에 이전 답이 있어도 열린 요청이다. */
	async function withdraw(request: Request, { name, deck, id, path }: Target): Promise<Response> {
		const tag = checkOrigin(request, access.localOrigin) ?? writeTag(request);
		if (tag instanceof Response) return tag;
		return access.write(name, ['requests'], async ({ writer, tx, head }) => {
			const files = await readTransferFiles(await bindCheckout(writer), head, 'requests');
			const source = files.requests.find((file) => file.path === path);
			if (!source) return missing();
			if (fileTag(source.bytes) !== tag) return refused(412, '그 사이 요청이 바뀌어 취소하지 않았습니다. 최신 내용을 확인해 주세요.');
			const row = (await ports.read(name ?? null, files)).find((entry) => entry.file === path);
			if (row?.request?.status !== 'open') return refused(409, '열린 요청만 거둘 수 있습니다.');
			const report = await tx.save({ expected: head, changes: [{ path, bytes: null }], message: '요청 거두기 ' + id, validate: access.validate });
			const failed = saveProblem(access, head, report, name, '내용 검사를 통과하지 못해 요청을 취소하지 않았습니다.');
			if (failed) return failed;
			const headers = responseHeaders();
			if (deck !== null && request.headers.get(UNDO) === 'watch') {
				notices.begin(name, path, report.head);
				headers.set(UNDO, 'open');
			} else notices.finish(name, path);
			notifyRequests(ports, [path], name);
			return Response.json({ commit: report.head }, { headers });
		});
	}

	/** 덱이 이미 없으면 요청 파일만 든 폴더가 생기므로 되돌리지 않는다. */
	async function restore(request: Request, { name, deck, id, path }: Target): Promise<Response> {
		const input = await conditionalJson(request, 1024, access.localOrigin, true);
		if (input instanceof Response) return input;
		// 알림의 연장·종료는 복원과 별개다. 같은 출처, 조건, 작업 공간, 파일과 삭제 커밋을 모두 확인한다.
		const notice = request.headers.get(UNDO);
		if (notice !== null) {
			const commit = singleStringField(input.text, 'toast');
			if (!commit || (notice !== 'open' && notice !== 'closed')) return badInput();
			if (!notices.update(name, path, commit, notice)) return refused(410, '이미 끝난 알림입니다.');
			return new Response(null, { status: 204, headers: responseHeaders() });
		}
		const removal = singleStringField(input.text, 'undelete');
		if (removal === null) return badInput();
		return access.write(name, ['requests'], async ({ writer, tx, head }) => {
			const site = await bindCheckout(writer);
			const bytes = await beforeRemoval(site, head, removal, path);
			if (!bytes) return refused(400, '이 요청을 취소한 커밋이 아닙니다.');
			if ((await tx.read(path, head)).bytes) return refused(412, '요청이 이미 있어 되돌리지 않았습니다.');
			if (deck !== null && !(await tx.read('decks/' + deck + '/deck.json', head)).bytes) {
				return refused(409, '요청을 남긴 덱이 없어 되돌리지 못했습니다.');
			}
			const report = await tx.save({ expected: head, changes: [{ path, bytes }], message: '요청 거두기 되돌리기 ' + id, validate: access.validate });
			const failed = saveProblem(access, head, report, name, '내용 검사를 통과하지 못해 요청을 되돌리지 않았습니다.');
			if (failed) return failed;
			notices.finish(name, path);
			notifyRequests(ports, [path], name);
			return new Response(null, { status: 201, headers: responseHeaders(fileTag(bytes)) });
		});
	}

	return { withdraw, restore, mark };
}
