import { THEME_CONTRACT } from '@presentation-hub/scene-kit/core';
import type { ValueSourceJson } from './inspect.wire.ts';
import { trying } from './element-read.client.ts';

// 요소의 값이 어디서 왔는지 찾는다. 이름이나 수가 같다고 잇지 않는다. 테마의 값을 잠깐 바꿔 요소의 값이 따라 움직이는지를 보고, 움직이지
// 않으면 그 값을 적은 규칙을 찾는다. 둘 다 아니면 모른다고 답한다. 바꾼 값은 같은 차례 안에서 되돌려 화면에는 보이지 않는다.

// 구울 때 쓰지 않는 이 목록까지 함께 빠지게 부수 효과가 없다고 알린다
const TOKENS = /* @__PURE__ */ THEME_CONTRACT.filter((name) => !/^--(?:color|transition|radius)|color$/.test(name));

/** 테마의 값 대신 걸어 볼 값. 이름마다 다르면 함수로 준다 */
type Trial = string | ((name: string) => string);
/** 값을 읽는 길. 글자 값의 trials 는 한쪽에서만 막히는 min·max 도 알아보게 멀리 떨어뜨린다 */
export type Tracked = { readonly properties: readonly string[]; readonly trials: readonly [Trial, Trial]; read(): string };

/** 테마 뿌리에 덱이 적어 둔 이름. 덱 전체 글자 설정이 건 것이다 */
const writtenOn = (root: HTMLElement): ReadonlySet<string> => new Set(root.style);

/** 값을 움직이는 테마의 이름. 다른 이름을 거쳐 온 것은 요소에 가장 가까운 이름만 남기고, all 에는 거쳐 온 것까지 모두 담는다 */
export function tokensOf(root: HTMLElement, { trials, read }: Tracked, tokens: readonly string[] = TOKENS) {
	const drawn = read();
	return trying(root, () => {
		const written = root.getAttribute('style');
		const worn = <T>(names: readonly string[], trial: Trial, look: () => T): T => {
			for (const name of names) root.style.setProperty(name, typeof trial === 'string' ? trial : trial(name), 'important');
			try {
				return look();
			} finally {
				root.setAttribute('style', written ?? '');
			}
		};
		const moves = (names: readonly string[]): boolean => trials.some((trial) => worn(names, trial, read) !== drawn);
		const search = (names: readonly string[]): readonly string[] => {
			if (names.length === 0 || !moves(names)) return [];
			if (names.length === 1) return names;
			const half = names.length >> 1;
			return [...search(names.slice(0, half)), ...search(names.slice(half))];
		};
		const all = search(tokens);
		const css = getComputedStyle(root);
		const valueOf = (name: string): string => css.getPropertyValue(name);
		const nearest = all.filter((name) => !all.some((other) => {
			if (other === name) return false;
			const before = valueOf(other);
			return worn([name], trials[0], () => valueOf(other)) !== before;
		}));
		return { nearest, all };
	});
}

type Author = 'element' | 'deck' | 'scene' | 'theme' | 'other';

const styleRules = function* (rules: CSSRuleList, outer: string | null): Generator<{ selector: string; style: CSSStyleDeclaration }> {
	for (const rule of rules) {
		if (rule instanceof CSSStyleRule) {
			const selector = outer === null ? rule.selectorText : rule.selectorText.replaceAll('&', `:is(${outer})`);
			yield { selector, style: rule.style };
			yield* styleRules(rule.cssRules, selector);
		} else if (rule instanceof CSSMediaRule) {
			if (matchMedia(rule.conditionText).matches) yield* styleRules(rule.cssRules, outer);
		} else if (rule instanceof CSSGroupingRule) yield* styleRules(rule.cssRules, outer);
		// 안쪽 규칙 뒤에 이어 적은 선언은 이름 없는 규칙으로 따로 온다
		else if (outer !== null && 'style' in rule && rule.style instanceof CSSStyleDeclaration) yield { selector: outer, style: rule.style };
	}
};

const authorOf = (sheet: CSSStyleSheet): Author => {
	const owner = sheet.ownerNode;
	if (owner === null) return 'element';
	if (!(owner instanceof HTMLElement)) return 'other';
	return owner.dataset.sceneStyle !== undefined ? 'scene' : owner.dataset.themeStyle !== undefined ? 'theme' : 'other';
};

const matches = (element: Element, selector: string): boolean => {
	try {
		return element.matches(selector);
	} catch {
		return false;
	}
};

/** 이 요소에 그 속성을 적은 곳들과 적은 글 */
function writers(element: Element, root: HTMLElement, properties: readonly string[]): readonly { readonly author: Author; readonly text: string }[] {
	const doc = element.ownerDocument;
	const found: { author: Author; text: string }[] = [];
	const look = (style: CSSStyleDeclaration, author: Author): void => {
		const text = properties.map((name) => style.getPropertyValue(name)).find((value) => value !== '');
		if (text !== undefined) found.push({ author, text });
	};
	for (const sheet of [...doc.styleSheets, ...doc.adoptedStyleSheets]) {
		if (sheet.disabled || (sheet.media.length > 0 && !matchMedia(sheet.media.mediaText).matches)) continue;
		for (const { selector, style } of styleRules(sheet.cssRules, null)) if (matches(element, selector)) look(style, authorOf(sheet));
	}
	if (element instanceof HTMLElement || element instanceof SVGElement) look(element.style, element === root ? 'deck' : 'scene');
	const attribute = element instanceof SVGElement ? properties.map((name) => element.getAttribute(name)).find((value) => value != null) : undefined;
	if (attribute != null) found.push({ author: 'scene', text: attribute });
	return found;
}

