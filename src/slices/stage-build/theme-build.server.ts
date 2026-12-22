// 세대 빌드의 테마. 스냅샷에서 테마를 찾고, 정적 검사(허브 화면 계획 4.2절)와 글꼴 파일 확인을 거친 테마만 세대에 쓴다.
// 걸린 테마는 세대에 넣지 않고 themeErrors 로 알린다. 빌드는 그 때문에 실패하지 않는다.
import { createHash } from 'node:crypto';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import { ThemeName, type ManifestJson, type ThemeErrorJson } from './generation.values.ts';
import type { FontNoticeFolderJson } from './generation.wire.ts';
import { realOrSame } from './path-scope.server.ts';
import type { ThemeContractJson } from './ports.ts';
import type { SourceSnapshot } from './scene-source.server.ts';
import { themeProblems } from './theme-check.decide.ts';
import { ThemeFontFileMissing } from './theme-check.model.ts';
import { themeErrorsJson } from './theme-check.wire.ts';
import { ThemeSheet } from './theme-css.model.ts';
import { readThemeCss } from './theme-css.server.ts';
import { PropertyName } from './theme-css.values.ts';
import { isFontNotice } from './theme-notices.server.ts';
import { themeFontFiles } from './theme-value.decide.ts';

const THEME_FILE = 'theme.css';
// 장면 id 와 같은 꼴. 테마 폴더 이름이 곧 테마 id 다
const THEME_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

/** 스냅샷 안의 테마 하나. dir 은 스냅샷 사본 안의 테마 폴더이고, bytes 는 빌드 내내 같은 theme.css 다 */
export type ThemeFile = { id: string; dir: string; bytes: Buffer };

/** 검사를 통과한 테마. fonts 의 path 는 테마 폴더 기준 경로(맨 앞의 ./ 를 뗀 꼴)다 */
export type PassedTheme = { id: string; css: Buffer; fontNotices: string[]; fonts: { path: string; bytes: Buffer }[] };

