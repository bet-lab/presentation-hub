/**
 * 테마와 허브 토큰이 출처로 적은 참고를 원문에서 센다. CSS가 없거나 다른 칸이 틀려 테마로 열 수 없는 파일도 센다. 그런 파일이 쓰는 참고를 쓰는 곳이
 * 없다고 하면, 지운 뒤에 그 테마를 마저 고칠 수 없다.
 */
import type { ThemeFile, ThemePorts } from './ports.ts';
import { readableSources, themePath } from './theme.wire.ts';

export const TOKENS_PATH = 'library/hub-tokens.json';
/** unread는 JSON으로 읽지 못해 무엇을 쓰는지 알 수 없는 첫 파일이다. 읽은 파일의 출처는 그대로 준다. */
export type ThemeOrigins = {
	themes: { path: string; name: string; set?: string; sources: { item: string }[] }[]; tokens: { item: string }[]; unread: string | null;
};

const word = (raw: unknown, key: string) => {
	const found: unknown = typeof raw === 'object' && raw !== null ? Reflect.get(raw, key) : null;
	return typeof found === 'string' && found.trim() ? found : undefined;
};

export function themeOrigins(files: readonly ThemeFile[], decode: ThemePorts['decodeLibraryJson']): ThemeOrigins {
	const origins: ThemeOrigins = { themes: [], tokens: [], unread: null };
	for (const { path, bytes } of [...files].sort((a, b) => a.path < b.path ? -1 : 1)) {
		const id = path.split('/')[1];
		if (path !== TOKENS_PATH && !(path.startsWith('themes/') && themePath(id) === path)) continue;
		const raw = decode(path, bytes);
		if (!raw.ok) {
			origins.unread ??= path;
			continue;
		}
		const sources = readableSources(raw.value).flatMap((source) => source ? [{ item: source.item }] : []);
		if (path === TOKENS_PATH) origins.tokens.push(...sources);
		else origins.themes.push({ path, name: word(raw.value, 'name') ?? id, set: word(raw.value, 'set'), sources });
	}
	return origins;
}
