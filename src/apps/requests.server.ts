/** 한 작업 공간의 같은 판에서 꺼낸 파일을 각 목록의 공개 판독기에 연결한다. */
import { join } from 'node:path';
import {
	requestIssues, requestsFromFolder, type RequestChange, type RequestFiles, type RequestHistory
} from '../slices/content-landing/index.server.ts';
import { readDeckShape, segmentTitle, type SceneMetaListJson } from '../slices/deck-editing/index.server.ts';
import { capture, decodeLibraryJson, tilePiece } from '../slices/references/index.server.ts';
import { openRequests, parseRequestPath, requestCatalog, requestPath, requestPlaces, unfinishedRequests } from '../slices/requests/index.server.ts';
import { scanCommittedScenes, scanScenes } from '../slices/scene-catalog/index.server.ts';
import { checkLibraryMedia, readLibrary, readLibraryFolder, themeApi } from './library.server.ts';

type SceneNames = SceneMetaListJson['scenes'];

/** 요청 파일의 원문이다. 라이브러리와 같은 규칙으로 읽는다. */
const decode = (files: RequestFiles['requests']) => files.map(({ path, bytes }) => ({ path, decoded: decodeLibraryJson(path, bytes) }));

function connect(
	workspace: string | null, files: Omit<RequestFiles, 'scenePaths'>, scenes: Awaited<ReturnType<typeof scanScenes>>, metas: SceneNames
) {
	const decoded = decode(files.requests);
	const refs = readLibrary(files.library);
	const { themes } = themeApi.read([...files.library, ...files.themes]);
	const decks = files.decks.map(({ path, bytes }) => readDeckShape(new TextDecoder().decode(bytes), { id: path.split('/')[1] }));
	return openRequests(workspace, decoded, {
		readRequestCatalog: async (name) => requestCatalog(name, refs, themes, decks, scenes)
	}, requestPlaces({ refs, themes, decks, scenes: metas }, {
		segmentTitle: (segment) => segmentTitle(segment, metas.find(({ id }) => id === segment.scene)), pieceName: tilePiece, capture
	}));
}

/** 장면의 이름은 라이브의 지금 세대에서 읽는다. 읽지 못했거나 실험에만 있는 장면은 id로 부른다. */
export function requestApi(hubRoot: string, live: () => Promise<SceneMetaListJson> = async () => ({ scenes: [] })) {
	const hubScenes = join(hubRoot, 'src/scenes');
	const metas = () => live().then(({ scenes }) => scenes, (): SceneNames => []);
	const open = async (workspace: string | null, files: RequestFiles) =>
		connect(workspace, files, await scanCommittedScenes(hubScenes, files.scenePaths), await metas());
	return {
		path: requestPath,
		location: parseRequestPath,
		read: async (workspace: string | null, files: RequestFiles) => (await open(workspace, files)).rows,
		unfinished: (files: RequestFiles['requests']) => unfinishedRequests(decode(files)),
		change: async (workspace: string | null, files: RequestFiles, file: string, patch: RequestChange) =>
			(await open(workspace, files)).change(file, patch),
		folder: (workspace: string | null, root: string) => requestsFromFolder(root, {
			folder: readLibraryFolder, themes: themeApi
		}, async (files) => {
			const scenes = await scanScenes({ hubScenes, contentScenes: join(root, 'scenes') });
			return (await connect(workspace, files, scenes, await metas())).rows;
		})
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
