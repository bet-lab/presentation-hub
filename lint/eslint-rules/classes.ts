// 클래스가 걸리는 대상별로 읽는다. 같은 부품의 class 와 contentClass 는 다른 요소에 전달될 수 있다.
import type { Rule } from 'eslint';
import type { AST } from 'svelte-eslint-parser';
import { classTokens, isRoundedToken, isSideLineToken } from '../design-values.ts';
import { isClassDirective, isElement, staticText, stringsIn } from './svelte-nodes.ts';

type Expression = AST.SvelteMustacheTagText['expression'];
type Call = Extract<Expression, { type: 'CallExpression' }>;
type Classes = { tokens: string[]; rounded: boolean; side: boolean; conflict: boolean };

/** 변형마다 가능한 모든 조합을 열거하지 않고 한쪽 선과 반지름이 공존할 수 있는지만 전파한다. */
const combine = (groups: Classes[], exclusive = false): Classes => {
	let rounded = false;
	let side = false;
	let conflict = false;
	for (const group of groups) {
		conflict ||= group.conflict || (!exclusive && ((rounded && group.side) || (side && group.rounded)));
		rounded ||= group.rounded;
		side ||= group.side;
	}
	return { tokens: groups.flatMap((g) => g.tokens), rounded, side, conflict };
};

const literal = (text: string): Classes => {
	const tokens = classTokens(text);
	const rounded = tokens.some(isRoundedToken);
	const side = tokens.some(isSideLineToken);
	return { tokens, rounded, side, conflict: rounded && side };
};

export const classProp = /^(?:class(?:Name)?|.+(?:Class(?:Name)?|-class))$/;
const entries = (node: Expression | undefined): [string, Expression][] =>
	node?.type !== 'ObjectExpression' ? [] : node.properties.flatMap((p): [string, Expression][] => {
		if (p.type !== 'Property') return [];
		const key = p.key.type === 'Identifier' && !p.computed ? p.key.name : p.key.type === 'Literal' ? String(p.key.value) : null;
		return key === null ? [] : [[key, p.value as Expression]];
	});

const helper = (call: Call): string => call.callee.type === 'Identifier' ? call.callee.name : '';

