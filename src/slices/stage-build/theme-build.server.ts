// 세대 빌드의 테마. 스냅샷에서 테마를 찾고, 정적 검사(허브 화면 계획 4.2절)와 글꼴 파일 확인을 거친 테마만 세대에 쓴다.
// 걸린 테마는 세대에 넣지 않고 themeErrors 로 알린다. 빌드는 그 때문에 실패하지 않는다.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import { ThemeName, type ManifestJson, type ThemeErrorJson } from './generation.values.ts';
import type { FontNoticeFolderJson, GenerationsJson } from './generation.wire.ts';
import type { ThemeContractJson } from './ports.ts';
import type { SourceSnapshot } from './scene-source.server.ts';
import { rootDeclaredNames, themeProblems } from './theme-check.decide.ts';
import { ThemeFontFileMissing, ThemeVarUndeclared } from './theme-check.model.ts';
import { themeErrorsJson } from './theme-check.wire.ts';
import { ThemeSheet } from './theme-css.model.ts';
import { readThemeCss } from './theme-css.server.ts';
import { PropertyName } from './theme-css.values.ts';
import { themeTargets } from './theme-links-watch.server.ts';
import { isFontNotice } from './theme-notices.server.ts';
import { themeFontFiles } from './theme-value.decide.ts';

const THEME_FILE = 'theme.css';
// 장면 id 와 같은 꼴. 테마 폴더 이름이 곧 테마 id 다
const THEME_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

type ThemeSnapshot = Pick<SourceSnapshot, 'hub' | 'content' | 'sources'>;
type ThemeBase = 'hub-src' | 'content';

/** 스냅샷 안의 테마 하나. resolve는 theme.css와 같은 이름 규칙으로 사본 속의 실제 경로를 찾는다. */
export type ThemeFile = { id: string; base: ThemeBase; bytes: Buffer; resolve: (name: string) => string };

/** 검사를 통과한 테마. fonts 의 path 는 테마 폴더 기준 경로(맨 앞의 ./ 를 뗀 꼴)다 */
export type PassedTheme = {
	id: string;
	css: Buffer;
	tokens: Buffer | undefined;
	fontNotices: string[];
	fonts: { path: string; bytes: Buffer }[];
};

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
				if (!ts.isPropertyAssignment(prop) || !ts.isStringLiteral(prop.name)) continue;
				if (!contract.names.includes(prop.name.text) && !Object.hasOwn(contract.defaults, prop.name.text)) continue;
				if (!ts.isStringLiteralLike(prop.initializer)) throw new Error(`tokens.ts 의 ${prop.name.text} 값이 문자열 상수가 아니다`);
				values[prop.name.text] = prop.initializer.text;
			}
		}
	}
	return values;
}

/** 선택한 테마의 계약 값과 글꼴이 있는 폴더의 고지만 내보낸다. 스냅샷 밖의 파일은 열지 않는다. */
export async function themeMetadata(
	theme: PassedTheme, contract: ThemeContractJson
): Promise<{ tokens: Record<string, string>; fontNotices: string[] }> {
	const tokens = await tokenValues(theme.tokens, contract);
	return { tokens, fontNotices: theme.fontNotices };
}

/** 경로가 달라도 고지 원문이 같으면 한 번만 싣는다. 출력 순서와 서명 순서를 일치시킨다. */
function fontNotices(folders: ReadonlySet<string>, snapshot: ThemeSnapshot): string[] {
	const notices = new Set<string>();
	for (const [path, bytes] of snapshot.sources) {
		if (folders.has(dirname(path)) && isFontNotice(basename(path))) notices.add(bytes.toString('utf8'));
	}
	return [...notices];
}

const sourceRoot = (base: ThemeBase, snapshot: ThemeSnapshot) =>
	base === 'hub-src' ? join(snapshot.hub, 'src') : snapshot.content;

