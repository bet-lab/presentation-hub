import { extname } from 'node:path';
import { isCSSRequest } from 'vite';
import { stripQuery } from './real-path.ts';

// 장면 모듈을 스타일과 스크립트로 가르고, 어느 id 를 다른 로더가 내는지 정한다. 장면 플러그인의 load·transform 이 쓴다.

// 장면 스타일에서 건너뛰는 질의. Vite 의 css 플러그인이 건너뛰는 질의(SPECIAL_QUERY_RE)와 같아, 이 질의의 CSS 는
// css 플러그인이 url()·@import 를 풀지 않는다.
export const CSS_SKIP_QUERY_RE = /[?&](?:worker|sharedworker|raw|url)\b/;
// 장면 코드에서 건너뛰는 질의. Vite 가 그 파일을 JS 로 묶지 않고 다른 것으로 바꾸는 꼴만 건너뛴다. Vite 의 worker 로더
// (workerOrSharedWorkerRE)와 asset 로더(rawRE·urlRE)가 알아보는 정확한 꼴이다. ?worker-x·?raw.x 처럼 비슷하기만 한
// 질의는 Vite 가 보통 JS 로 묶으므로(그 안의 new URL(…, import.meta.url) 도 풀린다) 건너뛰지 않고 본다.
export const SCRIPT_SKIP_QUERY_RE = /[?&](?:worker|sharedworker|raw|url)(?:&|$)/;
// vite-plugin-svelte 가 .svelte 의 <style> 을 내는 가상 모듈의 id. 그 플러그인의 SVELTE_VIRTUAL_STYLE_ID_REGEX 와 같은
// 꼴이다(같은지는 단위 시험이 본다). 그 플러그인은 이 꼴의 id 만 따로 불러 컴파일한 CSS 를 낸다.
export const SVELTE_STYLE_ID_RE = /[?&]svelte&type=style&lang.css$/;
// 장면 코드의 확장자. 확장자가 없는 파일도 장면 코드다(아래 moduleKind).
const SCRIPT_RE = /\.(?:[cm]?[jt]sx?|svelte)$/;

export type ModuleKind = 'style' | 'script';

// 무엇인지는 질의를 뗀 파일로 정한다. 질의 끝의 .css(helper.js?x.css)는 Vite 의 css 플러그인을 부르지만, 그 파일은
// 여전히 스크립트로 묶일 수 있고 asset-import-meta-url 은 id 를 가리지 않고 그 안의 new URL 을 푼다.
// 스타일은 .css 등의 파일과 .svelte 의 가상 스타일 모듈이다. 확장자가 없는 파일은 Vite 처럼(isJSRequest)
// JavaScript 로 본다. 그 밖(그림·영상·글꼴·json 등)은 보지 않는다.
export function moduleKind(id: string): ModuleKind | null {
	const file = stripQuery(id);
	if (isSvelteStyle(id) || isCSSRequest(file)) return 'style';
	if (SCRIPT_RE.test(file) || extname(file) === '') return 'script';
	return null;
}

// 다른 로더가 코드를 직접 내는 id 다. Vite 의 worker·asset 로더(위의 정확한 꼴)와 vite-plugin-svelte 의 가상 스타일
// 모듈이다. 이 밖의 id 는(맨 svelte 질의 등) Vite 가 파일을 읽고, 그 파일의 원본 맵 주석을 따라간다.
export function loadedByOthers(id: string): boolean {
	return SCRIPT_SKIP_QUERY_RE.test(id) || isSvelteStyle(id);
}

// 가상 스타일 모듈은 .svelte 파일의 것만이다. 다른 파일에 같은 질의를 붙이면 그 플러그인이 CSS 를 찾지 못해 Vite 가
// 파일을 읽는다.
function isSvelteStyle(id: string): boolean {
	return SVELTE_STYLE_ID_RE.test(id) && stripQuery(id).endsWith('.svelte');
}
