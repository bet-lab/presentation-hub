/**
 * Vite 8.4.2 의 node_modules/vite/dist/node/chunks/node.js 에서 cssUrlRE, cssImageSetRE,
 * imageCandidateRegex 와 parseSrcset 을 따른다. 대소문자도 함께 본다.
 * 문자열 안과 연산자 뒤도 Vite 가 바꾸므로 PostCSS 선언 값 하나를 통째로 본다.
 */
const CSS_URL = /(?<!@import\s+)(?<=^|[^\w\-\u0080-\uffff])url\((\s*('[^']+'|"[^"]+")\s*|(?:\\.|[^'")\\])+)\)/gi;
const IMAGE_SET = /(?<=image-set\()((?:[\w-]{1,256}\([^)]*\)|[^)])*)(?=\))/gi;
const CANDIDATE = /(?:^|\s|(?<=,))(?<url>[\w-]+\([^)]*\)|"[^"]*"|'[^']*'|[^,]\S*[^,])\s*(?:\s(?<descriptor>[\w.][^,]+))?(?:,|$)/g;

/** Vite 의 doUrlReplace 처럼 바깥 따옴표만 뗀다. 이스케이프는 경로 후보를 만들 때 푼다. */
const unquote = (value: string): string =>
	value.startsWith('"') || value.startsWith("'") ? value.slice(1, -1) : value;

