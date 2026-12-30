/** 테마의 판정과 덱은 빌더가 읽지 않는다. 그림을 생략할 수 있는지는 빌더의 답과 별개로 두 커밋에서 다시 구한다. */
import { readFinalDecks, readThemeFiles } from './committed-files.server.ts';
import type { LibraryFile, SourceIssue, ThemePorts } from './ports.ts';
import type { RequestHistory } from './request-history.server.ts';
import { deckFiles } from './theme-service.server.ts';
import { decode } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';

export function themeFields(file: LibraryFile) {
	const text = decode(file.bytes);
	if (!text || !uniqueLibraryFields(text)) return null;
	const value: unknown = JSON.parse(text);
	if (!value || typeof value !== 'object' || !('v' in value) || value.v !== 1) return null;
	return value;
}

type Sources = { decks: readonly LibraryFile[]; themes: readonly LibraryFile[] };
function selection(files: Sources) {
	const retired = new Set<string>();
	for (const file of files.themes) {
		const id = /^themes\/([^/]+)\/theme\.json$/.exec(file.path)?.[1];
		if (!id || id === 'default') continue;
		const meta = themeFields(file);
		if (meta && 'id' in meta && meta.id === id && 'status' in meta && meta.status === 'retired') retired.add(id);
	}
	const skip = new Set(retired);
	for (const file of files.decks) {
		if (!skip.size) break;
		const deck = themeFields(file);
		if (!deck || !('theme' in deck) || typeof deck.theme !== 'string') skip.clear();
		else skip.delete(deck.theme);
	}
	return { retired, skip };
}

/** 작업 폴더를 직접 검사할 때도 같은 기준이다. 출처 진단은 기존 메타 검사에서 따로 한다. */
export async function skippedThemes(root: string, folder: ThemePorts['folder']) {
	const files = await folder(root);
	return files.ok ? selection({ themes: files.value, decks: await deckFiles(root) }).skip : new Set<string>();
}

type Files = Awaited<ReturnType<typeof readThemeFiles>>;

/** 실험에서 삭제한 뒤 라이브에 최종본이 생길 수 있다. 합친 커밋에서 없어진 테마가 있을 때만 보관한 덱을 연다. */
async function checkFinals({ site, commit }: RequestHistory, before: Files, current: Files): Promise<SourceIssue[]> {
	const removed = new Set<string>();
	for (const path of before.tree.keys()) {
		const id = /^themes\/([^/]+)\/theme\.css$/.exec(path)?.[1];
		if (id && !current.tree.has(path)) removed.add(id);
	}
	if (!removed.size) return [];
	const issues: SourceIssue[] = [];
	for (const file of await readFinalDecks(site, commit)) {
		const deck = themeFields(file);
		const theme = deck && 'theme' in deck && typeof deck.theme === 'string' ? deck.theme : null;
		if (theme !== null && !removed.has(theme)) continue;
		issues.push({
			file: file.path, path: 'theme', rule: 'final-theme',
			message: theme === null ? '최종본의 테마를 확인할 수 없습니다.' : '최종본이 쓰는 테마 ' + theme + '를 삭제할 수 없습니다.'
		});
	}
	return issues;
}

/** 검사 대상에 다시 든 테마는 앞 판의 그림과 같아도 그린다. 사용 중인 테마의 은퇴를 풀 때도 마찬가지다. */
export async function themeChecks(history: RequestHistory | null) {
	const resume = new Set<string>();
	const issues: SourceIssue[] = [];
	if (!history) return { skip: new Set<string>(), resume, issues, previous: undefined, base: undefined };
	const { site, commit, base } = history;
	const current = await readThemeFiles(site, commit);
	const { retired, skip } = selection(current);
	if (base) {
		const files = await readThemeFiles(site, base);
		issues.push(...await checkFinals(history, files, current));
		const before = selection(files);
		for (const id of before.retired) {
			if (current.tree.has('themes/' + id + '/theme.css') &&
				(!retired.has(id) || (before.skip.has(id) && !skip.has(id)))) resume.add(id);
		}
	}
	// 앞 판을 주지 않으면 덱·판정만 바뀌어도 후보 검사가 그릴 세대와 장면 파일을 준비한다.
	return { skip, resume, issues, previous: base ?? undefined, base: resume.size ? undefined : base ?? undefined };
}
