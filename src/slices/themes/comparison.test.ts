/** 같은 두 테마의 배치, 편집할 판과 바뀐 칸, 비교 입력의 경계를 고정한다. */
import { expect, it } from 'vitest';
import { applyRefusal, catalogOf, changed, comparison, confirmed, judgement, readTheme, shelved, themeSubmission } from './comparison.client.ts';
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

it('고른 덱이 쓰는 테마는 기본 테마이거나 묶음 밖이어도 격자의 맨 위에 두고, 나란히의 상대로 먼저 고른다', () => {
	expect(comparison(themes, new URLSearchParams(), undefined, 'ink').rows).toEqual([other, paper, night]);
	expect(comparison(themes, new URLSearchParams(), undefined, 'default').rows).toEqual([plain, paper, night, other]);
	const outside = new URLSearchParams('set=reading');
	expect(comparison(themes, outside, undefined, 'ink').rows).toEqual([other, paper, night]);
	expect(comparison(themes, outside, undefined, 'ink').selected).toBe(paper);
	expect(comparison(themes, new URLSearchParams('set=reading&theme=ink'), undefined, 'ink').selected).toBe(other);
	const pair = comparison(themes, new URLSearchParams('view=pair&theme=night'), undefined, 'default');
	expect(pair.other).toBe(plain);
	expect(pair.rows).toEqual([night, plain]);
	expect(comparison(themes, new URLSearchParams('view=pair&theme=night&other=ink'), undefined, 'default').other).toBe(other);
	expect(comparison(themes, new URLSearchParams(), undefined, 'gone').rows).toEqual([paper, night, other]);
});

it('덱의 테마를 바꿔도 화면을 연 때 쓰던 테마가 맨 위에 남고, 바꾼 테마는 기본 테마이거나 묶음 밖이어도 보인다', () => {
	const rows = (query: string, using: string, lead: string) => comparison(themes, new URLSearchParams(query), undefined, using, lead).rows;
	expect(rows('', 'night', 'ink')).toEqual([other, paper, night]);
	expect(rows('set=reading', 'night', 'ink')).toEqual([other, paper, night]);
	expect(rows('theme=paper&other=night', 'default', 'ink')).toEqual([other, paper, night, plain]);
	expect(rows('view=pair&theme=paper&other=night', 'night', 'ink')).toEqual([paper, night]);
});

it('자동 선택의 앞에 후보가 끼면 주소에 원래 대상을 남기고, 직접 고른 테마와 뒤로 간 주소는 우선한다', () => {
	const initial = new URLSearchParams();
	const first = comparison([paper, night, plain], initial);
	expect(first.replaceTheme).toBeUndefined();
	const added = comparison([other, paper, night, plain], initial, first.selected?.id);
	expect(added.selected).toBe(paper);
	expect(added.replaceTheme).toBe(paper.id);
	const back = new URLSearchParams({ theme: night.id });
	expect(comparison(themes, back, paper.id).selected).toBe(night);
	expect(comparison(themes, back, paper.id).replaceTheme).toBeUndefined();
	const removed = comparison([other, paper, plain], back, paper.id);
	expect(removed.selected).toBe(other);
	expect(removed.replaceTheme).toBe(other.id);
	expect(comparison([other, plain], initial, paper.id).selected).toBe(other);
	expect(comparison([], back).replaceTheme).toBeUndefined();
});

it('사용하지 않는 테마는 뒤에 두고 먼저 고르지 않지만, 직접 고르거나 덱이 쓰면 비교한다', () => {
	const retired: ThemeMeta = { ...paper, id: 'retired', status: 'retired' };
	const listed = shelved([retired, paper, night, plain], new Set(['retired']));
	expect(listed.map(({ id }) => id)).toEqual(['paper', 'night', 'default', 'retired']);
	// 연 뒤에 상태를 바꿔도 자리는 그대로다. 처음 고르는 테마는 지금 상태로 정한다.
	expect(shelved([{ ...night, status: 'retired' }, paper], new Set())[0].id).toBe('night');
	expect(comparison([{ ...night, status: 'retired' }, paper, plain], new URLSearchParams()).selected).toBe(paper);

	// 혼합 덱에서는 두 언어를 지원하는 테마가 먼저다. 사용하지 않는 테마는 두 언어를 지원해도 뒤다
	const mixed = shelved([retired, paper, night, plain], new Set(['retired']), new Set(['night', 'retired']));
	expect(mixed.map(({ id }) => id)).toEqual(['night', 'paper', 'default', 'retired']);
	expect(comparison(mixed, new URLSearchParams(), undefined, 'paper').rows.map(({ id }) => id)).toEqual(['paper', 'night', 'retired']);

	const first = comparison(listed, new URLSearchParams());
	expect([first.selected, first.other]).toEqual([paper, night]);
	expect(first.rows.at(-1)).toBe(retired);
	expect(comparison([retired, plain], new URLSearchParams()).selected).toBe(plain);
	expect(comparison([retired, plain], new URLSearchParams('theme=default&view=pair')).other).toBe(retired);
	expect(comparison([retired, paper, plain], new URLSearchParams('theme=paper&view=pair')).other).toBe(plain);
	expect(comparison([retired], new URLSearchParams()).selected).toBe(retired);
	expect(comparison(listed, new URLSearchParams('theme=retired')).selected).toBe(retired);
	expect(comparison(listed, new URLSearchParams(), undefined, 'retired').rows[0]).toBe(retired);
});

