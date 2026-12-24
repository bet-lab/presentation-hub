// 화면에 보이는 것이 어느 파일 몇 번째 줄에서 왔는지를 세대에 남긴다. 편집 화면에서 물체를 누르면 이 자리로 고칠 코드를 찾는다.
// HTML 과 SVG 는 장면 템플릿의 요소마다 data-code 를 단다. 캔버스는 그리기를 부른 자리만 알 수 있으므로 소스맵을 함께 둔다.
// 구운 HTML 에는 넣지 않는다.
import { basename, dirname, relative, resolve } from 'node:path';
import type { Warning } from 'svelte/compiler';
import type { InlineConfig, Plugin } from 'vite';

/** 요소가 적힌 자리. 값은 `<파일>:<줄>:<칸>` 이다. 한 줄에 적은 요소들은 칸으로 가른다 */
const CODE = 'data-code';
/** 자리를 다는 폴더. 허브 화면의 부품과 설치한 패키지는 고칠 장면이 아니다 */
const SCENES = /^(?:content|hub\/src\/scenes)\/(?!node_modules\/)/;
/** 빌드 폴더 안의 경로를 고칠 파일의 이름으로 바꾼다. 내용 리포의 파일은 그 안의 경로이고, 허브 장면의 파일은 hub/ 로 시작한다 */
const fileName = (path: string): string => path.replace(/^content\//, '');

const MARK = new RegExp(` ${CODE}="[^"]*"`, 'g');
/** 빌드가 낸 글에 끼워 넣은 표시가 보이는지 */
export const hasMark = (text: string): boolean => text.search(MARK) >= 0;
/** 경고가 인용한 줄에서 끼워 넣은 표시를 뺀다 */
export const withoutMarks = (text: string): string => text.replace(MARK, '');
/** 빌드에 넘긴 글(marked)에서 난 Svelte 의 경고를 원본에서 난 것으로 되돌린다. 표시를 빼고, 그만큼 밀린 칸 번호와 ^ 를 당긴다 */
export function asWritten(warning: Warning, marked: string | undefined): Warning {
	const { frame, start, end } = warning;
	if (marked === undefined || !frame || !start || !end) return warning;
	const moved = ({ character, column }: typeof start): number => {
		const before = marked.slice(character - column, character);
		return before.length - withoutMarks(before).length;
	};
	const rows = frame.split('\n').map((row) => (/^ +\^$/.test(row) ? row.slice(moved(end)) : withoutMarks(row)));
	return { ...warning, frame: rows.join('\n'), start: { ...start, column: start.column - moved(start) } };
}

type Element = { readonly name: string; readonly start: number };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** 템플릿의 요소. 같은 이름의 속성을 이미 적은 요소는 뺀다(두 번 적으면 컴파일되지 않는다) */
function elements(fragment: unknown): Element[] {
	const found: Element[] = [];
	const visit = (node: unknown): void => {
		if (Array.isArray(node)) return node.forEach(visit);
		if (!isRecord(node)) return;
		const { type, name, start, attributes } = node;
		if ((type === 'RegularElement' || type === 'SvelteElement') && typeof name === 'string' && typeof start === 'number' &&
			!(Array.isArray(attributes) && attributes.some((one) => isRecord(one) && one.name === CODE))) found.push({ name, start });
		for (const child of Object.values(node)) visit(child);
	};
	visit(fragment);
	return found.sort((a, b) => a.start - b.start);
}

/**
 * 폴더 dir 안의 허브 사본(hub)과 내용 사본(content)에 있는 Svelte 파일의 요소마다 그 줄을 단다. 줄을 더하지 않아 줄 번호는 그대로다.
 * 바꾼 글은 marked 에 파일마다 적어 둔다
 */
export async function markCode(dir: string, marked: Map<string, string>): Promise<Plugin> {
	const { parse } = await import('svelte/compiler');
	return {
		name: 'presentation-hub:code-place',
		enforce: 'pre',
		transform: {
			filter: { id: /\.svelte$/ },
			handler(source, id) {
				const file = relative(dir, id).replaceAll('\\', '/');
				if (!SCENES.test(file)) return null;
				// 컴파일러는 BOM 을 떼고 자리를 센다
				const code = source.replace(/^\uFEFF/, '');
				let text = '', from = 0, line = 1;
				for (const { name, start } of elements(parse(code, { modern: true }).fragment)) {
					line += code.slice(from, start).split('\n').length - 1;
					const at = start + 1 + name.length;
					text += `${code.slice(from, at)} ${CODE}="${fileName(file)}:${line}:${start - code.lastIndexOf('\n', start - 1)}"`;
					from = at;
				}
				text += code.slice(from);
				marked.set(file, text);
				return { code: text, map: null };
			}
		}
	};
}

type OutputOptions = Exclude<NonNullable<NonNullable<NonNullable<InlineConfig['build']>['rolldownOptions']>['output']>, readonly unknown[]>;

/** 청크 곁에 두는 소스맵. 원문은 싣지 않고, 파일은 data-code 와 같게 부른다. 빌드 폴더 밖의 파일은 이 기기의 경로를 뺀 이름만 남긴다 */
export const codeMaps = (dir: string): Pick<OutputOptions, 'sourcemapExcludeSources' | 'sourcemapPathTransform'> => ({
	sourcemapExcludeSources: true,
	sourcemapPathTransform: (source, map) => {
		if (source.startsWith('\0')) return source;
		const path = relative(dir, resolve(dirname(map), source)).replaceAll('\\', '/');
		return path.startsWith('../') ? basename(path) : fileName(path);
	}
});
