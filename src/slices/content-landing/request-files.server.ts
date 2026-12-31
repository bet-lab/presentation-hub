/** 파일 편집자가 맡은 폴더와 검사를 위해 꺼낸 사본을 읽는다. 다른 폴더의 원문을 링크로 내주지 않는다. */
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { deckFiles } from './theme-service.server.ts';
import type { LibraryFile, LibraryPorts, RequestFiles, RequestPorts, RequestRow, SourceIssue } from './ports.ts';
import { introducedRequestIssues, issueLine, type RequestHistory } from './request-history.server.ts';
import { regularFile } from './worktree.server.ts';

function readRequestFolder(contentRoot: string): LibraryFile[] {
	const root = realpathSync.native(contentRoot);
	const files: LibraryFile[] = [];
	function entries(path: string) {
		const dir = join(root, path);
		const stat = lstatSync(dir, { throwIfNoEntry: false });
		if (!stat) return [];
		if (!stat.isDirectory() || realpathSync.native(dir) !== dir) throw new Error('요청 폴더를 확인할 수 없습니다.');
		return readdirSync(dir, { withFileTypes: true });
	}
	function read(path: string) {
		for (const entry of entries(path)) {
			// 파일 관리자가 폴더를 열 때 남기는 파일과 빈 폴더를 커밋하려고 둔 파일은 요청이 아니다.
			if ((entry.name === '.DS_Store' || entry.name === '.gitkeep') && entry.isFile()) continue;
			const file = path + '/' + entry.name;
			const source = regularFile(join(root, file));
			if (!source) throw new Error('요청을 읽는 동안 파일이 달라졌습니다.');
			files.push({ path: file, bytes: source.bytes });
		}
	}
	read('library/requests');
	for (const entry of entries('decks')) {
		if (entry.isDirectory()) read('decks/' + entry.name + '/requests');
	}
	return files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

/** 작업 폴더에서도 목록을 한 번만 수집한다. 다른 판의 파일이나 빈 목록으로 읽기 실패를 숨기지 않는다. */
export async function requestsFromFolder(
	root: string, ports: Pick<LibraryPorts, 'folder' | 'themes'>,
	read: (files: Omit<RequestFiles, 'scenePaths'>) => Promise<RequestRow[]>
) {
	const requests = readRequestFolder(root);
	if (!requests.length) return { requests, rows: [] };
	const [library, themes, decks] = await Promise.all([ports.folder(root), ports.themes.folder(root), deckFiles(root)]);
	if (!library.ok || !themes.ok) throw new Error('요청 대상 폴더를 읽지 못했습니다.');
	const rows = await read({ requests, library: library.value, themes: themes.value, decks });
	return { requests, rows };
}

/** 이 판이 새로 들인 문제만 돌려준다. 위치만 반영 명령에 보내고, 라이브러리 경로는 공통 검사에서 보고한다. */
export async function requestIssues(
	root: string, known: SourceIssue[], ports: Pick<RequestPorts, 'folder' | 'read' | 'sameRequest'>,
	history: () => Promise<RequestHistory | null>, report?: (issue: string) => void
) {
	if (known.length) return known;
	const { requests, rows } = await ports.folder(null, root);
	const issues = await introducedRequestIssues(requests, rows, ports.read, history, ports.sameRequest);
	for (const issue of issues) {
		if (issue.file.startsWith('decks/')) report?.(issueLine(issue));
	}
	return issues;
}
