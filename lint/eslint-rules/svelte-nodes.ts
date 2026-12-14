// 디자인 규칙 린트의 ESLint 규칙이 함께 쓰는 Svelte 템플릿 노드 읽기(svelte-eslint-parser 의 AST).
// ESLint 의 듣개는 Svelte 노드를 ESTree 노드로 적으므로 unknown 으로 받아 아래 판별 함수로 좁힌다.
import type { Rule } from 'eslint';
import type { AST } from 'svelte-eslint-parser';

type Node = { type: string };
/** ESLint 가 보고에 받는 자리 */
type SourceLocation = NonNullable<Rule.Node['loc']>;

const isNode = (x: unknown): x is Node => typeof x === 'object' && x !== null && 'type' in x && typeof x.type === 'string';

const isPosition = (p: unknown): p is SourceLocation['start'] =>
	typeof p === 'object' && p !== null && 'line' in p && typeof p.line === 'number' && 'column' in p && typeof p.column === 'number';

/** 노드의 자리(보고에 쓴다). 자리가 없으면 null */
export const locOf = (x: unknown): SourceLocation | null => {
	if (typeof x !== 'object' || x === null || !('loc' in x)) return null;
	const loc = x.loc;
	return typeof loc === 'object' && loc !== null && 'start' in loc && 'end' in loc && isPosition(loc.start) && isPosition(loc.end)
		? { start: loc.start, end: loc.end }
		: null;
};

export const isElement = (x: unknown): x is AST.SvelteElement => isNode(x) && x.type === 'SvelteElement';
export const isAttribute = (x: unknown): x is AST.SvelteAttribute => isNode(x) && x.type === 'SvelteAttribute';
export const isStyleDirective = (x: unknown): x is AST.SvelteStyleDirective => isNode(x) && x.type === 'SvelteStyleDirective';
export const isClassDirective = (x: unknown): x is AST.SvelteClassDirective =>
	isNode(x) && x.type === 'SvelteDirective' && 'kind' in x && x.kind === 'Class';

/** 요소 이름. 부품은 점으로 이은 이름의 끝(DropdownMenu.Item 은 Item) */
export const elementName = (element: AST.SvelteElement): string => {
	if (element.kind !== 'component') return element.name.name;
	return element.name.type === 'Identifier' ? element.name.name : element.name.property.name;
};

/** 요소의 이름 전체. 부품은 점으로 이은 이름 그대로(DropdownMenu.Item) */
export const fullElementName = (element: AST.SvelteElement): string => {
	if (element.kind !== 'component') return element.name.name;
	const parts = (name: AST.SvelteMemberExpressionName | { type: 'Identifier'; name: string }): string =>
		name.type === 'Identifier' ? name.name : `${parts(name.object)}.${name.property.name}`;
	return parts(element.name);
};

/** 속성 이름이 name 인 속성 */
export const attribute = (element: AST.SvelteElement, name: string): AST.SvelteAttribute | null =>
	element.startTag.attributes.filter(isAttribute).find((a) => a.key.name === name) ?? null;

/** 속성 값의 정적 글. 식({…}) 자리는 between 으로 채운다 */
export const staticText = (parts: (AST.SvelteLiteral | AST.SvelteMustacheTagText)[], between = ' '): string =>
	parts.map((p) => (p.type === 'SvelteLiteral' ? p.value : between)).join('');

/** 식 안의 문자열(따옴표 문자열과 템플릿 문자열의 글 조각) 전부 */
export const stringsIn = (expression: unknown): string[] => {
	if (typeof expression !== 'object' || expression === null) return [];
	if (isNode(expression) && expression.type === 'Literal' && 'value' in expression && typeof expression.value === 'string') {
		return [expression.value];
	}
	if (
		isNode(expression) &&
		expression.type === 'TemplateElement' &&
		'value' in expression &&
		typeof expression.value === 'object' &&
		expression.value !== null &&
		'cooked' in expression.value &&
		typeof expression.value.cooked === 'string'
	) {
		return [expression.value.cooked];
	}
	return Object.entries(expression)
		.filter(([key]) => key !== 'parent' && key !== 'loc' && key !== 'range')
		.flatMap(([, value]) => (Array.isArray(value) ? value.flatMap(stringsIn) : stringsIn(value)));
};

/** 속성 값 안의 식들이 가진 문자열 */
export const mustacheStrings = (parts: (AST.SvelteLiteral | AST.SvelteMustacheTagText)[]): string[] =>
	parts.flatMap((p) => (p.type === 'SvelteMustacheTag' ? stringsIn(p.expression) : []));

/** 요소 하나에 걸린 클래스 글: class 속성의 정적 글과 식 안의 문자열, class: 지시자의 이름 */
export const classTexts = (element: AST.SvelteElement): string[] => {
	const classAttribute = attribute(element, 'class');
	return [
		...(classAttribute === null ? [] : [staticText(classAttribute.value), ...mustacheStrings(classAttribute.value)]),
		...element.startTag.attributes.filter(isClassDirective).map((d) => d.key.name.name)
	];
};

/** class 속성 노드면 그 정적 글, 아니면 빈 글(식 안의 문자열은 Literal·TemplateElement 듣개가 따로 본다) */
export const staticClassText = (node: unknown): string => (isAttribute(node) && node.key.name === 'class' ? staticText(node.value) : '');

/** class: 지시자 노드면 그 클래스 이름, 아니면 빈 글 */
export const classDirectiveName = (node: unknown): string => (isClassDirective(node) ? node.key.name.name : '');

/** 문자열 노드(따옴표 문자열, 템플릿 문자열의 글 조각)의 글. 문자열이 아니면 빈 글 */
export const stringValue = (node: unknown): string => stringsIn(node).join(' ');

/** 조상 가운데 style 속성이 있는가(그 식 안의 문자열) */
export const inStyleAttribute = (ancestors: readonly unknown[]): boolean =>
	ancestors.some((a) => isAttribute(a) && a.key.name === 'style');

/** 조상 가운데 style: 지시자가 있으면 그 속성 이름, 없으면 null */
export const styleDirectiveProperty = (ancestors: readonly unknown[]): string | null =>
	ancestors.filter(isStyleDirective).map((d) => d.key.name.name)[0] ?? null;

/** 노드 아래 이어지는 템플릿 자식(요소의 자식, 블록의 갈래) */
export const templateChildren = (node: unknown): unknown[] => {
	if (typeof node !== 'object' || node === null) return [];
	return Object.entries(node)
		.filter(([key]) => ['children', 'else', 'pending', 'then', 'catch'].includes(key))
		.flatMap(([, value]) => (Array.isArray(value) ? value : [value]));
};

export const isText = (x: unknown): x is AST.SvelteText => isNode(x) && x.type === 'SvelteText';
export const isMustache = (x: unknown): x is AST.SvelteMustacheTag => isNode(x) && x.type === 'SvelteMustacheTag';
export const isComment = (x: unknown): boolean => isNode(x) && x.type === 'SvelteHTMLComment';
/** {@render …}. 무엇이 나올지 정적으로 모른다({@html …} 은 SvelteMustacheTag 다) */
export const isRenderTag = (x: unknown): boolean => isNode(x) && x.type === 'SvelteRenderTag';
