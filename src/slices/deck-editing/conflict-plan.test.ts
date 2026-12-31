/** 사람이 합치기를 열었을 때의 선택 범위와 저장될 덱을 세 판의 원문으로 대조한다. */
import { describe, expect, it } from 'vitest';
import { planConflict, type MergePlan, type MergeSide } from './conflict-plan.client.ts';
import { mergeDecks } from './deck-merge.client.ts';
import type { DeckJson, SegmentJson, TakeJson } from './format.wire.ts';
import { takeLook, usedId, useTakes, type TakeCode } from './takes.client.ts';

const now = 'a'.repeat(40);
const then = 'b'.repeat(40);
const code: TakeCode = { commit: now, sceneOf: ({ scene, at }) => at ? scene + '@' + at : scene };

/** 같은 id를 제목만 달리해 고친다. */
const slide = (id: string, title = id): SegmentJson => ({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [] });
/** 덱의 나머지 설정은 같게 두고 시험할 설정만 바꾼다. */
const deck = (segments: SegmentJson[], settings: Partial<DeckJson> = {}): DeckJson =>
	({ v: 1, id: 'demo', canvas: { w: 1280, h: 720 }, title: '발표', theme: 'default', segments, ...settings });
/** 한 글자가 한 장이고 대문자는 같은 id의 편집이다. */
const row = (letters: string) => deck([...letters].map((letter) => slide(letter.toLowerCase(), letter)));
/** 둘째 버전에는 옛 장면과 필요하면 짝을 둔다. */
function versions(id: string, pair?: string): SegmentJson {
	return { ...slide(id), takes: [
		{ id: 'a', use: true, name: '맨 처음', made: '2026-12-01' },
		{ ...slide('b'), at: then, name: '그림', ...(pair && { pair }) },
		{ ...slide('c'), name: '사진' }
	] };
}
/** 실제 버전 고르기와 같은 동작으로 한쪽 판을 만든다. */
function select(from: DeckJson, take = 'b', draw = code): DeckJson {
	const segments = useTakes(from.segments, from.segments[0].id, take, draw);
	if ('refused' in segments) throw new Error(segments.refused);
	return { ...from, segments };
}
/** 지금 후보의 모든 충돌에 같은 쪽을 고른 결과를 읽는다. */
const choose = (plan: MergePlan, side: MergeSide) => plan.resolve(new Map(plan.choices.map(({ key }) => [key, side])));

describe('버전 선택과 편집', () => {
	const base = deck([versions('x')]);
	const mine = select(base);
	const updated = deck([{
		...base.segments[0], notes: '앞 버전 노트',
		takes: base.segments[0].takes?.map((take): TakeJson => take.id === 'b' && !take.use
			? { ...take, name: '새 그림', why: '다시 그림', props: { title: '새 글' } } : take)
	}]);

	it('선택한 버전의 새 글·이름·메모·장면과 물러난 버전의 노트를 모두 살리고 자동 저장 기준은 유지한다', () => {
		const original = JSON.stringify([base, mine, updated]);
		expect(mergeDecks(base, mine, updated)).toBeNull();
		for (const [one, other] of [[mine, updated], [updated, mine]]) {
			const plan = planConflict(base, one, other, code);
			expect(plan.choices).toEqual([]);
			expect(plan.combined).toEqual(['x']);
			const result = plan.resolve(new Map());
			expect(result).toEqual(select(updated));
			expect(result?.segments[0]).toMatchObject({
				scene: 'title@' + then, props: { title: '새 글' },
				takes: [{ id: 'a', at: now, notes: '앞 버전 노트' }, { id: 'b', use: true, why: '다시 그림' }, { id: 'c' }]
			});
		}
		expect(JSON.stringify([base, mine, updated])).toEqual(original);
	});

	it('서로 다른 버전을 고르면 어느 쪽을 골라도 다른 곳에서 고친 각 버전의 내용이 남는다', () => {
		const theirs = select(updated, 'c');
		const plan = planConflict(base, mine, theirs, code);
		expect(plan.choices.map(({ ids }) => ids)).toEqual([['x']]);
		expect(plan.resolve(new Map())).toBeNull();
		for (const side of ['mine', 'theirs'] as const) {
			const result = choose(plan, side)?.segments[0];
			expect([result]).toEqual(plan.choices[0][side]);
			expect(result && usedId(result)).toBe(side === 'mine' ? 'b' : 'c');
			expect(result && takeLook(result, 'a')?.notes).toBe('앞 버전 노트');
			expect(result && takeLook(result, 'b')?.props).toEqual({ title: '새 글' });
		}
	});

	it('원래 짝을 함께 바꾼 선택을 짝의 최신 내용에 그대로 얹는다', () => {
		const paired = deck([versions('x', '사진'), versions('y', '사진')]);
		const edited = deck([paired.segments[0], { ...paired.segments[1], notes: '보존' }]);
		const plan = planConflict(paired, select(paired), edited, code);
		expect(plan.resolve(new Map())).toEqual(select(edited));
		expect(plan.choices).toEqual([]);
		expect(plan.combined).toContain('y');
	});

	it('짝이 더해졌거나 고른 버전이 사라졌거나 같은 선택을 재현할 수 없으면 원본을 놓고 묻는다', () => {
		const changed = { ...mine.segments[0], notes: '내가 더 고침' };
		const missing = deck([{ ...base.segments[0], takes: base.segments[0].takes?.filter(({ id }) => id !== 'b') }]);
		for (const [local, outside] of [[mine, missing], [deck([changed]), updated],
			[mine, deck([versions('x', '새 짝'), versions('y', '새 짝')])], [select(base, 'b', { ...code, commit: then }), updated]]) {
			const plan = planConflict(base, local, outside, code);
			expect(plan.resolve(new Map())).toBeNull();
			expect(choose(plan, 'mine')).toEqual(local);
			expect(choose(plan, 'theirs')).toEqual(outside);
		}
	});
});

