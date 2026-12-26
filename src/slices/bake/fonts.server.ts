/** 덱과 코드의 고정 문구를 읽어 오프라인 테마에 넣을 WOFF2 글꼴을 만든다. */
import { parse, type AnyNode, type CallExpression } from 'acorn';
import postcss from 'postcss';
import valueParser from 'postcss-value-parser';
import subsetFont from 'subset-font';

type FontInput = {
	fonts: { path: string; bytes: Uint8Array }[];
	js: string;
	css: string;
	data: unknown;
};

// 쪽 번호, 시계, 차트 눈금은 값이 실행 중에 정해진다. 인쇄 가능한 ASCII 와 수·단위·날짜 표기의 글자를
// 항상 남긴다. 임의의 장면 코드를 실행해 글자를 알아내지는 않는다. U+2010 은 줄바꿈 없는 하이픈(U+2011)이 글꼴에
// 없을 때 브라우저가 대신 그리는 글자다.
const GENERATED =
	Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('') +
	'\u00a0\u2009\u202f\u2010·…–—‘’“”※−±×÷∞≠≈≤≥°℃‰₩€£¥년월일오전후시분초천만억조원';

// subset-font 2.10 이 지원하지만 @types/subset-font 2.3 에는 빠진 옵션이다.
const GLYPH_OPTIONS = {
	// post 테이블에서 이름을 빼면 macOS의 Chrome과 WebKit이 작은 쪽 번호와 출처 줄을 다르게 그린다.
	glyphNames: true,
	// 다른 글꼴로도 표시할 수 없는 문자는 원본의 .notdef 모양을 쓴다.
	notdefOutline: true
};

// CSS 문자열 안의 16진 이스케이프와 줄 이음을 푼다. 잘못된 코드 포인트는 CSS 와 같이 대체한다.
const cssText = (raw: string): string =>
	raw.replace(
		/\\(?:([0-9a-f]{1,6})(?:\r\n|[ \t\n\r\f])?|\r\n|[\n\r\f]|(.))/giu,
		(_match: string, hex: string | undefined, char: string | undefined) => {
			if (!hex) return char ?? '';
			const point = Number.parseInt(hex, 16);
			return String.fromCodePoint(point === 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff) ? 0xfffd : point);
		}
	);

const isNode = (value: unknown): value is AnyNode =>
	typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string';

// String.fromCodePoint(0xac00) 처럼 글자를 숫자로 적은 경우도 남긴다.
function stringCall({ callee, arguments: args }: CallExpression): string {
	if (callee.type !== 'MemberExpression' || callee.computed) return '';
	const { object, property } = callee;
	if (object.type !== 'Identifier' || object.name !== 'String' || property.type !== 'Identifier') return '';
	if (property.name !== 'fromCodePoint' && property.name !== 'fromCharCode') return '';
	let text = '';
	for (const arg of args) {
		if (arg.type !== 'Literal' || typeof arg.value !== 'number') continue;
		if (property.name === 'fromCharCode') text += String.fromCharCode(arg.value);
		else if (Number.isInteger(arg.value) && arg.value >= 0 && arg.value <= 0x10ffff) text += String.fromCodePoint(arg.value);
	}
	return text;
}

/** 캔버스에 쓰는 글도 포함해 문자열과 템플릿의 고정 부분을 이스케이프가 풀린 값으로 읽는다. */
function sceneText(js: string, add: (text: string) => void): void {
	const stack: AnyNode[] = [parse(js, { ecmaVersion: 'latest', sourceType: 'module' })];
	for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
		if (node.type === 'Literal' && typeof node.value === 'string') add(node.value);
		if (node.type === 'TemplateElement') add(node.value.cooked ?? node.value.raw);
		if (node.type === 'CallExpression') {
			const text = stringCall(node);
			if (text) add(text);
		}
		for (const value of Object.values(node)) {
			const children: unknown[] = Array.isArray(value) ? value : [value];
			for (const child of children) if (isNode(child)) stack.push(child);
		}
	}
}

/**
 * 글꼴에 없는 글자를 나눠 그릴 때 쓰는 조각을 모은다. 글꼴에 ṁ 이 없으면 Chrome 은 m 과 위 점으로 그린다.
 * 부호가 여럿이면 글꼴에 있는 조합을 골라 쓰므로(ǭ 는 ō 와 꼬리 부호) 부호를 일부만 붙인 글자도 모두 넣는다.
 */
function splitPieces(text: string): Set<string> {
	const split = text.normalize('NFD');
	const pieces = new Set(split);
	for (const [letter, ...marks] of split.match(/\P{M}\p{M}+/gu) ?? []) {
		const joined = new Set([letter]);
		for (const mark of marks) {
			for (const char of [...joined]) {
				const next = (char + mark).normalize('NFC');
				if ([...next].length === 1) joined.add(next);
			}
		}
		for (const char of joined) pieces.add(char);
	}
	return pieces;
}

/** 덱의 본문·쪽 틀·노트와 묶은 장면의 고정 문구를 모은다. 매체 바이트를 문자열로 펼치지 않는다. */
function characters({ data, js, css }: FontInput): string {
	const chars = new Set<string>();
	function add(text: string): void {
		// HTML 조각 속에 든 data URL 도 건너뛴다. 한글은 자모로 적힌 글의 완성형도 남긴다.
		const plain = text.replace(/data:[^:\s,"'<>]*;base64,[a-z0-9+/=]*/gi, '');
		for (const char of plain) chars.add(char);
		for (const char of plain.normalize('NFC')) chars.add(char);
		for (const char of splitPieces(plain)) chars.add(char);
	}
	/** 매체 표가 붙기 전 덱 데이터의 문자열을 필드 이름과 관계없이 읽는다. */
	function visit(value: unknown): void {
		if (typeof value === 'string') add(value);
		else if (value && typeof value === 'object' && !ArrayBuffer.isView(value)) {
			for (const item of Object.values(value)) visit(item);
		}
	}
	add(GENERATED);
	visit(data);
	sceneText(js, add);
	// content 가 var() 로 가져오는 문자열도 포함한다. url() 의 경로와 내장 자산은 읽지 않는다.
	postcss.parse(css).walkDecls((decl) => {
		valueParser(decl.value).walk((node) => {
			if (node.type === 'function' && node.value.toLowerCase() === 'url') return false;
			if (node.type === 'string') add(cssText(node.value));
		});
	});
	return [...chars].join('');
}

/** 테마 글꼴마다 같은 글자 목록으로 줄여, 테마 안 경로에서 WOFF2 data URL 로 가는 표를 돌려준다. */
export async function subsetFonts(input: FontInput): Promise<Record<string, string>> {
	if (input.fonts.length === 0) return {};
	const text = characters(input);
	const urls: Record<string, string> = Object.create(null);
	for (const { path, bytes } of input.fonts) {
		try {
			const font = await subsetFont(Buffer.from(bytes), text, {
				targetFormat: 'woff2',
				...GLYPH_OPTIONS,
				// 저작권, 라이선스 본문과 주소
				preserveNameIds: [0, 13, 14]
			});
			urls[path] = `data:font/woff2;base64,${font.toString('base64')}`;
		} catch (cause) {
			throw new Error(`글꼴 하위 집합을 만들지 못했다: ${path}`, { cause });
		}
	}
	return urls;
}
