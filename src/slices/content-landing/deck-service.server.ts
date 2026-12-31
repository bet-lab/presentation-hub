/** HTTP의 덱 id와 조건을 파일 한 개 또는 새 덱 폴더 한 개의 저장으로 바꾼다. */
import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { bindCheckout } from './checkout.server.ts';
import { validDeckId } from './command-experiment.wire.ts';
import { readCatalogFiles, readDeckFolder, readMediaFiles, treeAt } from './committed-files.server.ts';
import { createDeckHistory } from './deck-history.server.ts';
import { DECK_ACTIONS } from './deck-history.wire.ts';
import { prepareDeckMedia } from './deck-media.server.ts';
import { moveSegments } from './deck-move.server.ts';
import { presentDeck } from './deck-present.server.ts';
import { createDeckRemoval } from './deck-removal.server.ts';
import { renameDeck } from './deck-rename.server.ts';
import { createDeckUploads } from './deck-upload.server.ts';
import { available } from './deleted-decks.server.ts';
import { finalDeck } from './final-store.server.ts';
import { folderTags } from './folder-removal.server.ts';
import { isFinalId } from './final.wire.ts';
import { validWorkspace } from './library.wire.ts';
import type { DeckSavePorts, EditorMediaPorts, FinalPorts, RequestPorts } from './ports.ts';
import { inboxTrailer } from './request-inbox.server.ts';
import type { Access, ResourceAccess } from './resource-access.server.ts';
import { regularFile } from './worktree.server.ts';
import type { WriterCheckout } from './writer-guard.server.ts';
import { conditionalJson, decode, fileTag, invalid, refused, responseHeaders, stale } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';
import type { FileChange } from './write.wire.ts';

const missing = () => refused(404, '덱을 찾지 못했습니다.');
/** 원본이 바뀐 412와 달리 다시 읽어도 풀리지 않는다. 무엇을 고칠지 적는다. */
const taken = () => refused(412, '같은 id의 덱이 이미 있습니다. 다른 id를 적어 주세요.');
/** 덱만 없다는 답이다. 작업 공간이 없거나 주소가 틀린 404와 가른다. */
function absent() {
	const response = missing();
	response.headers.set('x-deck-missing', '1');
	return response;
}
const deckPath = (id: string) => 'decks/' + id + '/deck.json';

const closed: Access = { writable: false, held: null };

function file(bytes: Uint8Array | null, { writable, held }: Access) {
	if (!bytes) return absent();
	const headers = responseHeaders(fileTag(bytes));
	headers.set('x-deck-writable', writable ? '1' : '0');
	if (held) headers.set('x-deck-held', held);
	return new Response(Buffer.from(bytes), { headers });
}

/** 작업 폴더의 편집과 독립적으로 커밋의 일반 파일만 읽는다. Git 밖의 예제는 원본 파일을 읽는다. */
async function savedBytes(root: string, path: string, commit?: string) {
	if (!lstatSync(join(root, '.git'), { throwIfNoEntry: false })) {
		if (commit) throw new Error('작업 공간의 저장본을 확인할 수 없습니다.');
		return regularFile(join(realpathSync.native(root), path))?.bytes ?? null;
	}
	const entry = await gitText(root, ['ls-tree', '--full-tree', '-z', commit ?? 'HEAD', '--', path]);
	const [, oid, name] = /^100(?:644|755) blob ([0-9a-f]{40}|[0-9a-f]{64})\t([^\0]+)\0$/.exec(entry) ?? [];
	return oid && name === path ? gitBytes(root, ['cat-file', 'blob', oid]) : null;
}

/** 발표가 세대와 파일을 함께 고정한 동안만 부른다. 쓰기 차례를 기다리거나 권한을 바꾸지 않는다. */
export async function presentationTag({ contentRoot, id, workspace, frozen }: {
	contentRoot: string; id: string; workspace?: string; frozen?: { root: string; commit: string };
}) {
	if (!validDeckId(id)) return null;
	const path = deckPath(id);
	const bytes = frozen ? await savedBytes(frozen.root, path, frozen.commit) :
		await savedBytes(contentRoot, path, workspace === undefined ? undefined : 'HEAD');
	return bytes && fileTag(bytes);
}

