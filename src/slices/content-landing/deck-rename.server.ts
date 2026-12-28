/**
 * 덱 폴더의 이름(덱 id)을 커밋 하나로 바꾼다. 요청과 제작 기록도 함께 옮기고, 최종본의 기록에 적힌 원래 덱도 새 이름으로 고친다. 어느
 * 단계에서 막혀도 두 이름이 함께 있거나 둘 다 없는 판은 없다.
 */
import { gitText } from '../../platform/git.server.ts';
import { bindCheckout } from './checkout.server.ts';
import { DECK_ACTIONS } from './deck-history.wire.ts';
import { renamesBetween, withDeckId } from './deck-names.server.ts';
import { available, unknownInFolder } from './deleted-decks.server.ts';
import { decksOfFinals } from './final-decks.server.ts';
import { finalFolder, listFinals, openStored } from './final-store.server.ts';
import { FINAL_FILES, formatFinalRecord } from './final.wire.ts';
import { filesBefore } from './folder-removal.server.ts';
import { treeOf } from './objects.server.ts';
import type { DeckSavePorts, FinalPorts, RequestPorts } from './ports.ts';
import { notifyRequests } from './request-notices.server.ts';
import { saveProblem, type ResourceAccess } from './resource-access.server.ts';
import { conditionalJson, decode, fileTag, invalid, refused, responseHeaders } from './write-request.server.ts';
import { singleStringField, uniqueLibraryFields } from './write-request.wire.ts';
import type { FileChange } from './write.wire.ts';
import { ObjectName } from './write.values.ts';

const BODY_LIMIT = 4096;
const deckPath = (id: string) => 'decks/' + id + '/deck.json';
const missing = () => refused(404, '덱을 찾지 못했습니다.');
const taken = () => refused(412, '같은 이름의 덱이 이미 있습니다. 다른 이름을 적어 주세요.');

/** 이 덱에서 보관한 최종본의 기록만 고친다. 같은 이름을 쓰던 다른 덱의 것과 읽을 수 없는 기록은 그대로 둔다. */
async function finalRecords(root: string, head: string, from: string, to: string): Promise<FileChange[]> {
	const files = await openStored(root, ['finals', 'decks'], head);
	const { finals } = await listFinals(files);
	const owners = await decksOfFinals({ root, head }, files, finals);
	return finals.filter(({ record }) => owners.get(record.id) === from).map(({ record, raw }) => ({
		path: finalFolder(record.id) + '/' + FINAL_FILES.record,
		bytes: new TextEncoder().encode(formatFinalRecord({ ...raw, deck: { ...Object('deck' in raw && raw.deck), id: to } }))
	}));
}

/** 라이브에서만 부른다. 화면이 본 판이 아니면 바꾸지 않는다. */
export async function renameDeck(
	access: ResourceAccess, { decks, requests, finals }: { decks: DeckSavePorts; requests?: RequestPorts; finals?: FinalPorts },
	request: Request, id: string
): Promise<Response> {
	const input = await conditionalJson(request, BODY_LIMIT, access.localOrigin);
	if (input instanceof Response) return input;
	const to = singleStringField(input.text, 'to');
	if (to === null || to === id || decks.idIssue(to)) return refused(400, '새 이름을 확인해 주세요. 영문 소문자와 숫자를 쓰고 단어는 하이픈으로 잇습니다.');

	return access.write(undefined, [deckPath(id), deckPath(to), 'finals'], async ({ writer, tx, head }) => {
		const { bytes } = await tx.read(deckPath(id), head);
		if (!bytes) return missing();
		if (fileTag(bytes) !== input.tag) return refused(412, '그 사이 덱이 바뀌었습니다. 목록을 확인하고 다시 바꿔 주세요.');
		if (!available(writer.root, to)) return taken();
		const site = await bindCheckout(writer);
		const commit = ObjectName.parse(head, site.format);
		if (!commit) throw new Error('이름을 바꿀 덱의 커밋을 확인할 수 없습니다.');
		const folder = 'decks/' + id;
		const tree = await treeOf(site, commit);
		const unknown = unknownInFolder(site, folder, tree);
		if (unknown) return refused(409, '덱 폴더에 허브가 모르는 파일이 있어 이름을 바꾸지 않았습니다: ' + unknown);
		const text = decode(bytes);
		if (text === null || !uniqueLibraryFields(text)) return invalid();
		const deck = await decks.encode({ id: to, text, create: false, renamed: id });
		if (!deck.ok) return Response.json({ message: '덱의 내용을 확인해 주세요.', issues: deck.issues }, { status: 422, headers: responseHeaders() });

		// 글에서 이름만 바꾼다. 덱을 다시 적으면 손으로 적은 덱은 모든 줄이 달라져 Git이 새 파일로 본다.
		const next = new TextEncoder().encode(withDeckId(text, to));
		const files = await filesBefore(site, commit, [folder]);
		const moved = files.map((file) => ({
			...file, path: 'decks/' + to + file.path.slice(folder.length), bytes: file.path === deckPath(id) ? next : file.bytes
		}));
		const records = finals ? await finalRecords(writer.root, head, id, to) : [];
		let linked = true;
		const report = await tx.save({
			expected: head, message: '덱 ' + to + ' ' + DECK_ACTIONS.rename + ' (이전 이름 ' + id + ')',
			changes: [...files.map(({ path }) => ({ path, bytes: null })), ...moved, ...records],
			validate: async (commit) => {
				linked = (await renamesBetween((args) => gitText(writer.root, args), head, commit)).some((rename) => rename.from === id && rename.to === to);
				return linked && await access.validate(commit) && available(writer.root, to);
			}
		});
		// 한 줄로 적은 덱처럼 이름만 바꿔도 Git이 다른 파일로 보면 이력과 옛 주소가 끊긴다.
		if (!linked) return refused(409, '이대로 바꾸면 덱의 이력이 끊겨 바꾸지 않았습니다. 편집 화면에서 덱을 한 번 저장한 뒤 다시 바꾸거나 더 짧은 이름을 써 주세요.');
		// 후보를 검사하는 동안 같은 이름의 폴더가 생겼다.
		if (report.problem === 'invalid' && !available(writer.root, to)) return taken();
		const failed = saveProblem(access, head, report, undefined, '내용 검사를 통과하지 못해 이름을 바꾸지 않았습니다.');
		if (failed) return failed;
		notifyRequests(requests, [...files, ...moved].map(({ path }) => path));
		if (records.length) finals?.changed();
		return new Response(null, { status: 204, headers: responseHeaders(fileTag(next)) });
	});
}
