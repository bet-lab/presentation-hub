/** 작업 폴더와 고정한 커밋에 같은 판독을 적용한다. 커밋과 ETag 대조는 호출자가 맡는다. */
import { parseExpressionAt } from 'acorn';
import type { ThemeFile, ThemeFolderPorts, ThemeLibrary, ThemePorts, ThemeResult } from './ports.ts';
import { scanThemes } from './folder.server.ts';
import { themeOrigins, TOKENS_PATH, type ThemeOrigins } from './origins.server.ts';
import { ItemId, ThemeId, issue, type ThemeIssue, type ThemeReasons } from './theme.values.ts';
import { editMeta, builtInTheme, legacyTheme, readableSources, readHubTokens, readMeta, themePath, type ThemeMeta, type ThemePatch } from './theme.wire.ts';

export type ThemeRow = { meta: ThemeMeta; path: string; bytes: Uint8Array | null };
type Opened = { themes: ThemeRow[]; issues: ThemeIssue[]; reasons: ThemeReasons };
/** origins는 테마로 열 수 없는 파일의 출처까지 담는다. */
export type ThemeCatalog = Opened & { origins: ThemeOrigins };

const byPath = (a: ThemeFile, b: ThemeFile) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

/** 잘못된 이름을 정규화해서 다른 테마로 열거나, 깨진 메타를 구형 테마로 읽지 않는다. */
function themeInputs(files: readonly ThemeFile[], issues: ThemeIssue[]) {
	const seen = new Set<string>();
	const invalid = new Set<string>();
	const styles = new Set<string>();
	const metadata = new Map<string, ThemeFile>();
	for (const file of files) {
		const { path } = file;
		const parts = path.split('/');
		const [root, id, name, ...rest] = parts;
		const safe = root === 'themes' && !path.includes('\\') && !path.includes('\0') &&
			parts.every((part) => part && part !== '.' && part !== '..');
		// 뿌리의 안내 파일과 숨김·초안 폴더는 빌더가 테마로 고르지 않는다. 링크 검사는 이보다 앞선다.
		if (safe && id && (/^[._]/.test(id) || (!name && !/^theme\.(css|json)$/i.test(id)))) continue;
		if (!safe || !ThemeId.parse(id) || !name) {
			issues.push(issue(path, '', 'theme-path', '테마 폴더와 파일 경로를 확인한다'));
			continue;
		}
		if (seen.has(path)) {
			issues.push(issue(path, '', 'duplicate-file', '같은 경로가 두 번 들어왔다'));
			invalid.add(id);
		}
		seen.add(path);
		if (id === 'default') {
			issues.push(issue(path, '', 'reserved-theme', '기본 테마를 내용 폴더에 둘 수 없다'));
		} else if (!rest.length && name === 'theme.css') styles.add(id);
		else if (!rest.length && name === 'theme.json') metadata.set(id, file);
		else if ([name, ...rest].some((part) => /^theme\.(css|json)$/i.test(part))) {
			issues.push(issue(path, '', 'theme-path', 'theme.css와 theme.json은 테마 폴더 바로 아래에 둔다'));
			invalid.add(id);
		}
	}
	for (const [id, file] of metadata) {
		if (!styles.has(id)) issues.push(issue(file.path, '', 'missing-theme-css', '같은 폴더에 theme.css가 없다'));
	}
	return [...styles].filter((id) => !invalid.has(id)).map((id) => ({ id, file: metadata.get(id) }));
}

/** 한 파일의 오류 때문에 그 파일에 기대지 않는 정상 테마까지 목록에서 지우지 않는다.
 * 제외한 경로의 진단은 남기므로 이 목록으로 편집하거나 반영할 수 없다. */
function references(files: readonly ThemeFile[], ports: ThemePorts, issues: ThemeIssue[]): ThemeLibrary {
	let input = files;
	for (;;) {
		const result = ports.readLibrary(input);
		if (result.ok) return result.value;
		const rejected = new Set(result.issues.map((problem) => problem.file));
		issues.push(...result.issues);
		// 빠진 캔버스 파일은 입력에 없다. 해당 항목과 짝 파일도 빼고 나머지를 확인한다.
		for (const { file } of result.issues) {
			const folder = /^library\/taste\/([a-z0-9-]+)\//.exec(file)?.[1];
			if (!folder) continue;
			rejected.add(`library/items/taste-${folder}.json`);
			rejected.add(`library/taste/${folder}/index.html`);
			rejected.add(`library/taste/${folder}/canvas.js`);
		}
		const kept = input.filter((entry) => !rejected.has(entry.path));
		if (kept.length === input.length) break;
		input = kept;
	}
	return { targets: [], sets: [], statements: [], reasons: { v: 1, like: [], dislike: [] } };
}

