/** 덱 폴더 하나를 커밋 하나로 지우고, 그 커밋을 지목해 되돌린다. */
import { bindCheckout } from './checkout.server.ts';
import { readWholeDeck } from './committed-files.server.ts';
import { DECK_ACTIONS } from './deck-history.wire.ts';
import { available } from './deleted-decks.server.ts';
import { beforeRemoval, removeFolders } from './folder-removal.server.ts';
import type { DeckSavePorts, RequestPorts } from './ports.ts';
import { isLatestRemoval } from './removed-decks.server.ts';
import { notifyRequests } from './request-notices.server.ts';
import { saveProblem, type ResourceAccess } from './resource-access.server.ts';
import { checkOrigin, fileTag, refused, responseHeaders, uncertain, writeTag } from './write-request.server.ts';

const missing = () => refused(404, '덱을 찾지 못했습니다.');
const unknownFile = (file: string) => refused(409, '덱 폴더에 허브가 모르는 파일이 있어 삭제하지 않았습니다: ' + file);
const taken = () => refused(412, '같은 이름의 덱이 있어 되돌리지 못했습니다.');
const changed = () => Response.json({
	message: '그 사이 삭제 기록이 바뀌어 되돌리지 않았습니다. 목록에서 다시 골라 주세요.', changed: true
}, { status: 409, headers: responseHeaders() });

export function createDeckRemoval(access: ResourceAccess, ports: DeckSavePorts, requests?: RequestPorts) {
	function notify(paths: readonly string[], name?: string) {
		if (name !== undefined) ports.workspaceSaved(name);
		notifyRequests(requests, paths, name);
	}

	async function remove(request: Request, id: string, name?: string): Promise<Response> {
		const tag = checkOrigin(request, access.localOrigin) ?? writeTag(request);
		if (tag instanceof Response) return tag;
		return access.write(name, ['decks/' + id + '/deck.json'], async ({ writer, tx, head }) => {
			const folder = 'decks/' + id;
			const { bytes } = await tx.read(folder + '/deck.json', head);
			if (!bytes) return missing();
			if (fileTag(bytes) !== tag) return refused(412, '그 사이 덱이 바뀌었습니다. 목록을 확인하고 다시 삭제해 주세요.');
			const removed = await removeFolders({ writer, tx, head }, [folder], '덱 ' + id + ' ' + DECK_ACTIONS.delete, access.validate);
			if ('unknown' in removed) return unknownFile(removed.unknown);
			const { report, paths } = removed;
			const failed = saveProblem(access, head, report, name, '내용 검사를 통과하지 못해 덱을 삭제하지 않았습니다.');
			if (failed) return failed;
			notify(paths, name);
			return Response.json({ commit: report.head }, { headers: responseHeaders() });
		});
	}

	/**
	 * 지운 직후의 되돌리기는 자기가 지운 커밋을 그대로 쓴다. 목록에서 고른 것(latest)은 목록을 받은 뒤 덱을 되살려 고치고 다시 지웠을 수 있으므로,
	 * 다른 저장이 끼어들 수 없는 여기서 지금도 그 작업 공간의 목록에 실릴 삭제인지 다시 확인한다.
	 */
	function restore(id: string, { undelete: removal, latest }: { undelete: string; latest: boolean }, name?: string): Promise<Response> {
		return access.write(name, ['decks/' + id + '/deck.json'], async ({ writer, tx, head }) => {
			const site = await bindCheckout(writer);
			const parent = await beforeRemoval(site, head, removal, { folder: 'decks/' + id, main: 'deck.json' });
			if (!parent) return refused(400, '이 덱을 삭제한 커밋이 아닙니다.');
			if (!available(writer.root, id)) return taken();
			if (latest && !await isLatestRemoval({ root: writer.root, head }, id, removal, name)) return changed();
			const changes = await readWholeDeck(site, parent.text, id);
			const deck = changes.find(({ path }) => path === 'decks/' + id + '/deck.json');
			if (!deck) return uncertain();
			const report = await tx.save({
				expected: head, changes, message: '덱 ' + id + ' ' + DECK_ACTIONS.undelete,
				validate: async (commit) => await access.validate(commit) && available(writer.root, id)
			});
			if (report.problem === 'invalid' && !available(writer.root, id)) return taken();
			const failed = saveProblem(access, head, report, name, '내용 검사를 통과하지 못해 덱을 되돌리지 않았습니다.');
			if (failed) return failed;
			notify(changes.map(({ path }) => path), name);
			return new Response(null, { status: 201, headers: responseHeaders(fileTag(deck.bytes)) });
		});
	}

	return { remove, restore };
}