/** 이름은 조각마다 정확히 맞춘다. 링크의 대상만 원본을 담을 때 OS가 풀어 둔 실제 이름으로 바꾼다. */
export async function listThemes(base: ThemeBase, snapshot: SourceSnapshot): Promise<ThemeFile[]> {
	const root = sourceRoot(base, snapshot);
	const files = new Map<string, string>();
	for (const [from, path, stamp] of snapshot.pins) if (from === base) files.set(path, stamp);
	const links = themeTargets(files);
	const themes: ThemeFile[] = [];
	for (const id of (await readdir(join(root, 'themes'))).toSorted()) {
		if (!THEME_ID.test(id)) continue;
		const resolve = (name: string) => {
			let path = 'themes';
			for (const part of [id, ...name.split('/')]) {
				const entry = path + '/' + part;
				path = links.get(entry) ?? entry;
			}
			return join(root, path);
		};
		const bytes = snapshot.sources.get(resolve(THEME_FILE));
		if (bytes) themes.push({ id, base, bytes, resolve });
	}
	return themes;
}

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/** 테마가 선언하지 않은 선택 이름(contract.defaults)과 그 기본값. 조건 블록에서만 선언한 이름도 든다 */
function missingDefaults(theme: ThemeFile, sheet: ThemeSheet, contract: ThemeContractJson): [string, string][] {
	const declared = new Set(rootDeclaredNames(sheet, ThemeName.of(theme.id)).map((name) => name.text));
	return Object.entries(contract.defaults).filter(([name]) => !declared.has(name));
}

/**
 * 빠진 선택 이름을 같은 뿌리의 규칙으로 앞에 붙인다. 뒤에 오는 테마의 선언이 이긴다. 문제를 알릴 때의 줄 번호가 원본과 같게 첫 줄에 이어
 * 붙인다. 빠진 이름이 없으면 원본 바이트를 그대로 돌려준다
 */
function withDefaults(theme: ThemeFile, missing: readonly (readonly [string, string])[]): Buffer {
	if (missing.length === 0) return theme.bytes;
	const rule = `.ph-theme[data-theme="${theme.id}"] { ${missing.map(([name, value]) => `${name}: ${value}; `).join('')}} `;
	// 파일 앞의 BOM 이 가운데로 밀리면 그 뒤의 선택자가 깨진다
	const marked = theme.bytes.subarray(0, BOM.length).equals(BOM);
	return Buffer.concat([Buffer.from(rule), marked ? theme.bytes.subarray(BOM.length) : theme.bytes]);
}

/**
 * 테마마다 CSS 를 검사하고, 통과하면 @font-face 의 src 가 부르는 글꼴 파일을 스냅샷에서 찾는다. 스냅샷에 든 파일만
 * 세대에 실을 수 있다(폴더, . 으로 시작하는 폴더 안의 파일, node_modules 안의 파일은 스냅샷에 없다).
 * 차례는 받은 테마의 차례이고, 한 테마의 문제는 검사가 낸 차례 뒤에 없는 글꼴 파일을 src 의 차례로 둔다.
 */
