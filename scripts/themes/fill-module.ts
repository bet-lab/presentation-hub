/** 기존 CSS의 글은 그대로 두고 빠진 계약 이름과 그 결과에서 만든 토큰을 계산한다. */
import type { Declaration, Node } from 'postcss';
import selectorParser from 'postcss-selector-parser';
import ts from 'typescript';
import { parseThemeCss, ThemeTokensError, themeTokensModule } from './tokens-module.ts';

/** 순서, 인용 부호와 CSS 이스케이프와 관계없이 지정한 테마 뿌리 하나를 고르는지 본다. */
function isThemeRoot(selector: string, id: string): boolean {
	const list = selectorParser().astSync(selector);
	const [only] = list.nodes;
	if (list.nodes.length !== 1 || !only) return false;
	const nodes = only.nodes.filter((node) => node.type !== 'comment');
	return nodes.length === 2 &&
		nodes.some((node) => node.type === 'class' && node.value === 'ph-theme') &&
		nodes.some((node) => node.type === 'attribute' && node.attribute.toLowerCase() === 'data-theme' &&
			!node.namespace && !node.insensitive && node.operator === '=' && node.value === id);
}

/** 테마 뿌리의 조건 블록(@media 등) 안에 있는 선언인지. 블록이 뿌리 규칙을 감싸거나 뿌리 규칙 안에 들어 있다 */
function isConditional(decl: Declaration, roots: ReadonlySet<Node>): boolean {
	let inBlock = false;
	let inRoot = false;
	for (let node: Node | undefined = decl.parent; node && node.type !== 'root'; node = node.parent) {
		if (node.type === 'atrule') inBlock = true;
		else if (roots.has(node)) inRoot = true;
		else return false;
	}
	return inBlock && inRoot;
}

/** 이미 토큰 표를 읽는 코드가 있으면 내보내는 이름을 유지한다. 다른 코드가 섞였으면 보존한다. */
function tokenExport(previous: string | undefined): string {
	if (previous === undefined) return 'THEME_TOKENS';
	const source = ts.createSourceFile('tokens.ts', previous, ts.ScriptTarget.Latest);
	const [statement] = source.statements;
	if (source.statements.length === 1 && statement && ts.isVariableStatement(statement) &&
		statement.modifiers?.length === 1 && statement.modifiers[0]?.kind === ts.SyntaxKind.ExportKeyword &&
		(statement.declarationList.flags & ts.NodeFlags.Const) !== 0) {
		const [decl] = statement.declarationList.declarations;
		if (statement.declarationList.declarations.length === 1 && decl && ts.isIdentifier(decl.name) &&
			/^[A-Za-z_$][\w$]*$/.test(decl.name.text)) {
			const value = decl.initializer && ts.isAsExpression(decl.initializer) ? decl.initializer.expression : decl.initializer;
			if (value && ts.isObjectLiteralExpression(value) && value.properties.every((prop) =>
				ts.isPropertyAssignment(prop) && ts.isStringLiteral(prop.name) &&
				prop.name.text.startsWith('--') && ts.isStringLiteralLike(prop.initializer))) return decl.name.text;
		}
	}
	throw new ThemeTokensError('tokens.ts 의 기존 코드를 보존했습니다. 내보내는 문자열 토큰 상수 하나만 다시 만들 수 있습니다.');
}

/** 기본값의 var()는 대상 테마에서 푼다. 기본 테마 전용 글꼴은 일반 가족으로 대체한다. */
export function fillTheme(
	css: string, previous: string | undefined, defaultCss: string, id: string, names: readonly string[],
	/** 채우지는 않고, 테마가 선언했으면 토큰에 싣는 이름과 그 기본값 */
	optional: Readonly<Record<string, string>> = {}
): { css: string; tokens: string; missing: string[] } {
	const sheet = parseThemeCss(css);
	const roots = new Set(sheet.nodes.filter((node) => node.type === 'rule' && isThemeRoot(node.selector, id)));
	if (roots.size === 0) throw new ThemeTokensError(`theme.css 에 .ph-theme[data-theme="${id}"] 테마 뿌리가 없습니다.`);
	const everyRoot = new Set<Node>();
	sheet.walkRules((rule) => { if (isThemeRoot(rule.selector, id)) everyRoot.add(rule); });
	const present = new Set<string>();
	sheet.walkDecls((decl) => {
		const extra = Object.hasOwn(optional, decl.prop);
		if (!names.includes(decl.prop) && !extra) return;
		// 선택 이름은 조건 블록에서만 정해도 된다
		if (extra && isConditional(decl, everyRoot)) return;
		if (!decl.parent || decl.parent.type !== 'rule' || !roots.has(decl.parent)) {
			throw new ThemeTokensError(`${decl.prop} 는 테마 뿌리에 조건 없이 선언해야 합니다 (${decl.source?.start?.line ?? '?'}번째 줄).`);
		}
		present.add(decl.prop);
	});
	const missing = names.filter((name) => !present.has(name));
	if (missing.length > 0) {
		const defaults = new Map<string, string>();
		parseThemeCss(defaultCss).walkDecls((decl) => {
			if (missing.includes(decl.prop) && decl.parent?.type === 'rule' &&
				decl.parent.parent?.type === 'root' && isThemeRoot(decl.parent.selector, 'default')) {
				defaults.set(decl.prop, decl.value);
			}
		});
		const lines = missing.map((name) => {
			const value = defaults.get(name);
			if (value === undefined) throw new ThemeTokensError(`기본 theme.css 에 ${name} 값이 없습니다.`);
			const fallback = name === '--font-sans' || name === '--font-heading' ? 'sans-serif' : value;
			return `\t${name}: ${fallback};`;
		});
		const newline = css.match(/\r?\n/)?.[0] ?? '\n';
		const separator = css.endsWith(newline) ? newline : newline.repeat(2);
		css += separator + [`.ph-theme[data-theme="${id}"] {`, ...lines, '}', ''].join(newline);
	}
	return { css, tokens: themeTokensModule(css, names, optional, tokenExport(previous)), missing };
}
