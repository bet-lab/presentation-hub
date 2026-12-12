import { parse, parseExpressionAt, tokTypes, type AnyNode, type Options, type Token } from 'acorn';
import { CssSyntaxError, Input } from 'postcss';
import tokenize, { type CssToken } from 'postcss/lib/tokenize';
import { UnsafeScript, UnsafeStyle, UnsafeTemplate } from './bake.model.ts';
import { Detail } from './bake.values.ts';

// 구운 HTML 에 넣는 글을 가린다. 가린 글에는 요소를 일찍 닫거나 파서의 상태를 바꾸는 글(</script, <!--, </style)이
// 남지 않고, 그 언어 안에서 값은 원래와 같다. 규칙은 계획 결정의 「넣는 글 가리기」 행이다.

/** script 요소 안에서 요소를 닫거나 이스케이프 상태로 들어가는 글 */
const SCRIPT_DANGER = /<\/script|<!--/i;
/** < 바로 뒤에 오면 위의 글이 되는 글. 글 전체를 자르지 않고 그 자리에서만 견준다 */
const AFTER_LT = /\/script|!--/iy;
const STYLE_DANGER = /<\/style/i;

/** text 의 at 자리부터 AFTER_LT 가 온다 */
const dangerAfter = (text: string, at: number): boolean => {
	AFTER_LT.lastIndex = at;
	return AFTER_LT.test(text);
};

const JS_OPTIONS: Options = { ecmaVersion: 'latest', sourceType: 'module' };

/**
 * 날것 U+0000 이나 짝 없는 서로게이트의 첫 자리. 없으면 -1 이다.
 * HTML 파서는 script·style 안의 U+0000 을 U+FFFD 로 바꾸고, UTF-8 로 쓰면 짝 없는 서로게이트가 U+FFFD 가 된다.
 */
function badCharAt(text: string): number {
	for (let i = 0; i < text.length; i += 1) {
		const c = text.charCodeAt(i);
		if (c === 0) return i;
		if (c >= 0xd800 && c <= 0xdbff) {
			const next = text.charCodeAt(i + 1);
			if (next >= 0xdc00 && next <= 0xdfff) i += 1;
			else return i;
		} else if (c >= 0xdc00 && c <= 0xdfff) return i;
	}
	return -1;
}

// ---------- JSON ----------

/** ph-data 에 넣는 JSON. 글자 < 를 JSON 의 유니코드 이스케이프(여섯 글자)로 적는다. JSON.parse 한 값은 같다 */
export const jsonForScript = (value: unknown): string => JSON.stringify(value).replaceAll('<', '\\u003c');

// ---------- JS ----------

type Edit = { start: number; end: number; text: string };

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const isNode = (value: unknown): value is AnyNode =>
	typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string';

/** 꼬리표 붙은 템플릿의 날것 글에 위험한 글이 있다 */
function taggedTemplateDanger(root: AnyNode): boolean {
	const stack: AnyNode[] = [root];
	for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
		if (node.type === 'TaggedTemplateExpression' && node.quasi.quasis.some((q) => SCRIPT_DANGER.test(q.value.raw))) {
			return true;
		}
		for (const value of Object.values(node)) {
			const items: unknown[] = Array.isArray(value) ? value : [value];
			for (const item of items) if (isNode(item)) stack.push(item);
		}
	}
	return false;
}

/** 문자열 토큰. 파서가 읽은 값에서 다시 쓰고 < 를 \x3C 로 적는다 */
function stringLiteral(raw: string): string | null {
	try {
		const expression = parseExpressionAt(raw, 0, JS_OPTIONS);
		if (expression.type !== 'Literal' || typeof expression.value !== 'string' || expression.end !== raw.length) {
			return null;
		}
		return JSON.stringify(expression.value).replaceAll('<', '\\x3C');
	} catch {
		return null;
	}
}

/**
 * 템플릿 조각과 정규식 본문에서 위험한 글을 여는 < 를 \x3C 로 바꾼다. 그 < 앞의 백슬래시가 홀수 개면
 * 이미 가린 \< 이므로 백슬래시까지 함께 바꾼다. 정규식이면 문자 클래스를 따라가고, 클래스 밖 (?< 의 < 는
 * 문법 기호라 그대로 두고 바로 뒤 !-- 의 첫 - 를 \x2D 로 바꾼다.
 */
