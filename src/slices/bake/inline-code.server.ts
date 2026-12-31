import { parse, parseExpressionAt, tokTypes, type AnyNode, type Options, type Token } from 'acorn';
import { UnsafeScript, UnsafeStyle, UnsafeTemplate } from './bake.model.ts';
import { Detail } from './bake.values.ts';

// 구운 HTML 에 넣는 글. JSON 과 JS 는 요소를 일찍 닫거나 파서의 상태를 바꾸는 글(</script, <!--)이 남지 않게 가리고,
// 그 언어 안에서 값은 원래와 같다. CSS 는 바꾸지 않고, </style 이 있으면 넣지 않는다.
// 규칙은 계획 결정의 「넣는 글 가리기」 행이다.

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

const isHigh = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/**
 * 날것 U+0000 이나 짝 없는 서로게이트의 첫 자리. 없으면 -1 이다. skip 의 범위(처음부터 끝 앞까지, 앞에서부터 차례로
 * 겹치지 않게 놓인 것)는 보지 않는다.
 * HTML 파서는 script·style 안의 U+0000 을 U+FFFD 로 바꾸고, UTF-8 로 쓰면 짝 없는 서로게이트가 U+FFFD 가 된다.
 */
function badCharAt(text: string, skip: readonly { start: number; end: number }[] = []): number {
	let next = 0;
	for (let i = 0; i < text.length; i += 1) {
		const range = skip[next];
		if (range !== undefined && i >= range.start) {
			i = range.end - 1;
			next += 1;
			continue;
		}
		const c = text.charCodeAt(i);
		if (c === 0 || isLow(c)) return i;
		if (isHigh(c)) {
			if (!isLow(text.charCodeAt(i + 1))) return i;
			i += 1;
		}
	}
	return -1;
}

/** 줄바꿈. CSS 는 CRLF·CR·LF·FF 를, JS 는 CRLF·CR·LF·U+2028·U+2029 를 하나씩 센다 */
const CSS_BREAK = /\r\n|[\n\r\f]/g;
const JS_BREAK = /\r\n|[\n\r\u2028\u2029]/g;

/** 글의 한 자리. line 과 column 은 1부터 세고 column 은 코드 포인트로 센다. start 와 end 는 그 줄의 처음과 끝(줄바꿈 앞)이다 */
type Spot = { line: number; column: number; start: number; end: number };

function spotOf(text: string, index: number, breaks: RegExp): Spot {
	let line = 1;
	let start = 0;
	let end = text.length;
	for (const m of text.matchAll(breaks)) {
		if (m.index >= index) {
			end = m.index;
			break;
		}
		line += 1;
		start = m.index + m[0].length;
	}
	return { line, column: [...text.slice(start, index)].length + 1, start, end };
}

const spotText = (spot: Spot): string => `${spot.line}:${spot.column}`;

// ---------- JSON ----------

/** ph-data 에 넣는 JSON. 글자 < 를 JSON 의 유니코드 이스케이프(여섯 글자)로 적는다. JSON.parse 한 값은 같다 */
export const jsonForScript = (value: unknown): string => JSON.stringify(value).replaceAll('<', '\\u003c');

// ---------- JS ----------

type Edit = { start: number; end: number; text: string };

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** acorn 이 파싱하지 못한 자리(글의 몇째 코드 단위인지). acorn 의 오류가 아니면 null 이다 */
const parsePos = (error: unknown): number | null =>
	error instanceof SyntaxError && 'pos' in error && typeof error.pos === 'number' ? error.pos : null;

/** acorn 의 말 끝에 붙는 0부터 센 자리 「(줄:칸)」. 허브의 말은 1부터 센 자리를 따로 적는다 */
const ACORN_SPOT = / \(\d+:\d+\)$/;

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

/** 가린 글의 자리를 원래 글의 자리로 되돌린다. 바꾼 토큰 안의 자리는 그 토큰의 처음이다 */
function sourceIndex(edits: readonly Edit[], at: number): number {
	let shift = 0;
	for (const edit of [...edits].sort((a, b) => a.start - b.start)) {
		const start = edit.start + shift;
		if (at < start) break;
		if (at < start + edit.text.length) return edit.start;
		shift += edit.text.length - (edit.end - edit.start);
	}
	return at - shift;
}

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
		const pos = parsePos(error);
		const spot = pos === null ? '' : `(줄:칸 ${spotText(spotOf(code, pos, JS_BREAK))})`;
		return new UnsafeScript(Detail.of(`JS 를 모듈로 파싱하지 못했다${spot}: ${errorText(error).replace(ACORN_SPOT, '')}`));
	}
	if (taggedTemplateDanger(program)) return new UnsafeTemplate();
	const edits: Edit[] = [...comments];
	// 다시 쓴 문자열 토큰. 그 안의 날것 글자는 이스케이프로 다시 적히므로 남지 않는다
	const rewritten: Edit[] = [];
	for (const token of tokens) {
		const edit = tokenEdit(code, token);
		if (edit instanceof UnsafeScript) return edit;
		if (edit === null) continue;
		edits.push(edit);
		if (token.type === tokTypes.string) rewritten.push(edit);
	}
	const out = applyEdits(code, edits);
	// 자리는 빌드가 낸 JS(가리기 전)의 줄:칸이다
	const at = (index: number): string => spotText(spotOf(code, sourceIndex(edits, index), JS_BREAK));
	const left = SCRIPT_DANGER.exec(out);
	if (left !== null) return new UnsafeScript(Detail.of(`가린 뒤에도 ${left[0]} 가 남았다(줄:칸 ${at(left.index)})`));
	if (badCharAt(out) >= 0) {
		// 템플릿·정규식·주석을 가릴 때는 < 둘레만 바꾸고 날것 글자를 차례대로 옮긴다. 그래서 다시 쓴 문자열 밖에서 처음 찾은
		// 날것 글자가 가린 글에 남은 첫 글자이고, 바꾼 토큰 안에 있어도 그 글자의 자리를 적는다
		const bad = badCharAt(code, rewritten);
		return new UnsafeScript(
			Detail.of(
				`날것 U+0000 이나 짝 없는 서로게이트가 있다(줄:칸 ${spotText(spotOf(code, bad, JS_BREAK))}). HTML 에 넣으면 U+FFFD 로 바뀌므로 \\0, \\u0000, \\ud800 같은 이스케이프로 적는다`
			)
		);
	}
	try {
		parse(out, JS_OPTIONS);
	} catch (error) {
		const pos = parsePos(error);
		// 가린 글의 자리를 원래 글로 되돌린다. 바꾼 토큰 안이면 그 토큰의 처음이다
		const spot = pos === null ? '' : `(줄:칸 ${at(pos)})`;
		return new UnsafeScript(Detail.of(`가린 JS 가 모듈로 파싱되지 않는다${spot}: ${errorText(error).replace(ACORN_SPOT, '')}`));
	}
	return out;
}

