import type { Snippet } from 'svelte';
import type { FinalRow } from './final.wire.ts';
import type { DeckCreation, DeckJson, DeckLanguage, ThemeLanguages } from './ports.ts';
import type { ListedTheme } from './theme-names.wire.ts';

/** 빈 목록에서도 같은 사본의 쓰기 권한을 확인한다. 실패와 읽기 전용을 구별한다. */
export async function deckAccess(url: string, signal: AbortSignal): Promise<{ writable: boolean; held: boolean } | null> {
	try {
		const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal });
		if (!response.ok) return null;
		const data: unknown = await response.json();
		if (!data || typeof data !== 'object' || !('writable' in data) || !('held' in data)) return null;
		const { writable, held } = data;
		return typeof writable === 'boolean' && typeof held === 'boolean' ? { writable, held } : null;
	} catch {
		return null;
	}
}

/** 대화창을 열 때 본 원본만 복제한다. 확인 뒤에 바뀐 파일은 서버가 거부한다. */
export async function sourceTag(url: string, signal: AbortSignal): Promise<string | null> {
	try {
		const response = await fetch(url, { method: 'HEAD', cache: 'no-store', redirect: 'error', signal });
		const tag = response.headers.get('etag');
		return response.ok && response.headers.get('x-deck-writable') === '1' && tag && /^"[0-9a-f]{64}"$/.test(tag) ? tag : null;
	} catch {
		return null;
	}
}

/** 만들지 못한 이유와 고칠 칸. 칸을 고쳐도 풀리지 않는 이유에는 field가 없다. */
export type DeckRefusal = { message: string; field?: 'title' | 'id' | 'theme' };

const TAKEN = '같은 id의 덱이 이미 있습니다. 다른 id를 적어 주세요.';

/**
 * 창에 적은 것. copy는 복제할 원본의 id·제목과 창을 열 때 본 태그이거나, 그 모습으로 시작할 최종본이거나, 고른 슬라이드가 든 덱이다.
 * theme과 language는 빈 덱과 고른 슬라이드로 시작하는 덱에만 쓴다. language가 없으면 덱에도 적지 않는다.
 */
export type DeckDraft = {
	id: string; title: string; theme: string; language?: DeckLanguage | undefined;
	copy: { from: string; name: string; etag: string } | { final: FinalRow } | { deck: DeckJson } | null;
};

/** 다른 화면에서 고른 슬라이드. 장수와 처음에 골라 둘 테마와 언어는 바로 알고, 내용은 창을 연 뒤에 읽는다 */
export type ChosenSlides = {
	count: number; theme: string; language?: DeckLanguage | undefined;
	read(signal: AbortSignal): Promise<{ ok: true; deck: DeckJson } | { ok: false; message: string }>;
	/** 고른 테마로 바꿔 그린 모습. quiet면 언어에 관한 안내를 창이 따로 적었다 */
	preview?: Snippet<[theme: string, language: DeckLanguage | undefined, quiet: boolean]>;
};

/**
 * 새 덱에서 고를 테마. 후보는 뒤에 두고, 은퇴한 테마는 빼되 지금 고른 것은 남긴다. 덱의 언어를 정했으면 그 언어를 지원하는 테마를 앞에 두고,
 * 나머지에는 까닭을 적는다.
 */
export function themeOptions(
	themes: readonly ListedTheme[], chosen: string, { rank, note }: Pick<ThemeLanguages, 'rank' | 'note'>, language?: DeckLanguage
): { id: string; name: string }[] {
	const usable = (['adopted', 'candidate'] as const).flatMap((status) => themes.filter((theme) => theme.status === status))
		.sort((a, b) => rank(language, a.languages) - rank(language, b.languages))
		.map(({ id, name, status, languages }) => ({
			id, name: [name, status === 'candidate' && '후보', note(language, languages)].filter(Boolean).join(' · ')
		}));
	return usable.some(({ id }) => id === chosen) ? usable : [{ id: chosen, name: themes.find(({ id }) => id === chosen)?.name ?? chosen }, ...usable];
}

/** 고른 언어의 덱에 그 테마를 쓸 수 없는 까닭. 복제와 최종본은 원래의 테마를 그대로 쓰므로 묻지 않는다. */
export function themeRefusal(
	{ languages }: DeckCreation, { theme, language, copy }: Pick<DeckDraft, 'theme' | 'language' | 'copy'>, themes: readonly ListedTheme[]
): string {
	const picked = themes.find(({ id }) => id === theme);
	return !picked || (copy && !('deck' in copy)) ? '' : languages.refusal(language, picked, themes);
}

/** 보내기 전에 id와 제목을 검사한다. taken은 화면이 아는 덱 가운데 그 id가 있는지다. */
export function draftIssue(ports: DeckCreation, { id, title, copy }: DeckDraft, taken: (id: string) => boolean): DeckRefusal | null {
	const original = copy && 'from' in copy ? copy.from : null;
	if (!title.trim()) return { message: '제목을 입력해 주세요.', field: 'title' };
	if (ports.deckIdIssue(id)) return { message: 'id는 영문 소문자와 숫자로 쓰고, 단어는 하이픈으로 이어 주세요.', field: 'id' };
	if (original === id) return { message: '원본과 다른 id를 입력해 주세요.', field: 'id' };
	if (taken(id)) return { message: TAKEN, field: 'id' };
	return null;
}

/** 고른 슬라이드로 시작하는 덱의 내용. 덱 전체 글자는 그 테마의 글꼴을 가리킬 수 있어, 다른 테마를 골랐으면 뺀다 */
function started({ type, ...deck }: DeckJson, { id, title, theme, language }: Omit<DeckDraft, 'copy'>): DeckJson {
	return { ...deck, id, title, theme, ...(type && theme === deck.theme && { type }), ...(language && { language }) };
}

/** 대상 공간 하나에만 새 파일을 만든다. 목록을 받은 뒤 다른 탭이 만든 덱이면 서버가 거절하고, 그때도 고칠 칸은 id다. */
export async function sendDeck(
	ports: DeckCreation, { id, title, theme, language, copy }: DeckDraft, exists: (id: string) => Promise<boolean>
): Promise<DeckRefusal | null> {
	const named = title.trim();
	try {
		const result = await ports.createDeckFile({
			id, workspace: ports.workspace,
			source: copy === null ? { deck: { v: 1, id, title: named, canvas: { w: 1280, h: 720 }, theme, ...(language && { language }), segments: [] } }
				: 'deck' in copy ? { deck: started(copy.deck, { id, title: named, theme, language }) }
					: 'final' in copy ? { final: copy.final.id, title: named } : { from: copy.from, etag: copy.etag, title: named }
		});
		if (result.ok) return null;
		return await exists(id) ? { message: result.message, field: 'id' } : { message: result.message };
	} catch {
		return { message: '덱을 만들었는지 확인하지 못했습니다. 덱 목록을 다시 불러와 확인하세요.' };
	}
}
