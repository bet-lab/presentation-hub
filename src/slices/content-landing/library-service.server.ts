/** 요청 본문은 큐 밖에서 받는다. 그 외의 목록·원문·수정은 함께 확인한 소유권과 커밋 하나에서 처리한다. */
import type { AssetPorts } from './asset-service.server.ts';
import { bindCheckout } from './checkout.server.ts';
import { readCatalogFiles, readCatalogTree, readLibraryFiles } from './committed-files.server.ts';
import { folderTags } from './folder-removal.server.ts';
import { answerRemoval } from './removal-input.server.ts';
import { prepareThemeCandidate } from './theme-candidate.server.ts';
import { createThemeRemoval } from './theme-removal.server.ts';
import { createLibraryRemoval } from './library-removal.server.ts';
import { libraryResource, validWorkspace, type LibraryTarget } from './library.wire.ts';
import type { CanvasTarget, LibraryFile, LibraryPorts, LibraryResult, RequestPorts } from './ports.ts';
import { readOnly, saveProblem, type Access, type ResourceAccess } from './resource-access.server.ts';
import type { WriterCheckout } from './writer-guard.server.ts';
import { deckFiles, deckThemes, serveTheme, themeTag } from './theme-service.server.ts';
import { conditionalJson, fileTag, invalid, refused, responseHeaders, stale } from './write-request.server.ts';
import { singleStringField, uniqueLibraryFields } from './write-request.wire.ts';

type UsagePorts = Pick<AssetPorts, 'examples' | 'hashes' | 'media'>;
type ReadTarget = { assets?: UsagePorts; path: string | null | CanvasTarget; themes: boolean };
type Catalog = { folderTags?: { id: string; tag: string }[]; library: LibraryFile[]; themes: LibraryFile[]; decks: LibraryFile[] };
type Folder = { library: LibraryFile[]; root: string; decks: LibraryFile[] };
const missing = () => refused(404, '참고 자료를 찾지 못했습니다.');

function rejected(result: Extract<LibraryResult<unknown>, { ok: false }>) {
	return Response.json({ message: '참고 자료를 확인해 주세요.', issues: result.issues }, {
		status: 422, headers: responseHeaders()
	});
}

/** 목록에 실은 진술과 같은 원문에서만 파일별 조건부 저장 태그를 얻는다. */
function statementTags(files: readonly LibraryFile[]) {
	const tags: { id: string; tag: string }[] = [];
	for (const file of files) {
		const match = /^library\/statements\/([^/]+)\.json$/.exec(file.path);
		if (match) tags.push({ id: match[1], tag: fileTag(file.bytes) });
	}
	return tags;
}

/** 화면이 본 판의 항목과 묶음만 고치고 지우도록 파일마다 태그를 준다. 경로는 주소에 쓰는 꼴이다. */
function fileTags(files: readonly LibraryFile[]) {
	return files.flatMap(({ path, bytes }) => {
		const [, file] = /^library\/((?:items|sets)\/[^/]+)\.json$/.exec(path) ?? [];
		return file ? [{ path: file, tag: fileTag(bytes) }] : [];
	});
}

/** 항목·묶음·테마의 쓰인 곳은 목록에만 싣고 개별 파일은 태그에 대응하는 원문만 보낸다. */
async function present(ports: LibraryPorts, files: Catalog | Folder, target: ReadTarget, access: Access) {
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
	const result = 'root' in files
		? await ports.themes.readAt(files.root, files.library, data?.items, decks)
		: ports.themes.read([...files.library, ...files.themes], data?.items, decks);
	const { issues, usage, reasons, origins } = result;
	if (path) {
		const row = result.themes.find((theme) => theme.path === path);
		if (row) return serveTheme(row);
		// 폴더나 파일이 링크라서 읽지 못한 테마도 진단한다. 다른 id의 오류는 무관하다.
		const folder = path.slice(0, path.lastIndexOf('/'));
		const broken = issues.some(({ file }) => file === path ||
			('root' in files && (file === folder || file.startsWith(folder + '/'))));
		return broken ? rejected({ ok: false, issues }) : missing();
	}
	const themes = result.themes.map(({ meta }) => meta);
	const cited = { themes: origins.themes.map(({ name, set, sources }) => ({ name, set, sources })), tokens: origins.tokens };
	const assets = target.assets;
	const deckMedia = assets && data && !target.themes ? mediaUsage(assets, data.items, files.decks, decks) : undefined;
	const { writable } = access;
	const held = access.held !== null;
	const body = target.themes
		? { themes, reasons, usage, decks, issues, ...('folderTags' in files && { folderTags: files.folderTags }), writable: writable && !issues.length, held }
		: { ...data, statementTags: statementTags(files.library), fileTags: fileTags(files.library), writable, held, usage, deckMedia, themes, origins: cited, decks, themeIssues: issues };
	return Response.json(body, { headers: responseHeaders() });
}

