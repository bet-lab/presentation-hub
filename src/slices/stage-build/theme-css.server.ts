// 테마 CSS 읽기(허브 화면 계획 4.2절). postcss 로 읽고 CSS 중첩을 편 뒤, 선택자와 값을 낱말로 나눠 판정(theme-check.decide.ts)이 쓸 꼴로 낸다.
// 이스케이프는 여기서 풀고 이름의 대소문자도 여기서 맞춘다. 판정은 하지 않는다. 구문 오류는 던지지 않고 값으로 돌려준다.
import postcss, { type AtRule, type ChildNode, type Declaration, type Root, type Rule } from 'postcss';
import selectorParser from 'postcss-selector-parser';
import valueParser from 'postcss-value-parser';
import { sourceFiles } from './theme-value.decide.ts';
import {
	CssDeclaration,
	FontFaceRule,
	KeyframesRule,
	NestedResourceRule,
	OtherAtRule,
	StyleRule,
	ThemeCssUnreadable,
	ThemeSheet,
	UnreadablePart,
	type ThemeCssRead
} from './theme-css.model.ts';
import {
	AtRuleName,
	AttributePart,
	ClassPart,
	Combinator,
	ComplexSelector,
	CompoundSelector,
	CssComma,
	CssCondition,
	CssFunction,
	CssLine,
	CssSlash,
	CssString,
	CssText,
	CssUrl,
	CssValue,
	CssVar,
	CssWord,
	FunctionalPseudoPart,
	IdPart,
	Important,
	KeyframesName,
	NestingPart,
	NotImportant,
	OtherPart,
	PropertyName,
	PseudoPart,
	TypePart,
	type CssToken,
	type SimplePart
} from './theme-css.values.ts';

// ---------- 이스케이프 ----------

/** CSS 이스케이프를 푼다(\31 x → 1x, \. → .). 문자열 안의 줄 이음(\ 와 줄바꿈)은 지운다 */
const unescapeCss = (raw: string): string =>
	raw.replace(
		/\\(?:([0-9a-fA-F]{1,6})(?:\r\n|[ \t\n\r\f])?|(\r\n|[\n\r\f])|([\s\S]))/g,
		(_match: string, hex: string | undefined, newline: string | undefined, char: string | undefined): string => {
			if (typeof hex === 'string') {
				const code = Number.parseInt(hex, 16);
				const invalid = code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff);
				return invalid ? String.fromCodePoint(0xfffd) : String.fromCodePoint(code);
			}
			return typeof newline === 'string' ? '' : (char ?? '');
		}
	);

/** 이름에 이스케이프 없이 둘 수 있는 글자: 영문자·숫자·-·_ 와 ASCII 밖의 글자 */
const isNameChar = (char: string): boolean => /^[A-Za-z0-9_-]$/.test(char) || (char.codePointAt(0) ?? 0) >= 0x80;

/** 역슬래시 뒤에 두면 줄 이음이 되는 글자 */
const LINE_BREAKS = ['\n', '\r', '\f'];

/**
 * 값을 낱말로 읽기 전에 따옴표 밖의 16진수 이스케이프를 끝내는 빈칸 하나까지 푼다. 값 파서는 \63 urrentColor 를 끝내는 빈칸에서
 * 낱말 둘로 나누므로, 조각마다 풀면 currentColor·inherit·var()·url() 같은 낱말이 검사에 보이지 않는다. 풀린 글자가 이름 글자가
 * 아니면(괄호, 쉼표, 빈칸, 따옴표, 역슬래시 등) 낱말의 경계를 바꾸지 않게 한 글자 이스케이프(\()로 남긴다. 줄바꿈으로 풀리면
 * 줄 이음과 헷갈리므로 적힌 대로 둔다. 따옴표 문자열 안은 건드리지 않는다(문자열은 마디째 푼다). 주석도 닫는 *\/ 까지(닫히지
 * 않으면 끝까지) 그대로 넘기고, 그 안의 따옴표와 역슬래시는 보지 않는다. postcss 가 낱말이나 괄호 사이에 붙은 주석
 * (center/* … *\/url(…), image-set(/* … *\/var(…)))을 값에 남길 수 있기 때문이다. 따옴표 없는 url() 안의 /* 도 주석의 시작으로
 * 읽으므로 그 뒤의 이스케이프는 풀지 않는다(그런 주소는 theme-url 에 걸린다).
 */
