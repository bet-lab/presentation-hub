// 디자인 규칙 린트의 CSS 쪽(허브 화면 계획 10절): CSS 파일, .svelte 의 <style> 과 정적 style 속성.
// 템플릿의 클래스·지시자·식과 부품 길이는 eslint.config.js 가 같은 이름의 규칙으로 본다. 거는 자리와 예외는 lint/design-scope.ts 한 곳에 있다.
import noArrowBesideLabel from './lint/stylelint-rules/no-arrow-beside-label.ts';
import noRawDesignValue from './lint/stylelint-rules/no-raw-design-value.ts';
import noRoundedSideLine from './lint/stylelint-rules/no-rounded-side-line.ts';
import noSceneVariable from './lint/stylelint-rules/no-scene-variable.ts';
import { GENERATED, HUB_STYLE_FILES, RAW_VALUE_EXCEPTIONS, TOKEN_FILES } from './lint/design-scope.ts';

/** @type {import('stylelint').Config} */
export default {
	plugins: [noRawDesignValue, noRoundedSideLine, noArrowBesideLabel, noSceneVariable],
	ignoreFiles: GENERATED,
	// 대상 밖의 파일(장면, 플레이어, 테마)에는 아무 규칙도 걸지 않는다. 비어 있어도 칸이 있어야 stylelint 가 설정 오류로 멈추지 않는다
	rules: {},
	overrides: [
		// .svelte 의 <style> 과 style 속성을 읽는다
		{ files: ['**/*.svelte'], customSyntax: 'postcss-html' },
		{
			files: HUB_STYLE_FILES,
			rules: {
				'design/no-raw-design-value': true,
				'design/no-rounded-side-line': true,
				'design/no-arrow-beside-label': true,
				'design/no-scene-variable': true
			}
		},
		// 색 값과 px 글자 크기는 토큰 두 파일에만 둔다. 예외 파일의 까닭은 design-scope.ts 에 있다
		{ files: [...TOKEN_FILES, ...RAW_VALUE_EXCEPTIONS.map((e) => e.file)], rules: { 'design/no-raw-design-value': null } }
	]
};
