/** 한 작업 공간의 같은 판에서 꺼낸 파일을 각 목록의 공개 판독기에 연결한다. */
import { join } from 'node:path';
import {
	requestIssues, requestsFromFolder, type RequestChange, type RequestFiles, type RequestHistory
} from '../slices/content-landing/index.server.ts';
import { readDeckShape } from '../slices/deck-editing/index.server.ts';
import { decodeLibraryJson } from '../slices/references/index.server.ts';
import { openRequests, parseRequestPath, requestCatalog, requestPath } from '../slices/requests/index.server.ts';
import { scanCommittedScenes, scanScenes } from '../slices/scene-catalog/index.server.ts';
import { checkLibraryMedia, readLibrary, readLibraryFolder, themeApi } from './library.server.ts';

function connect(workspace: string | null, files: Omit<RequestFiles, 'scenePaths'>, scenes: Awaited<ReturnType<typeof scanScenes>>) {
	const decoded = files.requests.map(({ path, bytes }) => ({ path, decoded: decodeLibraryJson(path, bytes) }));
	return openRequests(workspace, decoded, {
		readRequestCatalog: async (name) => requestCatalog(
			name, readLibrary(files.library), themeApi.read([...files.library, ...files.themes]).themes,
			files.decks.map(({ path, bytes }) => readDeckShape(new TextDecoder().decode(bytes), { id: path.split('/')[1] })),
			scenes
		)
	});
}

export function requestApi(hubRoot: string) {
	const hubScenes = join(hubRoot, 'src/scenes');
	const open = async (workspace: string | null, files: RequestFiles) =>
		connect(workspace, files, await scanCommittedScenes(hubScenes, files.scenePaths));
	return {
		path: requestPath,
		location: parseRequestPath,
		read: async (workspace: string | null, files: RequestFiles) => (await open(workspace, files)).rows,
		change: async (workspace: string | null, files: RequestFiles, file: string, patch: RequestChange) =>
			(await open(workspace, files)).change(file, patch),
		folder: (workspace: string | null, root: string) => requestsFromFolder(root, {
			folder: readLibraryFolder, themes: themeApi
		}, async (files) => (await connect(workspace, files, await scanScenes({ hubScenes, contentScenes: join(root, 'scenes') }))).rows)
	};
}

/** 허브 명령·반영·로컬 검사는 검사 중인 사본만 사용한다. 대상이 사라진 요청만 history가 고른 저장소의 앞 판과 견준다. */
export async function checkContent(
	history: () => Promise<RequestHistory | null>, ...args: Parameters<typeof checkLibraryMedia>
) {
	const [{ hubRoot, contentRoot }, , report] = args;
	const checked = await checkLibraryMedia(...args);
	const issues = await requestIssues(contentRoot, checked.issues, requestApi(hubRoot), history, report);
	return { ...checked, issues };
}