const revealHexEscapes = (text: string): string => {
	const hex = /\\([0-9a-fA-F]{1,6})(?:\r\n|[ \t\n\r\f])?/y;
	let out = '';
	let quote: string | null = null;
	let index = 0;
	while (index < text.length) {
		const char = text.charAt(index);
		if (quote === null && text.startsWith('/*', index)) {
			const close = text.indexOf('*/', index + 2);
			const end = close === -1 ? text.length : close + 2;
			out += text.slice(index, end);
			index = end;
			continue;
		}
		if (char === '\\') {
			hex.lastIndex = index;
			const match = quote === null ? hex.exec(text) : null;
			if (match === null || match[1] === undefined) {
				// 한 글자 이스케이프와 문자열 안의 이스케이프는 다음 글자와 함께 그대로 넘긴다
				out += text.slice(index, index + 2);
				index += 2;
				continue;
			}
			const code = Number.parseInt(match[1], 16);
			const invalid = code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff);
			const decoded = invalid ? String.fromCodePoint(0xfffd) : String.fromCodePoint(code);
			// 수의 첫 글자가 될 수 있는 숫자와 - 는 낱말로 나눌 때까지 이스케이프를 보존한다.
			// 끝의 빈칸을 떼도 다음 16진수 글자를 삼키지 않도록 여섯 자리로 쓴다.
			if (/^[-0-9]$/.test(decoded)) out += '\\' + match[1].padStart(6, '0');
			else if (isNameChar(decoded)) out += decoded;
			else if (LINE_BREAKS.includes(decoded)) out += match[0];
			else out += `\\${decoded}`;
			index = hex.lastIndex;
			continue;
		}
		if (quote === null && (char === '"' || char === "'")) quote = char;
		else if (char === quote) quote = null;
		out += char;
		index += 1;
	}
	return out;
};

// ---------- 값 ----------

const tokensOf = (nodes: readonly valueParser.Node[], stringsAreUrls = false): CssToken[] => {
	const out: CssToken[] = [];
	for (const node of nodes) {
		if (node.type === 'word') out.push(CssWord.of(unescapeCss(node.value), node.value));
		else if (node.type === 'string') {
			const text = unescapeCss(node.value);
			out.push(stringsAreUrls ? CssUrl.of(text) : CssString.of(text));
		} else if (node.type === 'div') {
			if (node.value === ',') out.push(new CssComma());
			else if (node.value === '/') out.push(new CssSlash());
			else out.push(CssWord.of(node.value));
		} else if (node.type === 'function') out.push(functionOf(node));
		else if (node.type === 'unicode-range') out.push(CssWord.of(node.value));
		// space 와 comment 는 낱말이 아니다
	}
	return out;
};

const functionOf = (node: valueParser.FunctionNode): CssToken => {
	const name = unescapeCss(node.value).toLowerCase();
	if (name === 'url' || name === 'src') {
		const target = node.nodes.find((child) => child.type === 'word' || child.type === 'string');
		// 앞뒤 빈칸을 걷지 않는다. 경로에 둘 수 있는 글자는 판정이 정한다(빈칸을 걷으면 판정이 그 빈칸을 보지 못한다)
		return CssUrl.of(target === undefined ? '' : unescapeCss(target.value));
	}
	if (name === 'var') return varOf(node);
	// image-set()·image() 의 문자열 인자는 url() 과 같이 파일을 부른다
	return CssFunction.of(name, tokensOf(node.nodes, CssFunction.readsStringsAsFiles(name)));
};

/** var(이름, 대체값). 이름 앞뒤의 주석과 빈칸은 건너뛴다. 첫 쉼표 뒤가 모두 대체값이다 */
const varOf = (node: valueParser.FunctionNode): CssVar => {
	const comma = node.nodes.findIndex((child) => child.type === 'div' && child.value === ',');
	const head = comma === -1 ? node.nodes : node.nodes.slice(0, comma);
	const nameNode = head.find((child) => child.type !== 'space' && child.type !== 'comment');
	const name = PropertyName.of(nameNode === undefined ? '' : unescapeCss(valueParser.stringify(nameNode)));
	return CssVar.of(name, comma === -1 ? null : tokensOf(node.nodes.slice(comma + 1)));
};

