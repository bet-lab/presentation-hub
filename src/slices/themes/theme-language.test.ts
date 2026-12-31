import { describe, expect, it } from 'vitest';
import {
	deckLanguageName, fitNote, fitRank, guessLanguage, languageRefusal, languageSuggestion, languageWarning, suggestedThemeLanguage, themeFit, themeLanguagesName,
	type DeckLanguage, type LanguageTheme
} from './theme-language.wire.ts';
import { deckThemeRefusal, deckThemeWarning } from './theme-language.server.ts';

const decks = ['ko', 'en', 'mixed', undefined] as const satisfies readonly (DeckLanguage | undefined)[];
const supports: LanguageTheme['languages'][] = [['ko'], ['en'], ['ko', 'en'], undefined];
const theme = (id: string, languages: LanguageTheme['languages'], status = 'adopted'): LanguageTheme =>
	({ id, name: id, status, ...(languages && { languages }) });

describe('덱의 언어와 테마의 지원 언어', () => {
	it('네 가지 덱과 네 가지 테마를 견준다', () => {
		expect(decks.map((deck) => supports.map((languages) => themeFit(deck, languages)))).toEqual([
			['fits', 'unfit', 'fits', 'unknown'],
			['unfit', 'fits', 'fits', 'unknown'],
			['partial', 'partial', 'fits', 'unknown'],
			['unknown', 'unknown', 'unknown', 'unknown']
		]);
	});

	it('적은 차례가 달라도 두 언어를 지원하는 테마다', () => {
		expect(themeFit('mixed', ['en', 'ko'])).toBe('fits');
	});

	it('다른 언어만 지원하는 테마만 거절하고, 까닭과 쓸 수 있는 테마를 함께 적는다', () => {
		const shelf = [theme('한글', ['ko']), theme('라틴', ['en']), theme('둘 다', ['ko', 'en']), theme('모름', undefined), theme('지난 라틴', ['en'], 'retired')];
		const refused = decks.map((deck) => shelf.filter((one) => languageRefusal(deck, one, shelf)).map(({ id }) => id));
		expect(refused).toEqual([['라틴', '지난 라틴'], ['한글'], [], []]);
		expect(languageRefusal('en', shelf[0], shelf)).toBe('‘한글’ 테마는 한국어만 지원해 영어 덱에 적용할 수 없습니다. 쓸 수 있는 테마: 라틴, 둘 다');
	});

	it('쓸 수 있는 테마가 많으면 셋만 적고, 없으면 지원 언어를 정할 자리를 알린다', () => {
		const korean = theme('한글', ['ko']);
		const many = ['가', '나', '다', '라', '마'].map((id) => theme(id, ['en']));
		expect(languageRefusal('en', korean, [korean, ...many])).toContain('쓸 수 있는 테마: 가, 나, 다 외 2개');
		expect(languageRefusal('en', korean, [korean, theme('모름', undefined)])).toContain('테마 화면의 평가에서 지원 언어를 정할 수 있습니다.');
	});

	it('이미 쓰는 테마에는 막지 않고 어느 글자가 바뀌는지 알린다', () => {
		expect(decks.map((deck) => languageWarning(deck, theme('한글', ['ko'])))).toEqual([
			'', '‘한글’ 테마는 한국어만 지원합니다. 영어 글자가 다른 글꼴로 보일 수 있습니다.',
			'‘한글’ 테마는 한국어만 지원합니다. 영어 글자가 다른 글꼴로 보일 수 있습니다.', ''
		]);
		expect(languageWarning('ko', theme('모름', undefined))).toBe('');
	});

	it('맞는 테마를 앞에, 맞지 않는 테마를 맨 뒤에 두고 덱의 언어를 모르면 차례를 바꾸지 않는다', () => {
		const order = (deck: DeckLanguage | undefined) => supports.map((languages) => ({ languages })).sort((a, b) => fitRank(deck, a.languages) - fitRank(deck, b.languages)).map(({ languages }) => languages);
		expect(order('en')).toEqual([['en'], ['ko', 'en'], undefined, ['ko']]);
		expect(order('mixed')).toEqual([['ko', 'en'], ['ko'], ['en'], undefined]);
		expect(order(undefined)).toEqual(supports);
		expect(supports.map((languages) => fitNote('en', languages))).toEqual(['한국어만 지원', '', '', '언어 미확인']);
		expect(supports.map((languages) => fitNote(undefined, languages))).toEqual(['', '', '', '']);
	});

	it('적지 않은 언어는 미확인이라고 부른다', () => {
		expect(decks.map(deckLanguageName)).toEqual(['한국어', '영어', '한국어·영어 혼합', '미확인']);
		expect(supports.map(themeLanguagesName)).toEqual(['한국어', '영어', '한국어, 영어', '미확인']);
	});
});

