// 규칙 2(허브 화면 계획 10절): 한 요소에 둥근 모서리와 한쪽 강조선을 함께 걸지 않는다. CSS 쪽.
//
// 본다: 규칙(선언 묶음) 하나가 그 요소에 거는 것을 모은다. 제 선언과 @apply, 안쪽 at 규칙(@media·@supports 등)의 선언,
// 같은 요소를 가리키는 중첩 규칙(&:hover, &[data-open], &.active 처럼 & 뒤에 의사 클래스·속성·클래스만 붙은 것)의 선언.
// - 둥근 모서리: 0 이 아닌 border-radius 와 긴 속성(border-top-left-radius, border-start-end-radius 등), @apply 의 rounded*.
// - 한쪽 강조선: border-left·right·inline-start·inline-end 와 그 -width·-color·-style(none·hidden·0·transparent 제외),
//   box-shadow: inset <0 아닌 값> 0 …, @apply 의 border-l·r·s·e*.
// 묶음 안에 둘이 함께 있으면 한쪽 강조선 자리마다 알린다.
//
// 못 본다: 서로 다른 선택자의 규칙이 같은 요소에 걸리는 경우(.card 의 반지름과 .card.note 의 border-left, 다른 파일의 규칙,
// 템플릿 클래스와 <style> 규칙의 조합), 위·아래 강조선(border-top·bottom). 정적 style 속성과 템플릿 클래스는 ESLint 의 같은 이름 규칙이 본다.
import type { AtRule, ChildNode, Container, Declaration } from 'postcss';
import {
	isRoundedDeclaration,
	isRoundedToken,
	isSideLineDeclaration,
	isSideLineToken
} from '../design-values.ts';
import { appliedTokens, designRule } from './design-rule.ts';

const SAME_ELEMENT = /^&(?::[\w-]+(?:\([^)]*\))?|\[[^\]]*\]|\.[\w-]+)*$/;

/** 규칙 하나가 그 요소에 거는 선언과 @apply */
const group = (container: Container): (Declaration | AtRule)[] =>
	(container.nodes ?? []).flatMap((node: ChildNode): (Declaration | AtRule)[] => {
		if (node.type === 'decl') return [node];
		if (node.type === 'atrule') return node.name === 'apply' ? [node] : group(node);
		if (node.type === 'rule') return node.selectors.every((s) => SAME_ELEMENT.test(s.trim())) ? group(node) : [];
		return [];
	});

const isRounded = (node: Declaration | AtRule): boolean =>
	node.type === 'decl'
		? isRoundedDeclaration({ property: node.prop, value: node.value })
		: appliedTokens(node).some(isRoundedToken);

const isSideLine = (node: Declaration | AtRule): boolean =>
	node.type === 'decl'
		? isSideLineDeclaration({ property: node.prop, value: node.value })
		: appliedTokens(node).some(isSideLineToken);

export default designRule('design/no-rounded-side-line', '한 요소에 둥근 모서리와 한쪽 강조선을 함께 걸지 않는다', (root, report) => {
	const reported = new Set<Declaration | AtRule>();
	root.walkRules((rule) => {
		const nodes = group(rule);
		if (!nodes.some(isRounded)) return;
		for (const node of nodes.filter(isSideLine)) {
			if (reported.has(node)) continue;
			reported.add(node);
			report(
				node,
				'한 요소에 둥근 모서리와 한쪽 강조선을 함께 걸지 않는다. 강조선을 빼고 배경·사방 테두리로 가르거나, 라운드 없는 곧은 선만 쓴다'
			);
		}
	});
});
