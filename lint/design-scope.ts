// 디자인 규칙 린트가 거는 자리(허브 화면 계획 10절 '디자인 규칙 린트'). eslint.config.js 와 stylelint.config.js 가 함께 읽는다.
// 대상은 허브 화면의 소스다. 장면(src/scenes, 내용 폴더), 플레이어(src/apps/player), 테마(src/themes), 시험 자료는 대상이 아니다.

/** 허브 토큰 두 파일(4.1절). 색 값과 px 글자 크기는 이 둘에만 둔다 */
export const TOKEN_FILES = ['src/hub-ui/styles/tokens.css', 'src/hub-ui/styles/theme.css'];

/** shadcn-svelte CLI 가 만든 부품. 손으로 고치지 않고 CLI 로 다시 만들므로 린트하지 않는다(ADR-0017 규칙 4) */
export const GENERATED = ['src/hub-ui/ui/**'];

/** ESLint 가 보는 허브 화면 소스: 템플릿과 스크립트의 문자열 */
export const HUB_SCRIPT_FILES = [
	'src/hub-ui/**/*.svelte',
	'src/hub-ui/**/*.ts',
	'src/routes/**/*.svelte',
	'src/routes/**/*.ts',
	'src/slices/**/*.svelte',
	'src/slices/**/*.svelte.ts'
];

/** 길이(400줄)를 보는 부품 파일 */
export const HUB_COMPONENT_FILES = ['src/hub-ui/**/*.svelte', 'src/routes/**/*.svelte', 'src/slices/**/*.svelte'];

/** stylelint 가 보는 허브 화면 소스: CSS 파일, .svelte 의 <style> 과 정적 style 속성 */
export const HUB_STYLE_FILES = [
	'src/hub-ui/**/*.css',
	'src/hub-ui/**/*.svelte',
	'src/routes/**/*.css',
	'src/routes/**/*.svelte',
	'src/slices/**/*.css',
	'src/slices/**/*.svelte'
];

/** 규칙 1(색 값과 px 글자 크기)에서만 빼는 파일과 까닭. 다른 규칙은 이 파일에도 건다 */
export const RAW_VALUE_EXCEPTIONS = [
	{
		file: 'src/slices/scene-catalog/SceneList.svelte',
		reason:
			'1단계 /scenes/ 화면은 허브 스택 없이 그 컴포넌트의 작은 CSS 로 그린다. 8b 가 허브 틀 안으로 옮겨 다시 지으면 이 예외를 지운다(원장 판정 R13)'
	}
];
