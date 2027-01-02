/** 파일·작업 공간의 판은 쓰기 큐가 고정한다. 이 모듈은 그 판의 테마·덱·참고만 잇는다. */
import { lstat, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { bindCheckout, type WriteTarget } from './checkout.server.ts';
import { readCatalogFiles } from './committed-files.server.ts';
import type { LibraryFile, LibraryPorts, LibraryResult, ReferenceBase, SourceIssue, ThemePorts } from './ports.ts';
import { regularFile } from './worktree.server.ts';
import { decode, fileTag, responseHeaders } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';

type ThemeRow = ReturnType<ThemePorts['read']>['themes'][number];

/** 구판 메타의 부재는 최초 저장으로 같은 JSON이 생겨도 구별한다. */
export function themeTag(path: string, bytes?: Uint8Array | null) {
	return fileTag(bytes ?? Buffer.from('absent\0' + path));
}

export function serveTheme(row: ThemeRow) {
	const bytes = row.bytes ?? Buffer.from(JSON.stringify(row.meta));
	return new Response(Buffer.from(bytes), { headers: responseHeaders(themeTag(row.path, row.bytes)) });
}

/** 외부 변경 검토는 원문을 공개하지 않는다. 거절된 후보에서 위치와 규칙만 다시 읽는다. */
export async function rejectedThemeReview(writer: WriteTarget, commit: string, ports: ThemePorts) {
	const files = await readCatalogFiles(await bindCheckout(writer), commit);
	const issues = ports.read([...files.library, ...files.themes]).issues.map(({ file, path, rule }) => ({ file, path, rule }));
	if (!issues.length) return null;
	const { file, path } = issues[0];
	return Response.json({ message: '가리키는 자료를 확인해 주세요. ' + file + (path ? '#' + path : ''), issues }, {
		status: 422, headers: responseHeaders()
	});
}

/** 항목 검사 오류는 매체 검사로 보낸다. 반영 거절에는 파일과 칸만 전하고 원문은 싣지 않는다. */
export async function themeIssues(
	ports: ThemePorts, root: string, source: LibraryResult<LibraryFile[]>, known: SourceIssue[], report?: (issue: string) => void,
	referenceBase?: ReferenceBase
): Promise<SourceIssue[]> {
	if (!source.ok) return [];
	const folder = await ports.folder(root);
	const files = folder.ok ? [...source.value, ...folder.value] : [];
	const issues = !folder.ok ? folder.issues : referenceBase
		? ports.introduced(referenceBase, files) : ports.read(files).issues;
	const extra = issues.filter(({ file, path, rule }) =>
		!known.some((problem) => problem.file === file && problem.path === path && problem.rule === rule));
	for (const { file, path, rule } of extra) {
		if (!file.startsWith('library/')) report?.('[' + rule + '] ' + file + (path ? '#' + path : ''));
	}
	return extra;
}

/** 전송에는 같은 커밋 안에서 모든 출처가 확인된 목록만 쓴다. */
export function checkedReferences(
	references: ReturnType<LibraryPorts['read']>, issues: SourceIssue[]
): ReturnType<LibraryPorts['read']> {
	return issues.length ? { ok: false, issues } : references;
}

/** 읽기 전용 작업 사본의 덱은 폴더와 일반 파일을 확인한다. 미완성 덱은 다른 덱의 집계를 가리지 않는다. */
export async function deckFiles(root: string, strict = false) {
	const parent = await realpath(root);
	const folder = join(parent, 'decks');
	const parentStat = await lstat(folder).catch((error: NodeJS.ErrnoException) => {
		if (strict && error.code !== 'ENOENT') throw error;
		return null;
	});
	if (!parentStat) return [];
	if (!parentStat.isDirectory()) {
		if (strict) throw new Error('덱 폴더를 읽지 못했습니다.');
		return [];
	}
	const files: LibraryFile[] = [];
	for (const entry of await readdir(folder, { withFileTypes: true })) {
		if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.name)) continue;
		if (strict && entry.isSymbolicLink()) throw new Error('덱 폴더를 확인할 수 없습니다.');
		if (!entry.isDirectory()) continue;
		const path = 'decks/' + entry.name + '/deck.json';
		try {
			const file = regularFile(join(parent, path));
			if (file) files.push({ path, bytes: file.bytes });
		} catch (error) {
			if (strict) throw error;
			// 링크나 읽는 중 달라진 덱은 원문도 쓰인 곳도 내주지 않는다.
		}
	}
	return files;
}

/** 고정한 덱에서 id, 제목, 언어와 테마만 뽑는다. 발표자 노트 등은 목록으로 넘기지 않는다. */
export function deckThemes(files: readonly LibraryFile[], ports: ThemePorts) {
	const decks: { id: string; theme: string; title: string; language?: 'ko' | 'en' | 'mixed' }[] = [];
	for (const { path, bytes } of files) {
		const id = /^decks\/([a-z0-9]+(?:-[a-z0-9]+)*)\/deck\.json$/.exec(path)?.[1];
		const text = decode(bytes);
		if (!id || !text || !uniqueLibraryFields(text)) continue;
		const raw: unknown = JSON.parse(text);
		if (raw && typeof raw === 'object' && 'v' in raw && raw.v === 1 && 'id' in raw && raw.id === id &&
			'theme' in raw && typeof raw.theme === 'string' && ports.path(raw.theme)) {
			const language = 'language' in raw ? raw.language : undefined;
			decks.push({
				id, theme: raw.theme, title: 'title' in raw && typeof raw.title === 'string' ? raw.title : '',
				...((language === 'ko' || language === 'en' || language === 'mixed') && { language })
			});
		}
	}
	return decks.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