/** 끊긴 계보와 고리는 그 앞 테마를 가리키는 행까지 막는다. 긴 계보도 재귀하지 않는다. */
function lineage(rows: ThemeRow[], issues: ThemeIssue[]) {
	const index = new Map(rows.map((row) => [row.meta.id, row]));
	const valid = new Set<string>();
	const broken = new Set<string>();
	for (const row of rows) {
		const chain = new Set<string>();
		let id: string | undefined = row.meta.id;
		while (id && index.has(id) && !valid.has(id) && !broken.has(id) && !chain.has(id)) {
			chain.add(id);
			id = index.get(id)?.meta.derivedFrom;
		}
		if (!id || valid.has(id)) {
			for (const name of chain) valid.add(name);
			continue;
		}
		let cycle = false;
		for (const name of chain) {
			broken.add(name);
			if (name === id) cycle = true;
			issues.push(issue(`themes/${name}/theme.json`, '/derivedFrom', cycle ? 'theme-cycle' : 'missing-theme',
				cycle ? '테마 계보가 자신으로 돌아온다' : '앞 테마가 없거나 올바르지 않다'));
		}
	}
	return rows.filter((row) => valid.has(row.meta.id));
}

/** 진술의 말 요지는 자유 글이다. 짐작의 근거가 항목 id이면 라이브러리가, 테마 id이면 이 목록이 확인한다. */
function checkStatements(library: ThemeLibrary, rows: ThemeRow[], issues: ThemeIssue[]) {
	const ids = new Set(rows.map((row) => row.meta.id));
	for (const { id, basis, from } of library.statements) {
		if (!from || ItemId.parse(from)) continue;
		const theme = from.startsWith('theme:') ? from.slice(6) : basis === 'guess' ? ThemeId.parse(from)?.text : undefined;
		if (theme !== undefined && !ids.has(theme)) {
			issues.push(issue(`library/statements/${id}.json`, '/from', 'missing-theme', '진술의 근거 테마가 없다'));
		}
	}
}

function catalogOf(files: readonly ThemeFile[], ports: ThemePorts, checkDraftSources: boolean): Opened {
	const issues: ThemeIssue[] = [];
	const sorted = [...files].sort(byPath);
	const inputs = themeInputs(sorted.filter(({ path }) => !path.startsWith('library/')), issues);
	const library = references(sorted.filter(({ path }) => path.startsWith('library/')), ports, issues);
	const targets = {
		items: library.targets, sets: library.sets.map(({ id }) => id), themes: ['default', ...inputs.map(({ id }) => id)]
	};
	// 참고 수집 중에는 CSS나 다른 칸이 미완성이라도 이미 적은 조각의 유실을 막는다.
	const drafts = checkDraftSources ? new Set(sorted.filter(({ path }) => path === TOKENS_PATH ||
		(path.startsWith('themes/') && themePath(path.split('/')[1]) === path))) : null;
	function checkSources(file: ThemeFile, sources: ReturnType<typeof readableSources>) {
		drafts?.delete(file);
		for (const [i, source] of sources.entries()) {
			if (!source) continue;
			const { item, piece } = source;
			const error = ports.checkReference({ item, ...(piece && { piece }) }, targets);
			if (error) issues.push(issue(file.path, `/sources/${i}${error.path}`, 'theme-source', error.message));
		}
	}
	for (const file of sorted) {
		if (file.path !== TOKENS_PATH) continue;
		const raw = ports.decodeLibraryJson(TOKENS_PATH, file.bytes);
		const result = raw.ok ? readHubTokens(TOKENS_PATH, raw.value) : raw;
		if (result.ok) checkSources(file, result.value.sources);
		else issues.push(...result.issues);
	}
	const rows: ThemeRow[] = [{ meta: builtInTheme(), path: 'themes/default/theme.json', bytes: null }];
	for (const { id, file } of inputs) {
		if (!file) {
			rows.push({ meta: legacyTheme(id), path: `themes/${id}/theme.json`, bytes: null });
			continue;
		}
		const { path, bytes } = file;
		const raw = ports.decodeLibraryJson(path, bytes);
		const result = raw.ok ? readMeta(path, raw.value, library.reasons) : raw;
		if (!result.ok) {
			issues.push(...result.issues);
			continue;
		}
		const meta = result.value;
		const before = issues.length;
		if (meta.set) {
			const error = ports.checkReference({ set: meta.set }, targets);
			if (error) issues.push(issue(path, '/set', 'theme-set', error.message));
		}
		checkSources(file, meta.sources);
		if (issues.length === before) rows.push({ meta, path, bytes });
	}
	for (const file of drafts ?? []) {
		const raw = ports.decodeLibraryJson(file.path, file.bytes);
		if (raw.ok) checkSources(file, readableSources(raw.value));
	}
	const themes = lineage(rows, issues);
	checkStatements(library, themes, issues);
	return { themes, issues, reasons: library.reasons };
}

