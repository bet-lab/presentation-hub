/** 브라우저나 DOM을 띄우지 않는다. 원문을 수집할 때와 보관한 판을 검사할 때 같은 자리를 읽는다. */
import { parse as parseScript } from 'acorn';
import { html, parse, serialize, type DefaultTreeAdapterTypes as Tree } from 'parse5';
import postcss from 'postcss';
import cssValue from 'postcss-value-parser';
import { PieceId } from './item.values.ts';

type Picture = (source: string) => string;
type Element = Tree.Element;

/** 라이브러리 진단에 파서가 인용한 소스나 기기의 경로를 넣지 않는다. */
export function canvasError(message: string) {
	return Object.assign(new Error(message), { name: 'CanvasError' });
}

export function canvasText(bytes: Uint8Array): string {
	try {
		const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
		if (text.trim() && !text.includes('\0')) return text;
	} catch { /* 아래에서 같은 오류로 다룬다. */ }
	throw canvasError('비어 있지 않은 UTF-8 글 파일을 넣으세요.');
}

export function checkScript(source: string) {
	try {
		if (parseScript(source, { ecmaVersion: 'latest', sourceType: 'script' }).body.length) return;
	} catch { /* 문법 오류의 입력과 줄은 공개하지 않는다. */ }
	throw canvasError('canvas.js에 실행할 일반 스크립트가 필요합니다.');
}

function attribute(element: Element, name: string) {
	return element.attrs.find((attr) => attr.name === name)?.value;
}

function text(element: Element) {
	return element.childNodes.map((node) => 'value' in node ? node.value : '').join('');
}

function localAnchor(value: string) {
	return /^#[\w-]+$/.test(value);
}

/** CSS의 문자열과 주석은 그림이 아니다. url()의 인자만 바꾼다. */
function css(source: string, picture: Picture) {
	let sheet: postcss.Root;
	try {
		sheet = postcss.parse(source, { from: undefined });
	} catch {
		throw canvasError('스타일의 CSS 문법을 확인하세요.');
	}
	sheet.walkAtRules((rule) => {
		if (/^import$/i.test(rule.name) || rule.name.includes('\\')) throw canvasError('외부 스타일은 불러올 수 없습니다.');
	});
	sheet.walkDecls((declaration) => {
		const value = cssValue(declaration.value);
		value.walk((node) => {
			if (node.type !== 'function') return;
			if (node.value.includes('\\') || /^(?:-webkit-)?image-set$/i.test(node.value)) {
				throw canvasError('CSS 그림은 url()로 지정하세요.');
			}
			if (!/^url$/i.test(node.value)) return;
			const [arg] = node.nodes;
			if (node.unclosed || node.nodes.length !== 1 || (arg.type !== 'word' && arg.type !== 'string')) {
				throw canvasError('그림의 url() 주소를 확인하세요.');
			}
			if (!localAnchor(arg.value)) arg.value = picture(arg.value);
			return false;
		});
		declaration.value = value.toString();
	});
	return sheet.toString();
}

/** srcset에는 쉼표나 빈칸이 없는 로컬 이름과 폭 또는 배율 한 개만 허용한다. */
function sources(value: string, picture: Picture) {
	return value.split(',').map((candidate) => {
		const [name, descriptor, extra] = candidate.trim().split(/\s+/);
		if (!name || extra || (descriptor && !/^(?:[1-9]\d*w|(?:\d+\.)?\d+x)$/.test(descriptor))) {
			throw canvasError('그림의 srcset 주소와 폭·배율을 확인하세요.');
		}
		return picture(name) + (descriptor ? ' ' + descriptor : '');
	}).join(', ');
}

