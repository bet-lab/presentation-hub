// 디자인 규칙 린트의 ESLint 쪽(허브 화면 계획 10절). eslint.config.js 가 플러그인 이름 design 으로 싣는다.
// 규칙 4(부품 파일 400줄 넘음)는 ESLint 의 max-lines 로 건다(eslint.config.js).
import type { ESLint } from 'eslint';
import noArrowBesideLabel from './no-arrow-beside-label.ts';
import noRawDesignValue from './no-raw-design-value.ts';
import noRoundedSideLine from './no-rounded-side-line.ts';
import noSceneVariable from './no-scene-variable.ts';

const plugin: ESLint.Plugin = {
	meta: { name: 'design' },
	rules: {
		'no-raw-design-value': noRawDesignValue,
		'no-rounded-side-line': noRoundedSideLine,
		'no-arrow-beside-label': noArrowBesideLabel,
		'no-scene-variable': noSceneVariable
	}
};

export default plugin;