/** 값의 글은 작성자가 적은 원문 그대로 두고(문제 글이 보인다), 낱말은 16진수 이스케이프를 먼저 풀어 읽는다 */
const valueOf = (text: string): CssValue => CssValue.of(text.trim(), tokensOf(valueParser(revealHexEscapes(text)).nodes));

const lineOf = (node: ChildNode): CssLine => CssLine.of(node.source?.start?.line ?? 1);

const declarationOf = (decl: Declaration): CssDeclaration =>
	new CssDeclaration(
		PropertyName.of(unescapeCss(decl.prop)),
		valueOf(decl.value),
		decl.important ? new Important() : new NotImportant(),
		lineOf(decl)
	);

// ---------- 선택자 ----------

type Selectors = selectorParser.Selector[];

/** :nth-child()·:nth-last-child() 는 「An+B of S」 의 S 만 선택자다 */
const NTH_OF = [':nth-child', ':nth-last-child'];

const pseudoName = (node: selectorParser.Pseudo): string => unescapeCss(node.value).toLowerCase();

/** 읽은 선택자를 판정이 쓰는 꼴로 옮긴다. :nth-child(… of S) 의 S 는 따로 다시 읽는다 */
const complexOf = (selector: selectorParser.Selector): ComplexSelector => {
	const compounds: { text: string; parts: SimplePart[] }[] = [{ text: '', parts: [] }];
	const combinators: Combinator[] = [];
	for (const node of selector.nodes) {
		if (node.type === 'comment') continue;
		if (node.type === 'combinator') {
			combinators.push(Combinator.of(node.value.trim() === '' ? ' ' : node.value.trim()));
			compounds.push({ text: '', parts: [] });
			continue;
		}
		const current = compounds[compounds.length - 1];
		if (current === undefined) continue;
		current.text += String(node).trim();
		current.parts.push(partOf(node));
	}
	return ComplexSelector.of(
		String(selector).trim(),
		compounds.map((compound) => CompoundSelector.of(compound.text, compound.parts)),
		combinators
	);
};

const partOf = (node: selectorParser.Node): SimplePart => {
	if (node.type === 'class') return ClassPart.of(node.value);
	if (node.type === 'id') return IdPart.of(node.value);
	if (node.type === 'tag') return TypePart.of(unescapeCss(node.value).toLowerCase());
	if (node.type === 'universal') return TypePart.of('*');
	if (node.type === 'nesting') return new NestingPart();
	if (node.type === 'attribute') {
		const namespace = node.namespace === undefined ? null : node.namespace === true ? '*' : node.namespace;
		return AttributePart.of(
			node.attribute.toLowerCase(),
			namespace,
			node.operator ?? null,
			node.value ?? null,
			node.insensitive ? 'i' : null
		);
	}
	if (node.type === 'pseudo') {
		const name = pseudoName(node);
		const text = String(node).trim();
		if (!text.includes('(')) return PseudoPart.of(name);
		return FunctionalPseudoPart.of(name, text, pseudoSelectors(node, name, text));
	}
	return OtherPart.of(String(node).trim());
};

/** 주석을 걷고 이스케이프를 푼 글과, 그 글의 글자마다 원래 글에서의 자리 */
const plainWithPositions = (raw: string): { plain: string; at: number[] } => {
	const escape = /\\(?:[0-9a-fA-F]{1,6}(?:\r\n|[ \t\n\r\f])?|\r\n|[\n\r\f]|[\s\S])/y;
	let plain = '';
	const at: number[] = [];
	let index = 0;
	while (index < raw.length) {
		if (raw.startsWith('/*', index)) {
			const end = raw.indexOf('*/', index + 2);
			index = end === -1 ? raw.length : end + 2;
			continue;
		}
		escape.lastIndex = index;
		const match = raw.charAt(index) === '\\' ? escape.exec(raw) : null;
		const piece = match === null ? raw.charAt(index) : unescapeCss(match[0]);
		for (let unit = 0; unit < piece.length; unit += 1) at.push(index);
		plain += piece;
		index += match === null ? 1 : match[0].length;
	}
	return { plain, at };
};

