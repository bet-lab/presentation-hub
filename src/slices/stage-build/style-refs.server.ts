// CSS 값에서 파일을 가리키는 주소를 찾는다. 정규식이 아니라 값을 낱말로 나눠 본다.
// 그래야 따옴표 없는 image-set() 의 주소, type() 같은 안쪽 함수, 주석을 Vite 가 보는 대로 가를 수 있다.

type Token =
	| { kind: 'string'; text: string }
	| { kind: 'word'; text: string }
	| { kind: 'comma' }
	| { kind: 'space' }
	| { kind: 'function'; name: string; args: Token[]; raw: string | null };

const SPACE = /\s/;

// 이스케이프를 지나며 따옴표가 닫히는 곳까지 읽는다
const readString = (text: string, start: number): { text: string; end: number } => {
	const quote = text[start];
	let i = start + 1;
	let out = '';
	while (i < text.length && text[i] !== quote) {
		if (text[i] === '\\' && i + 1 < text.length) {
			out += text.slice(i, i + 2);
			i += 2;
		} else {
			out += text[i];
			i += 1;
		}
	}
	return { text: out, end: i + 1 };
};

const tokenize = (text: string, start: number, closeOnParen: boolean): { tokens: Token[]; end: number } => {
	const tokens: Token[] = [];
	let i = start;
	while (i < text.length) {
		const ch = text[i] ?? '';
		if (ch === ')' && closeOnParen) return { tokens, end: i + 1 };
		if (text.startsWith('/*', i)) {
			const close = text.indexOf('*/', i + 2);
			i = close === -1 ? text.length : close + 2;
			tokens.push({ kind: 'space' });
		} else if (SPACE.test(ch)) {
			while (i < text.length && SPACE.test(text[i] ?? '')) i += 1;
			tokens.push({ kind: 'space' });
		} else if (ch === '"' || ch === "'") {
			const read = readString(text, i);
			tokens.push({ kind: 'string', text: read.text });
			i = read.end;
		} else if (ch === ',') {
			tokens.push({ kind: 'comma' });
			i += 1;
		} else if (ch === '(') {
			// 이름 없는 괄호. 안쪽은 그대로 본다
			const inner = tokenize(text, i + 1, true);
			tokens.push({ kind: 'function', name: '', args: inner.tokens, raw: null });
			i = inner.end;
		} else if (ch === ')') {
			// 짝 없는 닫는 괄호
			i += 1;
		} else {
			let word = '';
			while (i < text.length) {
				const c = text[i] ?? '';
				if (c === '\\' && i + 1 < text.length) {
					word += text.slice(i, i + 2);
					i += 2;
					continue;
				}
				if (SPACE.test(c) || c === '"' || c === "'" || c === ',' || c === '(' || c === ')' || text.startsWith('/*', i)) break;
				word += c;
				i += 1;
			}
			if (text[i] !== '(') {
				tokens.push({ kind: 'word', text: word });
				continue;
			}
			// url( 뒤가 따옴표가 아니면 닫는 괄호까지가 주소 하나다(CSS 의 url 낱말)
			const afterOpen = i + 1;
			let j = afterOpen;
			while (j < text.length && SPACE.test(text[j] ?? '')) j += 1;
			if (word.toLowerCase() === 'url' && text[j] !== '"' && text[j] !== "'") {
				let raw = '';
				let k = afterOpen;
				while (k < text.length && text[k] !== ')') {
					if (text[k] === '\\' && k + 1 < text.length) {
						raw += text.slice(k, k + 2);
						k += 2;
					} else {
						raw += text[k];
						k += 1;
					}
				}
				tokens.push({ kind: 'function', name: word, args: [], raw: raw.trim() });
				i = k + 1;
				continue;
			}
			const inner = tokenize(text, afterOpen, true);
			tokens.push({ kind: 'function', name: word, args: inner.tokens, raw: null });
			i = inner.end;
		}
	}
	return { tokens, end: i };
};

const parse = (text: string): Token[] => tokenize(text, 0, false).tokens;

// 쉼표로 나눈 묶음마다 빈칸을 뺀 낱말
const splitArgs = (tokens: Token[]): Token[][] => {
	const groups: Token[][] = [[]];
	for (const token of tokens) {
		if (token.kind === 'comma') groups.push([]);
		else if (token.kind !== 'space') groups[groups.length - 1]?.push(token);
	}
	return groups;
};

const IMAGE_SETS = new Set(['image-set', '-webkit-image-set']);

const urlOf = (token: Token): string | null => {
	if (token.kind !== 'function' || token.name.toLowerCase() !== 'url') return null;
	if (token.raw !== null) return token.raw;
	const first = token.args.find((t) => t.kind === 'string');
	return first?.kind === 'string' ? first.text : null;
};

const collect = (tokens: Token[], out: string[]): void => {
	for (const token of tokens) {
		if (token.kind !== 'function') continue;
		const url = urlOf(token);
		if (url !== null) {
			out.push(url);
			continue;
		}
		if (!IMAGE_SETS.has(token.name.toLowerCase())) {
			collect(token.args, out);
			continue;
		}
		// image-set 의 선택지: 첫 항목이 그림(문자열, 따옴표 없는 글, url() 이나 다른 그림 함수), 나머지는 해상도와 type()
		for (const [first, ...rest] of splitArgs(token.args)) {
			if (first?.kind === 'string' || first?.kind === 'word') out.push(first.text);
			else if (first !== undefined) collect([first], out);
			collect(rest, out);
		}
	}
};

/** 선언 값 하나에서 Vite 가 파일로 풀 수 있는 주소. url() 과 image-set() 의 그림이다 */
export function valueRefs(value: string): string[] {
	const out: string[] = [];
	collect(parse(value), out);
	return out;
}

/** @import 의 대상. 첫 문자열이나 url() 이다. 읽을 수 없으면 null */
export function importSource(params: string): string | null {
	const first = parse(params).find((t) => t.kind !== 'space');
	if (first === undefined) return null;
	if (first.kind === 'string') return first.text;
	return urlOf(first);
}

/** CSS 모듈의 composes 값에서 from 뒤의 파일. from 이 없거나 from global 이면 null */
export function composesSource(value: string): string | null {
	const tokens = parse(value).filter((t) => t.kind !== 'space');
	const at = tokens.findIndex((t) => t.kind === 'word' && t.text === 'from');
	const source = at === -1 ? undefined : tokens[at + 1];
	if (source?.kind === 'string') return source.text;
	if (source?.kind === 'word' && source.text !== 'global') return source.text;
	return null;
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
	const unescaped = cssUnescape(path);
	return [...new Set([path, decodeOrSame(path), unescaped, decodeOrSame(unescaped)])];
}
