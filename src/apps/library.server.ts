/** GET·조건부 편집·고정한 커밋·작업 폴더가 같은 항목과 묶음 검사를 사용한다. */
import { themeIssues, type ReferenceBase } from '../slices/content-landing/index.server.ts';
import { listDeckMedia } from '../slices/deck-catalog/index.server.ts';
import { checkContentMedia, type ReadCheckout } from '../slices/media/index.server.ts';
import { checkReference } from '../slices/requests/index.ts';
import {
	editTheme, introducedThemeIssues, readThemeFolder, readThemes, readThemesAt, themePath, themeUsage, type ThemeCatalog
} from '../slices/themes/index.server.ts';
import { changeItem, checkCanvases, decodeLibraryJson, readReferences, withMediaUses } from '../slices/references/index.server.ts';
import {
	collectLibrary, editLibraryFile, readLibraryFolder, referenceFiles, type LibraryFile, type LibraryResult
} from '../slices/taste/index.server.ts';

export { readLibraryFolder };
export type { LibraryFile, LibraryResult };
export type { TasteIssueJson as LibraryIssue } from '../slices/taste/index.ts';
export type LibraryJson = Extract<ReturnType<typeof readLibrary>, { ok: true }>['value'];

/** 한 판의 항목과 까닭을 먼저 읽어 묶음과 진술의 검증에 쓴다. */
function catalog(source: LibraryResult<readonly LibraryFile[]>) {
	const references = checkCanvases(source, readReferences(referenceFiles(source)));
	return withMediaUses(collectLibrary(source, references, decodeLibraryJson));
}

/** 입력 파일을 변경하지 않고 목록 또는 경로별 진단을 돌려준다. */
export function readLibrary(files: readonly LibraryFile[]) {
	return catalog({ ok: true, value: files });
}

/** 전체 목록을 대조하고 바꿀 파일 하나의 바이트만 돌려준다. */
export function editLibrary(files: readonly LibraryFile[], path: string, patch: Uint8Array) {
	return editLibraryFile(files, path, patch, readLibrary(files), changeItem, decodeLibraryJson);
}

/** 작업 폴더와 격리된 사본에도 같은 파일 검사를 쓴다. */
export async function readLibraryAt(contentRoot: string) {
	return catalog(await readLibraryFolder(contentRoot));
}

const ports = { checkReference, decodeLibraryJson, readLibrary };
const themeCatalog = (files: readonly LibraryFile[]) => readThemes(files, ports);

type UsageInputs = [items?: readonly { id: string; from?: string }[], decks?: readonly { id: string; theme: string }[]];
function withUsage(result: ThemeCatalog, [items = [], decks = []]: UsageInputs) {
	return { ...result, usage: themeUsage(result.themes.map(({ meta }) => meta), items, decks) };
}

export const themeApi = {
	path: themePath,
	folder: readThemeFolder,
	introduced: (before: readonly LibraryFile[], after: readonly LibraryFile[]) => introducedThemeIssues(before, after, ports),
	read: (files: readonly LibraryFile[], ...usage: UsageInputs) => withUsage(themeCatalog(files), usage),
	// 폴더 조회도 이미 읽은 참고 원문과 대조한다. 검사에는 위의 엄격한 folder를 쓴다.
	readAt: async (root: string, library: LibraryFile[], ...usage: UsageInputs) => {
		const result = await readThemesAt(root, { ...ports, readLibraryFolder: async () => ({ ok: true, value: library }) });
		return withUsage(result, usage);
	},
	edit: (files: readonly LibraryFile[], id: string, patch: Uint8Array) =>
		editTheme(themeCatalog(files), id, patch, decodeLibraryJson)
};

/** 작업 폴더와 반영 후보에서 한 번 읽은 참고를 매체와 테마의 출처 검사에 함께 넘긴다. */
export async function checkLibraryMedia(
	roots: { hubRoot: string; contentRoot: string }, media: { readCheckout: ReadCheckout }, report?: (issue: string) => void,
	referenceBase?: ReferenceBase
) {
	const source = await readLibraryFolder(roots.contentRoot);
	const checked = await checkContentMedia(roots, await listDeckMedia(roots), catalog(source), media);
	const issues = await themeIssues(themeApi, roots.contentRoot, source, checked.issues, report, referenceBase);
	return { ...checked, issues: [...checked.issues, ...issues] };
}
