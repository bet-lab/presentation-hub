import { readListing } from './comparison.wire.ts';
import { readMeta, themePath, type ThemeMeta, type ThemePatch } from './theme.wire.ts';
import type { ThemeReasons } from './theme.values.ts';

/** 목록과 파일 판독에 같은 경로·까닭 검사를 쓴다. */
export function readTheme(id: string, raw: unknown, reasons: ThemeReasons) {
	const file = themePath(id);
	if (!file) return null;
	const result = readMeta(file, raw, reasons);
	return result.ok ? result.value : null;
}

export function catalogOf(raw: unknown) {
	const data = readListing(raw);
	const index = new Map<string, ThemeMeta>();
	for (const entry of data.themes) {
		const theme = readTheme(entry.id, entry, data.reasons);
		if (!theme || index.has(theme.id)) throw new Error('테마 목록의 이름과 형식을 확인해 주세요.');
		index.set(theme.id, theme);
	}
	return { ...data, themes: [...index.values()], writable: data.writable && !data.issues.length };
}

export type Catalog = ReturnType<typeof catalogOf>;

export function judgement(theme: ThemeMeta, patch?: ThemePatch | null) {
	const marks = { ...theme.marks, ...patch?.marks };
	return {
		like: marks.like ?? null, reasons: marks.reasons ?? [], note: marks.note ?? '',
		status: patch?.status ?? theme.status
	};
}

/** 응답을 못 받은 저장도 새 판에서 바꾸려던 칸이 전부 같으면 더 보낼 내용이 없다. */
export function confirmed(actual: ThemeMeta, sent: ThemePatch) {
	return changed(actual, judgement(actual, sent)) === null;
}

export const statuses = { candidate: '후보', adopted: '채택', retired: '은퇴' };

/** 되돌린 변경은 빼고 판정과 함께만 까닭을 뒤집는다. */
export function changed(theme: ThemeMeta, next: ReturnType<typeof judgement>): ThemePatch | null {
	const before = judgement(theme);
	const patch: ThemePatch = {};
	const marks: NonNullable<ThemePatch['marks']> = {};
	if (before.status !== next.status) patch.status = next.status;
	if (before.note !== next.note) marks.note = next.note;
	if (before.like !== next.like) marks.like = next.like;
	if (before.like !== next.like || JSON.stringify(before.reasons) !== JSON.stringify(next.reasons)) {
		marks.reasons = before.like !== null && before.like !== next.like ? [] : next.reasons;
	}
	if (Object.keys(marks).length) patch.marks = marks;
	return patch.marks || patch.status ? patch : null;
}

/** 선택이 바뀌어도 두 테마가 놓인 방향은 바꾸지 않는다. 기본 테마는 직접 골라 비교할 수 있다. */
export function comparison(themes: ThemeMeta[], query: URLSearchParams) {
	const set = query.get('set');
	const choices = themes.filter((theme) => !set || theme.set === set || theme.id === 'default');
	const alternatives = choices.filter((theme) => theme.id !== 'default');
	const selected = choices.find((theme) => theme.id === query.get('theme')) ?? alternatives[0] ?? choices[0];
	const other = choices.find((theme) => theme.id === query.get('other') && theme !== selected)
		?? alternatives.find((theme) => theme !== selected) ?? choices.find((theme) => theme !== selected);
	const rows = choices.filter((theme) => theme === selected || theme === other || (query.get('view') !== 'pair' && theme.id !== 'default'));
	return { selected, other, choices, rows };
}

export async function readJson(path: string, signal: AbortSignal): Promise<unknown> {
	const response = await fetch(path, { signal, redirect: 'error', cache: 'no-store' });
	if (!response.ok) throw new Error('읽지 못했습니다.');
	return response.json();
}
