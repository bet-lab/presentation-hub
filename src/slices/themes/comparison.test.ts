/** 같은 두 테마의 배치, 편집할 판과 바뀐 칸, 비교 입력의 경계를 고정한다. */
import { expect, it } from 'vitest';
import { catalogOf, changed, comparison, confirmed, judgement, readTheme } from './comparison.client.ts';
import { built, readPositions } from './comparison.wire.ts';
import { editMeta, legacyTheme, themePath, type ThemeMeta } from './theme.wire.ts';

const vocabulary = { v: 1 as const, like: ['여백'], dislike: ['가독성'] };
const paper: ThemeMeta = {
	...legacyTheme('paper'), set: 'reading', status: 'candidate',
	sources: [{ item: 'site-paper', took: '제목' }],
	reinterpret: [{ from: '두 단', how: 'take', ours: '두 단', why: '열이 맞는다' }]
};
const plain = legacyTheme('default');
const night = { ...paper, id: 'night' };
const other = { ...paper, id: 'ink', set: 'writing' };
const themes = [paper, night, other, plain];

it('격자는 내용 테마를 모두, 나란히는 고른 두 행을 원래 순서로 보인다', () => {
	expect(comparison(themes, new URLSearchParams()).rows).toEqual([paper, night, other]);
	for (const first of themes) {
		for (const second of themes.filter((theme) => theme !== first)) {
			const a = comparison(themes, new URLSearchParams({ theme: first.id, other: second.id, view: 'pair' }));
			const b = comparison(themes, new URLSearchParams({ theme: second.id, other: first.id, view: 'pair' }));
			expect(a.selected).toBe(first);
			expect(a.other).toBe(second);
			expect(a.rows).toHaveLength(2);
			expect(a.rows).toEqual(b.rows);
		}
	}
});

it('묶음을 벗어난 선택과 없는 id는 보이는 테마 안에서 결정하고 기본 테마도 연다', () => {
	const filtered = comparison(themes, new URLSearchParams('set=reading&theme=ink&other=unknown&view=pair'));
	expect(filtered.rows).toEqual([paper, night]);
	expect(filtered.selected).toBe(paper);
	expect(comparison([plain], new URLSearchParams('view=pair')).rows).toEqual([plain]);
	expect(comparison(themes, new URLSearchParams('theme=default')).selected).toBe(plain);
});

it('저장 대상의 이름, 까닭, 중복과 쓰기 권한을 읽은 판으로 확인한다', () => {
	const data = { themes, reasons: vocabulary, issues: [], decks: [], writable: true };
	expect(catalogOf(data).writable).toBe(true);
	const issue = { file: 'themes/bad/theme.json', path: '/id', rule: 'theme-id', message: '이름 오류' };
	expect(catalogOf({ ...data, issues: [issue] }).writable).toBe(false);
	expect(() => catalogOf({ ...data, themes: [...themes, paper] })).toThrow();
	expect(readTheme('night', paper, vocabulary)).toBeNull();
	expect(readTheme('paper', { ...paper, marks: { like: true, reasons: ['가독성'] } }, vocabulary)).toBeNull();
});

it('메모만 고친 초안은 다른 창에서 바꾼 상태와 판정을 보내지 않는다', () => {
	const first = judgement(paper);
	expect(changed(paper, first)).toBeNull();
	expect(changed(paper, { ...first, note: '판독' })).toEqual({ marks: { note: '판독' } });
	expect(changed(paper, { ...first, status: 'retired' })).toEqual({ status: 'retired' });
});

it('판정 전이별로 파일 편집기와 같은 까닭을 보이고 반전하면 앞 까닭을 버린다', () => {
	for (const like of [null, true, false]) {
		const base = { ...paper, marks: { like, reasons: like === true ? ['여백'] : like === false ? ['가독성'] : [] } };
		for (const next of [null, true, false]) {
			const words = next === true ? ['여백'] : next === false ? ['가독성'] : [];
			const draft = changed(base, { ...judgement(base), like: next, reasons: words, note: '새 메모' });
			const parsed = editMeta(themePath(base.id) ?? '', base, draft, vocabulary);
			expect(parsed.ok).toBe(true);
			if (!parsed.ok) continue;
			expect(judgement(base, draft)).toEqual(judgement(base, parsed.value));
			expect(judgement(base, draft).reasons).toEqual(like !== null && next !== like ? [] : words);
		}
	}
});

it('빌드 실패·잘못된 세대·자리 수는 화면의 현재 판을 대체할 수 없다', () => {
	const input = { generation: 'a', input: 'x', stops: 8, canvas: { w: 1280, h: 720 } };
	expect(readPositions(input)).toEqual(input);
	for (const stops of [-1, 1.2, '4', null]) expect(() => readPositions({ ...input, stops })).toThrow();
	expect(built('{"ok":true,"generation":"a"}')).toBe('a');
	for (const signal of ['{"ok":false,"generation":"a"}', '{', 'null']) expect(built(signal)).toBeNull();
});

it('새 판이 메모만 같고 판정이나 상태가 다르면 응답을 잃은 저장으로 확정하지 않는다', () => {
	const actual: ThemeMeta = { ...paper, status: 'adopted', marks: { like: true, reasons: ['여백'], note: '단위' } };
	expect(confirmed(actual, { marks: { note: '단위' } })).toBe(true);
	expect(confirmed(actual, { marks: { note: '단위', like: false } })).toBe(false);
	expect(confirmed(actual, { marks: { note: '단위', reasons: [] } })).toBe(false);
	expect(confirmed(actual, { marks: { note: '단위' }, status: 'retired' })).toBe(false);
});
