// 묶은 코드의 자리를 장면 파일의 줄로 바꾼다. 세대의 청크 곁에 함께 둔 소스맵을 받아 읽는다.
import type { CodePlace } from './object.wire.ts';

/** 묶은 줄마다 칸 순서로 적은 자리: 칸, 원본 파일의 번호, 원본의 줄 */
type Lines = readonly (readonly (readonly [column: number, source: number, line: number])[])[];
type SourceMap = { readonly sources: readonly string[]; readonly lines: Lines };

/** 고칠 장면의 파일이 아닌 것: 허브의 부품, 설치한 패키지, 폴더가 없는 이름(빌드 폴더 밖의 파일)과 묶는 도구가 만든 모듈 */
const OTHERS = /^(?:hub\/(?!src\/scenes\/)|node_modules\/|[^/]*$|\0)/;
/** 스택 한 줄의 주소와 줄·칸. Chrome 은 `at f (주소:줄:칸)`, WebKit 은 `f@주소:줄:칸` 으로 적는다 */
const FRAME = /(https?:\/\/.+?):(\d+):(\d+)\)?$/;
const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** `<파일>:<줄>` 을 자리로 읽는다. 뒤에 붙은 칸은 버린다. 장면의 파일이 아니면 null 이다 */
export function codePlace(text: string): CodePlace | null {
	const [, file, line] = /^(.+?):(\d+)(?::\d+)?$/.exec(text) ?? [];
	return file && !OTHERS.test(file) ? { file, line: Number(line) } : null;
}

/** 소스맵의 mappings. 칸마다 앞 칸과의 차이를 base64 VLQ 로 적은 글이다 */
function decode(mappings: string): Lines {
	let source = 0, line = 0;
	return mappings.split(';').map((row) => {
		let column = 0;
		return row.split(',').flatMap((segment): [number, number, number][] => {
			const fields: number[] = [];
			let value = 0, shift = 0;
			for (const digit of segment) {
				const bits = DIGITS.indexOf(digit);
				value |= (bits & 31) << shift;
				shift += 5;
				if (bits & 32) continue;
				fields.push(value & 1 ? -(value >>> 1) : value >>> 1);
				value = shift = 0;
			}
			column += fields[0] ?? 0;
			if (fields.length < 4) return [];
			source += fields[1];
			line += fields[2];
			return [[column, source, line]];
		});
	});
}

function readMap(raw: unknown): SourceMap | null {
	if (typeof raw !== 'object' || raw === null || !('sources' in raw) || !('mappings' in raw)) return null;
	const { sources, mappings } = raw;
	if (!Array.isArray(sources) || !sources.every((one) => typeof one === 'string') || typeof mappings !== 'string') return null;
	return { sources, lines: decode(mappings) };
}

/** 받은 소스맵을 청크 주소마다 한 번만 읽는다. fetchMap 은 소스맵의 JSON 을 받아 온다 */
export function createCodeLines(fetchMap: (url: string) => Promise<unknown>) {
	const maps = new Map<string, Promise<void>>();
	const ready = new Map<string, SourceMap>();
	const frames = (stack: string) => stack.split('\n').flatMap((row) => {
		const [, url, line, column] = FRAME.exec(row.trim()) ?? [];
		return url ? [{ url, line: Number(line) - 1, column: Number(column) - 1 }] : [];
	});
	return {
		/** 이 스택들이 지나는 청크의 소스맵을 받아 둔다. 받지 못한 청크의 자리는 모르는 것으로 둔다 */
		async load(stacks: Iterable<string>): Promise<void> {
			const urls = new Set([...stacks].flatMap((stack) => frames(stack).map(({ url }) => url)));
			await Promise.all([...urls].map((url) => {
				const known = maps.get(url) ?? fetchMap(`${url}.map`).then((raw) => {
					const map = readMap(raw);
					if (map) ready.set(url, map);
				}, () => void maps.delete(url));
				maps.set(url, known);
				return known;
			}));
		},
		/** 부른 차례를 안쪽부터 거슬러 장면의 파일에 있는 자리만 남긴다 */
		places(stack: string): CodePlace[] {
			return frames(stack).flatMap(({ url, line, column }) => {
				const map = ready.get(url);
				const at = map?.lines[line]?.findLast(([start]) => start <= column);
				return codePlace(map && at ? `${map.sources[at[1]]}:${at[2] + 1}` : '') ?? [];
			});
		}
	};
}
