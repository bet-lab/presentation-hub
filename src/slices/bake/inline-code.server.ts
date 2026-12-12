import { parse, parseExpressionAt, tokTypes, type AnyNode, type Options, type Token } from 'acorn';
import { parse as parseCss } from 'postcss';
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
	try {
		parse(out, JS_OPTIONS);
	} catch (error) {
		return new UnsafeScript(Detail.of(`가린 JS 가 모듈로 파싱되지 않는다: ${errorText(error)}`));
	}
	return out;
}

// ---------- CSS ----------

/**
 * 사용자 정의 속성(--x)의 날것 값에 </style 이 있다. 파싱하지 못하면 확인할 수 없으므로 그렇다고 본다.
 * 값은 decl.value 와 raws 에서 읽는다. postcss 가 다시 쓴 글(toString)은 < 를 \3c 로 바꿔 내므로 쓰지 않는다.
 */
function customPropertyDanger(css: string): boolean {
	let found = false;
	try {
		parseCss(css).walkDecls((decl) => {
			const raw = decl.raws.value?.raw ?? '';
			if (decl.variable && (STYLE_DANGER.test(decl.value) || STYLE_DANGER.test(raw))) found = true;
		});
	} catch {
		return true;
	}
	return found;
}

/**
 * <style> 에 넣는 CSS. </style 을 대소문자를 가리지 않고 찾아 그 / 앞에 백슬래시를 넣는다. 글자의 대소문자는 그대로 둔다.
 * 문자열과 식별자에서 \/ 는 / 와 같고 주석에는 값이 없다. 사용자 정의 속성의 값만 글자가 달라지므로 거절한다.
 */
export function cssForStyle(css: string): string | UnsafeStyle {
	if (!STYLE_DANGER.test(css)) return css;
	if (customPropertyDanger(css)) return new UnsafeStyle();
	return css.replace(/<(\/style)/gi, '<\\$1');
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