/** 덱 id와 파일명이 일치하고 중복 키가 없는 판에서만 구간 매체를 센다. */
function mediaUsage(
	assets: UsagePorts, items: readonly { id: string }[], files: readonly LibraryFile[], decks: readonly { id: string }[]
) {
	if (!items.some(({ id }) => id.startsWith('asset-'))) return [];
	const byPath = new Map(files.map((file) => [file.path, file]));
	return assets.media(items, decks.flatMap(({ id }) => {
		const file = byPath.get('decks/' + id + '/deck.json');
		return file ? [{ id, hashes: assets.hashes([file]) }] : [];
	}));
}

async function fromFolder(ports: LibraryPorts, root: string, target: ReadTarget) {
	const files = await ports.folder(root);
	if (!files.ok) return rejected(files);
	const decks = target.path ? [] : await deckFiles(root);
	return present(ports, { library: files.value, root, decks }, target, { writable: false, held: null });
}

async function committed(writer: WriterCheckout, head: string, target: ReadTarget): Promise<Catalog> {
	const site = await bindCheckout(writer);
	if (target.themes || !target.path) {
		const catalog = await readCatalogTree(site, head, !target.path);
		if (!target.themes || target.path) return catalog;
		const tags = folderTags(catalog.tree, 'themes');
		return { ...catalog, folderTags: [...tags].map(([id, tag]) => ({ id, tag })) };
	}
	return { library: await readLibraryFiles(site, head), themes: [], decks: [] };
}

