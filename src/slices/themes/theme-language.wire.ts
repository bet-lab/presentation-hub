/** 덱의 언어와 테마의 지원 언어를 견주는 규칙. 새 덱, 테마 적용, 슬라이드 모으기와 서버의 새 덱 요청이 모두 여기에만 묻는다. */
import { languagesText, type SpecimenLanguage } from './specimen-layouts.values.ts';

export type DeckLanguage = SpecimenLanguage | 'mixed';
/** 견줄 때 읽는 테마의 값. 테마 메타의 일부다 */
export type LanguageTheme = {
	readonly id: string; readonly name: string; readonly status?: string; readonly languages?: readonly SpecimenLanguage[] | undefined;
};
/** partial은 두 언어를 섞어 쓰는 덱에 한 언어만 지원하는 테마다. unknown은 어느 한쪽이라도 언어를 적지 않은 것이다. */
type Fit = 'fits' | 'partial' | 'unfit' | 'unknown';

export const DECK_LANGUAGES: readonly { readonly id: DeckLanguage; readonly name: string }[] = [
	{ id: 'ko', name: '한국어' }, { id: 'en', name: '영어' }, { id: 'mixed', name: '한국어·영어 혼합' }
];
export const UNKNOWN_LANGUAGE = '미확인';

export const deckLanguageName = (language: DeckLanguage | undefined): string =>
	DECK_LANGUAGES.find(({ id }) => id === language)?.name ?? UNKNOWN_LANGUAGE;

/** 테마의 지원 언어. 적지 않았으면 「미확인」이다 */
export const themeLanguagesName = (languages: LanguageTheme['languages']): string => languagesText({ languages: languages ?? [] }) || UNKNOWN_LANGUAGE;

export function themeFit(deck: DeckLanguage | undefined, theme: LanguageTheme['languages']): Fit {
	if (!deck || !theme?.length) return 'unknown';
	if (deck === 'mixed') return theme.length > 1 ? 'fits' : 'partial';
	return theme.includes(deck) ? 'fits' : 'unfit';
}

const ORDER: Readonly<Record<Fit, number>> = { fits: 0, partial: 1, unknown: 2, unfit: 3 };

/** 테마를 늘어놓을 차례. 작을수록 덱의 언어에 맞고, 덱의 언어를 모르면 모두 같다. */
export const fitRank = (deck: DeckLanguage | undefined, languages: LanguageTheme['languages']): number => ORDER[themeFit(deck, languages)];

/** 테마를 고르는 줄에서 이름 뒤에 적을 말. 맞거나 덱의 언어를 모르면 빈 글이다. */
export function fitNote(deck: DeckLanguage | undefined, languages: LanguageTheme['languages']): string {
	if (!deck) return '';
	const fit = themeFit(deck, languages);
	return fit === 'fits' ? '' : fit === 'unknown' ? '언어 미확인' : themeLanguagesName(languages) + '만 지원';
}

const NAMED = 3;

/** 쓸 수 있는 테마의 이름. 많으면 앞의 셋만 적는다. */
export function usableThemes(deck: DeckLanguage, themes: readonly LanguageTheme[]): string {
	const names = themes.filter((theme) => theme.status !== 'retired' && themeFit(deck, theme.languages) === 'fits').map(({ name }) => name);
	if (!names.length) return `${deck === 'mixed' ? '한국어와 영어' : deckLanguageName(deck)}를 지원한다고 적은 테마가 아직 없습니다. 테마 화면의 평가에서 지원 언어를 정할 수 있습니다.`;
	const rest = names.length - NAMED;
	return `쓸 수 있는 테마: ${names.slice(0, NAMED).join(', ')}${rest > 0 ? ` 외 ${rest}개` : ''}`;
}

/** 새로 적용할 수 없는 까닭. 쓸 수 있는 테마를 따로 보이는 자리에서 쓴다. */
export const unfitReason = (deck: DeckLanguage | undefined, theme: LanguageTheme): string => deck && themeFit(deck, theme.languages) === 'unfit'
	? `‘${theme.name}’ 테마는 ${themeLanguagesName(theme.languages)}만 지원해 ${deckLanguageName(deck)} 덱에 적용할 수 없습니다.` : '';

/** 이 덱에 그 테마를 새로 적용할 수 없는 까닭과 쓸 수 있는 테마. 적용할 수 있으면 빈 글이다. 이미 쓰는 테마에는 묻지 않는다. */
export function languageRefusal(deck: DeckLanguage | undefined, theme: LanguageTheme, themes: readonly LanguageTheme[]): string {
	const reason = unfitReason(deck, theme);
	return deck && reason ? `${reason} ${usableThemes(deck, themes)}` : '';
}

/** 막지 않고 알리기만 하는 자리의 글. 맞거나 어느 한쪽의 언어를 모르면 빈 글이다. */
export function languageWarning(deck: DeckLanguage | undefined, theme: LanguageTheme): string {
	const fit = themeFit(deck, theme.languages);
	if (!deck || fit === 'fits' || fit === 'unknown') return '';
	const other = theme.languages?.includes('ko') ? '영어' : '한국어';
	return `‘${theme.name}’ 테마는 ${themeLanguagesName(theme.languages)}만 지원합니다. ${other} 글자가 다른 글꼴로 보일 수 있습니다.`;
}

/** 짐작에 필요한 가장 적은 낱말 수. 이보다 적으면 말하지 않는다. */
const ENOUGH = 8;
const SKIPPED = /https?:\S+|\S+@\S+|media:[0-9a-f]+|#[0-9a-f]{3,8}\b/gi;

/**
 * 슬라이드의 본문으로 짐작한 언어. 제안에만 쓰고 저장하지 않는다. 숫자와 짧은 약어, 대문자뿐인 낱말은 세지 않고, 띄어쓰기가 없는 라틴 글은
 * 이름이나 기호일 수 있어 세지 않는다. 글이 적으면 undefined다.
 */
export function guessLanguage(texts: readonly string[]): DeckLanguage | undefined {
	const count = { ko: 0, en: 0 };
	for (const text of texts.map((value) => value.replace(SKIPPED, ' ').trim())) {
		count.ko += text.match(/[가-힣]{2,}/g)?.length ?? 0;
		if (/\s/.test(text)) count.en += text.match(/(?<![\w-])[A-Za-z][a-z]{3,}(?![\w-])/g)?.length ?? 0;
	}
	const total = count.ko + count.en;
	if (total < ENOUGH) return undefined;
	const share = count.ko / total;
	return share >= 0.5 ? 'ko' : share <= 0.1 ? 'en' : 'mixed';
}

/** 언어를 정하지 않은 덱에 적을 제안. 글이 적어 짐작할 수 없으면 빈 글이다. */
export function languageSuggestion(texts: readonly string[]): string {
	const guess = guessLanguage(texts);
	return !guess ? '' : guess === 'mixed' ? '슬라이드의 글에 한국어와 영어가 섞여 있습니다.' : `슬라이드의 글은 ${deckLanguageName(guess)}로 보입니다.`;
}

/** 테마의 이름이 --ko나 --en으로 끝나면 그 언어를 제안한다. 저장하지 않는다. */
export function suggestedThemeLanguage(id: string): SpecimenLanguage | undefined {
	return id.endsWith('--ko') ? 'ko' : id.endsWith('--en') ? 'en' : undefined;
}
