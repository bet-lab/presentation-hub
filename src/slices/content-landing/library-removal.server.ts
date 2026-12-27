/** 참고 항목과 묶음을 커밋 하나로 지우고, 그 커밋을 지목해 되돌린다. 덱의 삭제와 같은 쓰기 길을 쓴다. */
import { bindCheckout, type Checkout } from './checkout.server.ts';
import { readCatalogFiles, readTransferFiles } from './committed-files.server.ts';
import { lastRemoval, removedBy, touchedSince } from './folder-removal.server.ts';
import { readCommitted } from './objects.server.ts';
import type { LibraryPorts, RequestPorts } from './ports.ts';
import { answerRemoval, asksRemoval, type Chosen, removalInput, unreadDeck, unreadMessage, usedMessage } from './removal-input.server.ts';
import { saveProblem, type ResourceAccess } from './resource-access.server.ts';
import { checkOrigin, fileTag, refused, responseHeaders, writeTag } from './write-request.server.ts';
import type { ObjectName } from './write.values.ts';
import type { FileChange } from './write.wire.ts';

/** path는 항목이나 묶음의 파일이다. name이 없으면 라이브다. */
type Target = { name?: string; id: string; path: string };
type Row = Chosen & { path: string };

const missing = () => refused(404, '이미 삭제했거나 없는 자료입니다.');
const changed = () => refused(412, '그 사이 내용이 바뀌어 삭제하지 않았습니다. 최신 내용을 확인하고 다시 삭제해 주세요.');
const unreadable = () => refused(422, '참고 자료에 잘못된 파일이 있어 삭제하지 않았습니다.');
/** 파일마다 지금 판의 태그다. */
const tagsOf = (files: readonly { path: string; bytes: Uint8Array }[]) => new Map(files.map(({ path, bytes }) => [path, fileTag(bytes)]));
/** 한 번에 여러 개를 지우는 것은 애셋뿐이다. */
const assetPath = (id: string) => /^asset-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) ? 'library/items/' + id + '.json' : null;
const assetPaths = (paths: readonly string[]) => paths.filter((path) => path === assetPath(path.split('/').at(-1)?.slice(0, -'.json'.length) ?? ''));

