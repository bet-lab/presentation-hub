import { dirname, resolve } from 'node:path';
import { isFile, isInside, realFile } from './real-path.ts';

// 장면이 글자로 적어 부르는 파일 주소 하나를 판정한다(7.2절). CSS 의 url()·@import 와 장면 코드의
// new URL(<글자>, import.meta.url) 이 쓴다. Vite 는 이것들을 플러그인 resolveId 를 거치지 않고 제 해석기로 풀어
// 그 파일을 굽기 결과에 넣으므로, 주소는 그 장면 폴더 안의 있는 파일만 받는다.

// url: CSS url()·image-set(), import: CSS @import, meta-url: new URL(<글자>, import.meta.url)
export type AssetRefKind = 'url' | 'import' | 'meta-url';
// '#이름' 이 모듈로 풀리는가(패키지 imports). 풀리지 않으면 SVG 조각 주소로 본다.
export type HashResolves = (value: string, importer: string) => Promise<boolean>;

const FUNCTION_CALL_RE = /^[A-Z_][.\w-]*\(/i;
const DATA_RE = /^\s*data:/i;
const SCHEME_RE = /^[a-z][a-z\d+.-]*:/i;
const RELATIVE = 'Vite 가 별칭·패키지 이름으로도 찾으므로 상대 경로는 ./ 나 ../ 로 시작한다';

// 거절하는 까닭을, 받아들이면 null 을 돌려준다. file 은 주소를 적은 파일, folder 는 그 장면 폴더다.
export async function assetRefusal(
	kind: AssetRefKind,
	v: string,
	file: string,
	folder: string,
	hashResolves: HashResolves
): Promise<string | null> {
	if (v === '') return kind === 'url' ? null : '빈 주소다';
	// data: 는 파일을 부르지 않는다. 다만 @import 한 data: 는 스타일 글이고, 따라가 읽을 파일이 없으며 base64 로
	// 가려지면 그 안의 url() 도 볼 수 없다. 그래서 @import 의 data: 는 받지 않는다.
	if (DATA_RE.test(v)) return kind === 'import' ? '@import 로 data: 주소를 부르지 않는다. 장면 폴더 안의 ./ 파일을 쓴다' : null;
	// var() 같은 CSS 함수 값은 Vite 가 풀지 않고 그대로 둔다.
	if (kind === 'url' && FUNCTION_CALL_RE.test(v)) return null;
	if (v.startsWith('#')) {
		// SVG 조각(url(#grad))은 받는다. 패키지 imports 로 풀리면 파일을 부르는 것이다.
		if (kind === 'url' && !(await hashResolves(v, file))) return null;
		return '# 이름은 부르지 않는다. 장면 폴더 안의 ./ 상대 경로를 쓴다';
	}
	if (v.includes('\\')) return '역슬래시(\\)가 든 주소는 쓰지 않는다';
	if (SCHEME_RE.test(v) || v.startsWith('//')) return '바깥 주소는 부르지 않는다';
	if (v.startsWith('/')) return '절대 경로는 부르지 않는다. 장면 폴더 안의 ./ 상대 경로를 쓴다';
	if (!v.startsWith('./') && !v.startsWith('../')) return RELATIVE;
	// Vite 는 CSS url() 만 decodeURI 한 뒤 푼다. 폴더 안인지는 두 꼴을 다 본다.
	const raw = pathPart(v);
	const used = kind === 'url' ? decode(raw) : raw;
	for (const p of new Set([raw, used])) {
		const real = realFile(resolve(dirname(file), p));
		if (!isInside(folder, real)) return `장면 폴더 밖의 파일이다: ${real}`;
	}
	// 없는 파일은 Vite 가 다른 이름(확장자, index, package.json)으로 찾아 나설 수 있어 받지 않는다.
	const real = realFile(resolve(dirname(file), used));
	if (!isFile(real)) return `장면 폴더 안에 그런 파일이 없다: ${real}`;
	return null;
}

// 질의(?)와 조각(#)을 뗀 경로
export function pathPart(v: string): string {
	return v.split(/[?#]/, 1)[0]!;
}

function decode(p: string): string {
	try {
		return decodeURI(p);
	} catch {
		return p;
	}
}