describe('글로 짐작한 언어', () => {
	const korean = '건물의 냉방 부하를 실내 온도와 습도에 따라 나누어 계산한 결과를 비교합니다';
	const english = 'The cooling load of each building depends on indoor temperature and humidity during summer afternoons';

	it('두 언어의 낱말 수로 가르고, 섞인 정도가 적으면 많은 쪽이다', () => {
		expect(guessLanguage([korean])).toBe('ko');
		expect(guessLanguage([english])).toBe('en');
		expect(guessLanguage([english, english, '건물의 냉방 부하를 계산한 결과입니다'])).toBe('mixed');
		// 한국어 글에 든 영어 이름은 한국어 덱을 혼합으로 만들지 않는다
		expect(guessLanguage([korean, 'Random forest'])).toBe('ko');
	});

	it('숫자와 짧은 약어, 주소와 이름뿐이면 짐작하지 않는다', () => {
		expect(guessLanguage(['24.5', '1,200 kWh', 'HVAC COP EER', 'https://example.com/long/path/words', 'top-left', 'media:0a1b2c'])).toBeUndefined();
		expect(guessLanguage([korean, '24.5 kWh', 'HVAC COP EER VAV AHU PMV PPD CO2 LED'])).toBe('ko');
		expect(guessLanguage([])).toBeUndefined();
	});

	it('제안하는 말은 조사까지 맞고, 짐작할 수 없으면 비어 있다', () => {
		expect(languageSuggestion([korean])).toBe('슬라이드의 글은 한국어로 보입니다.');
		expect(languageSuggestion([english])).toBe('슬라이드의 글은 영어로 보입니다.');
		expect(languageSuggestion([])).toBe('');
	});

	it('테마의 이름은 끝의 언어 표시만 제안으로 쓴다', () => {
		expect(['plain--ko', 'plain--en', 'korean', 'en--day'].map(suggestedThemeLanguage)).toEqual(['ko', 'en', undefined, undefined]);
	});
});

describe('테마 파일로 견주기', () => {
	const file = (id: string, over: object) => ({ path: `themes/${id}/theme.json`, text: JSON.stringify({ v: 1, id, name: id, status: 'adopted', ...over }) });

	it('기본 테마는 두 언어를 지원하고, 언어를 적지 않은 테마와 파일이 없는 테마는 막지 않는다', () => {
		const files = [file('ink', { languages: ['ko'] }), file('old', {})];
		expect(deckThemeRefusal(files, { theme: 'ink', language: 'en' })).toBe('‘ink’ 테마는 한국어만 지원해 영어 덱에 적용할 수 없습니다. 쓸 수 있는 테마: default');
		for (const deck of [
			{ theme: 'ink', language: 'ko' }, { theme: 'ink' }, { theme: 'ink', language: 'mixed' }, { theme: 'old', language: 'en' },
			{ theme: 'default', language: 'en' }, { theme: 'gone', language: 'en' }
		]) expect(deckThemeRefusal(files, deck), JSON.stringify(deck)).toBe('');
	});

	it('읽을 수 없는 파일과 자리가 틀린 파일은 지원 언어를 모르는 것으로 본다', () => {
		const files = [{ path: 'themes/ink/theme.json', text: '{' }, file('other', { languages: [] }), { ...file('ink', { languages: ['ko'] }), path: 'themes/moved/theme.json' }];
		expect(deckThemeRefusal(files, { theme: 'ink', language: 'en' })).toBe('');
		expect(deckThemeRefusal(files, { theme: 'other', language: 'en' })).toBe('');
	});

	it('혼합 덱에 한 언어만 지원하는 테마는 알리기만 한다', () => {
		const files = [file('ink', { languages: ['en'] })];
		expect(deckThemeWarning(files, { theme: 'ink', language: 'mixed' })).toBe('‘ink’ 테마는 영어만 지원합니다. 한국어 글자가 다른 글꼴로 보일 수 있습니다.');
		expect(deckThemeWarning(files, { theme: 'default', language: 'mixed' })).toBe('');
	});
});
