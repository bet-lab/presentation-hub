// 장면 CSS 검사의 읽기. 장면 폴더의 Svelte <style> 과 .css 파일을 스냅샷에서 읽어 scene-css.decide.ts 에 넘긴다.
// CSS 는 테마 정적 검사와 같은 읽기(theme-css.server.ts)로 읽는다. 세대 빌드가 금지 API 검사 뒤에 돌린다.
// Svelte 파일은 빌드와 같은 옵션으로 컴파일해, Svelte 가 범위를 붙여 낸 CSS 도 함께 넘긴다.
import { createHash } from 'node:crypto';
import { sep } from 'node:path';
import postcss, { type AtRule, type Root } from 'postcss';
import type { AST } from 'svelte/compiler';
import { SceneName, SourcePath } from './generation.values.ts';
import type { ThemeContractJson } from './ports.ts';
import { sceneCssProblems } from './scene-css.decide.ts';
import {
	CompiledStyle,
	KeyframesAt,
	PlainCssSheet,
	PropertyRegistration,
	StyleInScript,
	SvelteStyleSheet,
	type SceneCssProblem,
	type SceneStyleSheet
} from './scene-css.model.ts';
import { readThemeCss } from './theme-css.server.ts';
import { ClassPart, CssLine, CssText, FunctionalPseudoPart, PropertyName, type ComplexSelector } from './theme-css.values.ts';
import { ThemeCssUnreadable, type CssDeclaration, type ThemeCssRead } from './theme-css.model.ts';
import { SCENE_COMPILER_OPTIONS, sceneDynamicOptions } from './svelte-options.server.ts';

// svelte/compiler 는 쓸 때 불러온다(타입만 미리 부른다). 서버가 이 슬라이스의 공개 면을 불러와도 싣지 않는다.

/**
 * 규칙을 묶기만 하는 at 규칙. 테마 읽기는 @media·@supports 밖의 at 규칙 안을 읽지 않으므로, 장면에서는 이름을 media 로 바꿔
 * 그 안의 규칙도 검사를 받게 한다. 이름만 바꾸므로 줄 번호는 그대로다.
 */
const GROUPING_AT_RULES = ['layer', 'container', 'scope', 'starting-style'];

/**
 * 같은 문서에 남는 장면끼리 층 이름이나 차례를 선점하지 않게 한다. 차례 선언과 블록을 같은 부모 층으로 감싸면
 * 익명 층과 점으로 이은 이름도 원래 순서를 지킨다. 이미 층 안인 규칙은 그 조상과 함께 옮긴다.
 */
export function scopeSceneLayers(root: Root, scene: SceneName): void {
	const outer: AtRule[] = [];
	root.walkAtRules(/^layer$/i, (rule) => {
		for (let parent = rule.parent; parent && parent.type !== 'root'; parent = parent.parent) {
			if (parent.type === 'atrule' && parent.name.toLowerCase() === 'layer') return;
		}
		outer.push(rule);
	});
	for (const rule of outer) {
		// 커밋에 묶은 장면은 이름에 @ 가 있다. 레이어 이름에는 쓸 수 없는 글자다
		const layer = postcss.atRule({ name: 'layer', params: `ph-scene-${scene.text.replace('@', '-at-')}` });
		rule.replaceWith(layer);
		layer.append(rule);
	}
}

const readSceneCss = (text: string): ThemeCssRead => {
	let rewritten = text;
	try {
		const root = postcss.parse(text);
		let changed = false;
		root.walkAtRules((atRule) => {
			if (!GROUPING_AT_RULES.includes(atRule.name.toLowerCase()) || atRule.nodes === undefined) return;
			atRule.name = 'media';
			changed = true;
		});
		if (changed) rewritten = root.toString();
	} catch {
		// 읽지 못하는 글은 그대로 넘겨 읽기가 까닭과 줄을 알리게 한다
	}
	return readThemeCss(rewritten);
};

/**
 * 글의 @property 를 모은다. 테마 읽기는 @property 의 안을 읽지 않으므로 따로 읽는다. initial-value 선언(여럿이면 모두)은 그 줄에 둔 규칙 하나로
 * 테마 읽기에 넣어, 다른 선언과 같은 낱말 읽기를 받게 한다. 읽지 못하는 글은 테마 읽기가 알린다
 */
