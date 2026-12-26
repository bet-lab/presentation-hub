/** 참고 항목이나 묶음 하나를 커밋 하나로 지우고, 그 커밋을 지목해 되돌린다. 덱의 삭제와 같은 쓰기 길을 쓴다. */
import { bindCheckout, type Checkout } from './checkout.server.ts';
import { readCatalogFiles, readTransferFiles } from './committed-files.server.ts';
import { removedBy } from './folder-removal.server.ts';
import { readCommitted } from './objects.server.ts';
import type { LibraryPorts, RequestPorts } from './ports.ts';
import { saveProblem, type ResourceAccess } from './resource-access.server.ts';
import { checkOrigin, fileTag, refused, responseHeaders, writeTag } from './write-request.server.ts';
import type { FileChange } from './write.wire.ts';

/** path는 항목이나 묶음의 파일이다. name이 없으면 라이브다. */
type Target = { name?: string; id: string; path: string };

const missing = () => refused(404, '이미 삭제했거나 없는 자료입니다.');
const unreadable = () => refused(422, '참고 자료에 잘못된 파일이 있어 삭제하지 않았습니다.');

export function createLibraryRemoval(access: ResourceAccess, ports: LibraryPorts, requests?: RequestPorts) {
	/** 쓰는 곳과 함께 지울 파일을 한 판에서 정한다. */
	async function planAt(site: Checkout, commit: string, { name, path }: Target) {
		const files = await readTransferFiles(site, commit, 'requests');
		const rows = await requests?.read(name ?? null, files) ?? [];
		return { files, plan: ports.removal(files, path, rows) };
	}

	function notify(name?: string) {
		if (name === undefined) ports.changed();
		else ports.workspaceChanged(name);
	}

	/** 화면이 읽은 판만 지운다. 테마나 묶음처럼 쓰는 곳이 있으면 지우지 않고 어디인지 답한다. */
	async function remove(request: Request, target: Target): Promise<Response> {
		const tag = checkOrigin(request, access.localOrigin) ?? writeTag(request);
		if (tag instanceof Response) return tag;
		const { name, id, path } = target;
		return access.write(name, ['library'], async ({ writer, tx, head }) => {
			const { files, plan } = await planAt(await bindCheckout(writer), head, target);
			const source = files.library.find((file) => file.path === path);
			if (!source) return missing();
			if (fileTag(source.bytes) !== tag) return refused(412, '그 사이 내용이 바뀌어 삭제하지 않았습니다. 최신 내용을 확인하고 다시 삭제해 주세요.');
			if (!plan.ok) return unreadable();
			if (plan.value.used) return refused(409, plan.value.used);
			const before = [...files.library, ...files.themes];
			const report = await tx.save({
				expected: head, changes: plan.value.paths.map((file) => ({ path: file, bytes: null })),
				message: '참고 자료 지우기 ' + id, validate: (commit) => access.validate(commit, before)
			});
			const failed = saveProblem(access, head, report, name, '내용 검사를 통과하지 못해 삭제하지 않았습니다.');
			if (failed) return failed;
			notify(name);
			return Response.json({ commit: report.head }, { headers: responseHeaders() });
		});
	}

	/** 지운 커밋의 앞 판에서 다시 정한 파일과 그 커밋이 지운 파일이 같을 때만 되돌린다. 사이에 들어온 다른 커밋은 그대로 둔다. */
	function restore(removal: string, target: Target): Promise<Response> {
		const { name, id, path } = target;
		return access.write(name, ['library'], async ({ writer, tx, head }) => {
			const site = await bindCheckout(writer);
			const removed = await removedBy(site, head, removal);
			const planned = removed?.paths.includes(path) ? (await planAt(site, removed.parent.text, target)).plan : null;
			if (!removed || !planned?.ok || planned.value.paths.join('\0') !== removed.paths.join('\0')) {
				return refused(400, '이 자료를 삭제한 커밋이 아닙니다.');
			}
			const changes: FileChange[] = [];
			for (const file of removed.paths) {
				if ((await tx.read(file, head)).bytes) return refused(412, '같은 자료가 이미 있어 되돌리지 않았습니다.');
				const { bytes, mode } = await readCommitted(site, removed.parent, file);
				changes.push({ path: file, bytes, mode: mode ?? undefined });
			}
			const { bytes } = await readCommitted(site, removed.parent, path);
			if (!bytes) return missing();
			const files = await readCatalogFiles(site, head);
			const before = [...files.library, ...files.themes];
			const report = await tx.save({
				expected: head, changes, message: '참고 자료 지우기 되돌리기 ' + id, validate: (commit) => access.validate(commit, before)
			});
			const failed = saveProblem(access, head, report, name, '이 자료가 가리키는 참고나 묶음이 그 사이 없어져 되돌리지 못했습니다. 함께 삭제한 것이 있으면 그것부터 되돌려 주세요.');
			if (failed) return failed;
			notify(name);
			return new Response(null, { status: 201, headers: responseHeaders(fileTag(bytes)) });
		});
	}

	return { remove, restore };
}