it('사용하지 않는 테마만 적용을 막고 까닭을 준다', () => {
	expect(applyRefusal({ ...paper, status: 'retired' })).toContain('사용 안 함');
	expect([applyRefusal(paper), applyRefusal(plain)]).toEqual(['', '']);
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
	expect(readPositions({ ...input, title: '견본', slideStops: [1, 1, 1, 1, 1, 3] })).toEqual({
		...input, title: '견본', slideStops: [1, 1, 1, 1, 1, 3]
	});
	expect(readPositions({ ...input, slideStops: [] })).toEqual({ ...input, slideStops: [] });
	expect(readPositions({ ...input, slideStops: null })).toEqual({ ...input, slideStops: null });
	for (const stops of [-1, 1.2, '4', null]) expect(() => readPositions({ ...input, stops })).toThrow();
	for (const slideStops of [[0, 8], [-1, 9], [1.5, 6.5], 'bad', {}]) {
		expect(() => readPositions({ ...input, slideStops })).toThrow();
	}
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

it.each([true, false])('반대 판정 위에는 먼저 판정만 쓰고 다음 저장에서 고른 까닭을 보낸다 (%s)', (like) => {
	const reasons = like ? ['여백'] : ['가독성'];
	const other: ThemeMeta = {
		...paper, status: 'retired', marks: { like: !like, reasons: like ? ['가독성'] : ['여백'], note: '다른 창' }
	};
	const draft = { marks: { like, reasons } };
	const first = themeSubmission(paper, other, draft);
	expect(first.split).toBe(true);
	expect(first.send).toEqual({ marks: { like, reasons: [] } });
	const written = editMeta(themePath(other.id) ?? '', other, first.send, vocabulary);
	expect(written.ok).toBe(true);
	if (!written.ok) return;
	const read = { ...other, ...written.value };
	expect(read.marks).toEqual({ like, reasons: [], note: '다른 창' });
	expect(confirmed(read, draft)).toBe(false);
	const next = themeSubmission(paper, read, draft);
	expect(next.split).toBe(false);
	expect(next.send).toEqual({ marks: { reasons } });
});

it('까닭만 고른 초안도 원래 방향에 묶고, 최신 메모와 상태는 건드리지 않는다', () => {
	const base = { ...paper, marks: { like: true } };
	const other: ThemeMeta = { ...paper, status: 'adopted', marks: { like: false, note: '먼저 저장' } };
	const draft = { marks: { reasons: ['여백'] } };
	expect(themeSubmission(base, other, draft).send).toEqual({ marks: { like: true, reasons: [] } });
	expect(themeSubmission(base, paper, draft).send).toEqual({ marks: { like: true, reasons: ['여백'] } });
	expect(themeSubmission(base, { ...base, marks: { like: true, reasons: ['여백'] } }, draft).send).toBeNull();
	expect(themeSubmission(base, other, { marks: { note: '내 메모' } }).send).toEqual({ marks: { note: '내 메모' } });
});

it('기존 판정의 정상 반전과 해제에는 이전 까닭을 복구하지 않는다', () => {
	const base = { ...paper, marks: { like: true, reasons: ['여백'] } };
	for (const like of [false, null]) {
		const draft = { marks: { like, reasons: [] } };
		const plan = themeSubmission(base, base, draft);
		expect(plan.split).toBe(false);
		expect(plan.send).toEqual(draft);
	}
});

it('204 뒤 다시 읽은 판정 방향과 직접 고친 칸을 확인하고, 다른 창이 쓴 나머지 칸은 채택한다', () => {
	const theirs: ThemeMeta = { ...paper, marks: { like: false, reasons: ['가독성'] } };
	const mine = { marks: { like: true, reasons: ['여백'], note: '쓰는 중' } };
	const first = themeSubmission(paper, theirs, mine);
	const actual: ThemeMeta = { ...paper, status: 'retired', marks: { like: true, reasons: [], note: '다른 창' } };
	expect(first.matches(theirs)).toBe(false);
	expect(first.matches(actual)).toBe(true);
	expect(first.remaining(actual)).toEqual({ marks: { reasons: ['여백'], note: '쓰는 중' } });
	const last = themeSubmission(actual, actual, { marks: { reasons: ['여백'] } });
	expect(last.matches({ ...actual, marks: { like: false, reasons: ['여백'] } })).toBe(false);
	expect(last.matches({ ...actual, marks: { like: true, reasons: ['여백'], note: '최신 메모' } })).toBe(true);
});