/** 같은 파일의 const 선언만 따른다. tv 의 옵션 이름, 조건식의 비교값 등은 클래스가 아니다. */
export const classListener = (
	context: Rule.RuleContext,
	check: (at: unknown, classes: Classes, element?: AST.SvelteElement) => void
): Rule.RuleListener => {
	const calls = new Set<Call>();
	const used = new Set<Call>();
	const resolve = (expr: Expression): Expression => {
		const seen = new Set<Expression>();
		while (expr.type === 'Identifier' && !seen.has(expr)) {
			seen.add(expr);
			let scope = context.sourceCode.getScope(expr);
			while (!scope.set.has(expr.name) && scope.upper) scope = scope.upper;
			const def = scope.set.get(expr.name)?.defs[0];
			if (def?.type !== 'Variable' || def.parent.kind !== 'const' || def.node.id.type !== 'Identifier' || !def.node.init) break;
			expr = def.node.init;
		}
		return expr;
	};

	const active = new Set<Expression>();
	const read = (expr: Expression): Classes => {
		const value = resolve(expr);
		if (active.has(value)) return literal('');
		active.add(value);
		const result = inspect(value);
		active.delete(value);
		return result;
	};

	const variantClasses = (call: Call, options?: Expression): Classes => {
		used.add(call);
		const arg = call.arguments[0];
		const config = new Map(entries(arg && arg.type !== 'SpreadElement' ? resolve(arg) : undefined));
		const props = new Map(entries(options));
		const defaults = new Map(entries(config.get('defaultVariants')));
		const slots = entries(config.get('slots'));
		type Condition = [string, string];
		const parts: { slot: string; when: Condition[]; classes: Classes }[] = [];

		// 슬롯마다 다른 요소다. 한 변형의 값이 다른 두 갈래도 같은 요소에 함께 걸리지 않는다.
		const add = (expr: Expression, when: Condition[] = []): void => {
			if (when.some(([key, name]) => {
				const selected = props.get(key) ?? defaults.get(key);
				return selected?.type === 'Literal' && String(selected.value) !== name;
			})) return;
			const value = resolve(expr);
			if (slots.length && value.type === 'ObjectExpression') {
				for (const [slot, item] of entries(value)) parts.push({ slot, when, classes: read(item) });
			} else {
				parts.push({ slot: 'base', when, classes: read(value) });
			}
		};

		const base = config.get('base');
		if (base) add(base);
		for (const [slot, item] of slots) parts.push({ slot, when: [], classes: read(item) });
		for (const [key, choices] of entries(config.get('variants'))) {
			for (const [name, value] of entries(choices)) add(value, [[key, name]]);
		}
		const compounds = config.get('compoundVariants');
		if (compounds?.type === 'ArrayExpression') {
			for (const item of compounds.elements) {
				if (item?.type !== 'ObjectExpression') continue;
				const fields = entries(item);
				const when: Condition[] = [];
				for (const [key, value] of fields) {
					if (!classProp.test(key) && value.type === 'Literal') when.push([key, String(value.value)]);
				}
				for (const [key, value] of fields) if (classProp.test(key)) add(value, when);
			}
		}
		for (const [key, value] of props) if (classProp.test(key)) add(value);

		// 모든 변형 조합을 만들 필요 없이, 반지름과 선을 주는 두 항의 조건만 대조한다.
		const result = combine(parts.map((p) => p.classes), true);
		result.conflict ||= parts.some((a) => a.classes.rounded && parts.some((b) =>
			a !== b && b.classes.side && a.slot === b.slot &&
			!a.when.some(([key, name]) => b.when.some(([k, n]) => key === k && name !== n))
		));
		return result;
	};

	const inspect = (expr: Expression): Classes => {
		switch (expr.type) {
			case 'Identifier': return literal('');
			case 'ConditionalExpression': return combine([read(expr.consequent), read(expr.alternate)], true);
			case 'LogicalExpression': return expr.operator === '&&' ? read(expr.right) : combine([read(expr.left), read(expr.right)], true);
			case 'ArrayExpression': return combine(expr.elements.flatMap((item) => !item ? [] : [read(item.type === 'SpreadElement' ? item.argument : item)]));
			case 'ObjectExpression':
				return combine(entries(expr).map(([key, value]) => classProp.test(key) ? read(value) : literal(key)));
			case 'CallExpression': {
				used.add(expr);
				if (helper(expr) === 'tv') return variantClasses(expr);
				if (expr.callee.type === 'Identifier') {
					const target = resolve(expr.callee);
					if (target.type === 'CallExpression' && helper(target) === 'tv') {
						const arg = expr.arguments[0];
						return variantClasses(target, arg && arg.type !== 'SpreadElement' ? resolve(arg) : undefined);
					}
				}
				return combine(expr.arguments.map((arg) => read(arg.type === 'SpreadElement' ? arg.argument : arg)));
			}
			default: return literal(stringsIn(expr).join(' '));
		}
	};

	return {
		CallExpression(node) {
			if (['cn', 'clsx', 'tv'].includes(helper(node))) calls.add(node);
		},
		SvelteElement(node: unknown) {
			if (!isElement(node)) return;
			const root: Classes[] = [];
			for (const attr of node.startTag.attributes) {
				if (isClassDirective(attr)) root.push(literal(attr.key.name.name));
				if (attr.type !== 'SvelteAttribute' && attr.type !== 'SvelteShorthandAttribute') continue;
				const name = attr.key.name;
				if (name !== 'class' && !(node.kind === 'component' && classProp.test(name))) continue;
				const group = attr.type === 'SvelteShorthandAttribute' ? read(attr.value) : combine([
					literal(staticText(attr.value)),
					...attr.value.flatMap((part) => part.type === 'SvelteMustacheTag' ? [read(part.expression)] : [])
				]);
				if (name === 'class') root.push(group);
				else check(attr, group);
			}
			check(node.startTag, combine(root), node);
		},
		'Program:exit'() {
			// 별도 .ts 파일에서 내보내는 클래스도 검사한다. 템플릿에서 이미 읽은 호출은 다시 보고하지 않는다.
			for (const call of calls) if (!used.has(call)) check(call, read(call));
		}
	};
};
