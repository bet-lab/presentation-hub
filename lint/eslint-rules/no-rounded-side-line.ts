// 규칙 2(허브 화면 계획 10절): 한 요소에 둥근 모서리와 한쪽 강조선을 함께 걸지 않는다. 템플릿 쪽.
//
// 본다: 요소 하나의 시작 태그에 걸린 것을 모은다.
// - 둥근 모서리: 클래스 rounded*(rounded-none, rounded-*-none, 반지름 0 제외), style 속성·style: 지시자의 0 이 아닌 border-*radius.
// - 한쪽 강조선: 클래스 border-l*·border-r*·border-s*·border-e*(폭 0 제외)와 shadow-[inset_3px_0_…],
//   style 속성·style: 지시자의 border-left·right·inline-start·inline-end(와 -width·-color·-style), 한쪽 inset box-shadow.
// - 클래스는 class 속성의 정적 글, 그 식 안의 문자열(조건부 포함), class: 지시자 이름에서 모은다. style 속성은 정적 글과 식 안의 문자열을 본다.
//
// 못 본다:
// - 서로 다른 자리가 같은 요소에 거는 경우: <style> 이나 CSS 파일의 규칙과 이 요소의 클래스, 부모가 자식에게 거는
//   클래스([&>div]:rounded), 부품이 안에서 거는 클래스(Card 의 rounded 와 이 자리의 border-l). <style> 과 CSS 파일 안은
//   stylelint 의 같은 이름 규칙이 본다.
// - 변수나 함수가 만들어 내는 클래스 이름(cn(base, side) 의 base 가 다른 파일의 값일 때).
import type { Rule } from 'eslint';
import type { AST } from 'svelte-eslint-parser';
import {
	classTokens,
	declarations,
	isRoundedDeclaration,
	isRoundedToken,
	isSideLineDeclaration,
	isSideLineToken,
	type CssDeclaration
} from '../design-values.ts';
import { attribute, classTexts, isElement, isStyleDirective, locOf, mustacheStrings, staticText } from './svelte-nodes.ts';

/** 요소 하나의 style 속성과 style: 지시자가 거는 선언. 식 자리는 0 이 아닌 값(var())으로 읽는다 */
const styleDeclarations = (element: AST.SvelteElement): CssDeclaration[] => {
	const style = attribute(element, 'style');
	return [
		...(style === null ? [] : [staticText(style.value, ' var(--expression) '), ...mustacheStrings(style.value)].flatMap(declarations)),
		...element.startTag.attributes.filter(isStyleDirective).map((d) => ({
			property: d.key.name.name,
			value: [staticText(d.value, ' var(--expression) '), ...mustacheStrings(d.value)].join(' ')
		}))
	];
};

const rule: Rule.RuleModule = {
	meta: {
		type: 'problem',
		docs: { description: '한 요소에 둥근 모서리와 한쪽 강조선을 함께 걸지 않는다' },
		schema: [],
		messages: {
			roundedSideLine:
				'한 요소에 둥근 모서리와 한쪽 강조선을 함께 걸지 않는다. 강조선을 빼고 배경·사방 테두리로 가르거나, 라운드 없는 곧은 선만 쓴다'
		}
	},
	create(context) {
		return {
			SvelteElement(node: unknown) {
				if (!isElement(node)) return;
				const tokens = classTexts(node).flatMap(classTokens);
				const styles = styleDeclarations(node);
				const rounded = tokens.some(isRoundedToken) || styles.some(isRoundedDeclaration);
				const sideLine = tokens.some(isSideLineToken) || styles.some(isSideLineDeclaration);
				const loc = locOf(node.startTag);
				if (rounded && sideLine && loc !== null) context.report({ loc, messageId: 'roundedSideLine' });
			}
		};
	}
};

export default rule;