/** 붙여 넣을 구간의 매체 가운데 이 작업 공간에 넣을 수 없는 것을 저장 전에 알려 준다. */
function presence(access: ResourceAccess, media: EditorMediaPorts, request: Request, path: string, name?: string) {
	const refs = new URL(request.url).searchParams.getAll('ref');
	if (!refs.length || refs.length > 64 || !refs.every((ref) => /^[a-f0-9]{64}$/.test(ref))) {
		return refused(400, '확인할 그림·영상을 1개에서 64개까지 적어 주세요.');
	}
	return access.read(request, name, {
		kind: 'deck-media',
		resource: path,
		readOnly: async () => refused(403, '읽기 전용입니다.'),
		async committed({ writer, tx, head }) {
			if (!(await tx.read(path, head)).bytes) return absent();
			const files = await readMediaFiles(await bindCheckout(writer), head, refs);
			return Response.json({ missing: await media.unusable(writer.commonDir, files, refs) }, { headers: responseHeaders() });
		}
	});
}

/** 복제와 되돌리기는 주소의 작업 공간 안에서만 한다. 최종본은 라이브에서만 연다. 클라이언트는 경로나 파일 목록을 지정할 수 없다. */
function source(text: string, ports: DeckSavePorts, live: boolean) {
	const raw: unknown = JSON.parse(text);
	if (raw && typeof raw === 'object') {
		const keys = Object.keys(raw);
		if (keys.length === 1 && Object.hasOwn(raw, 'deck')) return null;
		if ('undelete' in raw && typeof raw.undelete === 'string') {
			// 지운 덱의 목록에서 골랐으면 latest를 함께 보낸다.
			if (keys.length === 1) return { undelete: raw.undelete, latest: false };
			if (keys.length === 2 && 'latest' in raw && raw.latest === true) return { undelete: raw.undelete, latest: true };
		}
		if ('from' in raw && typeof raw.from === 'string' && !ports.idIssue(raw.from) && 'etag' in raw && typeof raw.etag === 'string') {
			// 제목을 보내지 않으면 원본의 제목에 「사본」을 붙인다.
			if (keys.length === 2) return { from: raw.from, tag: raw.etag };
			if (keys.length === 3 && 'title' in raw && typeof raw.title === 'string') return { from: raw.from, tag: raw.etag, title: raw.title };
		}
		if (live && keys.length === 2 && 'final' in raw && typeof raw.final === 'string' && isFinalId(raw.final) &&
			'title' in raw && typeof raw.title === 'string') return { final: raw.final, title: raw.title };
	}
	return refused(400, '새 덱이나 복제할 원본과 태그, 되돌릴 커밋을 확인해 주세요.');
}

/** 최종본의 덱을 새 id와 제목으로 옮긴다. 그때의 장면은 묶은 커밋에서 짓는다. */
async function fromFinal(root: string, head: string, id: string, { final, title }: { final: string; title: string }, finals: FinalPorts) {
	const kept = await finalDeck(root, head, final);
	if (!kept) return refused(404, '최종본을 찾지 못했습니다.');
	if ('message' in kept) return refused(422, '최종본으로 덱을 만들 수 없습니다. ' + kept.message);
	const result = await finals.reopen({ ...kept, id, title, head });
	return result.ok ? { ok: true as const, bytes: new TextEncoder().encode(result.text) }
		: Response.json({ message: result.message, issues: result.issues }, { status: 422, headers: responseHeaders() });
}

/** 저장 검사는 통과 여부만 답한다. 최종본의 덱이 부르는 테마나 매체가 그사이 없어졌으면 그것을 알리고, 다른 까닭이면 null이다. */
async function blocked(
	{ writer, head }: { writer: WriterCheckout; head: string }, id: string, bytes: Uint8Array, media: EditorMediaPorts | undefined, finals: FinalPorts
) {
	const hashes = media?.hashes([{ path: deckPath(id), bytes }]) ?? [];
	const missing = media && hashes.length
		? await media.unusable(writer.commonDir, await readMediaFiles(await bindCheckout(writer), head, hashes), hashes) : [];
	const message = await finals.blocked({ id, text: decode(bytes) ?? '', media: missing });
	return message === null ? null : refused(422, message);
}