export function checkThemes(
	themes: readonly ThemeFile[],
	snapshot: ThemeSnapshot,
	contract: ThemeContractJson
): { passed: PassedTheme[]; themeErrors: ThemeErrorJson[]; fontNoticeFolders: FontNoticeFolderJson[] } {
	const names = contract.names.map((name) => PropertyName.of(name));
	const fontVariables = contract.fontFamilies.map((name) => PropertyName.of(name));
	const passed: PassedTheme[] = [];
	const fontNoticeFolders: FontNoticeFolderJson[] = [];
	const themeErrors: ThemeErrorJson[] = [];
	for (const theme of themes) {
		const name = ThemeName.of(theme.id);
		const own = readThemeCss(theme.bytes.toString('utf8'));
		// 테마가 선택 이름을 부르기만 해도 되고 그 기본값과 돌아서 부를 수도 있어, 채운 뒤의 글을 검사한다
		const filled = own instanceof ThemeSheet ? missingDefaults(theme, own, contract) : [];
		const css = withDefaults(theme, filled);
		const read = css === theme.bytes ? own : readThemeCss(css.toString('utf8'));
		// 채운 기본값이 부르는 계약 이름이 테마에 없으면 theme-contract 가 알린다. 테마가 적지 않은 줄을 한 번 더 알리지 않는다
		const problems = themeProblems(read, name, names, fontVariables).filter((problem) => !(problem instanceof ThemeVarUndeclared &&
			filled.some(([added]) => added === problem.property.text) && contract.names.includes(problem.name.text)));
		if (problems.length > 0 || !(read instanceof ThemeSheet)) {
			themeErrors.push(...themeErrorsJson(problems));
			continue;
		}
		const fonts: PassedTheme['fonts'] = [];
		const missing: ThemeFontFileMissing[] = [];
		const folders = new Set<string>();
		for (const file of themeFontFiles(read)) {
			const path = theme.resolve(file.path);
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
		const root = sourceRoot(theme.base, snapshot);
		for (const folder of folders) {
			fontNoticeFolders.push([theme.base, relative(root, folder).split(sep).join('/'), theme.id]);
		}
		const tokens = snapshot.sources.get(theme.resolve('tokens.ts'));
		passed.push({ id: theme.id, css, tokens, fonts, fontNotices: fontNotices(folders, snapshot) });
	}
	return { passed, themeErrors, fontNoticeFolders };
}

const hashName = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex').slice(0, 8);

/**
 * 통과한 테마를 세대 폴더(folder)의 themes/<id>/ 아래에 쓴다. CSS 는 받은 바이트 그대로 theme-<해시>.css 로, 글꼴 파일은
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

// 폴더 순회를 멈춘 상위 폴더 링크도 CSS가 글꼴 주소로 쓸 수 있다. 검사한 사본에서 세대에 쓴 경로와 바이트를 서명한다.
export function themeSignature(theme: PassedTheme): [string, string] {
	const digest = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
	const signature = digest(JSON.stringify({
		id: theme.id, css: digest(theme.css), tokens: theme.tokens ? digest(theme.tokens) : null,
		fonts: theme.fonts.map(({ path, bytes }) => [path, digest(bytes)]),
		fontNotices: theme.fontNotices
	}));
	return [theme.id, signature];
}

/** 저장 직전의 원문이 미리 본 세대와 같은지 글꼴·고지까지 대조한다. 기본 테마만 허브에서, 내용 테마는 고정한 Git 판에서 읽는다. */
export async function candidateSource(
	hub: string, builds: { live(): Promise<GenerationsJson>; experiment(name: string): Promise<GenerationsJson> },
	workspace: string | undefined, generation: string, id: string,
	files: readonly { path: string; bytes: Uint8Array }[], contract: ThemeContractJson
) {
	const current = workspace === undefined ? await builds.live() : await builds.experiment(workspace);
	const manifest = current.generation?.manifest;
	if (manifest?.id !== generation) return null;
	const expected = manifest.signatures?.themes.find(([key]) => key === id)?.[1];
	if (!expected) return null;
	const sources = new Map<string, Buffer>();
	if (id === 'default') {
		const folder = join(hub, 'src/themes/default');
		for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
			if (!entry.isFile()) continue;
			const path = join(entry.parentPath, entry.name);
			sources.set(relative(folder, path), await readFile(path));
		}
	} else {
		for (const file of files) sources.set(file.path, Buffer.from(file.bytes));
	}
	const bytes = sources.get(THEME_FILE);
	if (!bytes) return null;
	const theme = { id, base: 'content', bytes, resolve: (name: string) => name } as const;
	const { passed: [original] } = checkThemes([theme], { sources, hub, content: '.' }, contract);
	if (!original || themeSignature(original)[1] !== expected) return null;
	// 여러 글꼴이 함께 따르는 이용 조건은 글꼴 폴더의 상위 폴더에도 둔다.
	const folders = new Set(['.']);
	for (const { path } of original.fonts) {
		for (let parent = dirname(path); !folders.has(parent); parent = dirname(parent)) folders.add(parent);
	}
	const assets = new Map(original.fonts.map(({ path, bytes }) => [path, bytes]));
	for (const [path, bytes] of sources) {
		if (folders.has(dirname(path)) && isFontNotice(basename(path))) assets.set(path, bytes);
	}
	return { css: bytes.toString('utf8'), assets: [...assets].map(([path, bytes]) => ({ path, bytes })) };
}