export function readThemes(files: readonly ThemeFile[], ports: ThemePorts): ThemeCatalog {
	return { ...catalogOf(files, ports, false), origins: themeOrigins(files, ports.decodeLibraryJson) };
}

/** 참고 편집·수집에서만 쓴다. 같은 경로와 규칙이라도 출처 원문이나 실패 원인이 바뀌면 새 진단이다. */
export function introducedThemeIssues(before: readonly ThemeFile[], after: readonly ThemeFile[], ports: ThemePorts) {
	const issues = catalogOf(after, ports, true).issues;
	if (!issues.length) return [];
	const diagnosed = new Set(issues.map(({ file }) => file));
	const original = new Map(before.map(({ path, bytes }) => [path, bytes]));
	const unchanged = new Set<string>();
	for (const { path, bytes } of after) {
		if (!diagnosed.has(path)) continue;
		const prior = original.get(path);
		if (prior && Buffer.compare(prior, bytes) === 0) unchanged.add(path);
	}
	const key = ({ file, path, rule, message }: ThemeIssue) => JSON.stringify([file, path, rule, message]);
	const existing = new Set(catalogOf(before, ports, true).issues.map(key));
	return issues.filter((issue) => !unchanged.has(issue.file) || !existing.has(key(issue)));
}

export async function readThemesAt(contentRoot: string, ports: ThemeFolderPorts): Promise<ThemeCatalog> {
	const [folder, library] = await Promise.all([scanThemes(contentRoot), ports.readLibraryFolder(contentRoot)]);
	const catalog = readThemes([...folder.files, ...(library.ok ? library.value : [])], ports);
	catalog.issues.push(...folder.issues, ...(library.ok ? [] : library.issues));
	return catalog;
}

/** JSON 검사를 이미 통과한 원문의 값 위치만 찾는다. 다른 칸의 공백, 글자 이스케이프와 줄 끝을 보존한다. */
function editedText(row: ThemeRow, patch: ThemePatch): string {
	if (row.bytes === null) return JSON.stringify({ ...row.meta, ...patch }, null, '\t') + '\n';
	const text = new TextDecoder().decode(row.bytes);
	const root = parseExpressionAt(text, 0, { ecmaVersion: 'latest' });
	if (root.type !== 'ObjectExpression') throw new Error('검사한 테마 원문이 필요하다');
	const changes = new Map(Object.entries(patch));
	let result = '';
	let start = 0;
	for (const field of root.properties) {
		if (field.type !== 'Property' || field.key.type !== 'Literal' || typeof field.key.value !== 'string') continue;
		const key = field.key.value;
		if (!changes.has(key)) continue;
		result += text.slice(start, field.value.start) + JSON.stringify(changes.get(key));
		changes.delete(key);
		start = field.value.end;
	}
	const end = root.properties[root.properties.length - 1].end;
	result += text.slice(start, end);
	// 첫 판정은 마지막 칸 뒤에 원래 줄바꿈과 들여쓰기를 따라 덧붙인다.
	const gap = text.slice(root.start + 1, root.properties[0].start);
	for (const [key, value] of changes) result += `,${gap}${JSON.stringify(key)}:${gap && ' '}${JSON.stringify(value)}`;
	return result + text.slice(end);
}

/** 검사가 끝난 한 판을 받아 파일 한 개의 변경 후보만 만든다. */
export function editTheme(
	catalog: ThemeCatalog, id: string, patch: Uint8Array, decode: ThemePorts['decodeLibraryJson']
): ThemeResult<ThemeFile> {
	const path = themePath(id);
	if (!path || id === 'default') {
		return { ok: false, issues: [issue('themes', '/id', 'theme-id', '수정할 수 없는 테마 id다')] };
	}
	if (catalog.issues.length) return { ok: false, issues: catalog.issues };
	const row = catalog.themes.find((entry) => entry.path === path && entry.meta.id === id);
	if (!row) return { ok: false, issues: [issue(path, '', 'missing-theme', '수정할 테마가 없다')] };
	if (patch.byteLength > 64 * 1024) {
		return { ok: false, issues: [issue(path, '', 'patch-size', '변경 요청은 64 KiB 이하여야 한다')] };
	}
	const raw = decode(path, patch);
	const result = raw.ok ? editMeta(path, row.meta, raw.value, catalog.reasons) : raw;
	if (!result.ok) return result;
	return { ok: true, value: { path, bytes: new TextEncoder().encode(editedText(row, result.value)) } };
}
