import { readListing, readPositions } from './comparison.wire.ts';
import { readMeta, themePath, type ThemeMeta, type ThemePatch } from './theme.wire.ts';
import type { ThemeReasons } from './theme.values.ts';
import { themeFit, type LanguageTheme } from './theme-language.wire.ts';

/** 그림을 요청할 차례에 현재 선택을 읽어 이미 줄을 선 그림에도 바뀐 순서를 적용한다. */
export function themePicturePriority(image: HTMLImageElement): number {
	return Number(image.dataset.priority ?? 0);
}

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
	// 테마 폴더의 문제는 테마 저장만 막는다. 덱은 그대로 저장할 수 있다.
	return { ...data, themes: [...index.values()], deckWritable: data.writable, writable: data.writable && !data.issues.length };
}

export type Catalog = ReturnType<typeof catalogOf>;

/** 빌드가 찾은 문제와 목록이 찾은 문제를 테마별 안내로 합친다. */
export function problems(built: readonly { theme: string; message: string }[] = [], issues: Catalog['issues'] = []) {
	return [...built, ...issues.map((issue) => ({
		theme: /^themes\/([^/]+)\//.exec(issue.file)?.[1] ?? '', message: issue.file + issue.path + ' · ' + issue.message
	}))];
}

export function judgement(theme: ThemeMeta, patch?: ThemePatch | null) {
	const marks = { ...theme.marks, ...patch?.marks };
	return {
		like: marks.like ?? null, reasons: marks.reasons ?? [], note: marks.note ?? '',
		status: patch?.status ?? theme.status, languages: patch?.languages ?? theme.languages ?? []
	};
}

/** 응답을 못 받은 저장도 새 판에서 바꾸려던 칸이 전부 같으면 더 보낼 내용이 없다. */
export function confirmed(actual: ThemeMeta, sent: ThemePatch) {
	return changed(actual, judgement(actual, sent)) === null;
}

export const statuses = { candidate: '후보', adopted: '채택', retired: '사용 안 함' };

/** 덱에 새로 적용할 수 없는 까닭. 이미 쓰는 덱과 적용한 뒤의 되돌리기는 이 규칙을 묻지 않는다. */
export function applyRefusal(theme: ThemeMeta): string {
	return theme.status === 'retired' ? '‘사용 안 함’ 테마는 적용할 수 없습니다. 쓰려면 이 테마를 골라 평가에서 상태를 바꾸세요.' : '';
}

/** first는 앞에, 사용하지 않는 테마는 뒤에 둔다. 화면을 연 때의 상태와 언어로 나눠, 평가를 저장해도 보던 줄이 움직이지 않는다. */
export function shelved(themes: ThemeMeta[], retired: ReadonlySet<string>, first: ReadonlySet<string> = new Set()): ThemeMeta[] {
	const place = ({ id }: ThemeMeta) => retired.has(id) ? 2 : first.has(id) ? 0 : 1;
	return themes.toSorted((a, b) => place(a) - place(b));
}

/** 적은 차례가 달라도 같은 지원 언어다. */
const sameLanguages = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((language) => b.includes(language));

/** 되돌린 변경은 빼고 판정과 함께만 까닭을 뒤집는다. */
export function changed(theme: ThemeMeta, next: ReturnType<typeof judgement>): ThemePatch | null {
	const before = judgement(theme);
	const patch: ThemePatch = {};
	const marks: NonNullable<ThemePatch['marks']> = {};
	if (before.status !== next.status) patch.status = next.status;
	if (next.languages.length && !sameLanguages(before.languages, next.languages)) patch.languages = next.languages;
	if (before.note !== next.note) marks.note = next.note;
	if (before.like !== next.like) marks.like = next.like;
	if (before.like !== next.like || JSON.stringify(before.reasons) !== JSON.stringify(next.reasons)) {
		marks.reasons = before.like !== null && before.like !== next.like ? [] : next.reasons;
	}
	if (Object.keys(marks).length) patch.marks = marks;
	return patch.marks || patch.status || patch.languages ? patch : null;
}

/** 까닭만 고쳐도 고른 방향은 초안의 원문에서 가져온다. 나머지 칸은 승인한 판을 따른다. */
export function themeSubmission(base: ThemeMeta, latest: ThemeMeta, draft: ThemePatch) {
	const choice = judgement(base, draft);
	function target(value: ThemeMeta) {
		const next = judgement(value, draft);
		if (draft.marks?.reasons) next.like = choice.like;
		return next;
	}
	const next = target(latest);
	const split = !!draft.marks?.reasons?.length && typeof latest.marks?.like === 'boolean'
		&& latest.marks.like !== next.like;
	// 방향 반전 때 서버는 까닭을 비운다. 원문을 확인하기 전에는 나머지 초안을 보내지 않는다.
	const send = split ? { marks: { like: next.like, reasons: [] } } : changed(latest, next);
	// 까닭만 보냈어도 방향까지 확인한다. 204 직후 재경합하면 원래 의도를 다시 묻는다.
	const matches = (value: ThemeMeta) => split
		? value.marks?.like === choice.like && !value.marks.reasons?.length
		: changed(value, target(value)) === null;
	const remaining = (value: ThemeMeta) => changed(value, target(value));
	return { send, split, matches, remaining };
}

