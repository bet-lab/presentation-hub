// 규칙 3(허브 화면 계획 10절): 링크·단추 글 옆에 화살표를 달지 않는다. CSS 쪽.
//
// 본다: 가장 가까운 규칙의 선택자에 ::before·::after(:before·:after)가 있는 content 선언의 화살표 글자(이스케이프 \2192 를 풀어서),
// @apply 의 content-[…] 화살표(after:content-['→']). 화살표 글자의 목록은 design-values.ts 에 있다.
// 이 자리에는 글 없는 조작부의 예외(arrow-only 주석)가 없다. 화살표만 있는 조작부는 아이콘 부품으로 그리고 템플릿에 까닭을 적는다.
// 못 본다: var() 로 넘긴 content, 배경 그림(url)으로 그린 화살표. 템플릿의 글과 아이콘은 ESLint 의 같은 이름 규칙이 본다.
import type { Node, Rule } from 'postcss';
import { arrows, decodeCssEscapes, isArrowContentToken } from '../design-values.ts';
import { appliedTokens, designRule } from './design-rule.ts';

const PSEUDO = /::?(?:before|after)\b/i;
const MESSAGE = '::before·::after 의 content 로 화살표를 그리지 않는다. 링크·단추 옆에 화살표를 달지 않는다';

/** 가장 가까운 조상 규칙 */
const closestRule = (node: Node): Rule | null => {
	const parent = node.parent;
	if (parent === undefined) return null;
	return isRule(parent) ? parent : closestRule(parent);
};
const isRule = (node: Node): node is Rule => node.type === 'rule';

export default designRule('design/no-arrow-beside-label', '링크·단추 글 옆에 화살표를 달지 않는다', (root, report) => {
	root.walkDecls(/^content$/i, (decl) => {
		const rule = closestRule(decl);
		if (rule === null || !PSEUDO.test(rule.selector)) return;
		const found = arrows(decodeCssEscapes(decl.value));
		if (found.length > 0) report(decl, `${MESSAGE}: ${found.join(' ')}`);
	});
	root.walkAtRules('apply', (atRule) => {
		for (const token of appliedTokens(atRule).filter(isArrowContentToken)) report(atRule, `${MESSAGE}: ${token}`, token);
	});
});
