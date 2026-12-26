/** 아직 시작하지 않은 요청 하나를 커밋 하나로 지우고, 그 커밋을 지목해 되돌린다. 덱의 삭제와 같은 쓰기 길을 쓴다. */
import { bindCheckout, type Checkout } from './checkout.server.ts';
import { readTransferFiles } from './committed-files.server.ts';
import { difference, inHistory, onlyParent, readCommitted, treeOf } from './objects.server.ts';
import type { RequestPorts } from './ports.ts';
import { notifyRequests } from './request-notices.server.ts';
import { saveProblem, type ResourceAccess } from './resource-access.server.ts';
import { checkOrigin, conditionalJson, fileTag, refused, responseHeaders, writeTag } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';
import { ObjectName } from './write.values.ts';

/** path는 요청 파일의 경로다. name이 없으면 라이브다. */
type Target = { name?: string; deck: string | null; id: string; path: string };

const missing = () => refused(404, '요청을 찾지 못했습니다.');
const badInput = () => refused(400, '되돌릴 커밋을 확인해 주세요.');

function removalCommit(text: string): string | null {
	if (!uniqueLibraryFields(text)) return null;
	const raw: unknown = JSON.parse(text);
	return raw && typeof raw === 'object' && Object.keys(raw).length === 1 && 'undelete' in raw && typeof raw.undelete === 'string' ? raw.undelete : null;
}

/** 이 요청 파일만 지운 커밋이면 그 앞의 원문이다. 합친 커밋과 다른 파일까지 바꾼 커밋은 되돌리지 않는다. */
async function beforeRemoval(site: Checkout, head: string, input: string, path: string): Promise<Uint8Array | null> {
	const [commit, current] = [input, head].map((name) => ObjectName.parse(name, site.format));
	if (!commit || !current || !await inHistory(site, commit, current)) return null;
	const parent = await onlyParent(site, commit);
	if (!parent) return null;
	const after = await treeOf(site, commit);
	const changed = difference(await treeOf(site, parent), after);
	return changed.length === 1 && changed[0] === path && !after.has(path) ? (await readCommitted(site, parent, path)).bytes : null;
}

export function createRequestWithdrawal(access: ResourceAccess, ports: RequestPorts) {
	/** 화면이 읽은 판의 열린 요청만 지운다. 에이전트가 시작했거나 답한 요청은 그 기록과 함께 남긴다. */
	async function withdraw(request: Request, { name, id, path }: Target): Promise<Response> {
		const tag = checkOrigin(request, access.localOrigin) ?? writeTag(request);
		if (tag instanceof Response) return tag;
		return access.write(name, ['requests'], async ({ writer, tx, head }) => {
			const files = await readTransferFiles(await bindCheckout(writer), head, 'requests');
			const source = files.requests.find((file) => file.path === path);
			if (!source) return missing();
			if (fileTag(source.bytes) !== tag) return refused(412, '그 사이 요청이 바뀌어 거두지 않았습니다. 최신 내용을 확인해 주세요.');
			const row = (await ports.read(name ?? null, files)).find((entry) => entry.file === path);
			if (row?.request?.status !== 'open') return refused(409, '열린 요청만 거둘 수 있습니다.');
			const report = await tx.save({ expected: head, changes: [{ path, bytes: null }], message: '요청 거두기 ' + id, validate: access.validate });
			const failed = saveProblem(access, head, report, name, '내용 검사를 통과하지 못해 요청을 거두지 않았습니다.');
			if (failed) return failed;
			notifyRequests(ports, [path], name);
			return Response.json({ commit: report.head }, { headers: responseHeaders() });
		});
	}

	/** 덱이 이미 없으면 요청 파일만 든 폴더가 생기므로 되돌리지 않는다. */
	async function restore(request: Request, { name, deck, id, path }: Target): Promise<Response> {
		const input = await conditionalJson(request, 1024, access.localOrigin, true);
		if (input instanceof Response) return input;
		const removal = removalCommit(input.text);
		if (removal === null) return badInput();
		return access.write(name, ['requests'], async ({ writer, tx, head }) => {
			const site = await bindCheckout(writer);
			const bytes = await beforeRemoval(site, head, removal, path);
			if (!bytes) return refused(400, '이 요청을 거둔 커밋이 아닙니다.');
			if ((await tx.read(path, head)).bytes) return refused(412, '요청이 이미 있어 되돌리지 않았습니다.');
			if (deck !== null && !(await tx.read('decks/' + deck + '/deck.json', head)).bytes) {
				return refused(409, '요청을 남긴 덱이 없어 되돌리지 못했습니다.');
			}
			const report = await tx.save({ expected: head, changes: [{ path, bytes }], message: '요청 거두기 되돌리기 ' + id, validate: access.validate });
			const failed = saveProblem(access, head, report, name, '내용 검사를 통과하지 못해 요청을 되돌리지 않았습니다.');
			if (failed) return failed;
			notifyRequests(ports, [path], name);
			return new Response(null, { status: 201, headers: responseHeaders(fileTag(bytes)) });
		});
	}

	return { withdraw, restore };
}
