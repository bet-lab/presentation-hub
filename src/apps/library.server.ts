/** GET·조건부 편집·고정한 커밋·작업 폴더가 같은 항목과 묶음 검사를 사용한다. */
import { listDeckMedia } from '../slices/deck-catalog/index.server.ts';
import { checkContentMedia, type ReadCheckout } from '../slices/media/index.server.ts';
import { checkCanvases } from '../slices/references/index.server.ts';
import { changeItem, decodeLibraryJson, readReferences } from '../slices/references/index.ts';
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
	return collectLibrary(source, references, decodeLibraryJson);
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

/** 검사 대상 폴더는 하나다. 격리한 사본에서는 기기 매체만 공용 Git 폴더에서 찾는다. */
export async function checkLibraryMedia(roots: { hubRoot: string; contentRoot: string }, ports: { readCheckout: ReadCheckout }) {
	return checkContentMedia(roots, await listDeckMedia(roots), await readLibraryAt(roots.contentRoot), ports);
}