export function createLibraryRemoval(access: ResourceAccess, ports: LibraryPorts, requests?: RequestPorts) {
	/** 쓰는 곳과 함께 지울 파일을 한 판에서 정한다. 읽지 못한 덱이나 요청이 있으면 정하지 않고 unread로 그 경로를 준다. */
	async function planAt(site: Checkout, commit: string, chosen: readonly string[]) {
		const files = await readTransferFiles(site, commit, 'requests');
		const asked = requests?.unfinished(files.requests) ?? { ok: true as const, requests: [] };
		const unread = unreadDeck(files.decks) ?? (asked.ok ? null : asked.path);
		return { files, unread, plan: unread === null ? ports.removal(files, chosen, asked.ok ? asked.requests : []) : null };
	}

	/** 그 커밋이 고른 자료를 이 규칙대로 지운 것이면 앞 판의 파일이다. 앞 판에서 다시 정한 파일과 지운 파일이 같아야 한다. */
	async function planned(site: Checkout, removed: { parent: ObjectName; paths: string[] }, chosen: readonly string[]) {
		const { files, plan } = await planAt(site, removed.parent.text, chosen);
		return plan?.ok && plan.value.paths.join('\0') === removed.paths.join('\0') ? files : null;
	}

	/** 고른 자료를 화면이 본 그대로 지운 커밋이다. 답을 받지 못한 화면이 삭제했는지 물을 때 찾는다. */
	async function doneBefore(site: Checkout, head: string, rows: readonly Row[]) {
		const paths = rows.map(({ path }) => path);
		const removed = await lastRemoval(site, head, paths);
		const files = removed && await planned(site, removed, paths);
		if (!removed || !files) return null;
		const tags = tagsOf(files.library);
		return rows.every(({ path, tag }) => tags.get(path) === tag) ? removed.commit.text : null;
	}

	function notify(name?: string) {
		if (name === undefined) ports.changed();
		else ports.workspaceChanged(name);
	}

	/** 화면이 읽은 판만 지운다. 하나라도 바뀌었거나 테마나 묶음처럼 쓰는 곳이 있으면 아무것도 지우지 않고 어느 것인지 답한다. */
	function erase(name: string | undefined, rows: readonly Row[], { message, gone, used }: {
		message: string; gone: () => Response; used: (found: { id: string; title: string; users: string }[]) => Response;
	}): Promise<Response> {
		return access.write(name, ['library'], async ({ writer, tx, head }) => {
			const site = await bindCheckout(writer);
			const { files, unread, plan } = await planAt(site, head, rows.map(({ path }) => path));
			const tags = tagsOf(files.library);
			if (rows.some(({ path }) => !tags.has(path))) return gone();
			if (rows.some(({ path, tag }) => tags.get(path) !== tag)) return changed();
			if (unread !== null) return refused(422, unreadMessage(unread));
			if (!plan?.ok) return unreadable();
			const found = plan.value.used.flatMap(({ path, title, users }) => {
				const row = rows.find((entry) => entry.path === path);
				return row ? [{ id: row.id, title, users }] : [];
			});
			if (found.length) return used(found);
			const before = [...files.library, ...files.themes];
			const report = await tx.save({
				expected: head, changes: plan.value.paths.map((path) => ({ path, bytes: null })),
				message, validate: (commit) => access.validate(commit, before)
			});
			const failed = saveProblem(access, head, report, name, '내용 검사를 통과하지 못해 삭제하지 않았습니다.');
			if (failed) return failed;
			notify(name);
			return Response.json({ commit: report.head }, { headers: responseHeaders() });
		});
	}

	/**
	 * 지운 커밋의 앞 판에서 다시 정한 파일과 그 커밋이 지운 파일이 같을 때만 되돌린다. 사이에 들어온 다른 커밋은 그대로 둔다. chosen은
	 * 그 커밋이 지운 경로에서 처음에 고른 자료를 찾는다. 고른 것이 하나면 그 파일의 태그를 함께 답한다.
	 */
	function recover(name: string | undefined, removal: string, message: string, chosen: (paths: readonly string[]) => string[]): Promise<Response> {
		return access.write(name, ['library'], async ({ writer, tx, head }) => {
			const site = await bindCheckout(writer);
			const removed = await removedBy(site, head, removal);
			const targets = removed ? chosen(removed.paths) : [];
			if (!removed || !targets.length || !await planned(site, removed, targets)) return refused(400, '이 자료를 삭제한 커밋이 아닙니다.');
			const changes: FileChange[] = [];
			for (const file of removed.paths) {
				if ((await tx.read(file, head)).bytes) return refused(412, '같은 자료가 이미 있어 되돌리지 않았습니다.');
				const { bytes, mode } = await readCommitted(site, removed.parent, file);
				changes.push({ path: file, bytes, mode: mode ?? undefined });
			}
			if (await touchedSince(site, head, removed)) return refused(412, '되돌렸다가 다시 삭제한 자료가 있어 되돌리지 않았습니다.');
			const only = targets.length === 1 ? (await readCommitted(site, removed.parent, targets[0])).bytes : null;
			const files = await readCatalogFiles(site, head);
			const before = [...files.library, ...files.themes];
			const report = await tx.save({ expected: head, changes, message, validate: (commit) => access.validate(commit, before) });
			const failed = saveProblem(access, head, report, name, '이 자료가 가리키는 참고나 묶음이 그 사이 없어져 되돌리지 못했습니다. 함께 삭제한 것이 있으면 그것부터 되돌려 주세요.');
			if (failed) return failed;
			notify(name);
			return new Response(null, { status: 201, headers: responseHeaders(only ? fileTag(only) : undefined) });
		});
	}

	return {
		async remove(request: Request, { name, id, path }: Target): Promise<Response> {
			const tag = checkOrigin(request, access.localOrigin) ?? writeTag(request);
			if (tag instanceof Response) return tag;
			const rows = [{ id, path, tag }];
			if (asksRemoval(request)) return answerRemoval(access, request, name, (site, head) => doneBefore(site, head, rows));
			return erase(name, rows, {
				message: '참고 자료 지우기 ' + id, gone: missing, used: ([{ users }]) => refused(409, users + '에서 쓰고 있어 삭제하지 않았습니다.')
			});
		},
		restore: (removal: string, { name, id, path }: Target) =>
			recover(name, removal, '참고 자료 지우기 되돌리기 ' + id, (paths) => paths.includes(path) ? [path] : []),

		/** 고른 애셋을 커밋 하나로 지우거나, 그 커밋을 되돌린다. used에는 쓰는 곳이 있는 애셋을 모두 적는다. */
		async assets(request: Request, name?: string): Promise<Response> {
			const input = await removalInput(request, access.localOrigin, '삭제할 애셋과 태그를 확인해 주세요.');
			if (input instanceof Response) return input;
			if ('undelete' in input) return recover(name, input.undelete, '애셋 지우기 되돌리기', assetPaths);
			const rows = input.remove.flatMap(({ id, tag }) => {
				const path = assetPath(id);
				return path ? [{ id, tag, path }] : [];
			});
			if (rows.length !== input.remove.length) return refused(400, '애셋만 한 번에 삭제할 수 있습니다.');
			if (asksRemoval(request)) return answerRemoval(access, request, name, (site, head) => doneBefore(site, head, rows));
			return erase(name, rows, {
				message: rows.length === 1 ? '참고 자료 지우기 ' + rows[0].id : '애셋 ' + rows.length + '개 지우기', gone: changed,
				used: (found) => Response.json(
					{ message: usedMessage(found.map(({ title, users }) => [title, users])), used: found },
					{ status: 409, headers: responseHeaders() }
				)
			});
		}
	};
}