/** An+B(even, odd, 2n+1, -n + 3, 5 …). 앞의 빈칸까지 */
const AN_PLUS_B = /^\s*(?:even|odd|[+-]?\d*n(?:\s*[+-]\s*\d+)?|[+-]?\d+)/i;
/** An+B 뒤의 of. 뒤에 이름 글자가 이어지면 다른 낱말이다 */
const OF_KEYWORD = /^\s*of(?![-\w\u0080-￿])/i;

/**
 * :nth-child(An+B of S) 의 S. 주석을 걷고 이스케이프를 푼 뒤 An+B 를 엄격히 읽는다.
 * An+B 를 읽지 못하거나, 그 뒤에 빈칸 아닌 것이 남았는데 of 로 시작하지 않으면 읽지 못한 선택자로 본다(막는 쪽).
 */
const nthOfSelectors = (name: string, inner: string): ComplexSelector[] => {
	const { plain, at } = plainWithPositions(inner);
	const anb = AN_PLUS_B.exec(plain);
	if (anb === null) throw new Error(`${name}() 의 An+B 를 읽지 못했다`);
	const rest = plain.slice(anb[0].length);
	if (rest.trim() === '') return [];
	const of = OF_KEYWORD.exec(rest);
	if (of === null) throw new Error(`${name}() 의 An+B 뒤가 of 로 시작하지 않는다`);
	if (rest.slice(of[0].length).trim() === '') throw new Error(`${name}() 의 of 뒤에 선택자가 없다`);
	const start = at[anb[0].length + of[0].length] ?? inner.length;
	return selectorParser().astSync(inner.slice(start)).nodes.map(complexOf);
};

const pseudoSelectors = (node: selectorParser.Pseudo, name: string, text: string): ComplexSelector[] => {
	if (!NTH_OF.includes(name)) return node.nodes.map(complexOf);
	return nthOfSelectors(name, text.slice(text.indexOf('(') + 1, text.lastIndexOf(')')));
};

/** 맨 앞의 & 를 부모 선택자로 바꾸고(그 뒤 조각은 부모의 마지막 복합 선택자에 붙는다), 나머지 & 는 :is(부모) 로 바꾼다 */
const nestUnder = (parents: Selectors | null, children: Selectors): Selectors => {
	if (parents === null) return children;
	const out: Selectors = [];
	for (const child of children) {
		for (const parent of parents) {
			const selector = child.clone();
			// 부모를 넣기 전에 이 선택자 자신의 & 만 모은다(부모에 남은 맨 위의 & 는 그대로 둔다)
			const nestings: selectorParser.Nesting[] = [];
			selector.walkNesting((node) => {
				nestings.push(node);
			});
			const first = selector.first;
			// & 는 의사 클래스의 인자 안에도 있을 수 있으므로 그 & 를 담은 선택자에 넣는다
			const insertParent = (before: selectorParser.Node): void => {
				for (const node of parent.nodes) before.parent?.insertBefore(before, node.clone());
			};
			if (first === undefined) continue;
			if (first.type === 'nesting') {
				insertParent(first);
				first.remove();
			} else if (first.type === 'combinator') {
				// > .b 처럼 결합자로 시작하면 앞에 & 가 생략된 것이다
				insertParent(first);
			} else if (nestings.length === 0) {
				// & 가 없으면 부모의 자손이다
				const descendant = selectorParser.combinator({ value: ' ' });
				selector.insertBefore(first, descendant);
				insertParent(descendant);
			}
			// 부모가 복합 선택자 하나면 그 조각을 그 자리에 붙이는 것이 :is(부모) 와 같다. 메시지에 적은 대로 읽히게 붙인다
			const compound = !parent.nodes.some((node) => node.type === 'combinator');
			for (const node of nestings) {
				if (node === first) continue;
				if (compound) {
					insertParent(node);
					node.remove();
					continue;
				}
				const wrapped = selectorParser.pseudo({ value: ':is' });
				wrapped.append(parent.clone());
				node.replaceWith(wrapped);
			}
			out.push(selector);
		}
	}
	return out;
};

// ---------- 규칙 ----------

type Collected = {
	styleRules: StyleRule[];
	fontFaces: FontFaceRule[];
	keyframes: KeyframesRule[];
	otherAtRules: OtherAtRule[];
	nestedResources: NestedResourceRule[];
	unreadable: UnreadablePart[];
};