/** 주소에 고른 지원 언어와 상태에 맞는지 묻는다. 고르지 않은 조건은 거르지 않는다. */
export function filterOf(query: URLSearchParams): (theme: Pick<LanguageTheme, 'languages' | 'status'>) => boolean {
	const language = query.get('language');
	const status = query.get('status');
	return (theme) => (!status || theme.status === status) && (
		language === 'ko' || language === 'en' ? themeFit(language, theme.languages) === 'fits'
			: language === 'both' ? themeFit('mixed', theme.languages) === 'fits'
				: language !== 'unknown' || !theme.languages?.length
	);
}

/**
 * 선택이 바뀌어도 두 테마가 놓인 방향은 바꾸지 않는다. 기본 테마는 직접 골라 비교할 수 있다.
 * using 은 비교하는 덱이 지금 쓰는 테마다. 묶음 밖이어도 고를 수 있다.
 * lead 는 격자의 맨 위에 두는 테마로, 화면을 연 때 그 덱이 쓰던 테마다. 덱의 테마를 바꿔도 줄의 차례가 바뀌지 않는다.
 */
export function comparison(themes: ThemeMeta[], query: URLSearchParams, automatic?: string, using?: string, lead = using) {
	const set = query.get('set');
	const requested = query.get('theme');
	const kept = filterOf(query);
	// 고른 테마는 평가에서 상태나 언어를 바꿔 조건에 맞지 않게 돼도 보던 자리에 둔다.
	const inside = (theme: ThemeMeta) => (!set || theme.set === set) && (kept(theme) || theme.id === requested);
	const choices = themes.filter((theme) => inside(theme) || theme.id === 'default' || theme.id === using || theme.id === lead);
	const alternatives = choices.filter((theme) => inside(theme) && theme.id !== 'default');
	const initial = [...alternatives, ...choices].find(({ status }) => status !== 'retired') ?? choices[0];
	const selected = choices.find((theme) => theme.id === (requested || automatic)) ?? initial;
	// 최초 주소는 그대로 둔다. 목록 변경으로 주소와 실제 선택이 달라진 때에만 현재 선택을 적는다.
	const replaceTheme = (requested || initial?.id) !== selected?.id ? selected?.id : undefined;
	const current = choices.find((theme) => theme.id === using);
	const opposite = [...alternatives, ...choices].filter((theme) => theme !== selected);
	const other = [choices.find((theme) => theme.id === query.get('other')), current].find((theme) => theme && theme !== selected)
		?? opposite.find(({ status }) => status !== 'retired') ?? opposite[0];
	const pair = query.get('view') === 'pair';
	const shown = choices.filter((theme) => theme === selected || (theme === other && (pair || inside(theme))) || (!pair && (theme.id !== 'default' || theme === current)));
	const first = pair ? undefined : choices.find((theme) => theme.id === lead);
	const rows = first ? [first, ...shown.filter((theme) => theme !== first)] : shown;
	return { selected, other, choices, rows, replaceTheme };
}

export async function readJson(path: string, signal: AbortSignal): Promise<unknown> {
	return (await readListed(path, signal)).data;
}

/** 목록과 함께, 그 목록을 읽기 시작한 때의 알림 판을 돌려준다. */
export async function readListed(path: string, signal: AbortSignal): Promise<{ data: unknown; revision: string | null }> {
	const response = await fetch(path, { signal, redirect: 'error', cache: 'no-store' });
	if (!response.ok) throw new Error('읽지 못했습니다.');
	return { data: await response.json(), revision: response.headers.get('X-Hub-Event-Revision') };
}

/** 덱 자체가 삭제됐거나 검사를 통과하지 못한 경우와 일시적인 조회 오류를 구별한다. */
export async function loadStops(path: string, signal: AbortSignal) {
	const response = await fetch(path, { signal, redirect: 'error', cache: 'no-store' });
	if (response.status === 404) return { failure: '덱을 찾지 못했습니다.', info: undefined };
	if (response.status === 422) return { failure: '덱을 열 수 없습니다. 덱 내용을 확인해 주세요.', info: undefined };
	if (!response.ok) throw new Error('장면 목록을 불러오지 못했습니다.');
	return { failure: '', info: readPositions(await response.json()) };
}
