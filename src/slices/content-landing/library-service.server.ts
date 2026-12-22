/** 요청 본문은 큐 밖에서 받는다. 그 외의 목록·원문·수정은 한 차례에 확인한 소유권과 같은 판에서 처리한다. */
import type { AssetPorts } from './asset-service.server.ts';
import { bindCheckout } from './checkout.server.ts';
import { readCatalogFiles, readLibraryFiles } from './committed-files.server.ts';
import { libraryResource, type LibraryTarget } from './library.wire.ts';
import type { CanvasTarget, LibraryFile, LibraryPorts, LibraryResult } from './ports.ts';
import { readOnly, type ResourceAccess } from './resource-access.server.ts';
import type { WriterCheckout } from './writer-guard.server.ts';
import { deckFiles, deckThemes, serveTheme, themeTag } from './theme-service.server.ts';
import { conditionalJson, fileTag, invalid, refused, responseHeaders, stale } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';

type UsagePorts = Pick<AssetPorts, 'hashes' | 'usage'>;
type ReadTarget = { assets?: UsagePorts; path: string | null | CanvasTarget; themes: boolean };
type Catalog = { library: LibraryFile[]; themes: LibraryFile[]; decks: LibraryFile[] };
const missing = () => refused(404, '참고 자료를 찾지 못했습니다.');

function rejected(result: Extract<LibraryResult<unknown>, { ok: false }>) {
	return Response.json({ message: '참고 자료를 확인해 주세요.', issues: result.issues }, {
		status: 422, headers: responseHeaders()
	});
}

/** 항목·묶음·테마의 쓰인 곳은 목록에만 싣고 개별 파일은 태그에 대응하는 원문만 보낸다. */
function present(ports: LibraryPorts, files: Catalog, target: ReadTarget, writable: boolean) {
	const { path } = target;
	const catalog = ports.read(files.library);
	if (!catalog.ok && !target.themes) return rejected(catalog);
	// 잘못된 항목과 관계없는 테마는 읽을 수 있다. 쓰기는 전체 목록의 진단이 사라져야 연다.
	const data = catalog.ok ? catalog.value : null;
	if (path && typeof path !== 'string') {
		const canvas = ports.canvas?.(files.library, path);
		return canvas ? new Response(canvas.body, { status: canvas.status, headers: canvas.headers }) : missing();
	}
	if (path && !target.themes) {
		const source = files.library.find((file) => file.path === path);
		return source ? new Response(Buffer.from(source.bytes), { headers: responseHeaders(fileTag(source.bytes)) }) : missing();
	}

	const decks = deckThemes(files.decks, ports.themes);
	const result = ports.themes.read([...files.library, ...files.themes], data?.items, decks);
	const { issues, usage, reasons } = result;
	if (path) {
		const row = result.themes.find((theme) => theme.path === path);
		if (row) return serveTheme(row);
		return issues.some((issue) => issue.file === path) ? rejected({ ok: false, issues }) : missing();
	}
	const themes = result.themes.map(({ meta }) => meta);
	const assets = target.assets;
	const assetUsage = assets && data && !target.themes ? mediaUsage(assets, data.items, files.decks, decks) : undefined;
	const body = target.themes
		? { themes, reasons, usage, decks, issues, writable: writable && !issues.length }
		: { ...data, writable, usage, assetUsage, themes, decks, themeIssues: issues };
	return Response.json(body, { headers: responseHeaders() });
}

/** 덱 id와 파일명이 일치하고 중복 키가 없는 판에서만 구간 매체를 센다. */
function mediaUsage(
	assets: UsagePorts, items: readonly { id: string }[], files: readonly LibraryFile[], decks: readonly { id: string }[]
) {
	if (!items.some(({ id }) => id.startsWith('asset-'))) return [];
	const byPath = new Map(files.map((file) => [file.path, file]));
	return assets.usage(items, decks.flatMap(({ id }) => {
		const file = byPath.get('decks/' + id + '/deck.json');
		return file ? [{ id, hashes: assets.hashes([file]) }] : [];
	}));
}

async function fromFolder(ports: LibraryPorts, root: string, target: ReadTarget) {
	const files = await ports.folder(root);
	if (!files.ok) return rejected(files);
	const themes = target.themes || !target.path ? await ports.themes.folder(root) : null;
	if (themes && !themes.ok) return rejected(themes);
	const decks = target.path ? [] : await deckFiles(root);
	return present(ports, { library: files.value, themes: themes?.value ?? [], decks }, target, false);
}

async function committed(writer: WriterCheckout, head: string, target: ReadTarget): Promise<Catalog> {
	const site = await bindCheckout(writer);
	if (target.themes || !target.path) return readCatalogFiles(site, head, !target.path);
	return { library: await readLibraryFiles(site, head), themes: [], decks: [] };
}

export function createLibraryService(o: ResourceAccess, ports?: LibraryPorts, assets?: UsagePorts) {
	const handle = async (request: Request, target: LibraryTarget, themes: boolean): Promise<Response> => {
		const resource = themes ? libraryResource({ name: target.name }) : libraryResource(target);
		if (!ports || !resource) return missing();
		const { name } = target;
		const path = themes && target.id !== undefined ? ports.themes.path(target.id) : resource.path;
		if (themes && target.id !== undefined && !path) return missing();
		if (request.method === 'GET' || request.method === 'HEAD') {
			const view = { themes, assets, path: resource.canvas ? { ...resource.canvas, url: request.url } : path };
			return o.read(name, {
				readOnly: (root) => fromFolder(ports, root, view),
				committed: async ({ writer, head }, writable) => present(ports, await committed(writer, head, view), view, writable)
			});
		}
		if (request.method !== 'PUT' || !path || (!themes && !resource.editable)) return refused(405, '허용하지 않는 요청입니다.');
		if (themes && target.id === 'default') return readOnly();
		const input = await conditionalJson(request, 64 * 1024, o.localOrigin);
		if (input instanceof Response) return input;
		if (!uniqueLibraryFields(input.text)) return refused(400, '중복된 칸이 없는 JSON을 입력해 주세요.');

		return o.write(name, async ({ writer, tx, head }) => {
			// 다른 파일만 먼저 저장했으면 그 커밋의 까닭·묶음·진술로 다시 검사한다.
			const files = await committed(writer, head, { themes, path });
			const source = (themes ? files.themes : files.library).find((file) => file.path === path);
			const expected = themes ? themeTag(path, source?.bytes) : source && fileTag(source.bytes);
			if (input.tag !== expected) return stale();
			const result = themes && target.id
				? ports.themes.edit([...files.library, ...files.themes], target.id, input.bytes)
				: ports.edit(files.library, path, input.bytes);
			if (!result.ok) return rejected(result);
			if (result.value.path !== path) return invalid();
			const report = await tx.save({
				expected: head, changes: [{ path, bytes: result.value.bytes }],
				message: (themes ? '테마 판정과 상태 저장 ' : target.collection === 'items' ? '참고 항목 판정과 즐겨찾기 저장 ' : '취향 진술 저장 ') + target.id,
				validate: o.validate
			});
			const response = o.complete(head, report, name);
			if (response.ok) {
				if (name === undefined) ports.changed();
				else ports.workspaceChanged(name);
			}
			return response;
		});
	};
	return {
		library: (request: Request, target: LibraryTarget) => handle(request, target, false),
		themes: (request: Request, target: { name?: string; id?: string }) => handle(request, target, true)
	};
}
