/** 한 덱에서 빼고 다른 덱에 넣은 결과를 커밋 하나로 쓴다. 어느 단계에서 막혀도 한 덱만 바뀐 판은 없다. */
import { DECK_ACTIONS } from './deck-history.wire.ts';
import { readDeckMove } from './deck-move.wire.ts';
import type { DeckSavePorts } from './ports.ts';
import { saveProblem, type ResourceAccess } from './resource-access.server.ts';
import { saveRefusal } from './theme-language.server.ts';
import { conditionalJson, decode, fileTag, refused, responseHeaders } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';
import type { FileChange } from './write.wire.ts';

const BODY_LIMIT = 1100 * 1024;
const DECK_LIMIT = 512 * 1024;

export async function moveSegments(
	access: ResourceAccess, ports: DeckSavePorts, request: Request, id: string, name?: string
): Promise<Response> {
	const input = await conditionalJson(request, BODY_LIMIT, access.localOrigin);
	if (input instanceof Response) return input;
	const body = uniqueLibraryFields(input.text) ? readDeckMove(JSON.parse(input.text)) : null;
	if (!body || body.to.id === id || ports.idIssue(body.to.id)) return refused(400, '옮길 두 덱과 슬라이드 수를 확인해 주세요.');
	const { to, count, undo } = body;
	const file = (deck: string) => 'decks/' + deck + '/deck.json';
	const sides = [
		{ side: 'from', id, path: file(id), tag: input.tag, content: body.from },
		{ side: 'to', id: to.id, path: file(to.id), tag: to.etag, content: body.deck }
	] as const;

	return access.write(name, sides.map(({ path }) => path), async ({ writer, tx, head }) => {
		const originals = new Map<string, string>();
		/** 화면이 읽은 판과 다른 덱을 답한다. 커밋을 주지 않으면 지금 HEAD에서 읽는다. */
		const changedIn = async (commit?: string) => {
			const changed = [];
			for (const { side, path, tag } of sides) {
				const { bytes } = await tx.read(path, commit);
				if (!bytes || fileTag(bytes) !== tag) changed.push(side);
				else if (commit === head) originals.set(path, decode(bytes) ?? '');
			}
			return changed.length ? Response.json({ changed, message: '그 사이 덱이 바뀌어 옮기지 않았습니다.' }, {
				status: 412, headers: responseHeaders()
			}) : null;
		};
		const old = await changedIn(head);
		if (old) return old;

		const changes: (FileChange & { bytes: Uint8Array })[] = [];
		const issues = [];
		for (const { side, id, path, content } of sides) {
			const result = await ports.encode({ id, text: JSON.stringify(content), create: false, previous: originals.get(path) }, name);
			if (!result.ok) {
				issues.push(...result.issues.map(({ rule, path, message }) => ({ deck: side, rule, path, message })));
				continue;
			}
			changes.push({ path, bytes: result.bytes });
			const message = ports.themeRefusal ? await saveRefusal(ports.themeRefusal, writer.root, head, {
				id, before: originals.get(path), after: decode(result.bytes) ?? '', returning: undo
			}) : '';
			if (message) issues.push({ deck: side, rule: 'theme-language', path: '/theme', message });
		}
		if (issues.length) return Response.json({ message: '덱의 내용을 확인해 주세요.', issues }, {
			status: 422, headers: responseHeaders()
		});
		if (changes.some(({ bytes }) => bytes.length > DECK_LIMIT)) return refused(413, '저장할 덱이 512 KiB를 넘습니다.');
		const [from, received] = changes.map(({ bytes }) => fileTag(bytes));
		if (from === input.tag || received === to.etag) return refused(400, '두 덱 가운데 바뀌지 않은 덱이 있습니다.');

		const report = await tx.save({
			expected: head, changes, validate: access.validate,
			message: '덱 ' + id + ' 구간 ' + count + '개 ' + (undo ? DECK_ACTIONS.unmove : DECK_ACTIONS.move) + ' (받은 덱 ' + to.id + ')'
		});
		// 후보를 검사하는 동안 허브 밖에서 커밋했다. 지금 HEAD를 읽지 못하면 여느 저장처럼 답한다.
		const late = report.problem === 'conflict' && report.head === head ? await changedIn().catch(() => null) : null;
		if (late) return late;
		const failed = saveProblem(access, head, report, name, '내용 검사를 통과하지 못해 슬라이드를 옮기지 않았습니다.');
		if (failed) return failed;
		if (name !== undefined) ports.workspaceSaved(name);
		return Response.json({ commit: report.head, from: { etag: from }, to: { etag: received } }, { headers: responseHeaders() });
	});
}
