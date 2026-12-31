/** 새 덱을 만들거나 덱을 검사할 때 같은 판의 테마 파일로 언어를 견준다. 읽지 못한 테마는 테마 검사가 알리므로 여기서는 막지 않는다. */
import { DECK_LANGUAGES, languageRefusal, languageWarning, type LanguageTheme } from './theme-language.wire.ts';
import { builtInTheme, readThemeLanguages } from './theme.wire.ts';

type Files = readonly { path: string; text: string }[];
type Deck = { theme: string; language?: unknown };

function read(files: Files, deck: Deck) {
	const themes: LanguageTheme[] = [builtInTheme(), ...files.flatMap(({ path, text }) => readThemeLanguages(path, text) ?? [])];
	return { themes, theme: themes.find(({ id }) => id === deck.theme), language: DECK_LANGUAGES.find(({ id }) => id === deck.language)?.id };
}

/** 그 테마를 새로 적용할 수 없는 까닭과 쓸 수 있는 테마. 적용할 수 있으면 빈 글이다. */
export function deckThemeRefusal(files: Files, deck: Deck): string {
	const { themes, theme, language } = read(files, deck);
	return theme ? languageRefusal(language, theme, themes) : '';
}

/** 이미 쓰는 테마가 덱의 언어를 다 지원하지 않는다는 안내. 막는 데는 쓰지 않는다. */
export function deckThemeWarning(files: Files, deck: Deck): string {
	const { theme, language } = read(files, deck);
	return theme ? languageWarning(language, theme) : '';
}
