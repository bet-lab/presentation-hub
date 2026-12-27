/** 저장할 판 하나에서 쓰는 곳과 지울 파일을 함께 정한다. 다른 슬라이스의 파일은 넘겨받은 판독기로만 읽는다. */
import type { LibraryItemJson } from './item.wire.ts';
import { issue } from './file.values.ts';
import type { ReferenceFile, ReferenceResult } from './ports.ts';
import { removedItems, TOKENS, usersOf, type RemovalCatalog, type RemovalTarget } from './removal.wire.ts';

type Files = { library: readonly ReferenceFile[]; themes: readonly ReferenceFile[]; decks: readonly ReferenceFile[] };
type Library = Pick<RemovalCatalog, 'sets'> & {
	items: readonly LibraryItemJson[]; statements: readonly (RemovalCatalog['statements'][number] & { id: string })[];
};
type Ports = {
	library(files: readonly ReferenceFile[]): ReferenceResult<Library>;
	/** unread는 읽지 못해 무엇을 쓰는지 모르는 파일이다. */
	origins(files: readonly ReferenceFile[]): {
		themes: readonly (RemovalCatalog['themes'][number] & { path: string })[]; tokens: NonNullable<RemovalCatalog['tokens']>; unread: string | null;
	};
	deck(text: string, options: { id: string }): { ok: true; deck: { title: string } } | { ok: false };
	hashes(files: readonly ReferenceFile[]): string[];
};
/** users는 쓰는 곳의 이름이다. chosen은 충돌에서 고른 파일만 쓴다는 뜻이라, 고른 것을 바꾸면 풀린다. */
type MissingUse = { path: string; title: string; users: string; chosen: boolean };

/** 항목이나 묶음의 파일 이름에서 대상을 얻는다. */
function targetOf(path: string): RemovalTarget {
	const [, folder, name] = path.split('/');
	const id = name.slice(0, -'.json'.length);
	return folder === 'sets' ? { set: id } : { item: id };
}

/**
 * chosen은 함께 지울 자료의 파일이고, requests는 끝나지 않은 요청이다. used는 쓰는 곳이 있어 지울 수 없는 자료와 그곳이고, paths는 한 커밋에서 지울 파일이다. 함께 지울
 * 자료끼리 가리키는 것은 세지 않는다.
 */
export function planRemoval(
	files: Files, chosen: readonly string[], requests: RemovalCatalog['requests'], ports: Ports
): ReferenceResult<{ paths: string[]; used: { path: string; title: string; users: string }[] }> {
	const library = ports.library(files.library);
	if (!library.ok) return library;
	const { themes, tokens, unread } = ports.origins([...files.library, ...files.themes]);
	if (unread !== null) return { ok: false, issues: [issue(unread, '', 'json', 'UTF-8로 적은 JSON을 읽지 못했다.')] };
	const catalog: RemovalCatalog = {
		...library.value, themes, tokens,
		decks: files.decks.map((file) => {
			const id = file.path.split('/')[1];
			const read = ports.deck(new TextDecoder().decode(file.bytes), { id });
			return { title: read.ok ? read.deck.title : id, hashes: ports.hashes([file]) };
		}),
		requests
	};
	const plans = chosen.map((path) => {
		const target = targetOf(path);
		const others = new Set(chosen.filter((other) => other !== path));
		const rest: RemovalCatalog = {
			...catalog, items: catalog.items.filter(({ id }) => !others.has(`library/items/${id}.json`)),
			sets: catalog.sets.filter(({ id }) => !others.has(`library/sets/${id}.json`))
		};
		const title = 'set' in target ? catalog.sets.find(({ id }) => id === target.set)?.name : catalog.items.find(({ id }) => id === target.item)?.title;
		return { path, title: title ?? path, users: usersOf(rest, target), items: 'item' in target ? removedItems(rest, target.item) : [] };
	});
	const items = new Set(plans.flatMap((plan) => plan.items));
	const canvases = library.value.items.flatMap((item) => items.has(item.id) && item.kind === 'taste' && item.detail ? [item.detail.folder + '/'] : []);
	const paths = new Set([
		...chosen, ...[...items].map((item) => 'library/items/' + item + '.json'),
		...files.library.map((file) => file.path).filter((file) => canvases.some((canvas) => file.startsWith(canvas)))
	]);
	return {
		ok: true,
		value: { paths: [...paths].sort(), used: plans.flatMap(({ path, title, users }) => users ? [{ path, title, users }] : []) }
	};
}

/**
 * 합친 판(files)의 파일이 쓰는데 지워져 gone에만 있는 자료를 찾는다. 함께 지운 자료끼리 가리키는 것은 세지 않는다. 덱은 넣은 그림을 그대로
 * 가지므로 세지 않는다. gone을 되살려도 목록을 읽을 수 없으면 비어 있다.
 */
export function missingUses(
	files: Pick<Files, 'library' | 'themes'>, gone: readonly ReferenceFile[], conflicts: readonly string[],
	ports: Pick<Ports, 'library' | 'origins'>
): MissingUse[] {
	const library = [...files.library, ...gone].sort((a, b) => a.path < b.path ? -1 : 1);
	const read = ports.library(library);
	if (!read.ok) return [];
	const { items, sets, statements } = read.value;
	const { themes, tokens } = ports.origins([...library, ...files.themes]);
	const usersWithout = (paths: readonly string[], target: RemovalTarget) => {
		const out = new Set(paths);
		return usersOf({
			items: items.filter(({ id }) => !out.has(`library/items/${id}.json`)),
			sets: sets.filter(({ id }) => !out.has(`library/sets/${id}.json`)),
			statements: statements.filter(({ id }) => !out.has(`library/statements/${id}.json`)),
			themes: themes.filter(({ path }) => !out.has(path)), tokens: out.has(TOKENS) ? [] : tokens
		}, target);
	};
	const lost = gone.map(({ path }) => path);
	return [
		...items.map(({ id, title }) => ({ path: `library/items/${id}.json`, title, target: { item: id } })),
		...sets.map(({ id, name }) => ({ path: `library/sets/${id}.json`, title: name, target: { set: id } }))
	].flatMap(({ path, title, target }) => {
		const users = lost.includes(path) ? usersWithout(lost, target) : null;
		return users ? [{ path, title, users, chosen: usersWithout([...lost, ...conflicts], target) === null }] : [];
	});
}