function hideLt(body: string, regex: { unicodeSets: boolean } | null): string {
	let out = '';
	let depth = 0;
	for (let i = 0; i < body.length; i += 1) {
		const c = body.charAt(i);
		if (c === '\\') {
			const next = body.charAt(i + 1);
			out += next === '<' && dangerAfter(body, i + 2) ? '\\x3C' : c + next;
			i += 1;
			continue;
		}
		if (regex !== null) {
			if (depth > 0) {
				if (c === '[' && regex.unicodeSets) depth += 1;
				else if (c === ']') depth -= 1;
			} else if (c === '[') depth = 1;
			else if (c === '(' && body.startsWith('?<', i + 1)) {
				out += '(?<';
				i += 2;
				if (body.startsWith('!--', i + 1)) {
					out += '!\\x2D';
					i += 2;
				}
				continue;
			}
		}
		out += c === '<' && dangerAfter(body, i + 1) ? '\\x3C' : c;
	}
	return out;
}

function regexLiteral(raw: string): string {
	const close = raw.lastIndexOf('/');
	const flags = raw.slice(close + 1);
	return `/${hideLt(raw.slice(1, close), { unicodeSets: flags.includes('v') })}/${flags}`;
}

/** 주석은 값이 없으므로 글만 바꾼다 */
const commentText = (raw: string): string => raw.replace(/<(\/script)/gi, '<\\$1').replaceAll('<!--', '<\\!--');

/** 위험한 글이 든 토큰과 두 토큰의 경계에 생기는 위험한 글을 고친다 */
function tokenEdit(code: string, token: Token): Edit | UnsafeScript | null {
	const raw = code.slice(token.start, token.end);
	const at = (text: string): Edit => ({ start: token.start, end: token.end, text });
	if (token.type === tokTypes.relational || token.type === tokTypes.bitShift) {
		// < 나 << 바로 뒤에 /script 로 시작하는 정규식이나 !-- 가 온다
		if (!raw.endsWith('<') || !dangerAfter(code, token.end)) return null;
		return { start: token.end, end: token.end, text: ' ' };
	}
	if (!SCRIPT_DANGER.test(raw)) return null;
	if (token.type === tokTypes.string) {
		const text = stringLiteral(raw);
		return text === null ? new UnsafeScript(Detail.of('문자열 토큰의 값을 읽지 못했다')) : at(text);
	}
	if (token.type === tokTypes.template) return at(hideLt(raw, null));
	if (token.type === tokTypes.regexp) return at(regexLiteral(raw));
	// 위험한 글은 문자열, 템플릿, 정규식, 주석에만 들 수 있다. 나머지는 마지막 검사가 잡는다
	return null;
}

const applyEdits = (code: string, edits: readonly Edit[]): string => {
	let out = '';
	let from = 0;
	for (const edit of [...edits].sort((a, b) => a.start - b.start)) {
		out += code.slice(from, edit.start) + edit.text;
		from = edit.end;
	}
	return out + code.slice(from);
};

/**
 * <script type="module"> 에 넣는 JS. 모듈로 파싱한 토큰으로 문맥을 갈라 위험한 글이 든 토큰만 바꾸고 나머지는 글자 그대로 둔다.
 * 꼬리표 붙은 템플릿 안에 있으면 날것 값이 달라지므로 가리지 않고 거절한다. 가린 뒤 글 전체를 다시 보고 모듈로 다시 파싱한다.
 * 바꿀 것이 없어도 파싱한다. 모듈로 파싱되지 않는 JS 는 가렸는지와 상관없이 HTML 에 넣지 않는다.
 * 가린 글에 날것 U+0000 이나 짝 없는 서로게이트가 남아도 넣지 않는다. 가린 문자열은 이스케이프로 다시 적히므로 남지 않는다.
 */
