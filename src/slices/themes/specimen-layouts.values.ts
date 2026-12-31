/** 견본의 말과 레이아웃. 서버는 이 차례로 덱을 짓고 화면은 같은 차례로 이름을 붙인다. */
export const SPECIMEN_LANGUAGES = ['ko', 'en'] as const;
export type SpecimenLanguage = (typeof SPECIMEN_LANGUAGES)[number];

/** 언어를 정할 때 읽는 테마의 값. 테마 메타의 일부다. */
type ThemeLanguages = { readonly languages?: readonly SpecimenLanguage[] };

/** template은 그대로 한 장으로 추가할 수 있는 템플릿의 이름이다. null이면 견주려고 손으로 배치한 구성이다. */
export type SpecimenLayout = { readonly id: string; readonly name: string; readonly template: string | null };

/** 주소와 요청이 정지 자리를 번호로 가리킨다. 새 레이아웃은 끝에 붙여 앞의 번호를 지킨다. */
export const SPECIMEN_LAYOUTS: readonly SpecimenLayout[] = [
	{ id: 'cover', name: '표지', template: '표지' },
	{ id: 'pair', name: '두 단', template: '두 단' },
	{ id: 'hundred', name: '큰 숫자', template: '큰 숫자' },
	{ id: 'rows', name: '막대 차트', template: '차트' },
	{ id: 'growth', name: '선 차트', template: '차트' },
	{ id: 'sum', name: '도형 배치', template: null },
	{ id: 'figure', name: '큰 그림', template: '큰 그림' },
	{ id: 'shapes', name: '그림 여러 장', template: '그림 여러 장' },
	{ id: 'ways', name: '두 안 비교', template: '두 안 비교' },
	{ id: 'counts', name: '표', template: '표' },
	{ id: 'steps', name: '타임라인', template: '타임라인' }
];

const LANGUAGE_NAMES: Readonly<Record<SpecimenLanguage, string>> = { ko: '한국어', en: '영어' };

/** 테마가 적은 지원 언어. 적지 않았으면 빈 글이다 */
export const languagesText = ({ languages = [] }: ThemeLanguages): string =>
	languages.map((language) => LANGUAGE_NAMES[language]).join(', ');

export const languageName = (language: SpecimenLanguage): string => LANGUAGE_NAMES[language];

/** 테마의 견본을 적을 말. 지원 언어를 적지 않은 테마는 이름 끝의 --en을 영어로 읽는다. 언어를 정하는 규칙은 여기에만 둔다. */
export function specimenLanguage({ id, languages }: ThemeLanguages & { readonly id: string }): SpecimenLanguage {
	if (languages?.length) return languages.includes('ko') ? 'ko' : 'en';
	return id.endsWith('--en') ? 'en' : 'ko';
}
