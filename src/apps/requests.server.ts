/** 한 작업 공간의 같은 판에서 꺼낸 파일을 각 목록의 공개 판독기에 연결한다. */
import { join } from 'node:path';
import { deckFiles, readRequestFolder, type RequestFiles } from '../slices/content-landing/index.server.ts';
import { readDeckShape } from '../slices/deck-catalog/index.server.ts';
import { decodeLibraryJson } from '../slices/references/index.server.ts';
import { openRequests } from '../slices/requests/index.server.ts';
import { requestPath } from '../slices/requests/index.ts';
import { scanCommittedScenes, scanScenes } from '../slices/scene-catalog/index.server.ts';
import { checkLibraryMedia, readLibrary, readLibraryFolder, themeApi } from './library.server.ts';

function connect(workspace: string | null, files: Omit<RequestFiles, 'scenePaths'>, scenes: Awaited<ReturnType<typeof scanScenes>>) {
	const refs = readLibrary(files.library);
	if (!refs.ok || !scenes.ok) throw new Error('요청 대상 목록을 확인할 수 없습니다.');
	const themes = themeApi.read([...files.library, ...files.themes]);
	const decks = files.decks.flatMap(({ path, bytes }) => {
		const id = path.split('/')[1];
		const parsed = readDeckShape(new TextDecoder().decode(bytes), { id });
		return parsed.ok ? [parsed.deck] : [];
	});
	const decoded = files.requests.map(({ path, bytes }) => ({ path, decoded: decodeLibraryJson(path, bytes) }));
	return openRequests(workspace, decoded, {
		readRequestCatalog: async () => ({
			workspace, decks, scenes: scenes.list.scenes.map(({ id }) => id),
			items: refs.value.targets, sets: refs.value.sets.map(({ id }) => id), themes: themes.themes.map(({ meta }) => meta.id)
		})
	});
}

export function requestApi(hubRoot: string) {
	const hubScenes = join(hubRoot, 'src/scenes');
	return {
		path: requestPath,
		open: async (workspace: string | null, files: RequestFiles) =>
			connect(workspace, files, await scanCommittedScenes(hubScenes, files.scenePaths)),
		folder: async (workspace: string | null, root: string) => {
			const requests = readRequestFolder(root);
			if (!requests.length) return { requests, rows: [] };
			const [library, themes, decks, scenes] = await Promise.all([
				readLibraryFolder(root), themeApi.folder(root), deckFiles(root), scanScenes({ hubScenes, contentScenes: join(root, 'scenes') })
			]);
			if (!library.ok || !themes.ok) throw new Error('요청 대상 폴더를 읽지 못했습니다.');
			const { rows } = await connect(workspace, { requests, library: library.value, themes: themes.value, decks }, scenes);
			return { requests, rows };
		}
	};
}

/** 허브 명령·반영·로컬 검사는 검사 중인 사본만 사용한다. 원문은 진단에 담지 않는다. */
export async function checkContent(...args: Parameters<typeof checkLibraryMedia>) {
	const [{ hubRoot, contentRoot }, , report] = args;
	const checked = await checkLibraryMedia(...args);
	if (checked.issues.length) return checked;
	const { rows } = await requestApi(hubRoot).folder(null, contentRoot);
	const issues = rows.flatMap((row) => row.issues);
	for (const { file, path, rule } of issues) {
		if (file.startsWith('decks/')) report?.('[' + rule + '] ' + file + (path ? '#' + path : ''));
	}
	return { ...checked, issues };
}
