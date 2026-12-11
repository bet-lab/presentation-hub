import type { Rolldown } from 'vite';
import { BAKED_DATA_ID, BAKED_MEDIA_ID, type BakedMediaPayload } from '../../src/lib/engine/baked-media.ts';

// HTML 안에 넣지 못한 산출물(나뉜 청크, worker, 따로 나온 자산, 둘 이상의 CSS)이 남았다.
export class BakeInlineError extends Error {
	override name = 'BakeInlineError';
	readonly leftovers: string[];

	constructor(leftovers: string[]) {
		super(`HTML 안에 넣지 못한 산출물이 있다:\n${leftovers.map((x) => `  ${x}`).join('\n')}`);
		this.leftovers = leftovers;
	}
}

// 빌드 결과(write: false)를 검사하고 JS 와 CSS 를 꺼낸다. 결과는 RolldownOutput 하나여야 하고, 진입 청크 하나와
// CSS 자산 하나 이하 밖에 아무것도 없어야 한다. 진입 청크는 다른 파일을 부르지 않아야 한다.
// 이름을 계산하는 import() 는 이 검사로 잡히지 않을 수 있다(lint 와 check:scenes, 작업 8의 요청 관찰이 맡는다).
export function takeBuildOutput(result: unknown): { js: string; css: string } {
	if (Array.isArray(result)) throw new BakeInlineError([`빌드 결과가 ${result.length}개다(하나여야 한다)`]);
	const output = (result as Partial<Rolldown.RolldownOutput> | null)?.output;
	if (!Array.isArray(output)) throw new BakeInlineError(['빌드 결과에 산출물 목록이 없다']);

	const problems: string[] = [];
	const files = new Set<string>();
	const entries = output.filter((o): o is Rolldown.OutputChunk => o.type === 'chunk' && o.isEntry);
	if (entries.length !== 1) problems.push(`진입 청크가 ${entries.length}개다(하나여야 한다)`);
	const entry = entries.length === 1 ? entries[0] : undefined;
	const cssAssets = output.filter((o): o is Rolldown.OutputAsset => o.type === 'asset' && o.fileName.endsWith('.css'));
	const css = cssAssets.length === 1 ? cssAssets[0] : undefined;

	for (const o of output) if (o !== entry && o !== css) files.add(o.fileName);
	if (entry) {
		for (const f of [...entry.imports, ...entry.dynamicImports]) files.add(f);
		const meta = entry.viteMetadata;
		for (const f of meta?.importedAssets ?? []) files.add(f);
		if (meta && meta.importedCss.size > 1) for (const f of meta.importedCss) files.add(f);
	}

	const leftovers = [...problems, ...files];
	if (leftovers.length || !entry) throw new BakeInlineError(leftovers);
	return { js: entry.code, css: css ? text(css.source) : '' };
}

function text(source: string | Uint8Array): string {
	return typeof source === 'string' ? source : new TextDecoder().decode(source);
}

// 넣는 글 가리기('계획에서 정한 것'). 가린 뒤에도 HTML 파서가 요소를 일찍 닫지 않는다. 값이 같은 범위는 언어마다 다르다.
// JSON 은 언제나 같다(< 는 문자열 안에만 있다). JS 는 문자열·정규식·태그 없는 템플릿 안에서 같고, 태그 붙은 템플릿의
// .raw(String.raw 등)는 넣은 \ 까지 본다. CSS 는 문자열 안에서 같다.
// <script> 안의 <!-- 는 파서를 이스케이프 상태로 보내 닫는 태그를 놓치게 할 수 있어 함께 가린다. <style> 은 그런 상태가 없다.

// JSON: < 를 < 로. JSON 의 < 는 모두 문자열 안에 있다.
export function jsonForScript(value: unknown): string {
	const json = JSON.stringify(value) as string | undefined;
	if (json === undefined) throw new TypeError('JSON 으로 나타낼 수 없는 값이다');
	return json.replaceAll('<', '\\u003c');
}

// JS: </script 를 <\/script 로, <!-- 를 \x3C!-- 로
export function jsForScript(code: string): string {
	return code.replace(/<\/(script)/gi, '<\\/$1').replaceAll('<!--', '\\x3C!--');
}

// CSS: </style 을 <\/style 로
export function cssForStyle(css: string): string {
	return css.replace(/<\/(style)/gi, '<\\/$1');
}

// HTML 글(<title> 안)
export function htmlText(s: string): string {
	return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

// 구운 파일 하나. 바깥 모듈·스타일시트를 부르지 않는다. 넣는 값은 여기서 한 번만 직렬화한다.
export function assembleHtml(o: { title: string; css: string; js: string; data: unknown; media: BakedMediaPayload }): string {
	return [
		'<!doctype html>',
		'<html>',
		'<head>',
		'<meta charset="utf-8">',
		`<title>${htmlText(o.title)}</title>`,
		`<style>${cssForStyle(o.css)}</style>`,
		`<script type="application/json" id="${BAKED_DATA_ID}">${jsonForScript(o.data)}</script>`,
		`<script type="application/json" id="${BAKED_MEDIA_ID}">${jsonForScript(o.media)}</script>`,
		`<script type="module">${jsForScript(o.js)}</script>`,
		'</head>',
		'<body></body>',
		'</html>',
		''
	].join('\n');
}