export function createLibraryService(o: ResourceAccess, ports?: LibraryPorts, assets?: UsagePorts, requests?: RequestPorts) {
	const themeRemoval = ports && createThemeRemoval(o, ports, requests);
	const removal = ports && createLibraryRemoval(o, ports, requests);
	const handle = async (request: Request, target: LibraryTarget, themes: boolean): Promise<Response> => {
		const resource = themes ? libraryResource({ name: target.name }) : libraryResource(target);
		if (!ports || !removal || !resource) return missing();
		const { name } = target;
		const path = themes && target.id !== undefined ? ports.themes.path(target.id) : resource.path;
		if (themes && target.id !== undefined && !path) return missing();
		if (themes && target.id && themeRemoval) {
			if (request.method === 'GET' && new URL(request.url).searchParams.has('number')) return answerRemoval(o, request, name);
			if (target.id === 'default' && request.method !== 'GET' && request.method !== 'HEAD') return readOnly();
			if (request.method === 'DELETE') return themeRemoval.remove(request, target.id, name);
			if (request.method === 'POST') return themeRemoval.restore(request, target.id, name);
		}
		if (request.method === 'GET' || request.method === 'HEAD') {
			const view = { themes, assets, path: resource.canvas ? { ...resource.canvas, url: request.url } : path };
			const list = view.path === null;
			return o.read(request, name, {
				kind: themes ? 'themes' : 'library',
				resource: 'library',
				revision: list ? () => name === undefined ? ports.eventRevision() : ports.workspaceEventRevision(name) : undefined,
				readOnly: (root) => fromFolder(ports, root, view),
				committed: async ({ writer, head }, access) => present(ports, await committed(writer, head, view), view, access)
			});
		}
		const candidate = themes && !path && request.method === 'POST';
		const { collection } = target;
		const removable = !themes && path && target.id && (collection === 'items' || collection === 'sets') ? { name, id: target.id, path } : null;
		if (removable && request.method === 'DELETE') return removal.remove(request, removable);
		const create = request.method === 'POST' && removable !== null;
		if (!candidate && (!path || (!create && request.method !== 'PUT') || (!themes && !resource.editable))) return refused(405, '허용하지 않는 요청입니다.');
		const input = await conditionalJson(request, 64 * 1024, o.localOrigin, create || candidate);
		if (input instanceof Response) return input;
		if (!uniqueLibraryFields(input.text)) return refused(400, '중복된 칸이 없는 JSON을 입력해 주세요.');
		if (create) {
			const undelete = singleStringField(input.text, 'undelete');
			if (undelete !== null) return removal.restore(undelete, removable);
			if (collection === 'items') return refused(405, '허용하지 않는 요청입니다.');
		}

		return o.write(name, ['library'], async ({ writer, tx, head }) => {
			const site = await bindCheckout(writer);
			const prepare = async () => {
				if (!path) return prepareThemeCandidate(site, head, ports, input, name);
				// 다른 파일만 먼저 저장했으면 그 커밋의 까닭·묶음·진술로 다시 검사한다.
				const files = await readCatalogFiles(site, head);
				const source = (themes ? files.themes : files.library).find((file) => file.path === path);
				const expected = themes ? themeTag(path, source?.bytes) : source && fileTag(source.bytes);
				if (create ? source : input.tag !== expected) return stale();
				const before = [...files.library, ...files.themes];
				const result: ReturnType<LibraryPorts['edit']> = themes && target.id
					? ports.themes.edit(before, target.id, input.bytes)
					: ports.edit(files.library, path, input.bytes);
				if (!result.ok) return rejected(result);
				if (result.value.path !== path) return invalid();
				// 소유권, 태그와 편집 규칙을 모두 확인한 뒤에만 빈 커밋과 변경 알림을 생략한다.
				if (source && Buffer.compare(source.bytes, result.value.bytes) === 0) {
					return new Response(null, { status: 204, headers: responseHeaders() });
				}
				const changes = [{ path, bytes: result.value.bytes }, ...result.value.with ?? []];
				const message = (themes ? '테마 판정과 상태 저장 ' : create ? '참고 묶음 만들기 ' :
					target.collection === 'items' ? '참고 항목 판정과 즐겨찾기 저장 ' :
						target.collection === 'sets' ? '참고 묶음 구성 저장 ' : '취향 진술 저장 ') + target.id;
				return { before, changes, message };
			};
			const batch = await prepare();
			if (batch instanceof Response) return batch;
			const { changes, message } = batch;
			const before = 'before' in batch ? batch.before : [];
			const sceneFailures: string[] = [];
			const report = await tx.save({
				expected: head, changes, message,
				validate: themes ? (commit) => o.validate(commit, undefined, sceneFailures)
					: (commit) => o.validate(commit, before)
			});
			if (report.problem === 'invalid' && report.head === head && sceneFailures.length) return refused(422, sceneFailures[0]);
			// 거절 사유도 처음 고정한 판과 저장하려던 원문으로만 재현한다.
			if (!themes && report.problem === 'invalid') {
				const paths = new Set(changes.map((file) => file.path));
				const after = [...before.filter((file) => !paths.has(file.path)), ...changes];
				const issues = ports.themes.introduced(before, after);
				if (issues.length) return rejected({ ok: false, issues });
			}
			const response = 'id' in batch
				? saveProblem(o, head, report, name, '내용 검사를 통과하지 못했습니다. 테마와 덱의 오류를 확인해 주세요.')
					?? Response.json({ id: batch.id }, { status: 201, headers: responseHeaders() })
				: o.complete(head, report, name);
			if (response.ok) {
				if (name === undefined) ports.changed();
				else ports.workspaceChanged(name);
				if (create) {
					const { bytes } = changes[0];
					return new Response(Buffer.from(bytes), { status: 201, headers: responseHeaders(fileTag(bytes)) });
				}
			}
			return response;
		});
	};
	return {
		library: (request: Request, target: LibraryTarget) => handle(request, target, false),
		/** 허브가 함께 싣는 예제의 목록이다. 내 자료와 섞지 않고, 쓰기 차례도 기다리지 않는다. */
		examples: async () => {
			const root = await assets?.examples();
			return ports && root ? fromFolder(ports, root, { assets, path: null, themes: false }) : missing();
		},
		assetRemovals: async (request: Request, { name }: { name?: string }) =>
			removal && validWorkspace(name) ? removal.assets(request, name) : missing(),
		themes: (request: Request, target: { name?: string; id?: string }) => handle(request, target, true)
	};
}