export function jsForScript(code: string): string | UnsafeScript | UnsafeTemplate {
	const tokens: Token[] = [];
	const comments: Edit[] = [];
	let program: AnyNode;
	try {
		program = parse(code, {
			...JS_OPTIONS,
			onToken: tokens,
			onComment: (_block, _text, start, end) => {
				const raw = code.slice(start, end);
				if (SCRIPT_DANGER.test(raw)) comments.push({ start, end, text: commentText(raw) });
			}
		});
	} catch (error) {
		return new UnsafeScript(Detail.of(`JS 를 모듈로 파싱하지 못했다: ${errorText(error)}`));
	}
	if (taggedTemplateDanger(program)) return new UnsafeTemplate();
	const edits: Edit[] = [...comments];
	for (const token of tokens) {
		const edit = tokenEdit(code, token);
		if (edit instanceof UnsafeScript) return edit;
		if (edit !== null) edits.push(edit);
	}
	const out = applyEdits(code, edits);
	const left = SCRIPT_DANGER.exec(out);
	if (left !== null) return new UnsafeScript(Detail.of(`가린 뒤에도 ${left[0]} 가 남았다(${left.index}번째 글자)`));
	const bad = badCharAt(out);
	if (bad >= 0) {
		return new UnsafeScript(
			Detail.of(
				`날것 U+0000 이나 짝 없는 서로게이트가 있다(${bad}번째 글자). HTML 에 넣으면 U+FFFD 로 바뀌므로 \\0, \\u0000, \\ud800 같은 이스케이프로 적는다`
			)
		);
	}
	try {
		parse(out, JS_OPTIONS);
	} catch (error) {
		return new UnsafeScript(Detail.of(`가린 JS 가 모듈로 파싱되지 않는다: ${errorText(error)}`));
	}
	return out;
}

// ---------- CSS ----------

/** </style 의 / 앞에 백슬래시를 넣는다. 글자의 대소문자는 그대로 둔다 */
const hideStyle = (text: string): string => text.replace(/<(\/style)/gi, '<\\$1');

/** 블록 안의 규칙과 선언을 값으로 다시 쓰는 at-rule. 이 밖의 at-rule(@property 등)의 블록 안은 쓴 글이 남을 수 있다 */
const PLAIN_AT_BLOCKS = new Set(['media', 'supports', 'container', 'layer', 'scope', 'starting-style', 'font-face', 'page']);
/** 값을 다시 쓰는 함수. var()·env()·attr() 처럼 쓴 글을 그대로 두는 함수나 표에 없는 함수가 든 값은 가리지 않는다 */
const PLAIN_FUNCTIONS = new Set(['url', 'format', 'local', 'tech', 'image-set', '-webkit-image-set', 'counter', 'counters']);
/** 이스케이프 없이 쓴 속성 이름. -- 로 시작하는 사용자 정의 속성은 들지 않는다 */
const PLAIN_NAME = /^-?[a-z_][a-z0-9_-]*$/i;

const isSpace = (token: CssToken): boolean => token[0] === 'space' || token[0] === 'comment';
const isWord = (token: CssToken | undefined, text: string): boolean => token?.[0] === 'word' && token[1].toLowerCase() === text;

/** 따옴표 사이에 이스케이프하지 않은 줄바꿈이 있다. 브라우저에서는 그 자리에서 문자열이 끊긴다 */
function brokenString(text: string): boolean {
	for (let i = 1; i < text.length - 1; i += 1) {
		const c = text.charAt(i);
		if (c === '\\') i += 1;
		else if (c === '\n' || c === '\r' || c === '\f') return true;
	}
	return false;
}

/** 문자열, 주석, 따옴표 없는 url( ) 의 안. before 는 바로 앞 토큰이다 */
const inStringCommentOrUrl = (token: CssToken, before: CssToken | undefined): boolean =>
	token[0] === 'string' || token[0] === 'comment' || (token[0] === 'brackets' && isWord(before, 'url'));

/** 선택자나 선언의 첫 낱말이 사용자 정의 속성일 수 있다(-- 로 시작하거나 - 로 시작하거나 이스케이프가 있다) */
const maybeCustom = (token: CssToken | undefined): boolean =>
	token?.[0] === 'word' && (token[1].startsWith('-') || token[1].includes('\\'));

/** 선언 값의 함수가 모두 값을 다시 쓰는 함수이고, 이스케이프로 쓴 낱말이 없다 */
function plainValue(value: readonly CssToken[]): boolean {
	return value.every((token, i) => {
		if (token[0] === 'at-word') return false;
		if (token[0] !== 'word') return true;
		if (token[1].includes('\\')) return false;
		const next = value[i + 1];
		const call = next !== undefined && (next[0] === '(' || next[0] === 'brackets');
		return !call || PLAIN_FUNCTIONS.has(token[1].toLowerCase());
	});
}

