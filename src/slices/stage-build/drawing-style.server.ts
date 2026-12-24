/**
 * 그림을 정하는 CSS의 서명에 넣을 글. 함께 쓰는 컴포넌트의 스타일은 다른 장면이 그것을 쓰는지에 따라 여러 파일로 나뉘고, 어느 컴포넌트의
 * 것이 먼저 오는지도 다른 장면이 부르는 차례에 따라 바뀐다. 고치지 않은 장면의 서명까지 달라지지 않게 그림이 같은 차이는 뺀다.
 */
import { createHash } from 'node:crypto';

/** 컴포넌트의 스타일이 그 컴포넌트가 적은 요소에만 걸리게 Svelte가 선택자와 요소에 붙이는 클래스 */
export const scopeClass = (path: string): string => 'svelte-' + createHash('sha256').update(path).digest('hex').slice(0, 10);

// Vite가 CSS 파일마다 끝에 붙이는 줄바꿈과 표. 표는 이 서명을 만든 뒤에 뗀다.
const SHEET_END = /\s*(?:\/\*\$vite\$:\d+\*\/)?$/;
// Svelte는 한 선택자의 두 번째부터 클래스를 :where()로 감싸 붙인다. 다른 괄호 안에 적은 클래스는 걸리는 요소의 것이 아닐 수 있다.
const WRAPPED = /:where\((\.svelte-[\da-f]{10})\)/g;
const GROUP = /\([^()]*\)/g;
const PLAIN = /^[^@"'\\()/]+$/;
// 선택자의 마지막 조각, 곧 걸리는 요소에 붙은 클래스
const SCOPE = /\.svelte-[\da-f]{10}(?![\w-])(?=[^\s>+~]*$)/;

/** 규칙이 걸리는 요소를 적은 컴포넌트. 선택자가 여럿이면 모두 같아야 한다. 다른 요소에도 걸리거나 모르는 모양이면 없다. */
function ownerOf(rule: string): string | undefined {
	const selectors = rule.replace(/\{.*/s, '').replace(WRAPPED, '$1').replace(GROUP, '');
	const owners = new Set(selectors.split(',').map((selector) => SCOPE.exec(selector)?.[0]));
	return PLAIN.test(selectors) && owners.size === 1 ? [...owners][0] : undefined;
}

/**
 * 붙는 차례대로 받은 CSS 파일을 이은 글. 요소에는 그것을 적은 컴포넌트의 클래스만 붙으므로, 모든 규칙이 제 컴포넌트의 요소에만 걸리면
 * 어느 컴포넌트의 것이 먼저 오든 그림이 같다. 그때는 규칙을 컴포넌트마다 모아 정렬한다. 하나라도 그렇지 않으면 이은 그대로다.
 */
export function styleText(sheets: readonly string[]): string {
	const text = sheets.map((sheet) => sheet.replace(SHEET_END, '')).join('');
	const owned = Map.groupBy(text.split(/(?<=\})/), ownerOf);
	return owned.has(undefined) ? text : [...owned.values()].map((rules) => rules.join('')).sort().join('');
}
