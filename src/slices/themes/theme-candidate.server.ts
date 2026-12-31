import valueParser from 'postcss-value-parser';
import selectorParser from 'postcss-selector-parser';
import { draftValues, fields } from './theme-draft.wire.ts';
import { parseThemeCss, resolvedTokens, themeTokensModule, ThemeTokensError } from './theme-tokens.server.ts';
import type { ThemeMeta } from './theme.wire.ts';
import type { ThemeCatalog } from './catalog.server.ts';
import type { ThemeFile } from './ports.ts';

type Contract = { names: readonly string[]; defaults: Readonly<Record<string, string>> };
type Design = { css: string; assets: ThemeFile[] };
type Draft = { id: string; name: string; height: number; input: Record<string, string> };

/** 이름과 글꼴 파일 경로를 섞지 않는다. 폴더 안의 url은 그대로 두고 문서 전역의 글꼴과 애니메이션 이름만 바꾼다. */
function candidateCss(source: string, from: string, draft: Draft, contract: Contract): { css: string } | { message: string } {
	const { id, input, height } = draft;
	const tokens = resolvedTokens(source, contract.names, contract.defaults);
	const { values, errors, notices } = draftValues(input, { w: 1280, h: height }, (key) => tokens.get(key) ?? '',
		['--font-heading', '--font-sans', '--font-mono'].map((key) => tokens.get(key) ?? ''));
	const keys = Object.keys(input);
	if (!keys.length || keys.some((key) => !fields.some(([name]) => name === key) || !contract.names.includes(key))) {
		return { message: '초안에서 바꿀 수 있는 값만 입력해 주세요.' };
	}
	const error = Object.values(errors)[0];
	if (error) return { message: error };
	if (Object.keys(notices).length) return { message: '남는 공간을 검사할 수 없습니다. 양쪽 여백을 픽셀로 입력해 주세요.' };
	const root = parseThemeCss(source);
	const scope = selectorParser((selectors) => {
		selectors.walkAttributes((attr) => {
			if (attr.attribute.toLowerCase() === 'data-theme' && attr.value === from) attr.setValue(id, { quoteMark: '"' });
		});
	});
	root.walkRules((rule) => { rule.selector = scope.processSync(rule.selector); });
	const motions = new Set<string>();
	root.walkAtRules(/keyframes$/i, (rule) => { motions.add(rule.params.replace(/^(["'])(.*)\1$/, '$2')); });
	const rename = (text: string, family = false) => valueParser(text).walk((node, index, nodes) => {
		if (node.type === 'function' && node.value.toLowerCase() === 'url') return false;
		if ((node.type !== 'string' && node.type !== 'word') || !node.value.toLowerCase().startsWith(from + '__')) return;
		// 변수에는 글꼴 이름도 애니메이션도 담긴다. 이 테마의 움직임 이름이면 한 낱말만 이름이다.
		const motion = motions.has(node.value);
		node.value = id + node.value.slice(from.length);
		if (node.type !== 'word' || !/^\d/.test(id)) return;
		// 숫자로 시작하는 이름은 따옴표로 묶는다. 글꼴은 쉼표 앞까지 여러 낱말이 한 이름이다.
		if (family && !motion) {
			for (let i = index + 1; i < nodes.length; i++) {
				const next = nodes[i];
				if (next.type === 'space' || next.type === 'comment') continue;
				if (next.type !== 'word') break;
				node.value += ' ' + next.value;
				next.value = '';
				if (nodes[i - 1].type === 'space') nodes[i - 1].value = '';
			}
		}
		node.value = '"' + node.value + '"';
	}).toString();
	root.walkAtRules(/keyframes$/i, (rule) => { rule.params = rename(rule.params); });
	const remaining = new Map(Object.entries(values));
	root.walkDecls((decl) => {
		const edited = remaining.get(decl.prop);
		if (edited !== undefined) {
			if (decl.important) throw ThemeTokensError.from('우선순위가 고정된 값입니다.');
			decl.value = edited;
			remaining.delete(decl.prop);
		}
		if (/^(?:--|font|(?:-webkit-)?animation)/i.test(decl.prop)) decl.value = rename(decl.value, /^(?:--|font)/i.test(decl.prop));
	});
	if (remaining.size) return { message: '원본에 없는 값입니다. 테마 스펙을 확인해 주세요.' };
	return { css: root.toString() };
}

/** 원본의 판정과 메모는 새 테마에 속하지 않는다. 파일에 쓸 CSS는 검사한 원본에서만 만든다. */
export function makeThemeCandidate(catalog: ThemeCatalog, design: Design | null, draft: Draft & { from: string }, contract: Contract) {
	const meta = catalog.themes.find(({ meta }) => meta.id === draft.from)?.meta;
	if (!meta || !design) return null;
	const { id, name } = draft;
	const record: ThemeMeta = { ...meta, id, name, derivedFrom: meta.id, status: 'candidate' };
	delete record.marks;
	const file = (path: string, text: string) => ({ path, bytes: new TextEncoder().encode(text) });
	try {
		const result = candidateCss(design.css, meta.id, draft, contract);
		if ('message' in result) return result;
		const tokens = themeTokensModule(result.css, contract.names, contract.defaults, 'THEME_TOKENS');
		return { files: [
			file('theme.json', JSON.stringify(record, null, '\t') + '\n'),
			file('theme.css', result.css), file('tokens.ts', tokens), ...design.assets
		] };
	} catch {
		return { message: '테마의 CSS에서 토큰을 만들 수 없습니다. 원본의 필수값과 중복 선언을 확인해 주세요.' };
	}
}
