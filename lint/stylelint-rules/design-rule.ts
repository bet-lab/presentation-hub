// 디자인 규칙 린트의 stylelint 규칙을 만드는 틀(허브 화면 계획 10절). 규칙은 켜기(true)만 받는다.
// .svelte 는 postcss-html 이 <style> 과 정적 style 속성을 저마다 뿌리(Root)로 넘긴다. style 속성의 선언은 규칙 없이 뿌리 바로 아래에 있다.
import type { AtRule, Node, Root } from 'postcss';
import stylelint, { type PostcssResult } from 'stylelint';
import { classTokens } from '../design-values.ts';

const { createPlugin, utils } = stylelint;

/** 문제 하나를 알린다. word 를 주면 노드 안에서 그 글의 자리를 가리킨다 */
export type Report = (node: Node, message: string, word?: string) => void;

export const designRule = (ruleName: string, description: string, check: (root: Root, report: Report) => void) => {
	const rule = Object.assign(
		(primary: unknown) => (root: Root, result: PostcssResult) => {
			if (primary !== true) return;
			check(root, (node, message, word) =>
				utils.report({ ruleName, result, node, message: `${message} (${ruleName})`, ...(word === undefined ? {} : { word }) })
			);
		},
		{ ruleName, messages: { rejected: description } }
	);
	return createPlugin(ruleName, rule);
};

/** @apply 의 클래스 */
export const appliedTokens = (atRule: AtRule): string[] => (atRule.name === 'apply' ? classTokens(atRule.params) : []);