describe('고를 항목과 합친 결과', () => {
	it('겹친 두 장과 설정만 물어보고 다른 장의 편집, 추가, 삭제와 이동까지 보존한다', () => {
		const base = row('abcdef');
		const mine = { ...row('BAcDefx'), title: '내 제목', pageFrame: true };
		const theirs = deck([slide('a', '다른 A'), slide('b', '다른 B'), slide('c', 'C'), slide('d'), slide('f')], { title: '다른 제목', theme: 'blue' });
		const plan = planConflict(base, mine, theirs, code);
		expect(plan.choices.map(({ ids, setting }) => setting ?? ids.join()).sort()).toEqual(['a', 'b', 'title']);
		const picks = new Map<string, MergeSide>();
		for (const { key, ids, setting } of plan.choices) {
			expect(plan.resolve(picks)).toBeNull();
			picks.set(key, ids.includes('a') || setting === 'title' ? 'theirs' : 'mine');
		}
		expect(plan.resolve(picks)).toEqual(deck([slide('b', 'B'), slide('a', '다른 A'), slide('c', 'C'), slide('d', 'D'), slide('f'), slide('x')],
			{ title: '다른 제목', pageFrame: true, theme: 'blue' }));
	});

	it('한쪽만 지운 장을 고칠 때 삭제를 택해도 다른 장의 편집은 남는다', () => {
		const plan = planConflict(row('abc'), row('Ac'), row('aBC'), code);
		expect(plan.choices).toMatchObject([{ ids: ['b'], mine: [], theirs: [slide('b', 'B')] }]);
		expect(choose(plan, 'mine')).toEqual(row('AC'));
		expect(choose(plan, 'theirs')).toEqual(row('ABC'));
	});

	it('이어진 장은 한 묶음으로 고르며 그 밖의 노트는 어느 쪽에도 남는다', () => {
		const a = { ...slide('a'), part: '연결' };
		const b = { ...slide('b'), part: '연결' };
		const c = slide('c');
		const edited = { ...c, notes: '밖' };
		const plan = planConflict(deck([a, b, c]), deck([{ ...a, notes: '내 앞' }, b, c]), deck([a, { ...b, notes: '뒤' }, edited]), code);
		expect(plan.choices.map(({ ids }) => ids)).toEqual([['a', 'b']]);
		expect(choose(plan, 'mine')).toEqual(deck([{ ...a, notes: '내 앞' }, b, edited]));
		expect(choose(plan, 'theirs')).toEqual(deck([a, { ...b, notes: '뒤' }, edited]));
	});

	it.each([
		['양쪽에서 차례를 다르게 바꿈', row('bac'), row('acb')],
		['옮긴 장을 삭제함', row('bac'), row('ac')],
		['같은 자리에 서로 다른 장을 추가함', row('axbc'), row('aybc')],
		['비율 변경과 다른 곳의 편집', deck(row('abc').segments, { canvas: { w: 1280, h: 800 } }), row('abC')],
		['테마와 덱 글자', deck(row('abc').segments, { theme: 'dark' }), deck(row('abc').segments, { type: { scale: 1.3 } })]
	] as const)('%s — 모호한 까닭을 알리고 저장하지 않는다', (_, mine, theirs) => {
		const plan = planConflict(row('abc'), mine, theirs, code);
		expect(plan.blocked).toMatch(/[가-힣]/);
		expect(choose(plan, 'mine')).toBeNull();
	});
});

