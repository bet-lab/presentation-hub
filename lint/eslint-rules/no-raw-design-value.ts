// 규칙 1(허브 화면 계획 10절): 토큰 파일 밖에서 색 값과 px 글자 크기를 쓰지 않는다. 템플릿과 스크립트 쪽.
//
// 본다:
// - Tailwind 의 임의 값 클래스(text-[13px], text-[length:13px], bg-[#fff], text-[oklch(…)], hover:border-[rgb(…)])와
//   임의 속성 클래스([color:#fff], [font-size:13px]). class 속성의 정적 글, class: 지시자 이름, 그리고 스크립트와
//   템플릿 식의 모든 문자열(cn('…'), tv({ … }), 변수에 담은 클래스 목록)에서.
// - 기본 팔레트와 이름 있는 색은 클래스 자리(classes.ts), 색을 받는 CSS 속성에서만 본다.
// - style: 지시자의 정적 값(style:color="#fff", style:font-size="13px")과 그 식 안의 문자열(style:color={'#fff'}).
// - style 속성 식 안의 문자열(style={`color: #222`}, style="color: {on ? '#333' : …}"). 문자열이 선언 꼴이면 font·font-size 의 px 도 본다.
//
// 못 본다(다른 길이 본다):
// - style 속성의 정적 글(style="color: #fff")과 <style>, CSS 파일은 stylelint 의 같은 이름 규칙이 본다.
// - 변수나 함수가 만들어 내는 값(style:color={tone}), style 속성 식의 문자열 가운데 속성 이름 없이 값만 있는 px
//   (style="font-size: {big ? '15px' : …}" 의 '15px')는 보지 못한다.
import type { Rule } from 'eslint';
import type { AST } from 'svelte-eslint-parser';
import { classListener, classProp } from './classes.ts';
import { namedColors } from '../colors.ts';
import { hasUtilityColor, classTokens, colorLiterals, declarations, isPxFontSize, tailwindRawValues } from '../design-values.ts';
import {
	classDirectiveName,
	inStyleAttribute,
	isStyleDirective,
	locOf,
	isAttribute,
	staticText,
	styleDirectiveProperty,
	stringValue,
	stringsIn
} from './svelte-nodes.ts';

/** 조건 비교에 쓰인 이름은 색 값이 아니다. 결과 자리의 문자열만 읽는다. */
const values = (expr: AST.SvelteMustacheTagText['expression']): string[] => {
	switch (expr.type) {
		case 'ConditionalExpression': return [...values(expr.consequent), ...values(expr.alternate)];
		case 'LogicalExpression': return expr.operator === '&&' ? values(expr.right) : [...values(expr.left), ...values(expr.right)];
		case 'TemplateLiteral': return [...expr.quasis.flatMap(stringsIn), ...expr.expressions.flatMap(values)];
		case 'Literal': return stringsIn(expr);
		default: return [];
	}
};

/** style="color: {…}" 는 앞의 속성 이름을, style={…} 는 식이 돌려주는 선언을 본다. */
const styleColors = (attr: AST.SvelteAttribute | AST.SvelteStyleDirective): string[] => {
	let prefix = '';
	return attr.value.flatMap((part) => {
		if (part.type === 'SvelteLiteral') {
			prefix += part.value;
			return [];
		}
		const prop = attr.type === 'SvelteStyleDirective' ? attr.key.name.name : /(?:^|;)\s*([\w-]+)\s*:[^;]*$/.exec(prefix)?.[1];
		return values(part.expression).flatMap((text) => prop ? namedColors(prop, text) :
			declarations(text).flatMap((d) => namedColors(d.property, d.value)));
	});
};

const rule: Rule.RuleModule = {
	meta: {
		type: 'problem',
		docs: { description: '허브 화면은 토큰 파일 밖에서 색 값과 px 글자 크기를 쓰지 않는다' },
		schema: [],
		messages: {
			utility: '"{{value}}" 은 토큰 대신 값을 적은 클래스다. 허브 토큰에서 나온 유틸리티(bg-background, text-sm 등)를 쓴다',
			color: '색 값 "{{value}}" 은 허브 토큰 파일(tokens.css, theme.css)에만 둔다. 토큰을 쓴다',
			fontSize: 'px 글자 크기 "{{value}}" 대신 글자 크기 토큰(text-xs, text-sm 등)을 쓴다'
		}
	},
	create(context) {
		const report = (at: unknown, messageId: string, values: string[]): void => {
			const loc = locOf(at);
			if (loc !== null) for (const value of values) context.report({ loc, messageId, data: { value } });
		};
		const tokens = (at: unknown, text: string): void => report(at, 'utility', classTokens(text).flatMap(tailwindRawValues));

		const strings = (node: Rule.Node): void => {
			const text = stringValue(node);
			tokens(node, text);
			const ancestors = context.sourceCode.getAncestors(node);
			const property = styleDirectiveProperty(ancestors);
			const inStyle = inStyleAttribute(ancestors);
			if (property === null && !inStyle) return;
			report(node, 'color', colorLiterals(text));
			report(node, 'fontSize', property !== null && isPxFontSize(property, text) ? [text] : []);
			report(
				node,
				'fontSize',
				declarations(inStyle ? text : '')
					.filter((d) => isPxFontSize(d.property, d.value))
					.map((d) => `${d.property}: ${d.value}`)
			);
		};

		return {
			...classListener(context, (at, classes) => report(at, 'utility', classes.tokens.filter(hasUtilityColor))),
			Literal: strings,
			TemplateElement: strings,
			SvelteAttribute(node: unknown) {
				if (!isAttribute(node)) return;
				if (classProp.test(node.key.name)) tokens(node, staticText(node.value));
				if (node.key.name === 'style') report(node, 'color', styleColors(node));
			},
			SvelteDirective: (node: unknown) => tokens(node, classDirectiveName(node)),
			SvelteStyleDirective(node: unknown) {
				if (!isStyleDirective(node)) return;
				const value = staticText(node.value.filter((p) => p.type === 'SvelteLiteral'));
				report(node, 'color', [...colorLiterals(value), ...namedColors(node.key.name.name, value), ...styleColors(node)]);
				report(node, 'fontSize', isPxFontSize(node.key.name.name, value) ? [value] : []);
			}
		};
	}
};

export default rule;