/** @import 의 주소 토큰(문자열, url(…), url("…")) */
function importAddress(significant: readonly CssToken[]): CssToken[] {
	const [, first, second, third, fourth] = significant;
	if (first?.[0] === 'string') return [first];
	if (!isWord(first, 'url')) return [];
	if (second?.[0] === 'brackets') return [second];
	return second?.[0] === '(' && third?.[0] === 'string' && fourth?.[0] === ')' ? [third] : [];
}

/**
 * 조각(블록 경계 { ; } 사이의 토큰들) 하나에서 가려도 브라우저가 내는 값이 같은 토큰. 블록 경계에서 끝나는 꼴로 가른다.
 * 주석만 있는 조각, 선택자, 첫 @import 의 주소, 이스케이프 없는 이름의 선언(사용자 정의 속성이 아니고 값을 다시 쓰는 함수만 든 값)이다.
 * 사용자 정의 속성의 값, var() 가 든 값, @supports 같은 at-rule 의 조건은 Chrome 이 쓴 글을 그대로 두므로 들지 않는다.
 */
function plainTokens(segment: readonly CssToken[], end: string, nested: boolean): Set<CssToken> {
	const significant = segment.filter((token) => !isSpace(token));
	const [first, second] = significant;
	if (first === undefined) return new Set(segment);
	if (first[0] === 'at-word') {
		return end !== '{' && !nested && first[1].toLowerCase() === '@import' ? new Set(importAddress(significant)) : new Set();
	}
	if (end === '{') return maybeCustom(first) ? new Set() : new Set(segment);
	const declaration = nested && first[0] === 'word' && PLAIN_NAME.test(first[1]) && second?.[0] === ':';
	return declaration && plainValue(significant.slice(2)) ? new Set(segment) : new Set();
}

/** 블록을 여는 조각이 그 블록 안을 값으로 다시 쓰는 규칙(선택자나 표의 at-rule)이다 */
function plainBlock(segment: readonly CssToken[]): boolean {
	const first = segment.find((token) => !isSpace(token));
	if (first?.[0] === 'at-word') return PLAIN_AT_BLOCKS.has(first[1].slice(1).toLowerCase());
	return !maybeCustom(first);
}

/** 가린 토큰의 고침과, </style 이 들었지만 가리지 못한 토큰의 자리 */
function styleEdits(tokens: readonly CssToken[], offset: number): { edits: Edit[]; kept: Edit[] } {
	const edits: Edit[] = [];
	const kept: Edit[] = [];
	const blocks: boolean[] = [];
	let segment: CssToken[] = [];
	let depth = 0;
	const close = (end: string): void => {
		const inPlain = depth === 0 && blocks.every((plain) => plain);
		const plain = inPlain ? plainTokens(segment, end, blocks.length > 0) : new Set<CssToken>();
		segment.forEach((token, i) => {
			const [type, text, start, last] = token;
			if (start === undefined || last === undefined || !STYLE_DANGER.test(text)) return;
			if (!inStringCommentOrUrl(token, segment[i - 1])) return;
			const at = { start: start + offset, end: last + 1 + offset, text: hideStyle(text) };
			const broken = type === 'string' && brokenString(text);
			if (plain.has(token) && !broken) edits.push(at);
			else kept.push(at);
		});
		if (end === '{') blocks.push(inPlain && plainBlock(segment));
		if (end === '}') blocks.pop();
		segment = [];
		depth = 0;
	};
	for (const token of tokens) {
		const [type] = token;
		if (type === '{' || type === ';' || type === '}') {
			close(type);
			continue;
		}
		if (type === '(' || type === '[') depth += 1;
		else if (type === ')' || type === ']') depth -= 1;
		segment.push(token);
	}
	close('');
	return { edits, kept };
}

/**
 * postcss 의 토큰 나누기로 CSS 를 토큰으로 나눈다. 닫히지 않은 문자열·주석·url( 이 있거나 { } 의 짝이 맞지 않으면
 * CssSyntaxError 를 던진다. 짝은 postcss 의 파서와 같은 말(Unclosed block, Unexpected })로 알린다.
 */
