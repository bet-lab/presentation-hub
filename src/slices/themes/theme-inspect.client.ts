/** 잰 값을 화면에 적는 글. */
import type { Guide, Inspection, ValueSource } from './theme-inspect.wire.ts';

/** 소수 첫째 자리까지 적는다. 확대율이 달라도 그 아래에서만 어긋난다 */
export const px = (value: number): string => `${Number(value.toFixed(1))}px`;

const OWNERS = {
	theme: '테마', deck: '덱 전체 글자', element: '요소에 따로 정한 값', scene: '컴포넌트에서 정한 값', browser: '정한 곳 없음 (브라우저 기본값)', unknown: '출처 알 수 없음'
} satisfies Record<ValueSource['kind'], string>;

/** 값의 출처. 테마의 이름은 화면에 그대로 적어 스펙이나 테마 파일에서 찾을 수 있게 한다 */
export const sourceText = (source: ValueSource) => ({
	owner: OWNERS[source.kind], tokens: 'tokens' in source ? source.tokens : [], computed: 'tokens' in source && !source.exact
});

/** 테마가 정한 길이와 견준 글. 같으면 그 사실만 적는다 */
export const themeText = ({ drawn, theme }: Guide): string =>
	theme === null ? '읽을 수 없음' : Math.abs(drawn - theme) <= 0.5 ? '같음' : px(theme);

export type GuideRow = { id: string; label: string; value: string; theme: string };

export function guideRows({ margins, title, columns }: Inspection['guides']): GuideRow[] {
	const rows: GuideRow[] = [];
	const row = (id: string, label: string, guide: Guide) => rows.push({ id, label, value: px(guide.drawn), theme: themeText(guide) });
	if (margins) {
		row('top', '위 여백', margins.top);
		row('right', '오른쪽 여백', margins.right);
		row('bottom', '아래 여백', margins.bottom);
		row('left', '왼쪽 여백', margins.left);
	}
	if (title?.baselines.length) rows.push({ id: 'baseline', label: '제목 기준선', value: title.baselines.map(px).join(', '), theme: '–' });
	if (columns) {
		rows.push({ id: 'columns', label: `${columns.tracks.length}단의 폭`, value: columns.tracks.map(({ w }) => px(w)).join(', '), theme: '–' });
		row('gap', '단 간격', columns.gap);
	}
	return rows;
}

/** 같은 것을 가리키는지. 테마나 덱 설정이 바뀌어 다시 그려도 차례와 글은 그대로다 */
export const isSameElement = (a: { name: string; text: string }, b: { name: string; text: string }): boolean => a.name === b.name && a.text === b.text;

/** 마우스가 가리키는 요소의 차례. 무대가 누른 점에서 고르는 것과 같이 작은 글부터 고른다 */
export function elementUnder(elements: Inspection['elements'], { x, y }: { x: number; y: number }): number {
	let found = -1;
	const rank = (at: number) => elements[at].box.w * elements[at].box.h + (elements[at].text ? 0 : 1e9);
	for (const [at, { box }] of elements.entries()) {
		if (!box.w || !box.h || x < box.x || y < box.y || x > box.x + box.w || y > box.y + box.h) continue;
		if (found < 0 || rank(at) <= rank(found)) found = at;
	}
	return found;
}