// ---------- CSS ----------

/** 찾은 자리 둘레의 글. 그 줄 안에서 앞으로 20, 뒤로 40 글자(코드 포인트)까지다 */
const EXCERPT_BEFORE = 20;
const EXCERPT_AFTER = 40;

/** index 둘레의 한 줄 글. 잘랐으면 그쪽에 …를 붙인다. 코드 포인트로 자르므로 서로게이트 쌍을 가르지 않는다 */
function excerptAt(text: string, index: number, spot: Spot): string {
	const before = [...text.slice(spot.start, index)];
	const after = [...text.slice(index, spot.end)];
	const head = before.slice(Math.max(0, before.length - EXCERPT_BEFORE)).join('');
	const tail = after.slice(0, EXCERPT_AFTER).join('');
	return `${before.length > EXCERPT_BEFORE ? '…' : ''}${head}${tail}${after.length > EXCERPT_AFTER ? '…' : ''}`;
}

/**
 * </style 없이 같은 값을 적는 꼴. 허브의 실제 빌드(Svelte, Vite, lightningcss)를 거쳐도 남고 Chrome·WebKit 에서
 * 값이 같은 것만 적는다(e2e bake-style). \3c 같은 이스케이프는 lightningcss 가 </style 로 되돌린다.
 */
const STYLE_WAYS =
	'같은 값을 </style 없이 적는다. content 의 문자열이면 "<" "/style>" 처럼 둘로 나누고, url() 의 주소면 < 를 %3C 로 적는다. ' +
	'\\3c 같은 CSS 이스케이프는 빌드(lightningcss)가 </style 로 되돌리므로 쓸 수 없다. 그 밖의 자리면 그 글을 CSS 밖으로 옮긴다';

/**
 * <style> 에 넣는 CSS. 셸과 장면의 CSS 를 합친 글을 바꾸지 않고 읽지도 않는다. 날것 U+0000·짝 없는 서로게이트가 있거나,
 * </style 이 대소문자를 가리지 않고 어디에든 있으면 unsafe-style 이다. 그 말은 처음 찾은 자리를 1부터 센 줄:칸과
 * 둘레의 글로 적고, 같은 값을 </style 없이 적는 꼴을 알린다. 없으면 받은 글 그대로다.
 */
export function cssForStyle(css: string): string | UnsafeStyle {
	const bad = badCharAt(css);
	if (bad >= 0) {
		return new UnsafeStyle(
			Detail.of(
				`날것 U+0000 이나 짝 없는 서로게이트가 있다(줄:칸 ${spotText(spotOf(css, bad, CSS_BREAK))}). HTML 에 넣으면 U+FFFD 로 바뀌므로 CSS 에서는 \\fffd 같은 이스케이프로 적는다`
			)
		);
	}
	const found = STYLE_DANGER.exec(css);
	if (found === null) return css;
	const spot = spotOf(css, found.index, CSS_BREAK);
	return new UnsafeStyle(
		Detail.of(
			`</style 이 있다(줄:칸 ${spotText(spot)}): 「${excerptAt(css, found.index, spot)}」. <style> 안에서 이 글은 요소를 닫으므로 넣지 않는다. ${STYLE_WAYS}`
		)
	);
}

// ---------- HTML ----------

/** 구운 HTML. 셸과 장면의 CSS, ph-data, 실행 코드 전체를 담은 모듈 스크립트 하나다. ph-data 와 실행 코드는 가린 글을, CSS 는 </style 이 없다고 확인한 글을 그대로 받는다. lang 은 덱의 글의 언어다 */
export function htmlDocument(parts: { lang?: 'ko' | 'en'; style: string; phData: string; script: string; theme?: { tokens: Record<string, string>; fontNotices: string[] } }): string {
	return [
		'<!doctype html>',
		`<html lang="${parts.lang ?? 'ko'}">`,
		'<head>',
		'<meta charset="utf-8">',
		'<meta name="viewport" content="width=device-width, initial-scale=1">',
		`<style>${parts.style}</style>`,
		...(parts.theme === undefined ? [] : [
			`<script type="application/json" id="ph-theme-tokens">${jsonForScript(parts.theme.tokens)}</script>`,
			`<script type="application/json" id="ph-font-notices">${jsonForScript(parts.theme.fontNotices)}</script>`
		]),
		`<script type="application/json" id="ph-data">${parts.phData}</script>`,
		`<script type="module">${parts.script}</script>`,
		'</head>',
		'<body></body>',
		'</html>',
		''
	].join('\n');
}