const readProperties = (text: string): PropertyRegistration[] => {
	const found: PropertyRegistration[] = [];
	try {
		postcss.parse(text).walkAtRules((atRule) => {
			if (atRule.name.toLowerCase() !== 'property') return;
			const line = atRule.source?.start?.line ?? 1;
			const initialValues: CssDeclaration[] = [];
			for (const decl of atRule.nodes ?? []) {
				if (decl.type !== 'decl' || decl.prop.toLowerCase() !== 'initial-value') continue;
				const read = readThemeCss(`${'\n'.repeat((decl.source?.start?.line ?? line) - 1)}.x { ${decl.toString()} }`);
				const value = read instanceof ThemeCssUnreadable ? undefined : read.styleRules[0]?.declarations[0];
				if (value !== undefined) initialValues.push(value);
			}
			found.push(new PropertyRegistration(PropertyName.of(atRule.params.trim()), initialValues, CssLine.of(line)));
		});
	} catch {
		return [];
	}
	return found;
};

/**
 * 글의 @keyframes 를 모두 모은다. 규칙과 at 규칙 안의 것도 센다(테마 읽기는 규칙 안의 @keyframes 이름을 읽지 않는다).
 * 이름은 그 at 규칙 하나를 테마 읽기에 넣어 같은 이스케이프 풀기를 받게 한다. 읽지 못하는 글은 테마 읽기가 알린다
 */
const readKeyframes = (text: string): KeyframesAt[] => {
	const found: KeyframesAt[] = [];
	try {
		postcss.parse(text).walkAtRules((atRule) => {
			if (atRule.name.toLowerCase() !== 'keyframes') return;
			const read = readThemeCss(`@keyframes ${atRule.params} {}`);
			const name = read instanceof ThemeCssUnreadable ? undefined : read.keyframes[0]?.name;
			if (name !== undefined) found.push(new KeyframesAt(name, CssLine.of(atRule.source?.start?.line ?? 1)));
		});
	} catch {
		return [];
	}
	return found;
};

/** class 속성의 글 조각(HTML 문자 참조를 푼 값)을 낱말로 */
const classWords = (value: unknown): string[] => {
	if (!Array.isArray(value)) return [];
	return value.flatMap((chunk: unknown) =>
		typeof chunk === 'object' && chunk !== null && 'type' in chunk && chunk.type === 'Text' && 'data' in chunk && typeof chunk.data === 'string'
			? chunk.data.split(/\s+/).filter((word) => word !== '')
			: []
	);
};

/** HTML 조각에서 스타일 요소를 여는 태그(<style 뒤에 빈칸·>·/ 나 끝). 대소문자는 가리지 않는다 */
const STYLE_OPEN_TAG = /<style(?:[\s>/]|$)/i;

/** 타입만 붙이는 TypeScript 식. 컴파일하면 감싼 식만 남는다('style' as const, x satisfies string, x!) */
const TYPE_ONLY_EXPRESSIONS = ['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion'];

/** 식이 문자열 리터럴이면 그 글, 템플릿 리터럴이면 보간 사이의 고정 조각들. 타입만 붙인 식은 벗겨 본다. 그 밖의 식은 null */
const staticPieces = (expression: unknown): string[] | null => {
	if (typeof expression !== 'object' || expression === null || !('type' in expression)) return null;
	if (typeof expression.type === 'string' && TYPE_ONLY_EXPRESSIONS.includes(expression.type) && 'expression' in expression) {
		return staticPieces(expression.expression);
	}
	if (expression.type === 'Literal' && 'value' in expression) return typeof expression.value === 'string' ? [expression.value] : null;
	if (expression.type !== 'TemplateLiteral' || !('quasis' in expression) || !Array.isArray(expression.quasis)) return null;
	return expression.quasis.flatMap((quasi: unknown) => {
		if (typeof quasi !== 'object' || quasi === null || !('value' in quasi)) return [];
		const value = quasi.value;
		return typeof value === 'object' && value !== null && 'cooked' in value && typeof value.cooked === 'string' ? [value.cooked] : [];
	});
};

/**
 * 마크업을 훑어 style: 지시자로 선언한 사용자 정의 속성의 이름, 마크업 안 스타일 요소의 시작 자리(글자 위치), 적힌 클래스 이름
 * (class 속성의 글과 class: 지시자)을 모은다. 요소·블록·<svelte:head> 안의 <style> 은 모두 RegularElement 마디로 읽힌다(태그 이름의
 * 대소문자는 가리지 않는다). <svelte:element> 의 this 가 정적으로 읽히는 style 이거나, {@html} 의 식이 스타일 여는 태그를 담은
 * 문자열·템플릿 리터럴이어도 스타일 요소로 센다
 */
