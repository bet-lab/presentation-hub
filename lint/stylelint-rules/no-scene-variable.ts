// 규칙 5(허브 화면 계획 10절, 4.2절): 허브 CSS·부품은 --scene-* 를 선언하지 않는다. 장면만 선언한다. CSS 쪽.
//
// 본다: CSS 파일, .svelte 의 <style> 과 정적 style 속성에서 이름이 --scene- 로 시작하는 선언, @apply 의 [--scene-x:…].
// 읽기(var(--scene-x))는 막지 않는다. 못 본다: 스크립트가 실행 중에 거는 선언. 템플릿 쪽은 ESLint 의 같은 이름 규칙이 본다.
import { isSceneVariable, isSceneVariableToken } from '../design-values.ts';
import { appliedTokens, designRule } from './design-rule.ts';

const MESSAGE = '은 장면 변수다. 허브 화면과 부품은 --scene-* 를 선언하지 않는다(장면만 선언한다)';

export default designRule('design/no-scene-variable', '허브 화면은 --scene-* 를 선언하지 않는다', (root, report) => {
	root.walkDecls((decl) => {
		if (isSceneVariable(decl.prop)) report(decl, `"${decl.prop}" ${MESSAGE}`, decl.prop);
	});
	root.walkAtRules('apply', (atRule) => {
		for (const token of appliedTokens(atRule).filter(isSceneVariableToken)) report(atRule, `"${token}" ${MESSAGE}`, token);
	});
});