/** 매체 전송은 쓰기 후보를 만들지 않는다. 최종 PUT이 덱과 매체를 한 후보로 검사·저장한다. */
export function createDeckService(access: ResourceAccess, ports?: DeckSavePorts, requests?: RequestPorts, finals?: FinalPorts) {
	const uploads = createDeckUploads(access);
	const removal = ports && createDeckRemoval(access, ports, requests);
	const versions = ports && createDeckHistory(access, ports);
	return async (
		request: Request,
		{ id, name, media, move, rename, present, history, commit }: {
			id: string; name?: string; media?: true; move?: true; rename?: true; present?: true; history?: true; commit?: string;
		}
	) => {
		if (!ports || !removal || !versions || !validWorkspace(name) || ports.idIssue(id)) return missing();
		if (history) return versions(request, id, { name, commit });
		const path = deckPath(id);
		if (media) {
			if (!ports.media) return missing();
			if (present) return uploads.receive(request, path, name, 'present');
			return request.method === 'GET' || request.method === 'HEAD'
				? presence(access, ports.media, request, path, name) : uploads.receive(request, path, name);
		}
		if (present) return presentDeck({ access, ports, uploads }, request, { id, path, name });
		if (move) return request.method === 'POST' ? moveSegments(access, ports, request, id, name) : refused(405, '허용하지 않는 요청입니다.');
		if (rename) {
			// 실험에서 바꾸면 라이브의 최종본과 이어진 이름이 합치기 전까지 갈린다.
			if (name !== undefined) return missing();
			return request.method === 'POST' ? renameDeck(access, { decks: ports, requests, finals }, request, id) : refused(405, '허용하지 않는 요청입니다.');
		}
		if (request.method === 'GET' || request.method === 'HEAD') {
			return access.read(request, name, {
				kind: 'deck',
				resource: path,
				async readOnly(root, owner) {
					// 파일 편집 실험의 발표자 보기는 커밋 전이라도 화면에서 읽은 원문만 대조할 수 있다.
					const expected = owner === 'files' && request.method === 'GET' ? request.headers.get('x-presenter-tag') : null;
					const response = file(expected === null ? await savedBytes(root, path) : regularFile(join(root, path))?.bytes ?? null, closed);
					if (response.ok && expected !== null && response.headers.get('etag') !== expected) return stale();
					// 파일 편집 실험도 덱은 읽기 전용이다. 요청 등록은 별도 서비스가 다시 확인한다.
					if (response.ok && owner) response.headers.set('x-deck-owner', owner);
					return response;
				},
				committed: async ({ tx, head }, access) => file((await tx.read(path, head)).bytes, access)
			});
		}
		if (request.method === 'DELETE') return removal.remove(request, id, name);
		const create = request.method === 'POST';
		if (!create && request.method !== 'PUT') return refused(405, '허용하지 않는 요청입니다.');
		const input = await conditionalJson(request, 512 * 1024, access.localOrigin, create);
		if (input instanceof Response) return input;
		const key = request.headers.get('x-deck-media');
		if (key !== null && (create || !/^[a-f0-9]{32}$/.test(key))) return refused(400, '파일 전송 번호를 확인해 주세요.');
		if (!uniqueLibraryFields(input.text)) return refused(400, '중복된 칸이 없는 JSON을 입력해 주세요.');
		const copy = create ? source(input.text, ports, finals !== undefined && name === undefined) : null;
		if (copy instanceof Response) return copy;
		if (copy?.undelete !== undefined) return removal.restore(id, copy, name);
		const since = request.headers.get('x-deck-since');
		if (since !== null && (create || !/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(since))) return refused(400, '덱이 생긴 커밋을 확인해 주세요.');
		const suffix = ports.summary(request.headers.get('x-deck-operations'));
		if (suffix === null) return refused(400, '덱 편집 연산 이름을 확인해 주세요.');

		return access.write(name, [path], async (site) => {
			const { writer, tx, head } = site;
			if (create && !available(writer.root, id)) return taken();
			const changes: FileChange[] = [];
			let text = input.text;
			let previous: string | undefined;
			if (copy?.from !== undefined) {
				const files = await readDeckFolder(await bindCheckout(writer), head, copy.from);
				const original = files.find((file) => file.path === deckPath(copy.from));
				if (!original || fileTag(original.bytes) !== copy.tag) return stale();
				const raw = decode(original.bytes);
				if (raw === null || !uniqueLibraryFields(raw)) return invalid();
				text = raw;
				const prefix = 'decks/' + copy.from + '/';
				for (const file of files) {
					changes.push({ ...file, path: 'decks/' + id + '/' + file.path.slice(prefix.length) });
				}
			} else if (!create) {
				const file = await tx.read(path, head);
				if (!file.bytes || fileTag(file.bytes) !== input.tag) return stale();
				previous = decode(file.bytes) ?? undefined;
				// 복제한 덱이 이 이름을 이어 쓰면 내용이 같아 태그로 가리지 못한다. 이력을 읽지 못해도 저장하지 않는다.
				if (since !== null && !await ports.bornIn?.(writer.root, { id, since, head }).catch(() => false)) return stale();
			}

			const result = copy?.final !== undefined && finals
				? await fromFinal(writer.root, head, id, copy, finals) : await ports.encode({ id, text, create, previous, from: copy?.from, title: copy?.title }, name);
			if (result instanceof Response) return result;
			if (!result.ok) return Response.json({ message: '덱의 내용을 확인해 주세요.', issues: result.issues }, {
				status: 422, headers: responseHeaders()
			});
			// 목록을 다시 읽은 뒤에도 덱 저장이 차례를 기다리는 동안 후보가 교체될 수 있다.
			const themeTag = request.headers.get('x-theme-tag');
			if (themeTag !== null) {
				const tree = await treeAt(await bindCheckout(writer), head);
				const { theme } = JSON.parse(decode(result.bytes) ?? '{}');
				if (folderTags(tree, 'themes').get(theme) !== themeTag) {
					const response = refused(409, '테마가 바뀌었거나 삭제됐습니다. 다시 비교한 뒤 적용해 주세요.');
					response.headers.set('x-theme-changed', '1');
					return response;
				}
			}
			// 고친 덱은 언어 때문에 거절하지 않는다. 거절하면 사람이 쓴 것을 잃는다. 복제와 최종본은 원본의 테마를 그대로 이어받는다.
			if (create && !copy && ports.themeRefusal) {
				const { themes } = await readCatalogFiles(await bindCheckout(writer), head);
				const reason = ports.themeRefusal(
					themes.map(({ path, bytes }) => ({ path, text: decode(bytes) ?? '' })), JSON.parse(decode(result.bytes) ?? '{}'));
				if (reason) return refused(422, reason);
			}
			const tag = fileTag(result.bytes);
			let message = '';
			if (key !== null) {
				if (!ports.media) return missing();
				const files = uploads.take(key, path, name, input.tag);
				if (files instanceof Response) return files;
				if (request.signal.aborted) return invalid();
				const prepared = await prepareDeckMedia(ports.media, site, { path, bytes: result.bytes }, files);
				if (prepared instanceof Response) return prepared;
				if (request.signal.aborted) return invalid();
				changes.push(...prepared.changes);
				message = prepared.message;
			}
			if (!create && tag === input.tag && !changes.length) return new Response(null, { status: 204, headers: responseHeaders(tag) });
			const target = changes.find((file) => file.path === path);
			if (target) target.bytes = result.bytes;
			else changes.push({ path, bytes: result.bytes });
			const action = copy?.from !== undefined ? DECK_ACTIONS.copy + ' (원본 ' + copy.from + ')'
				: create ? DECK_ACTIONS.create + (copy ? ' (최종본 ' + copy.final + ')' : '') : DECK_ACTIONS.save + suffix;
			const report = await tx.save({
				expected: head, changes, message: '덱 ' + id + ' ' + action + message +
					(create ? '' : inboxTrailer('save', request.headers, writer.commonDir)),
				validate: async (commit) => await access.validate(commit) &&
					(key === null || !request.signal.aborted) && (!create || available(writer.root, id))
			});
			// 후보를 검사하는 동안 외부에서 같은 이름의 빈 폴더를 만들어도 생성 조건이 깨진다.
			if (create && report.problem === 'invalid' && !available(writer.root, id)) return taken();
			if (report.problem === 'invalid' && copy?.final !== undefined && finals) {
				const reason = await blocked(site, id, result.bytes, ports.media, finals).catch(() => null);
				if (reason) return reason;
			}
			const response = access.complete(head, report, name);
			if (!response.ok) return response;
			if (name !== undefined) ports.workspaceSaved(name, { [id]: tag });
			return new Response(null, { status: create ? 201 : 204, headers: responseHeaders(tag) });
		});
	};
}