/** 바깥 글자 크기에 견준 값. 적은 규칙만으로는 무엇이 정했는지 다 말할 수 없다 */
const isRelative = (text: string): boolean => /\d(?:em|%)|larger|smaller|bolder|lighter/.test(text);

/** 물려받는다고만 적은 규칙. 값을 정한 곳은 더 바깥에 있다 */
const isPassing = ({ text }: { readonly text: string }): boolean => /^(?:inherit|unset)$/.test(text.trim());

/** 덱 전체 글자가 뿌리의 인라인 스타일에 건 속성을 바꾸면 요소의 값도 따라 움직이는지 */
function followsDeck(element: Element, root: HTMLElement, property: string, { trials, read }: Tracked): boolean {
	if (root.style.getPropertyValue(property) === '') return false;
	const drawn = read();
	const written = root.getAttribute('style') ?? '';
	return trials.some((trial) => {
		root.style.setProperty(property, typeof trial === 'string' ? trial : trial(property));
		try {
			return read() !== drawn;
		} finally {
			root.setAttribute('style', written);
		}
	});
}

/**
 * 장면이 !important 로 적은 전환까지 끄고 읽는다. 전환이 켜져 있으면 바꿔 본 값이 바로 움직이지 않는다. !important 끼리는 층 안의 규칙이 층 밖의
 * 규칙을, 앞선 층이 뒤의 층을 이기므로 문서의 첫 스타일에 층으로 건다. 그보다도 앞서는 것은 요소의 style 에 적은 전환이라 그 글만 잠깐 바꾼다. style
 * 속성이 없던 요소에는 적지 않는다. 속성이 생기면 그것을 보는 규칙이 켜져 화면과 다른 값을 읽는다
 */
export function stilled<T>(doc: Document, read: () => T): T {
	const lengths = ['transition-duration', 'transition-delay'];
	const written = [...doc.querySelectorAll<HTMLElement | SVGElement>('[style]')]
		.filter(({ style }) => lengths.some((name) => style.getPropertyPriority(name) === 'important'))
		.map((element) => [element, element.getAttribute('style') ?? ''] as const);
	const still = doc.createElement('style');
	still.textContent = `@layer { *, *::before, *::after { ${lengths.map((name) => name + ': 0s !important').join('; ')} } }`;
	doc.head.prepend(still);
	for (const [{ style }] of written) for (const name of lengths) style.setProperty(name, '0s', 'important');
	try {
		return read();
	} finally {
		// 되돌린 값으로 스타일을 계산해 둔 뒤에 걷는다. 함께 걷으면 그 차이만큼 전환이 시작된다
		void doc.documentElement.getBoundingClientRect();
		for (const [element, text] of written) element.setAttribute('style', text);
		still.remove();
	}
}

/**
 * 물려받는 속성의 값을 정한 곳. 요소에서 테마 뿌리까지 올라가며 그 속성을 처음 적은 요소를 찾는다. 같은 요소에 여러 곳이 적었으면 덱이 그
 * 요소에 건 값이 이기고, 나머지는 어느 규칙이 이겼는지 가리지 않고 모른다고 한다
 */
export function sourceOf(element: Element, root: HTMLElement, tracked: Tracked, exactly: (token: string) => boolean): ValueSourceJson {
	const { properties } = tracked;
	const [property = ''] = properties;
	if (followsDeck(element, root, property, tracked)) {
		const [own, worn] = [element, root].map((at) => getComputedStyle(at).getPropertyValue(property));
		return { kind: 'deck', tokens: [], exact: own === worn };
	}
	let found: ReturnType<typeof writers> = [];
	for (let at: Element | null = element; at !== null; at = at === root ? null : at.parentElement) {
		found = writers(at, root, properties);
		if (found.length > 0) {
			if (!found.every(isPassing)) break;
			found = [];
			continue;
		}
		// 아무도 적지 않았는데 물려받은 값과 다르면 h1 의 굵기처럼 브라우저가 정한 것이다
		const own = getComputedStyle(at).getPropertyValue(property);
		if (trying(at, (wear) => {
			wear(`${property}:inherit!important`);
			return getComputedStyle(at).getPropertyValue(property);
		}) !== own) return { kind: 'browser' };
	}
	if (found.some(({ author }) => author === 'element')) return { kind: 'element' };
	const { nearest, all } = tokensOf(root, tracked);
	if (nearest.length > 0) {
		const deck = writtenOn(root);
		return { kind: all.some((name) => deck.has(name)) ? 'deck' : 'theme', tokens: nearest, exact: nearest.length === 1 && nearest.every(exactly) };
	}
	const [first, ...rest] = found;
	if (first === undefined) return { kind: 'browser' };
	if (first.author === 'other' || rest.some(({ author }) => author !== first.author) || found.some((one) => isRelative(one.text) || isPassing(one))) return { kind: 'unknown' };
	return first.author === 'scene' || first.author === 'element' ? { kind: first.author } : { kind: first.author, tokens: [], exact: true };
}
