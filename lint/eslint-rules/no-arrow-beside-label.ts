// 규칙 3(허브 화면 계획 10절): 링크·단추의 글 옆에 화살표를 달지 않는다. 템플릿 쪽.
//
// 누르는 요소: <a>, <button>, role 이 button·link·menuitem·tab 인 요소, 아래 PRESSABLE_COMPONENT 꼴의 부품
// (Button, DropdownMenu.Trigger, DropdownMenu.Item, Sidebar.MenuButton 등).
// 그 안의 내용을 본다. 안에 다른 누르는 요소가 있으면 그 내용은 그 요소가 따로 본다.
// - 화살표: 화살표 글자(design-values.ts 의 목록: → ← ↗ ⟶ ⇒ › » 등과 ->, <-, =>)와 화살표·셰브런 아이콘 부품
//   (이름이 Arrow·Chevron·Move… 로 시작하고 Left·Right 가 든 것). ChevronDown·ArrowUpDown 같은 세로 방향은 펼침·정렬 표시라 넣지 않는다.
// - 글: 화살표 밖의 글자·숫자, 문자열이 아닌 식({label}), {@render …}. aria-label 은 화면의 글이 아니므로 세지 않는다.
// 글과 화살표가 함께 있으면 오류다. 글 없이 화살표만 있으면 시작 태그의 줄이나 바로 윗줄에
// <!-- design-lint: arrow-only — <까닭> --> 주석(// 나 /* */ 도 된다)이 있어야 통과한다. 까닭이 비면 통과하지 않는다.
// 어느 요소든 클래스에 화살표를 넣는 content-[…](after:content-['→'])가 있으면 오류다.
//
// 못 본다: 부품이 안에서 그리는 화살표(그 부품의 파일이 본다. CLI 가 만든 부품은 린트하지 않는다), 이름이 위 꼴이 아닌 누르는
// 부품, 변수가 담은 글, 인라인 <svg> 로 그린 화살표. <style>·CSS 의 ::before·::after content 는 stylelint 의 같은 이름 규칙이 본다.
import type { Rule } from 'eslint';
import type { AST } from 'svelte-eslint-parser';
import { arrows, classTokens, hasArrowOnlyNote, hasWords, isArrowContentToken, isArrowIcon } from '../design-values.ts';
import {
	attribute,
	classTexts,
	elementName,
	fullElementName,
	isComment,
	isElement,
	isMustache,
	isRenderTag,
	isText,
	locOf,
	staticText,
	stringsIn,
	templateChildren
} from './svelte-nodes.ts';

const PRESSABLE_ROLES = ['button', 'link', 'menuitem', 'tab'];

// 누르는 부품: 이름이 …Button·…Trigger·…Link 로 끝나거나, 메뉴·명령·고르기 부품의 항목(DropdownMenu.Item, Command.Item,
// Select.Item, Sidebar.MenuItem). Accordion.Item·Breadcrumb.Item·Pagination.Item 처럼 누르는 부품을 감싸는 항목은 넣지 않는다
const PRESSABLE_COMPONENT = /(?:Button|Trigger|Link)$|(?:Menu|Command|Select)\w*\.\w*Item$|MenuItem$/;

/** 누르는 요소인가 */
const isPressable = (element: AST.SvelteElement): boolean => {
	const name = elementName(element);
	if (element.kind === 'component') return PRESSABLE_COMPONENT.test(fullElementName(element));
	const role = attribute(element, 'role');
	return name === 'a' || name === 'button' || (role !== null && PRESSABLE_ROLES.includes(staticText(role.value).trim()));
};

type Content = { arrows: number; words: boolean };

/** 누르는 요소 안의 화살표 수와 글이 있는지. 안쪽의 다른 누르는 요소는 건너뛴다 */
const content = (nodes: unknown[]): Content =>
	nodes
		.map((node): Content => {
			if (isText(node)) return { arrows: arrows(node.value).length, words: hasWords(node.value) };
			if (isMustache(node)) {
				const texts = stringsIn(node.expression);
				const literal = node.expression.type === 'Literal' || (node.expression.type === 'TemplateLiteral' && node.expression.expressions.length === 0);
				return { arrows: texts.flatMap(arrows).length, words: !literal || texts.some(hasWords) };
			}
			if (isRenderTag(node)) return { arrows: 0, words: true };
			if (isComment(node)) return { arrows: 0, words: false };
			if (isElement(node)) {
				if (isPressable(node)) return { arrows: 0, words: false };
				if (node.kind === 'component' && isArrowIcon(elementName(node))) return { arrows: 1, words: false };
			}
			return content(templateChildren(node));
		})
		.reduce((a, b) => ({ arrows: a.arrows + b.arrows, words: a.words || b.words }), { arrows: 0, words: false });

const rule: Rule.RuleModule = {
	meta: {
		type: 'problem',
		docs: { description: '링크·단추의 글 옆에 화살표를 달지 않는다' },
		schema: [],
		messages: {
			labeled: '링크·단추의 글 옆에 화살표를 달지 않는다. 링크임은 자리·밑줄·색·호버로 보이고, 화살표가 차지하던 폭만큼 정렬을 다시 잡는다',
			arrowOnly:
				'글 없이 화살표만 있는 조작부는 시작 태그의 줄이나 바로 윗줄에 까닭을 적는다: <!-- design-lint: arrow-only — <까닭> -->',
			arrowContent: '"{{value}}" 은 화살표를 content 로 그린다. 링크·단추 옆에 화살표를 달지 않는다'
		}
	},
	create(context) {
		const noted = (line: number): boolean =>
			[line - 1, line].some((n) => n >= 1 && hasArrowOnlyNote(context.sourceCode.lines[n - 1] ?? ''));

		return {
			SvelteElement(node: unknown) {
				if (!isElement(node)) return;
				const loc = locOf(node.startTag);
				if (loc === null) return;
				for (const value of classTexts(node).flatMap(classTokens).filter(isArrowContentToken)) {
					context.report({ loc, messageId: 'arrowContent', data: { value } });
				}
				if (!isPressable(node)) return;
				const inside = content(node.children);
				if (inside.arrows === 0) return;
				if (inside.words) context.report({ loc, messageId: 'labeled' });
				else if (!noted(loc.start.line)) context.report({ loc, messageId: 'arrowOnly' });
			}
		};
	}
};

export default rule;