/** 해상도·type() 같은 설명과 그림 함수 자체는 파일 이름이 아니다. */
function imageSetRefs(value: string, refs: Set<string>): void {
	for (const [options] of value.matchAll(IMAGE_SET)) {
		const list = options.trim().replace(/(?: |\\t|\\n|\\f|\\r)+/g, ' ').replace(/\s+/g, ' ');
		for (const candidate of list.matchAll(CANDIDATE)) {
			const url = candidate.groups?.url?.trim();
			if (url && !/^[a-z_][.\w-]*\(/i.test(url) && !/(?:gradient|element|cross-fade|image)\(/.test(url)) {
				refs.add(unquote(url));
			}
		}
	}
}

const XML_ENTITIES = new Map([
	['quot', '"'], ['apos', "'"], ['amp', '&'], ['lt', '<'], ['gt', '>']
]);

/** SVG 의 따옴표와 문서 조각을 읽기 위해 XML 기본 엔티티와 숫자 문자 참조를 한 번만 푼다. */
export function decodeSvgText(text: string): string {
	return text.replace(/&(quot|apos|amp|lt|gt|#\d+|#x[\da-fA-F]+);/g, (match, name: string) => {
		if (!name.startsWith('#')) return XML_ENTITIES.get(name) ?? match;
		const point = name.startsWith('#x') ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
		if (point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) return match;
		return String.fromCodePoint(point);
	});
}

/**
 * Vite 8.4.2 assetToDataURL 의 텍스트 분기(svgToDataURL). 나머지는 모두 base64 다.
 * 공백과 따옴표 등이 바뀐 뒤의 글을 써야 image-set 의 선택지와 CSS 주소가 Vite 와 일치한다.
 */
export function inlineSvgText(content: string): string | null {
	if (content.includes('<text') || content.includes('<foreignObject') || /"[^"']*'[^"]*"|'[^'"]*"[^']*'/.test(content)) return null;
	return 'data:image/svg+xml,' + content.trim().replace(/>\s+</g, '><').replaceAll('"', "'")
		.replaceAll('%', '%25').replaceAll('#', '%23').replaceAll('<', '%3c').replaceAll('>', '%3e').replace(/\s+/g, '%20');
}

/** 선언 값의 url() 과 image-set() 을 찾는다. Vite 가 먼저 끼워 넣을 텍스트가 있으면 바뀐 값에서도 찾는다. */
export function valueRefs(value: string, inline?: ReadonlyMap<string, string>): string[] {
	const refs = new Set<string>();
	const rewritten = value.replace(CSS_URL, (match, raw: string) => {
		const ref = unquote(raw.trim());
		refs.add(ref);
		if (ref.startsWith('data:') || ref.startsWith('#')) return match;
		const data = inline?.get(ref);
		if (data === undefined) return 'url()';
		// doUrlReplace 는 따옴표가 겹치거나 주소에 닫는 괄호가 있으면 큰따옴표로 감싼다.
		const quote = raw.trim()[0];
		const wrap = quote === "'" && !data.includes("'") ? "'" : '"';
		return `url(${wrap}${data}${wrap})`;
	});
	// Vite 는 url() 을 먼저 바꾸고 image-set() 을 읽는다. 주소 안의 괄호가 다음 선택지를 가릴 수 있다.
	imageSetRefs(value, refs);
	if (rewritten !== value) imageSetRefs(rewritten, refs);
	return [...refs];
}

/** PostCSS 가 먼저 여는 @import 와 CSS 모듈의 의존성을 원문에서 읽는다. 주석과 문자열 속 예문은 제외한다. */
export async function importRefs(text: string): Promise<string[]> {
	const { parse } = await import('postcss');
	const refs: string[] = [];
	const sheet = parse(text);
	sheet.walkAtRules(/^import$/i, (rule) => {
		const ref = importSource(rule.params);
		if (ref !== null) refs.push(ref);
	});
	sheet.walkDecls(/^compose(?:s|-with)$/i, (decl) => {
		const ref = composesSource(decl.value);
		if (ref !== null) refs.push(ref);
	});
	sheet.walkRules(/^:import\(/, (rule) => {
		const target = /^:import\(\s*(.+?)\s*\)$/.exec(rule.selector)?.[1];
		if (target) refs.push(unquote(target));
	});
	return refs;
}

/** @import 의 대상. 첫 문자열이나 url() 이다. 읽을 수 없으면 null */
export function importSource(params: string): string | null {
	const match = /^\s*(?:url\(\s*('[^']+'|"[^"]+"|[^'"\s);]+)|('[^']+'|"[^"]+"))/i.exec(params);
	const ref = match?.[1] ?? match?.[2];
	return ref === undefined ? null : unquote(ref);
}

/** CSS 모듈의 composes 값에서 from 뒤의 파일. from 이 없거나 from global 이면 null */
export function composesSource(value: string): string | null {
	const ref = /(?:^|\s)from\s+('[^']+'|"[^"]+"|[^\s;]+)/.exec(value)?.[1];
	return ref === undefined || ref === 'global' ? null : unquote(ref);
}

const cssUnescape = (text: string): string =>
	text.replace(/\\([0-9a-fA-F]{1,6})\s?|\\(.)/g, (_all, hex: string | undefined, char: string | undefined) =>
		hex === undefined ? (char ?? '') : String.fromCodePoint(Number.parseInt(hex, 16))
	);

const decodeOrSame = (text: string): string => {
	try {
		return decodeURI(text);
	} catch {
		return text;
	}
};

/**
 * 주소가 가리킬 수 있는 파일 경로들. 적힌 꼴(Vite 가 쓰는 것), % 풀이(Vite 가 풀 때 하는 것), CSS 이스케이프 풀이(브라우저가 읽는 것).
 * 물음표 뒤와 # 뒤는 뗀다.
 */
export function refCandidates(ref: string): string[] {
	const path = ref.split(/[?#]/, 1)[0] ?? ref;
	const vitePath = path.replace(/\\(\W)/g, '$1');
	const unescaped = cssUnescape(path);
	return [...new Set([path, decodeOrSame(path), vitePath, decodeOrSame(vitePath), unescaped, decodeOrSame(unescaped)])];
}

const COMMENT = String.raw`\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/`;
const GAP = String.raw`(?:\s|${COMMENT})`;
// 따옴표·이스케이프·주소는 그대로 두고, 빈칸이 뜻을 갖지 않는 글자 곁의 빈칸과 주석을 뺀다
const SHEET = new RegExp(
	String.raw`("[^"\\]*(?:\\.[^"\\]*)*"|'[^'\\]*(?:\\.[^'\\]*)*'|\\.|url\([^'")]*\))|${GAP}*([{};,>])${GAP}*|([(:])${GAP}+|${GAP}+(\))|(${GAP}+)`, 'gis'
);

/** 두 시트를 견줄 때의 글. 주석과 뜻 없는 빈칸만 다르면 같다 */
export const sheetText = (text: string): string =>
	text.replace(SHEET, (_all, kept?: string, mark?: string, open?: string, close?: string, gap = '') =>
		kept ?? mark ?? open ?? close ?? (/\s/.test(gap.replace(new RegExp(COMMENT, 'g'), '')) ? ' ' : '/**/')).trim();
