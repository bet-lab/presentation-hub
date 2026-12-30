/** 테마의 판정과 덱은 빌더가 읽지 않는다. 그림을 생략할 수 있는지는 빌더의 답과 별개로 두 커밋에서 다시 구한다. */
import { gitText } from '../../platform/git.server.ts';
import type { Checkout } from './checkout.server.ts';
import { readFinalDecks, readFinalNames, readThemeFiles, treeAt } from './committed-files.server.ts';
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

type Tree = Awaited<ReturnType<typeof treeAt>>;

export function deckTheme(file: LibraryFile): string | null {
	const deck = themeFields(file);
	return deck && 'theme' in deck && typeof deck.theme === 'string' ? deck.theme : null;
}

const hasTheme = (tree: Tree, id: string) => id === 'default' || tree.has('themes/' + id + '/theme.css');

export async function restoreThemeFirst(site: Checkout, head: string, id: string | null) {
	return id && !hasTheme(await treeAt(site, head), id) ? '먼저 테마 ' + id + '를 되돌려 주세요.' : null;
}

export async function finalNames(site: Checkout, commit: string) {
	const names = new Map<string, string>();
	for (const file of await readFinalNames(site, commit)) {
		const record = themeFields(file);
		if (record && 'name' in record && typeof record.name === 'string') names.set(file.path.split('/')[1], record.name);
	}
	return names;
}

/** 저장·실험 반영은 받는 판만, 동기화는 고정한 두 기기의 판을 본다. 커밋 자체를 검사할 때는 그 부모가 비교 대상이다. */
type FinalSources = 'parents' | { remote?: string | null };

export async function missingFinalThemes({ site, commit, base }: RequestHistory, sources: FinalSources) {
	const current = await treeAt(site, commit);
	const missing = (await readFinalDecks(site, commit)).flatMap((file) => {
		const theme = deckTheme(file);
		return theme && hasTheme(current, theme) ? [] : [{ file: file.path, id: file.path.split('/')[1], theme }];
	});
	if (!missing.length) return [];
	if (sources !== 'parents' && sources.remote === commit) {
		for (const { id } of missing) console.warn('원격 최종본의 테마를 찾을 수 없습니다.', id);
		return [];
	}
	const earlier = new Set<string>();
	if (base) earlier.add(base);
	if (sources === 'parents') {
		const parents = (await gitText(site.root, ['rev-list', '--parents', '-n', '1', commit])).split(' ').slice(1);
		for (const parent of parents) earlier.add(parent);
	} else if (sources.remote) earlier.add(sources.remote);
	const trees = await Promise.all([...earlier].map((at) => treeAt(site, at)));
	return missing.filter(({ file, theme }) => !trees.some((tree) =>
		tree.get(file)?.oid === current.get(file)?.oid && (!theme || !hasTheme(tree, theme))));
}

async function checkFinals(history: RequestHistory, sources: FinalSources): Promise<SourceIssue[]> {
	const missing = await missingFinalThemes(history, sources);
	if (!missing.length) return [];
	const names = await finalNames(history.site, history.commit);
	return missing.map(({ file, id, theme }) => ({
		file, path: 'theme', rule: 'final-theme',
		message: '최종본 「' + (names.get(id) ?? id) + '」' + (theme
			? '에 쓰인 테마 ' + theme + '를 찾을 수 없습니다.' : '의 테마를 확인할 수 없습니다.')
	}));
}

/** 검사 대상에 다시 든 테마는 앞 판의 그림과 같아도 그린다. 사용 중인 테마의 은퇴를 풀 때도 마찬가지다. */
export async function themeChecks(history: RequestHistory | null, sources: FinalSources = 'parents') {
	const resume = new Set<string>();
	const issues: SourceIssue[] = [];
	if (!history) return { skip: new Set<string>(), resume, issues, previous: undefined, base: undefined };
	const { site, commit, base } = history;
	const current = await readThemeFiles(site, commit);
	const { retired, skip } = selection(current);
	issues.push(...await checkFinals(history, sources));
	if (base) {
		const files = await readThemeFiles(site, base);
		const before = selection(files);
		for (const id of before.retired) {
			if (current.tree.has('themes/' + id + '/theme.css') &&
				(!retired.has(id) || (before.skip.has(id) && !skip.has(id)))) resume.add(id);
		}
	}
	// 앞 판을 주지 않으면 덱·판정만 바뀌어도 후보 검사가 그릴 세대와 장면 파일을 준비한다.
	return { skip, resume, issues, previous: base ?? undefined, base: resume.size ? undefined : base ?? undefined };
}