/**
 * 부모 선택자(맨 위면 null, 읽지 못했으면 빈 차례), 그것을 옮긴 꼴, 감싼 조건.
 * 읽지 못한 선택자 아래도 빈 선택자로 읽어 값의 검사는 그대로 받는다.
 */
type Context = { selectors: Selectors | null; complex: ComplexSelector[]; conditions: CssCondition[] };

const reasonOf = (error: unknown): string => (error instanceof Error ? (error.message.split('\n')[0] ?? '') : String(error));

/** 규칙의 선택자를 읽고 부모 아래로 편다. 읽지 못하면 그 까닭을 남기고 빈 차례를 돌려준다 */
const readSelectors = (rule: Rule, parents: Selectors | null, out: Collected): { selectors: Selectors; complex: ComplexSelector[] } => {
	try {
		const selectors = nestUnder(parents, selectorParser().astSync(rule.selector).nodes);
		return { selectors, complex: selectors.map(complexOf) };
	} catch (error) {
		out.unreadable.push(new UnreadablePart(CssText.of(`선택자를 읽지 못했다: ${rule.selector} (${reasonOf(error)})`), lineOf(rule)));
		return { selectors: [], complex: [] };
	}
};

/** 블록 안을 차례대로 읽는다. 중첩 규칙 사이에 끼인 선언은 그 자리의 규칙 하나가 된다 */
const readBlock = (nodes: readonly ChildNode[], context: Context, line: CssLine, out: Collected): void => {
	let pending: CssDeclaration[] = [];
	const flush = (): void => {
		if (pending.length === 0) return;
		if (context.selectors === null) {
			for (const decl of pending) out.unreadable.push(new UnreadablePart(CssText.of(`규칙 밖의 선언이다: ${decl.property.text}`), decl.line));
		} else {
			out.styleRules.push(new StyleRule(context.complex, pending, context.conditions, line));
		}
		pending = [];
	};
	for (const node of nodes) {
		if (node.type === 'decl') pending.push(declarationOf(node));
		else if (node.type === 'rule') {
			flush();
			readRule(node, context, out);
		} else if (node.type === 'atrule') {
			flush();
			readAtRule(node, context, out);
		}
	}
	flush();
};

const readRule = (rule: Rule, context: Context, out: Collected): void => {
	const { selectors, complex } = readSelectors(rule, context.selectors, out);
	const line = lineOf(rule);
	const before = out.styleRules.length;
	readBlock(rule.nodes, { selectors, complex, conditions: context.conditions }, line, out);
	// 선언이 없는 규칙도 선택자 검사를 받는다
	if (!out.styleRules.slice(before).some((styleRule) => styleRule.selectors === complex)) {
		out.styleRules.push(new StyleRule(complex, [], context.conditions, line));
	}
};

const keyframesNameOf = (params: string): KeyframesName => {
	const tokens = tokensOf(valueParser(revealHexEscapes(params)).nodes);
	const [only] = tokens;
	if (tokens.length === 1 && (only instanceof CssWord || only instanceof CssString)) return KeyframesName.of(only.text);
	return KeyframesName.of(params.trim());
};

/** 키프레임 블록(from, 50% 등)의 선언을 모은다 */
const keyframeDeclarations = (atRule: AtRule): CssDeclaration[] => {
	const out: CssDeclaration[] = [];
	atRule.walkDecls((decl) => {
		out.push(declarationOf(decl));
	});
	return out;
};

const readAtRule = (atRule: AtRule, context: Context, out: Collected): void => {
	const name = unescapeCss(atRule.name).toLowerCase();
	const line = lineOf(atRule);
	if (name === 'media' || name === 'supports') {
		const condition = CssCondition.of(`@${name} ${atRule.params}`.trim());
		readBlock(atRule.nodes ?? [], { ...context, conditions: [...context.conditions, condition] }, line, out);
		return;
	}
	if ((name === 'font-face' || name === 'keyframes') && context.selectors !== null) {
		out.nestedResources.push(new NestedResourceRule(AtRuleName.of(name), line));
		return;
	}
	if (name === 'font-face') {
		const declarations = (atRule.nodes ?? []).filter((node) => node.type === 'decl').map(declarationOf);
		out.fontFaces.push(new FontFaceRule(declarations, context.conditions, line));
		return;
	}
	if (name === 'keyframes') {
		out.keyframes.push(new KeyframesRule(keyframesNameOf(atRule.params), keyframeDeclarations(atRule), context.conditions, line));
		return;
	}
	// 둘 수 없는 at 규칙. 그 안은 읽지 않는다(이 at 규칙 하나로 테마가 걸린다)
	out.otherAtRules.push(new OtherAtRule(AtRuleName.of(name), line));
};