it('다른 충돌에서 고른 항목이 섞이면 현재 항목을 모두 골랐어도 거절한다', () => {
	const plan = planConflict(row('a'), row('A'), deck([slide('a', '밖')]), code);
	expect(plan.resolve(new Map([[plan.choices[0].key, 'mine'], ['옛 항목', 'theirs']]))).toBeNull();
});

it('서로 다른 버전을 골라 각각 새로 고친 경우, 선택한 쪽과 상관없이 두 버전의 수정과 장면 고정을 보존한다', () => {
	const base = deck([versions('x')]);
	const mine = deck([{ ...select(base).segments[0], notes: '바꾼 그림 설명' }]);
	const theirs = deck([{ ...select(base, 'c').segments[0], notes: '바꾼 사진 설명' }]);
	const plan = planConflict(base, mine, theirs, code);
	expect(plan.choices).toHaveLength(1);
	for (const side of ['mine', 'theirs'] as const) {
		const result = choose(plan, side)?.segments[0];
		expect(result && usedId(result)).toEqual(side === 'mine' ? 'b' : 'c');
		expect(result && takeLook(result, 'b')).toMatchObject({ notes: '바꾼 그림 설명', scene: 'title@' + then });
		expect(result && takeLook(result, 'c')?.notes).toBe('바꾼 사진 설명');
	}
});

it('두 판에서 버전만 다르게 고른 경우에는 각 판에서 쓰지 않던 장면의 원래 커밋이 남는다', () => {
	const base = deck([versions('x')]);
	const draw: TakeCode = { commit: now, sceneOf: ({ scene }) => scene };
	const mine = select(base, 'c', draw);
	const theirs = select(base, 'b', draw);
	const plan = planConflict(base, mine, theirs, draw);
	expect(choose(plan, 'mine')).toEqual(mine);
	expect(choose(plan, 'theirs')).toEqual(theirs);
});

it('버전을 여러 번 골라 중간 버전의 장면 기록까지 갱신됐어도 최신 노트와 이름이 남는다', () => {
	const base = deck([versions('x')]);
	const updated = deck([{
		...base.segments[0], notes: '첫 버전',
		takes: base.segments[0].takes?.map((take): TakeJson =>
			take.id === 'b' && !take.use ? { ...take, name: '최신 버전', notes: '둘째 버전' } : take)
	}]);
	for (const draw of [code, { ...code, sceneOf: ({ scene }: { scene: string }) => scene }]) {
		for (const last of ['a', 'c']) {
			const mine = select(select(base, 'b', draw), last, draw);
			const plan = planConflict(base, mine, updated, draw);
			expect(plan.combined).toEqual(['x']);
			expect(plan.resolve(new Map())).toEqual(select(select(updated, 'b', draw), last, draw));
		}
	}
});

it('여러 장에서 편집과 삭제가 겹치면 고른 판의 장과 따로 바꾼 장을 원래 차례로 하나씩 담는다', () => {
	// 씨앗을 고정해 같은 순서로 편집과 삭제를 뽑는다.
	let state = 7;
	const next = () => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return state >>> 30;
	};
	for (let trial = 0; trial < 300; trial++) {
		const base = row('abcdefghi');
		const mine = deck([]);
		const theirs = deck([]);
		const expected = deck([]);
		const choices = new Map<string, MergeSide>();
		for (const old of base.segments) {
			const left = next();
			const right = next();
			const local = left === 0 ? old : left === 1 ? undefined : slide(old.id, '나');
			const outside = right === 0 ? old : right === 1 ? undefined : slide(old.id, '밖');
			if (local) mine.segments.push(local);
			if (outside) theirs.segments.push(outside);
			const conflict = left && right && local !== outside;
			const side = next() < 2 ? 'mine' : 'theirs';
			if (conflict) choices.set(old.id, side);
			const selected = conflict ? side === 'mine' ? local : outside : left ? local : outside;
			if (selected) expected.segments.push(selected);
		}
		const plan = planConflict(base, mine, theirs, code);
		expect(plan.choices.map(({ ids }) => ids), '시도 ' + trial).toEqual([...choices.keys()].map((id) => [id]));
		const picks = new Map<string, MergeSide>();
		for (const { key, ids } of plan.choices) picks.set(key, choices.get(ids[0]) ?? 'mine');
		expect(plan.resolve(picks), '시도 ' + trial).toEqual(expected);
	}
});