function cssTokens(input: Input): CssToken[] {
	const tokenizer = tokenize(input);
	const tokens: CssToken[] = [];
	const open: number[] = [];
	while (!tokenizer.endOfFile()) {
		const token = tokenizer.nextToken();
		if (token === undefined) continue;
		tokens.push(token);
		const [type, , start = 0] = token;
		if (type === '{') open.push(start);
		else if (type === '}' && open.pop() === undefined) throw input.error('Unexpected }', start);
	}
	const unclosed = open.pop();
	if (unclosed !== undefined) throw input.error('Unclosed block', unclosed);
	return tokens;
}

const cssErrorText = (error: unknown): string =>
	error instanceof CssSyntaxError ? `${error.reason}(${error.line ?? '?'}:${error.column ?? '?'})` : errorText(error);

/** 가린 뒤에도 남은 </style 의 까닭. 원래 CSS 에서 가리지 않은 첫 자리를 찾는다 */
function styleLeftText(css: string, edits: readonly Edit[], kept: readonly Edit[]): string {
	const inside = (spans: readonly Edit[], at: number): boolean => spans.some((span) => span.start <= at && at < span.end);
	const at = [...css.matchAll(/<\/style/gi)].map((m) => m.index).find((index) => !inside(edits, index)) ?? 0;
	if (inside(kept, at)) {
		return (
			`</style 이 든 문자열·주석·url() 이 브라우저가 쓴 글 그대로 두는 자리(사용자 정의 속성, var()·env()·attr() 같은 함수가 든 값, ` +
			`@supports 같은 at-rule 의 조건)나 줄바꿈으로 끊긴 문자열에 있다(${at}번째 글자). 가리면 값이 달라지므로 일반 속성 값이나 선택자의 문자열로 옮긴다`
		);
	}
	return `</style 이 문자열·주석·url() 밖에 있다(${at}번째 글자). 가리면 값이 달라지므로 그 글은 일반 속성 값의 문자열 안으로 옮긴다`;
}

/**
 * <style> 에 넣는 CSS. postcss 의 토큰 나누기로 문맥을 갈라, 값이 같게 남는 자리의 문자열·주석·따옴표 없는 url( ) 안에서만
 * </style 을 <\/style 로 가린다(대소문자를 가리지 않고 찾고 글자의 대소문자는 그대로 둔다). 그 밖에 </style 이 남거나,
 * 토큰으로 나누지 못하거나({ } 의 짝이 맞지 않는 것도), 날것 U+0000·짝 없는 서로게이트가 있으면 unsafe-style 이다.
 * 가릴 것이 없어도 토큰으로 나눈다.
 */
export function cssForStyle(css: string): string | UnsafeStyle {
	// 소스맵 주석이 가리키는 파일을 읽지 않는다. 글머리의 BOM 은 토큰 나누기가 떼므로 자리를 그만큼 민다
	const input = new Input(css, { map: false });
	let tokens: CssToken[];
	try {
		tokens = cssTokens(input);
	} catch (error) {
		return new UnsafeStyle(Detail.of(`CSS 를 읽지 못했다: ${cssErrorText(error)}`));
	}
	const { edits, kept } = styleEdits(tokens, css.length - input.css.length);
	const out = applyEdits(css, edits);
	if (STYLE_DANGER.test(out)) return new UnsafeStyle(Detail.of(styleLeftText(css, edits, kept)));
	const bad = badCharAt(out);
	if (bad >= 0) {
		return new UnsafeStyle(
			Detail.of(`날것 U+0000 이나 짝 없는 서로게이트가 있다(${bad}번째 글자). HTML 에 넣으면 U+FFFD 로 바뀌므로 CSS 에서는 \\fffd 같은 이스케이프로 적는다`)
		);
	}
	return out;
}

// ---------- HTML ----------

/** 구운 HTML. 셸과 장면의 CSS, ph-data, 실행 코드 전체를 담은 모듈 스크립트 하나다. 셋 모두 가린 글을 받는다 */
export function htmlDocument(parts: { style: string; phData: string; script: string }): string {
	return [
		'<!doctype html>',
		'<html>',
		'<head>',
		'<meta charset="utf-8">',
		'<meta name="viewport" content="width=device-width, initial-scale=1">',
		`<style>${parts.style}</style>`,
		`<script type="application/json" id="ph-data">${parts.phData}</script>`,
		`<script type="module">${parts.script}</script>`,
		'</head>',
		'<body></body>',
		'</html>',
		''
	].join('\n');
}
