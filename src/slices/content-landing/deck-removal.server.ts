/** 덱 폴더 하나를 커밋 하나로 지우고, 그 커밋을 지목해 되돌린다. */
import { bindCheckout, type Checkout } from './checkout.server.ts';
import { readWholeDeck } from './committed-files.server.ts';
import { available, unknownInDeck } from './deleted-decks.server.ts';
import { advances, difference, onlyParent, treeOf } from './objects.server.ts';
import type { DeckSavePorts, RequestPorts } from './ports.ts';
import { notifyRequests } from './request-notices.server.ts';
import type { ResourceAccess } from './resource-access.server.ts';
import { checkOrigin, fileTag, refused, responseHeaders, writeTag } from './write-request.server.ts';
import { ObjectName } from './write.values.ts';
import type { WriteReport } from './write.wire.ts';

const missing = () => refused(404, '덱을 찾지 못했습니다.');
const unknownFile = (file: string) => refused(409, '덱 폴더에 허브가 모르는 파일이 있어 지우지 않았습니다: ' + file);
const taken = () => refused(412, '같은 이름의 덱이 있어 되돌리지 못했습니다.');
const uncertain = () => refused(503, '저장 결과를 확인할 수 없습니다. 현재 상태를 다시 확인해 주세요.');

/** 이 덱 폴더만 통째로 지운 커밋이면 그 부모다. 합친 커밋과 다른 파일까지 바꾼 커밋은 되돌리지 않는다. */
async function beforeRemoval(site: Checkout, head: string, input: string, id: string): Promise<ObjectName | null> {
	const [commit, current] = [input, head].map((name) => ObjectName.parse(name, site.format));
	if (!commit || !current) return null;
	try {
		if (commit.text !== current.text && !await advances(site, commit, current)) return null;
	} catch (error) {
		// Git은 저장소에 없는 객체의 종류를 물으면 128로 끝난다.
		if (error instanceof Error && 'code' in error && error.code === 128) return null;
		throw error;
	}
	const parent = await onlyParent(site, commit);
	if (!parent) return null;
	const [before, after] = [await treeOf(site, parent), await treeOf(site, commit)];
	const folder = 'decks/' + id + '/';
	const inDeck = (path: string) => path.startsWith(folder);
	return before.has(folder + 'deck.json') && ![...after.keys()].some(inDeck) && difference(before, after).every(inDeck) ? parent : null;
}

export function createDeckRemoval(access: ResourceAccess, ports: DeckSavePorts, requests?: RequestPorts) {
	/** 브랜치를 옮긴 뒤의 문제는 저장하지 않았다고 답할 수 없다. */
	function problem(head: string, report: WriteReport, name: string | undefined, rejected: string): Response | null {
		if (report.problem === 'journal' || (report.problem && report.head !== head)) return uncertain();
		if (report.problem === 'invalid') return refused(422, rejected);
		const response = access.complete(head, report, name);
		return response.ok ? null : response;
	}

	function notify(paths: readonly string[], name?: string) {
		if (name !== undefined) ports.workspaceSaved(name);
		notifyRequests(requests, paths, name);
	}

	async function remove(request: Request, id: string, name?: string): Promise<Response> {
		const tag = checkOrigin(request, access.localOrigin) ?? writeTag(request);
		if (tag instanceof Response) return tag;
		return access.write(name, async ({ writer, tx, head }) => {
			const folder = 'decks/' + id;
			const { bytes } = await tx.read(folder + '/deck.json', head);
			if (!bytes) return missing();
			if (fileTag(bytes) !== tag) return refused(412, '그 사이 덱이 바뀌었습니다. 목록을 확인하고 다시 지워 주세요.');
			const site = await bindCheckout(writer);
			const commit = ObjectName.parse(head, site.format);
			if (!commit) return uncertain();
			const tree = await treeOf(site, commit);
			const unknown = unknownInDeck(site, folder, tree);
			if (unknown) return unknownFile(unknown);
			const paths = [...tree.keys()].filter((path) => path.startsWith(folder + '/'));
			const report = await tx.save({
				expected: head, changes: paths.map((path) => ({ path, bytes: null })), message: '덱 ' + id + ' 삭제', validate: access.validate
			});
			// 후보를 검사하는 동안 폴더에 새 파일이 생기면 브랜치를 옮기기 전에 멈춘다.
			const added = report.problem === 'conflict' && report.head === head ? unknownInDeck(site, folder, tree) : null;
			if (added) return unknownFile(added);
			const failed = problem(head, report, name, '내용 검사를 통과하지 못해 덱을 지우지 않았습니다.');
			if (failed) return failed;
			notify(paths, name);
			return Response.json({ commit: report.head }, { headers: responseHeaders() });
		});
	}

	function restore(id: string, removal: string, name?: string): Promise<Response> {
		return access.write(name, async ({ writer, tx, head }) => {
			const site = await bindCheckout(writer);
			const parent = await beforeRemoval(site, head, removal, id);
			if (!parent) return refused(400, '이 덱을 지운 커밋이 아닙니다.');
			if (!available(writer.root, id)) return taken();
			const changes = await readWholeDeck(site, parent.text, id);
			const deck = changes.find(({ path }) => path === 'decks/' + id + '/deck.json');
			if (!deck) return uncertain();
			const report = await tx.save({
				expected: head, changes, message: '덱 ' + id + ' 삭제 되돌리기',
				validate: async (commit) => await access.validate(commit) && available(writer.root, id)
			});
			if (report.problem === 'invalid' && !available(writer.root, id)) return taken();
			const failed = problem(head, report, name, '내용 검사를 통과하지 못해 덱을 되돌리지 않았습니다.');
			if (failed) return failed;
			notify(changes.map(({ path }) => path), name);
			return new Response(null, { status: 201, headers: responseHeaders(fileTag(deck.bytes)) });
		});
	}

	return { remove, restore };
}