const scanMarkup = (ast: unknown): { vars: string[]; styles: number[]; classes: string[] } => {
	const vars: string[] = [];
	const styles: number[] = [];
	const classes: string[] = [];
	const seen = new Set<object>();
	const visit = (node: unknown): void => {
		if (typeof node !== 'object' || node === null || seen.has(node)) return;
		seen.add(node);
		if (Array.isArray(node)) {
			for (const item of node) visit(item);
			return;
		}
		if ('type' in node && node.type === 'StyleDirective' && 'name' in node && typeof node.name === 'string' && node.name.startsWith('--')) {
			vars.push(node.name);
		}
		if (
			'type' in node &&
			node.type === 'RegularElement' &&
			'name' in node &&
			typeof node.name === 'string' &&
			node.name.toLowerCase() === 'style' &&
			'start' in node
		) {
			if (typeof node.start === 'number') styles.push(node.start);
		}
		if ('type' in node && node.type === 'SvelteElement' && 'tag' in node && 'start' in node && typeof node.start === 'number') {
			const tag = staticPieces(node.tag);
			if (tag !== null && tag.length === 1 && tag[0]?.toLowerCase() === 'style') styles.push(node.start);
		}
		if ('type' in node && node.type === 'HtmlTag' && 'expression' in node && 'start' in node && typeof node.start === 'number') {
			if ((staticPieces(node.expression) ?? []).some((piece) => STYLE_OPEN_TAG.test(piece))) styles.push(node.start);
		}
		if ('type' in node && node.type === 'Attribute' && 'name' in node && typeof node.name === 'string' && node.name.toLowerCase() === 'class') {
			classes.push(...classWords('value' in node ? node.value : null));
		}
		if ('type' in node && node.type === 'ClassDirective' && 'name' in node && typeof node.name === 'string') classes.push(node.name);
		for (const value of Object.values(node)) visit(value);
	};
	visit(ast);
	return { vars, styles, classes };
};

/** 선택자에 적힌 클래스 이름(이스케이프를 푼 값). 함수형 의사 클래스의 인자 안까지 본다 */
const selectorClasses = (selectors: readonly ComplexSelector[]): string[] =>
	selectors.flatMap((selector) =>
		selector.compounds.flatMap((compound) =>
			compound.parts.flatMap((part) =>
				part instanceof ClassPart ? [part.name] : part instanceof FunctionalPseudoPart ? selectorClasses(part.selectors) : []
			)
		)
	);

/**
 * 검사가 컴파일할 때 Svelte 에 넘기는 범위 이름. 그 파일의 글에도, 그 파일이 쓰는 클래스 이름(이스케이프·문자 참조를 푼 값)에도
 * 없는 이름을 고른다. 그러면 낸 CSS 에 있는 그 이름은 모두 Svelte 가 붙인 것이다. 같은 글이면 같은 이름이다
 */
export const sceneScopeName = (text: string, classNames: readonly string[]): string => {
	for (let salt = 0; ; salt += 1) {
		const name = `svelte-${createHash('sha256').update(`${salt}\n${text}`).digest('hex').slice(0, 12)}`;
		if (!text.includes(name) && !classNames.some((className) => className.includes(name))) return name;
	}
};

type ParsedSvelte = { ast: AST.Root; markup: ReturnType<typeof scanMarkup>; read: ThemeCssRead; padding: string };

/** Svelte 파일을 읽어 마크업을 훑고 <style> 의 글을 그 파일의 줄 번호 그대로 읽는다. 읽지 못하면 null */
const parseSvelte = async (file: string, text: string): Promise<ParsedSvelte | null> => {
	const { parse } = await import('svelte/compiler');
	let ast: AST.Root;
	try {
		ast = parse(text, { modern: true, filename: file });
	} catch {
		return null;
	}
	const markup = scanMarkup(ast.fragment);
	if (ast.css === null) return { ast, markup, read: readThemeCss(''), padding: '' };
	const padding = '\n'.repeat(text.slice(0, ast.css.content.start).split('\n').length - 1);
	return { ast, markup, read: readSceneCss(padding + ast.css.content.styles), padding };
};

/** 그 파일이 쓰는 클래스 이름: <style> 의 선택자와 마크업의 class 값 */
const classNamesOf = (parsed: ParsedSvelte): string[] => [
	...parsed.markup.classes,
	...(parsed.read instanceof ThemeCssUnreadable ? [] : parsed.read.styleRules.flatMap((rule) => selectorClasses(rule.selectors)))
];

/** Svelte 파일이 쓰는 클래스 이름. 읽지 못하면 빈 차례 */
export const sceneClassNames = async (file: string, text: string): Promise<string[]> => {
	const parsed = await parseSvelte(file, text);
	return parsed === null ? [] : classNamesOf(parsed);
};