function pictures(element: Element, picture: Picture) {
	const tag = element.tagName;
	if (tag === 'img' && !attribute(element, 'src') && !attribute(element, 'srcset')) {
		throw canvasError('img에 그림 주소가 빠졌습니다.');
	}
	for (const attr of element.attrs) {
		const { name, value } = attr;
		if (name === 'style') attr.value = css(value, picture);
		else if ((tag === 'img' && name === 'src') || (tag === 'image' && name === 'href') || name === 'background') {
			attr.value = picture(value);
		} else if (name === 'srcset' && (tag === 'img' || tag === 'source')) attr.value = sources(value, picture);
		else if (name === 'href' && localAnchor(value)) continue;
		else if (/^(?:on.*|src|srcset|href|poster|http-equiv|shadowrootmode|nonce|srcdoc|ping)$/.test(name)) {
			throw canvasError('캔버스에 허용되지 않는 주소나 실행 속성이 있습니다.');
		}
	}
	if (tag === 'style') {
		for (const child of element.childNodes) {
			if ('value' in child) child.value = css(child.value, picture);
		}
	}
}

/** 문서에 붙은 단 하나의 고전 스크립트만 허용한다. 문서 판을 붙이는 자리도 같은 파서로 정한다. */
function scriptTag(element: Element) {
	const src = element.attrs.find((attr) => attr.name === 'src');
	if (element.namespaceURI !== html.NS.HTML || !element.sourceCodeLocation?.endTag || text(element).trim() ||
		!src || !/^(?:\.\/)?canvas\.js$/.test(src.value) ||
		element.attrs.some(({ name, value }) => name !== 'src' && name !== 'defer' &&
			!(name === 'type' && /^(?:text|application)\/javascript$/i.test(value)))) {
		throw canvasError('일반 스크립트 <script src="canvas.js"></script>를 넣으세요.');
	}
	return src;
}

/** template 내용은 일반 자식과 분리되어 있다. 실행했을 때 찾을 수 없는 중첩·중복 조각은 거절한다. */
export function canvasDocument(source: string, picture: Picture) {
	const doc = parse(source, { sourceCodeLocationInfo: true, onParseError(error) {
		if (error.code !== 'missing-doctype') throw canvasError('HTML 문법을 확인하세요. ' + error.startLine + '행');
	} });
	const pieces = new Set<string>();
	const ids = new Set<string>();
	const scripts: Element[] = [];
	let title = '';
	function walk(parent: Tree.ParentNode, inTemplate: boolean) {
		for (const node of parent.childNodes) {
			if (!('tagName' in node)) continue;
			const tag = node.tagName;
			const id = attribute(node, 'id');
			if (id && ids.has(id) && (tag === 'template' || pieces.has(id))) throw canvasError('조각 id가 중복됩니다.');
			if (id && !inTemplate) ids.add(id);
			if (tag === 'script') {
				if (inTemplate) throw canvasError('조각 안에 스크립트를 넣을 수 없습니다.');
				scripts.push(node);
				continue;
			}
			if (/^(?:base|link|iframe|frame|object|embed|audio|video|noscript)$/.test(tag)) {
				throw canvasError('캔버스에는 문서와 그림, canvas.js만 쓸 수 있습니다.');
			}
			if (!inTemplate && tag === 'title' && node.namespaceURI === html.NS.HTML) title = text(node).trim();
			pictures(node, picture);
			if (tag === 'template') {
				if (!('content' in node) || inTemplate || !node.sourceCodeLocation?.endTag || !id || !PieceId.parse(id)) {
					throw canvasError('template에는 소문자·숫자·하이픈 id와 닫는 태그가 필요합니다.');
				}
				pieces.add(id);
				walk(node.content, true);
			} else walk(node, inTemplate);
		}
	}
	walk(doc, false);
	if (pieces.size === 0) throw canvasError('template 조각을 하나 이상 넣으세요.');
	if (scripts.length !== 1) throw canvasError('canvas.js를 한 번만 불러오세요.');
	const src = scriptTag(scripts[0]);
	return {
		title, pieces: [...pieces],
		normalized: () => serialize(doc),
		/** 원본 파일을 고치지 않고 이번 응답에만 두 파일의 판을 붙인다. */
		page(version: string) {
			src.value = 'canvas.js?v=' + version;
			return serialize(doc);
		}
	};
}
