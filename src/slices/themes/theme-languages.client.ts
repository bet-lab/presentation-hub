/** 덱을 만들고 고치는 화면에 배선이 건네는 언어 규칙. 화면마다 따로 판단하지 않는다. */
import { DECK_LANGUAGES, fitNote, fitRank, languageRefusal, languageSuggestion, languageWarning } from './theme-language.wire.ts';

/** 좁은 칸에서 「쓸」과 「수」가 다른 줄로 갈라지지 않게 한다 */
const refusal: typeof languageRefusal = (...asked) => languageRefusal(...asked).replace('쓸 수 있는', '쓸\u00a0수\u00a0있는');

export const themeLanguages = {
	choices: DECK_LANGUAGES, note: fitNote, rank: fitRank, refusal, warning: languageWarning, suggestion: languageSuggestion
};
