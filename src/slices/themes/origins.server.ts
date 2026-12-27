/**
 * 테마와 허브 토큰이 출처로 적은 참고를 원문에서 센다. 테마로 열 수 없는 파일도 센다. 그런 파일이 쓰는 참고를 쓰는 곳이 없다고 하면, 지운 뒤에 그
 * 테마를 마저 고칠 수 없다.
 */
import * as v from 'valibot';
import type { ThemeFile, ThemePorts } from './ports.ts';

export const TOKENS_PATH = 'library/hub-tokens.json';
/** unread는 무엇을 쓰는지 알 수 없는 첫 파일이다. JSON이 아니거나 출처의 항목이나 묶음을 읽을 수 없다. 읽은 파일의 출처는 그대로 준다. */
export type ThemeOrigins = {
	themes: { path: string; name: string; set?: string; sources: { item: string }[] }[]; tokens: { item: string }[]; unread: string | null;
};

/** 쓰는 것을 아는 데 필요한 칸만 본다. 조각이나 까닭처럼 다른 칸이 틀려도 항목은 센다. */
const Cited = v.object({ sources: v.optional(v.array(v.object({ item: v.string() })), []), set: v.optional(v.string()) });
const Named = v.object({ name: v.pipe(v.string(), v.trim(), v.nonEmpty()) });

/** 테마 폴더의 기록이면 그 폴더의 이름이다. 이름이 규칙에 맞지 않는 폴더도 센다. 숨김·초안 폴더는 테마가 아니다. */
const folderOf = (path: string) => /^themes\/([^/._][^/]*)\/theme\.json$/.exec(path)?.[1] ?? null;

export function themeOrigins(files: readonly ThemeFile[], decode: ThemePorts['decodeLibraryJson']): ThemeOrigins {
	const origins: ThemeOrigins = { themes: [], tokens: [], unread: null };
	for (const { path, bytes } of [...files].sort((a, b) => a.path < b.path ? -1 : 1)) {
		const folder = folderOf(path);
		if (folder === null && path !== TOKENS_PATH) continue;
		const raw = decode(path, bytes);
		const cited = v.safeParse(Cited, raw.ok && !Array.isArray(raw.value) ? raw.value : null);
		if (!raw.ok || !cited.success) {
			origins.unread ??= path;
			continue;
		}
		const { sources, set } = cited.output;
		const named = v.safeParse(Named, raw.value);
		if (folder === null) origins.tokens.push(...sources);
		else origins.themes.push({ path, name: named.success ? named.output.name : folder, set, sources });
	}
	return origins;
}