/** tokens.ts 를 실행하지 않는다. 생성된 상수 표에서 계약에 있는 이름의 문자열 값만 읽는다. */
async function tokenValues(source: Buffer | undefined, contract: ThemeContractJson): Promise<Record<string, string>> {
	if (source === undefined) return {};
	const ts = await import('typescript');
	const module = ts.createSourceFile('tokens.ts', source.toString('utf8'), ts.ScriptTarget.Latest);
	const values: Record<string, string> = {};
	for (const statement of module.statements) {
		if (!ts.isVariableStatement(statement) || !statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
		for (const decl of statement.declarationList.declarations) {
			let value = decl.initializer;
			while (value && (ts.isAsExpression(value) || ts.isSatisfiesExpression(value))) value = value.expression;
			if (!value || !ts.isObjectLiteralExpression(value)) continue;
			for (const prop of value.properties) {
				if (!ts.isPropertyAssignment(prop) || !ts.isStringLiteral(prop.name) || !contract.names.includes(prop.name.text)) continue;
				if (!ts.isStringLiteralLike(prop.initializer)) throw new Error(`tokens.ts 의 ${prop.name.text} 값이 문자열 상수가 아니다`);
				values[prop.name.text] = prop.initializer.text;
			}
		}
	}
	return values;
}

/** 선택한 테마의 계약 값과 글꼴이 있는 폴더의 고지만 내보낸다. 스냅샷 밖의 파일은 열지 않는다. */
export async function themeMetadata(
	theme: PassedTheme, dir: string, snapshot: SourceSnapshot, contract: ThemeContractJson
): Promise<{ tokens: Record<string, string>; fontNotices: string[] }> {
	const tokens = await tokenValues(snapshot.sources.get(realOrSame(join(dir, 'tokens.ts'))), contract);
	return { tokens, fontNotices: theme.fontNotices };
}

/** 경로가 달라도 고지 원문이 같으면 한 번만 싣는다. 출력 순서와 서명 순서를 일치시킨다. */
function fontNotices(folders: ReadonlySet<string>, snapshot: SourceSnapshot): string[] {
	const notices = new Set<string>();
	for (const [path, bytes] of snapshot.sources) {
		if (folders.has(dirname(path)) && isFontNotice(basename(path))) notices.add(bytes.toString('utf8'));
	}
	return [...notices];
}

/** 같은 테마 뿌리의 스냅샷에 들어온 <테마 id>/theme.css 만 내보낸다. */
export async function listThemes(root: string, snapshot: SourceSnapshot): Promise<ThemeFile[]> {
	const themes: ThemeFile[] = [];
	for (const name of (await readdir(root)).toSorted()) {
		if (!THEME_ID.test(name)) continue;
		const dir = join(root, name);
		const bytes = snapshot.sources.get(realOrSame(join(dir, THEME_FILE)));
		if (bytes) themes.push({ id: name, dir, bytes });
	}
	return themes;
}

/**
 * 테마마다 CSS 를 검사하고, 통과하면 @font-face 의 src 가 부르는 글꼴 파일을 스냅샷에서 찾는다. 스냅샷에 든 파일만
 * 세대에 실을 수 있다(폴더, . 으로 시작하는 폴더 안의 파일, node_modules 안의 파일은 스냅샷에 없다).
 * 차례는 받은 테마의 차례이고, 한 테마의 문제는 검사가 낸 차례 뒤에 없는 글꼴 파일을 src 의 차례로 둔다.
 */
export function checkThemes(
	themes: readonly ThemeFile[],
	snapshot: SourceSnapshot,
	contract: ThemeContractJson
): { passed: PassedTheme[]; themeErrors: ThemeErrorJson[]; fontNoticeFolders: FontNoticeFolderJson[] } {
	const names = contract.names.map((name) => PropertyName.of(name));
	const fontVariables = contract.fontFamilies.map((name) => PropertyName.of(name));
	const passed: PassedTheme[] = [];
	const fontNoticeFolders: FontNoticeFolderJson[] = [];
	const themeErrors: ThemeErrorJson[] = [];
	for (const theme of themes) {
		const name = ThemeName.of(theme.id);
		const read = readThemeCss(theme.bytes.toString('utf8'));
		const problems = themeProblems(read, name, names, fontVariables);
		if (problems.length > 0 || !(read instanceof ThemeSheet)) {
			themeErrors.push(...themeErrorsJson(problems));
			continue;
		}
		const fonts: PassedTheme['fonts'] = [];
		const missing: ThemeFontFileMissing[] = [];
		const folders = new Set<string>();
		for (const file of themeFontFiles(read)) {
			const path = realOrSame(join(theme.dir, file.path));
			const bytes = snapshot.sources.get(path);
			if (bytes === undefined) missing.push(new ThemeFontFileMissing(name, file));
			else {
				fonts.push({ path: file.path, bytes });
				folders.add(dirname(path));
			}
		}
		if (missing.length > 0) {
			themeErrors.push(...themeErrorsJson(missing));
			continue;
		}
		// 글꼴 파일만 링크한 경우에도 대상 옆에 나중에 생기는 첫 고지부터 감시한다.
		const hub = theme.dir.startsWith(snapshot.hub + sep);
		const root = hub ? join(snapshot.hub, 'src') : snapshot.content;
		for (const folder of folders) {
			fontNoticeFolders.push([hub ? 'hub-src' : 'content', relative(root, folder).split(sep).join('/'), theme.id]);
		}
		passed.push({ id: theme.id, css: theme.bytes, fonts, fontNotices: fontNotices(folders, snapshot) });
	}
	return { passed, themeErrors, fontNoticeFolders };
}

const hashName = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex').slice(0, 8);

/**
 * 통과한 테마를 세대 폴더(folder)의 themes/<id>/ 아래에 쓴다. CSS 는 바이트 그대로 theme-<해시>.css 로, 글꼴 파일은
 * CSS 가 적은 상대 경로 그대로 둔다. 그래서 CSS 의 url() 이 세대 안에서 같은 파일로 풀린다. CSS 의 이름은 제 바이트의
 * 해시라, 글꼴 경로가 그 이름과 겹치려면 CSS 가 제 해시를 글에 담아야 한다(사실상 일어나지 않는다).
 */
export async function writeThemes(folder: string, passed: readonly PassedTheme[]): Promise<ManifestJson['themes']> {
	const themes: ManifestJson['themes'] = {};
	await mkdir(join(folder, 'themes'), { recursive: true });
	for (const theme of passed) {
		const base = `themes/${theme.id}`;
		await mkdir(join(folder, base), { recursive: true });
		const css = `${base}/theme-${hashName(theme.css)}.css`;
		await writeFile(join(folder, css), theme.css);
		const fonts: string[] = [];
		for (const font of theme.fonts) {
			const path = `${base}/${font.path}`;
			await mkdir(dirname(join(folder, path)), { recursive: true });
			await writeFile(join(folder, path), font.bytes);
			fonts.push(path);
		}
		themes[theme.id] = { css, fonts };
	}
	return themes;
}