it('양쪽에서 고른 버전만 편집할 때 기존 노트를 지운 것도 두 후보에 반영한다', () => {
	const original = versions('x');
	const base = deck([{ ...original, takes: original.takes?.map((take): TakeJson => take.use ? take : { ...take, notes: '원래 노트' }) }]);
	const mine = select(base);
	delete mine.segments[0].notes;
	const theirs = deck([{ ...select(base, 'c').segments[0], notes: '새 노트' }]);
	const plan = planConflict(base, mine, theirs, code);
	expect(plan.choices[0].selectionOnly).toBe(true);
	for (const side of ['mine', 'theirs'] as const) {
		const row = choose(plan, side)?.segments[0];
		expect(row && takeLook(row, 'b')?.notes).toBeUndefined();
		expect(row && takeLook(row, 'c')?.notes).toEqual('새 노트');
	}
});

it('덱 전체 글자 선택에는 읽을 수 있는 크기와 기본값 복귀를 구분해 표시한다', () => {
	const original = deck([], { type: { scale: 1.2 } });
	const plan = planConflict(original, deck([], { type: { scale: 1.1 } }), deck([]), code);
	expect(plan.choices).toMatchObject([{ setting: 'type', mineValue: '크기 110%', theirsValue: '기본값' }]);
	expect(choose(plan, 'theirs')).not.toHaveProperty('type');
});

it('구역·발표 구성·바닥글 충돌에는 두 쪽의 이름과 값을 적는다', () => {
	const value = (name: string) => deck([slide('a', '결론')], {
		sections: [{ id: 'a', name }, { id: 'b', name: '끝' }], runs: [{ id: 'r', name, segments: ['a'] }], footer: { text: name, date: '겨울' }
	});
	const plan = planConflict(deck([]), value('하나'), value('둘'), code);
	expect(plan.choices).toMatchObject([
		{ label: '구역', mineValue: '하나, 끝', theirsValue: '둘, 끝' },
		{ label: '발표 구성', mineValue: '하나 (1번 결론)', theirsValue: '둘 (1번 결론)' },
		{ label: '바닥글', mineValue: '하나 · 겨울', theirsValue: '둘 · 겨울' }
	]);
});

describe('발표 제외와 다른 곳의 편집', () => {
	for (const [name, ids, linked] of [
		['한 장', ['a'], false], ['이어진 장의 한 조각', ['a'], true], ['여러 장', ['a', 'c'], false]
	] as const) {
		it(name + '을 제외하고 다른 장이 충돌해도 제외와 바깥 제목은 함께 남는다', () => {
			const pair = linked ? { part: '연결' } : {};
			const base = deck([{ ...slide('a'), ...pair }, slide('b'), { ...slide('c'), ...pair }]);
			const mine = deck(base.segments.map((s) => s.id === 'b' ? slide('b', '내 글') :
				ids.some((id) => s.id === id) ? { ...s, skip: true } : s));
			const theirs = deck([{ ...slide('a', '새 글'), ...pair }, slide('b', '바깥 글'), { ...slide('c', '새 글'), ...pair }]);
			for (const [left, right] of [[mine, theirs], [theirs, mine]]) {
				const plan = planConflict(base, left, right, code);
				expect(plan.choices.map(({ ids }) => ids)).toEqual([['b']]);
				for (const side of ['mine', 'theirs'] as const) {
					const chosen = side === 'mine' ? left : right;
					expect(choose(plan, side)).toEqual(deck(theirs.segments.map((s, i) => s.id === 'b' ? chosen.segments[i] :
						ids.some((id) => s.id === id) ? { ...s, skip: true } : s)));
				}
			}
		});
	}
});

it('한 발표 구성의 순서가 충돌해도 나머지 두 구성에 한 편집은 양쪽에 남긴다', () => {
	const runs = ['공통', '왼쪽', '오른쪽'].map(name => ({ id: name, name, segments: ['a'] }));
	const base = deck([slide('a'), slide('b')], { runs });
	const left = { ...runs[1], name: '요약' };
	const right = { ...runs[2], name: '상세' };
	const mine = { ...base, runs: [{ ...runs[0], segments: ['b', 'a'] }, left, runs[2]] };
	const theirs = { ...base, runs: [{ ...runs[0], segments: ['a', 'b'] }, runs[1], right] };
	const plan = planConflict(base, mine, theirs, code);
	expect(plan.choices).toHaveLength(1);
	expect(choose(plan, 'mine')?.runs).toEqual([mine.runs[0], left, right]);
	expect(choose(plan, 'theirs')?.runs).toEqual([theirs.runs[0], left, right]);
});
