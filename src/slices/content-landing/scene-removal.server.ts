/**
 * 어디에서도 쓰지 않는 장면을 모아 보이고, 고른 장면의 폴더를 커밋 하나로 지우고, 그 커밋을 지목해 되돌린다. 라이브에서만 한다. 쓰는
 * 곳은 지울 때 같은 판에서 다시 센다. 장면을 뺀 후보 전체의 빌드와 덱 검사도 다른 저장처럼 통과해야 한다.
 */
import { createHash } from 'node:crypto';
import { bindCheckout, type Checkout } from './checkout.server.ts';
import { readSceneFiles } from './committed-files.server.ts';
import { filesBefore, lastRemoval, removedBy, removeFolders, touchedSince } from './folder-removal.server.ts';
import { ObjectName } from './write.values.ts';
import { treeOf } from './objects.server.ts';
import type { RequestPorts, ScenePorts } from './ports.ts';
import { answerRemoval, asksRemoval, type Chosen, removalInput, unreadDeck, unreadMessage, usedMessage } from './removal-input.server.ts';
import { saveProblem, type ResourceAccess } from './resource-access.server.ts';
import { refused, responseHeaders } from './write-request.server.ts';

/** 화면이 받는 목록이다. scenes가 null이면 지금 가릴 수 없다. unread는 고쳐야 풀리는 파일이고, 그것도 null이면 빌드가 끝나면 풀린다. */
export type UnusedScenesJson = {
	writable: boolean; held: boolean; unread: string | null;
	scenes: { id: string; name: string; with: string[]; tag: string }[] | null;
};
type Entries = ReadonlyMap<string, { mode: string; oid: string }>;

const folderOf = (id: string) => 'scenes/' + id;
const sceneOf = (path: string) => /^scenes\/([^/]+)\//.exec(path)?.[1] ?? null;
const answer = (body: object, status = 200) => Response.json(body, { status, headers: responseHeaders() });

/** 폴더에 든 파일의 이름과 내용이 모두 같을 때만 같은 태그다. 화면이 본 뒤에 고친 장면은 지우지 않는다. */
function sceneTags(entries: Entries): Map<string, string> {
	const hashes = new Map<string, ReturnType<typeof createHash>>();
	for (const [path, { mode, oid }] of entries) {
		const id = sceneOf(path);
		if (id === null) continue;
		const hash = hashes.get(id) ?? createHash('sha256');
		hashes.set(id, hash.update(path + '\0' + mode + '\0' + oid + '\0'));
	}
	return new Map([...hashes].map(([id, hash]) => [id, '"' + hash.digest('hex') + '"']));
}

