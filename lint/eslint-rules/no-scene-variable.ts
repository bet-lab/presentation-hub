// 규칙 5(허브 화면 계획 10절, 4.2절): 허브 화면은 --scene-* 를 선언하지 않는다. 장면만 선언한다. 템플릿과 스크립트 쪽.
//
// 본다: style:--scene-x 지시자, style 속성 식 안의 문자열이 선언하는 --scene-*(style={`--scene-x: 1`}),
// --scene-* 를 선언하는 임의 속성 클래스([--scene-x:1]. class 속성의 정적 글, class: 지시자, 모든 문자열에서).
// 못 본다: 스크립트가 실행 중에 거는 선언(el.style.setProperty('--scene-x', …)), 변수가 담은 속성 이름.
// style 속성의 정적 글(style="--scene-x: 1")과 <style>, CSS 파일은 stylelint 의 같은 이름 규칙이 본다.
import type { Rule } from 'eslint';
import { classTokens, declarations, isSceneVariable, isSceneVariableToken } from '../design-values.ts';
import { classDirectiveName, inStyleAttribute, isStyleDirective, locOf, staticClassText, stringValue } from './svelte-nodes.ts';

const rule: Rule.RuleModule = {
	meta: {
		type: 'problem',
		docs: { description: '허브 화면은 --scene-* 를 선언하지 않는다' },
		schema: [],
		messages: {
			sceneVariable: '"{{value}}" 은 장면 변수다. 허브 화면과 부품은 --scene-* 를 선언하지 않는다(장면만 선언한다)'
		}
	},
	create(context) {
		const report = (at: unknown, values: string[]): void => {
			const loc = locOf(at);
			if (loc !== null) for (const value of values) context.report({ loc, messageId: 'sceneVariable', data: { value } });
		};
		const tokens = (at: unknown, text: string): void => report(at, classTokens(text).filter(isSceneVariableToken));

		const strings = (node: Rule.Node): void => {
			const text = stringValue(node);
			tokens(node, text);
			if (!inStyleAttribute(context.sourceCode.getAncestors(node))) return;
			report(
				node,
				declarations(text)
					.map((d) => d.property)
					.filter(isSceneVariable)
			);
		};

		return {
			Literal: strings,
			TemplateElement: strings,
			SvelteAttribute: (node: unknown) => tokens(node, staticClassText(node)),
			SvelteDirective: (node: unknown) => tokens(node, classDirectiveName(node)),
			SvelteStyleDirective(node: unknown) {
				if (isStyleDirective(node) && isSceneVariable(node.key.name.name)) report(node, [node.key.name.name]);
			}
		};
	}
};

export default rule;
