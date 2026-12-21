import { editLibrary, readLibrary, readLibraryFolder } from '../library.server.ts';
import { listWorkspaces } from '../../slices/workspaces/index.server.ts';

/** 라이브러리 검사에는 파일만, 작업 공간 조회에는 서버가 정한 루트만 넘긴다. */
export const libraryApi = {
	read: readLibrary,
	edit: editLibrary,
	folder: readLibraryFolder,
	listWorkspaces
};
