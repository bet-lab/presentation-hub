// 기본 테마의 theme.css 글에서 tokens.ts 의 글을 만드는 순수 함수. 읽고 쓰는 일은 scripts/themes/tokens.ts 가 한다.
//
// Node 가 타입만 지우고 돌리므로 슬라이스의 값 클래스(생성자 parameter property)를 부르지 않고 postcss 로 직접 읽는다.
// 기본 테마는 테마 정적 검사를 통과한 테마라, 여기서는 tokens.ts 에 담을 수 있는 꼴만 받고 나머지는 모두 실패로 알린다.
// - 사용자 정의 속성은 맨 위의 스타일 규칙(테마 뿌리)에서 조건 없이 한 번씩 선언한다. @media·@supports 안이나 중첩 규칙의
//   선언, 같은 이름의 두 번째 선언은 실패다(tokens.ts 는 조건 없는 값 하나만 담는다).
// - var() 는 대체값 없는 var(--이름) 꼴만 풀고, 부르는 이름은 계약 이름이어야 한다.
import postcss, { CssSyntaxError, type Root } from 'postcss';

/** 만들 수 없을 때 던진다. message 가 까닭이다 */
export class ThemeTokensError extends Error {}

const HEADER = [
	'// 만든 파일이다. 손으로 고치지 않는다.',
	'// 정본은 src/themes/default/theme.css 이고, pnpm themes:tokens 가 다시 만든다.',
	'// 값은 테마 뿌리에 적힌 값의 var() 를 끝까지 푼 글이다. 차례는 THEME_CONTRACT 의 차례다.'
];

const SIMPLE_VAR = /var\(\s*(--[A-Za-z0-9_-]+)\s*\)/g;

/** CSS 오류에 파일과 줄을 표시한다. */
export const parseThemeCss = (css: string): Root => {
	try {
		return postcss.parse(css);
	} catch (error) {
		if (error instanceof CssSyntaxError) throw new ThemeTokensError(`theme.css 를 CSS 로 읽지 못했다: ${error.reason} (${error.line ?? '?'}번째 줄)`);
		throw error;
	}
};

/** 맨 위 스타일 규칙에서 조건 없이 선언한 사용자 정의 속성(이름 → 적힌 값). 선택 이름은 조건 블록에서만 정해도 되므로 그 선언을 건너뛴다 */
const declaredValues = (root: Root, optional: Readonly<Record<string, string>>): Map<string, string> => {
	const declared = new Map<string, string>();
	root.walkDecls((decl) => {
		if (!decl.prop.startsWith('--')) return;
		const line = decl.source?.start?.line ?? '?';
		if (decl.parent?.type !== 'rule' || decl.parent.parent?.type !== 'root') {
			if (Object.hasOwn(optional, decl.prop)) return;
			throw new ThemeTokensError(`${decl.prop} 를 조건부나 중첩 규칙에서 선언했다(${line}번째 줄). tokens.ts 는 조건 없는 값 하나만 담는다`);
		}
		if (declared.has(decl.prop)) throw new ThemeTokensError(`${decl.prop} 를 두 번 선언했다(${line}번째 줄)`);
		declared.set(decl.prop, decl.value.trim());
	});
	return declared;
};

const quote = (text: string): string =>
	`'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`;

/**
 * 테마 CSS 글과 계약 이름 목록으로 tokens.ts 의 글을 만든다. optional 은 테마가 선언했을 때만 싣는 이름과, 다른 값이 부르면 대신 푸는
 * 기본값이다. 계약 이름을 열쇠로, var() 를 끝까지 푼 값을 갖는 상수 DEFAULT_THEME_TOKENS 하나를 계약의 차례로 내보낸다. 풀 수 없으면
 * ThemeTokensError 를 던진다.
 */
export function themeTokensModule(
	css: string, required: readonly string[], optional: Readonly<Record<string, string>> = {}, contentExport?: string
): string {
	const declared = declaredValues(parseThemeCss(css), optional);
	const names = [...required, ...Object.keys(optional).filter((name) => declared.has(name))];
	const valueOf = (name: string): string | undefined => declared.get(name) ?? (Object.hasOwn(optional, name) ? optional[name] : undefined);
	const missing = names.filter((name) => !declared.has(name));
	if (missing.length > 0) throw new ThemeTokensError(`계약 이름을 선언하지 않았다: ${missing.join(', ')}`);

	const resolved = new Map<string, string>();
	const resolve = (name: string, path: readonly string[]): string => {
		const done = resolved.get(name);
		if (done !== undefined) return done;
		if (path.includes(name)) throw new ThemeTokensError(`var() 가 순환한다: ${[...path, name].join(' → ')}`);
		const value = (valueOf(name) ?? '').replace(SIMPLE_VAR, (_, ref: string) => {
			if (valueOf(ref) === undefined) throw new ThemeTokensError(`${name} 의 var(${ref}) 가 선언하지 않은 이름을 부른다`);
			if (!names.includes(ref) && !Object.hasOwn(optional, ref)) throw new ThemeTokensError(`${name} 의 var(${ref}) 가 계약 밖 이름을 부른다`);
			return resolve(ref, [...path, name]);
		});
		if (/var\(/i.test(value)) {
			throw new ThemeTokensError(`${name} 의 값에 풀 수 없는 var() 가 있다(대체값 없는 var(--이름) 꼴만 푼다): ${valueOf(name) ?? ''}`);
		}
		resolved.set(name, value);
		return value;
	};

	const entries = names.map((name) => `\t${quote(name)}: ${quote(resolve(name, []))}`);
	const header = contentExport === undefined
		? HEADER
		: [HEADER[0], '// 정본은 같은 폴더의 theme.css 이고, pnpm themes:fill 이 다시 만든다.', HEADER[2]];
	return [...header, '', `export const ${contentExport ?? 'DEFAULT_THEME_TOKENS'} = {`, entries.join(',\n'), '} as const;', ''].join('\n');
}