/** Svelte 의 컴파일 오류가 짚은 줄. 없으면 1 */
const errorLine = (error: unknown): number => {
	if (typeof error !== 'object' || error === null || !('start' in error)) return 1;
	const start = error.start;
	if (typeof start !== 'object' || start === null || !('line' in start) || typeof start.line !== 'number') return 1;
	return start.line;
};

/** 글자 위치의 줄 */
const lineAt = (text: string, start: number): CssLine => CssLine.of(text.slice(0, start).split('\n').length);

/** <svelte:options> 의 시작 자리. 없으면 null */
const optionsStart = (ast: unknown): number | null => {
	if (typeof ast !== 'object' || ast === null || !('options' in ast)) return null;
	const options = ast.options;
	if (typeof options !== 'object' || options === null || !('start' in options) || typeof options.start !== 'number') return null;
	return options.start;
};

/** Svelte 파일의 <style> 을 그 파일의 줄 번호 그대로 읽는다. <style> 이 없으면 null. 읽지 못한 파일은 금지 API 검사가 알린다 */
export const readSvelteSheet = async (file: string, text: string): Promise<SvelteStyleSheet | null> => {
	const parsed = await parseSvelte(file, text);
	if (parsed === null) return null;
	const { ast, markup, padding } = parsed;
	const vars = markup.vars.map((name) => PropertyName.of(name));
	const markupStyles = markup.styles.map((start) => lineAt(text, start));
	const scopeName = sceneScopeName(text, classNamesOf(parsed));
	const scope = ClassPart.of(scopeName);
	if (ast.css === null) {
		return vars.length === 0 && markupStyles.length === 0
			? null
			: new SvelteStyleSheet(SourcePath.of(file), readThemeCss(''), vars, new CompiledStyle(readThemeCss(''), scope, []), markupStyles, []);
	}
	const content = ast.css.content;
	const { compile } = await import('svelte/compiler');
	// Svelte 가 낸 CSS 는 <style> 안의 글을 제자리에서 고친 것이라 같은 채우기로 줄이 맞는다
	let compiled: CompiledStyle | StyleInScript;
	try {
		const result = compile(text, {
			...SCENE_COMPILER_OPTIONS,
			...sceneDynamicOptions(file),
			filename: file,
			generate: 'client',
			css: 'external',
			cssHash: () => scopeName
		});
		// <style> 이 있는데 CSS 를 따로 내지 않았으면 스크립트에 실은 것이다(빈 <style> 은 빈 글을 낸다)
		compiled =
			result.css === null
				? new StyleInScript(lineAt(text, optionsStart(ast) ?? ast.css.start))
				: new CompiledStyle(readSceneCss(padding + result.css.code), scope, readKeyframes(padding + result.css.code));
	} catch (error) {
		const reason = error instanceof Error ? (error.message.split('\n')[0] ?? '') : String(error);
		compiled = new CompiledStyle(
			new ThemeCssUnreadable(CssText.of(`Svelte 가 컴파일하지 못했다: ${reason}`), CssLine.of(errorLine(error))),
			scope,
			[]
		);
	}
	return new SvelteStyleSheet(
		SourcePath.of(file),
		parsed.read,
		vars,
		compiled,
		markupStyles,
		readProperties(padding + content.styles)
	);
};

/** 목록에 든 장면마다 그 폴더의 Svelte <style> 과 .css 파일을 검사한다 */
export async function checkSceneCss(
	scenes: readonly { id: string; dir: string }[],
	sources: ReadonlyMap<string, Buffer>,
	contract: ThemeContractJson
): Promise<SceneCssProblem[]> {
	const names = [...contract.names, ...Object.keys(contract.defaults)].map((name) => PropertyName.of(name));
	const fonts = contract.fontFamilies.map((name) => PropertyName.of(name));
	const problems: SceneCssProblem[] = [];
	for (const scene of scenes) {
		const sheets: SceneStyleSheet[] = [];
		for (const file of [...sources.keys()].toSorted()) {
			const bytes = sources.get(file);
			if (bytes === undefined || !file.startsWith(scene.dir + sep)) continue;
			if (file.endsWith('.svelte')) {
				const sheet = await readSvelteSheet(file, bytes.toString('utf8'));
				if (sheet !== null) sheets.push(sheet);
			} else if (file.endsWith('.css')) {
				const text = bytes.toString('utf8');
				sheets.push(new PlainCssSheet(SourcePath.of(file), readSceneCss(text), readProperties(text)));
			}
		}
		problems.push(...sceneCssProblems(SceneName.of(scene.id), sheets, names, fonts));
	}
	return problems;
}