/** 값 파서가 빈칸에서 나눈 CSS 이스케이프 이름도 원문에서 읽는다. */
function isUnquotedUrl(source: string, node: valueParser.FunctionNode): boolean {
	if (node.nodes[0]?.type === 'string') return false;
	if (unescapeCss(node.value).toLowerCase() === 'url') return true;
	// url의 세 글자 각각에 역슬래시·16진수 여섯 자리·CRLF를 써도 27자를 넘지 않는다.
	const end = node.sourceIndex + node.value.length;
	const prefix = source.slice(Math.max(0, end - 28), node.sourceIndex);
	if (!/\\[a-f0-9]{1,6}(?:\r\n|[ \t\n\r\f])$/i.test(prefix)) return false;
	const name = /(?:[-\w\u0080-￿]|\\(?:[a-f0-9]{1,6}(?:\r\n|[ \t\n\r\f])?|[^\r\n\f]))+$/i.exec(prefix + node.value)?.[0];
	return name !== undefined && unescapeCss(name).toLowerCase() === 'url';
}

/** 굽기에 쓸 CSS에서 주석 본문을 걷는다. 문자열과 주소, 붙어 있는 토큰의 경계는 보존한다. */
export function themeCssForBake(css: string): string {
	const root = postcss.parse(css);
	root.walkComments((node) => { node.remove(); });
	const source = root.toString();
	// PostCSS는 선택자·조건·선언 안의 주석을 원문에 남긴다. 그 자리에는 빈 주석을 둔다.
	// 빈칸을 넣으면 선택자가 달라지고, 아무것도 두지 않으면 1/**/px 같은 토큰이 합쳐진다.
	const pieces: string[] = [];
	let at = 0;
	valueParser(source).walk((node) => {
		if (node.type === 'function' && isUnquotedUrl(source, node)) return false;
		if (node.type !== 'comment') return;
		pieces.push(source.slice(at, node.sourceIndex), '/**/');
		at = node.sourceEndIndex;
	});
	pieces.push(source.slice(at));
	return pieces.join('');
}

/** 검사한 @font-face 의 src 마다 같은 파서로 경로를 읽고 하위 집합의 주소를 쓴다. 원본의 format 은 바뀔 수 있다. */
export function withEmbeddedFonts(css: string, urls: Record<string, string>): string {
	const root = postcss.parse(css);
	root.walkAtRules((at) => {
		if (unescapeCss(at.name).toLowerCase() !== 'font-face') return;
		for (const node of at.nodes ?? []) {
			if (node.type !== 'decl' || unescapeCss(node.prop).toLowerCase() !== 'src') continue;
			node.value = sourceFiles(declarationOf(node)).map((file) => {
				const url = file && Object.hasOwn(urls, file.path) ? urls[file.path] : undefined;
				if (url === undefined) throw new Error('글꼴의 내장 주소가 없다');
				return `url("${url}") format("woff2")`;
			}).join(', ');
		}
	});
	return root.toString();
}

/** 테마 CSS 글 한 벌을 읽는다 */
export function readThemeCss(text: string): ThemeCssRead {
	let root: Root;
	try {
		root = postcss.parse(text);
	} catch (error) {
		if (error instanceof postcss.CssSyntaxError) return new ThemeCssUnreadable(CssText.of(error.reason), CssLine.of(error.line ?? 1));
		throw error;
	}
	const out: Collected = { styleRules: [], fontFaces: [], keyframes: [], otherAtRules: [], nestedResources: [], unreadable: [] };
	readBlock(root.nodes, { selectors: null, complex: [], conditions: [] }, CssLine.of(1), out);
	return new ThemeSheet(out.styleRules, out.fontFaces, out.keyframes, out.otherAtRules, out.nestedResources, out.unreadable);
}