export function createSceneRemoval(access: ResourceAccess, ports?: ScenePorts, requests?: RequestPorts) {
	const missing = () => refused(404, '이 허브에서는 쓰지 않는 슬라이드를 정리할 수 없습니다.');

	/** 쓰는 곳과 태그를 한 판에서 읽는다. */
	async function look(ports: ScenePorts, site: Checkout, commit: string) {
		const { files, finals, scenes } = await readSceneFiles(site, commit);
		const tags = sceneTags(scenes);
		const unread = unreadDeck([...files.decks, ...finals]);
		if (unread !== null) return { found: { ok: false as const, unread }, tags };
		const asked = requests?.unfinished(files.requests) ?? { ok: true as const, requests: [] };
		const found = asked.ok
			? await ports.unused({ paths: [...scenes.keys()], decks: files.decks, finals, library: files.library }, asked.requests)
			: { ok: false as const, unread: asked.path };
		return { found, tags };
	}

	/** 고른 장면을 화면이 본 그대로 지운 커밋이다. 답을 받지 못한 화면이 삭제했는지 물을 때 찾는다. */
	async function doneBefore(site: Checkout, head: string, chosen: readonly Chosen[]) {
		const removed = await lastRemoval(site, head, chosen.map(({ id }) => folderOf(id)));
		if (!removed) return null;
		const before = sceneTags(await treeOf(site, removed.parent));
		const ids = new Set(removed.paths.map(sceneOf));
		return ids.size === chosen.length && chosen.every(({ id, tag }) => ids.has(id) && before.get(id) === tag) ? removed.commit.text : null;
	}

	async function list(request: Request): Promise<Response> {
		if (!ports) return missing();
		return access.read(request, undefined, {
			kind: 'unused-scenes', resource: 'scenes',
			// 지울 수 없는 허브에서는 세지 않는다.
			readOnly: async () => answer({ writable: false, held: false, unread: null, scenes: [] } satisfies UnusedScenesJson),
			committed: async ({ writer, head }, { writable, held }) => {
				const { found, tags } = await look(ports, await bindCheckout(writer), head);
				return answer({
					writable, held: held !== null, unread: found.ok ? null : found.unread,
					scenes: found.ok ? found.scenes.map((scene) => ({ ...scene, tag: tags.get(scene.id) ?? '' })) : null
				} satisfies UnusedScenesJson);
			}
		});
	}

	function remove(ports: ScenePorts, chosen: readonly Chosen[]): Promise<Response> {
		return access.write(undefined, ['scenes'], async (site) => {
			const { found, tags } = await look(ports, await bindCheckout(site.writer), site.head);
			if (chosen.some(({ id, tag }) => tags.get(id) !== tag)) {
				return refused(412, '그 사이 슬라이드가 바뀌어 삭제하지 않았습니다. 목록을 확인하고 다시 삭제해 주세요.');
			}
			if (!found.ok) {
				return refused(409, found.unread === null ? '바뀐 내용을 아직 반영하는 중이라 삭제하지 않았습니다. 잠시 뒤 다시 삭제해 주세요.'
					: unreadMessage(found.unread));
			}
			const used = found.used.filter((scene) => chosen.some(({ id }) => id === scene.id));
			if (used.length) return answer({ message: usedMessage(used.map(({ name, users }) => [name, users])), used }, 409);
			const ids = new Set(chosen.map(({ id }) => id));
			const listed = new Map(found.scenes.map((scene) => [scene.id, scene]));
			// 목록에 없으면서 쓰는 곳도 없는 폴더는 장면이 아니다.
			if ([...ids].some((id) => !listed.has(id))) return refused(400, '삭제할 슬라이드를 확인해 주세요.');
			const left = [...ids].flatMap((id) => listed.get(id)?.with.filter((other) => !ids.has(other)) ?? []);
			if (left.length) {
				const names = [...new Set(left)].map((id) => '「' + (listed.get(id)?.name ?? id) + '」').join(', ');
				return refused(409, '고른 슬라이드를 바탕으로 만든 ' + names + '도 함께 골라야 삭제할 수 있습니다.');
			}
			const message = ids.size === 1 ? '장면 지우기 ' + chosen[0].id : '장면 ' + ids.size + '개 지우기';
			const removed = await removeFolders(site, [...ids].map(folderOf), message, access.validate);
			if ('unknown' in removed) {
				return refused(409, '슬라이드 폴더에 허브가 모르는 파일이 있어 삭제하지 않았습니다: ' + removed.folder + '/' + removed.unknown);
			}
			const failed = saveProblem(access, site.head, removed.report, undefined, '내용 검사를 통과하지 못해 삭제하지 않았습니다.');
			return failed ?? answer({ commit: removed.report.head });
		});
	}

	/** 장면 폴더만 통째로 지운 커밋이면 그 폴더와 앞 판이다. 앞 판에서 장면이 아니던 폴더는 되돌리지 않는다. */
	async function removedScenes(ports: ScenePorts, site: Checkout, head: string, input: string) {
		const removed = await removedBy(site, head, input);
		if (!removed) return null;
		const [before, after] = [await treeOf(site, removed.parent), await treeOf(site, removed.commit)];
		const [scenes, left] = [new Set(await ports.listed([...before.keys()])), new Set([...after.keys()].map(sceneOf))];
		const ids = [...new Set(removed.paths.map(sceneOf))];
		const folders = ids.flatMap((id) => id !== null && scenes.has(id) && !left.has(id) ? [folderOf(id)] : []);
		return folders.length === ids.length ? { ...removed, folders } : null;
	}

	function restore(ports: ScenePorts, removal: string): Promise<Response> {
		return access.write(undefined, ['scenes'], async ({ writer, tx, head }) => {
			const site = await bindCheckout(writer);
			const removed = await removedScenes(ports, site, head, removal);
			const current = ObjectName.parse(head, site.format);
			if (!removed || !current) return refused(400, '슬라이드를 삭제한 커밋이 아닙니다.');
			const { folders, parent } = removed;
			const taken = [...(await treeOf(site, current)).keys()].some((path) => folders.some((folder) => path.startsWith(folder + '/')));
			if (taken) return refused(412, '같은 이름의 슬라이드가 있어 되돌리지 않았습니다.');
			if (await touchedSince(site, head, removed)) return refused(412, '되돌렸다가 다시 삭제한 슬라이드가 있어 되돌리지 않았습니다.');
			const changes = await filesBefore(site, parent, folders);
			const message = folders.length === 1 ? '장면 지우기 되돌리기 ' + folders[0].slice(folderOf('').length) : '장면 ' + folders.length + '개 지우기 되돌리기';
			const report = await tx.save({ expected: head, changes, message, validate: access.validate });
			return saveProblem(access, head, report, undefined, '내용 검사를 통과하지 못해 되돌리지 않았습니다.') ??
				new Response(null, { status: 201, headers: responseHeaders() });
		});
	}

	async function change(request: Request): Promise<Response> {
		if (!ports) return missing();
		const input = await removalInput(request, access.localOrigin, '삭제할 슬라이드와 태그를 확인해 주세요.');
		if (input instanceof Response) return input;
		if ('undelete' in input) return restore(ports, input.undelete);
		const chosen = input.remove;
		return asksRemoval(request) ? answerRemoval(access, request, undefined, (site, head) => doneBefore(site, head, chosen)) : remove(ports, chosen);
	}

	return { list, change };
}
