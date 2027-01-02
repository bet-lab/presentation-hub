/** 편집 중 갈라진 세 판에서 사람이 고를 구간과 덱 설정을 찾는다. */
import { segmentTitle } from './segment-title.wire.ts';
import { settingName } from './deck-difference.wire.ts';
import { compareForMerge, connected, joinedSections, mergeRuns, pick, sectionNames } from './deck-merge.client.ts';
import { canonical } from './edit.values.ts';
import type { DeckJson, SegmentJson } from './format.wire.ts';
import { kept, labelOf, lookOf, usedId, useTakes, type TakeCode } from './takes.client.ts';

/** 한 항목을 고를 때 기준으로 삼는 판. */
export type MergeSide = 'mine' | 'theirs';

/** 한 번에 고를 구간이나 설정. 각 쪽에는 고른 뒤 실제로 남을 구간만 담는다. */
export type MergeChoice = {
	key: string; ids: string[]; setting?: string; label?: string;
	mine: SegmentJson[]; theirs: SegmentJson[]; mineValue?: string; theirsValue?: string;
	/** 버전별 내용은 두 후보에 모두 남고 쓸 버전만 다르다. */
	selectionOnly?: boolean;
};

/** 양쪽을 함께 담은 구간과 사람이 고를 항목. 고를 수 없거나 덜 골랐으면 덱을 내지 않는다. */
export type MergePlan = {
	choices: MergeChoice[]; combined: string[]; blocked?: string;
	resolve(picks: ReadonlyMap<string, MergeSide>, detached?: number[]): DeckJson | null;
};

/** 원문 한쪽을 선택하는 것 외에는 안전한 배치가 없다. */
const blocked = (message: string): MergePlan => ({ choices: [], combined: [], blocked: message, resolve: () => null });

/** 같은 짝을 이룬 버전인지 대조한다. 짝이 없는 버전의 추가나 이름 변경은 가리지 않는다. */
const pairs = (rows: SegmentJson[]) => rows.map(({ takes = [] }) =>
	takes.flatMap(({ id, pair }) => pair === undefined ? [] : [[id, pair]]));

/**
 * 한쪽의 편집 전부가 버전을 고른 것인지 원래 연산을 되풀이해 확인한 뒤, 다른 쪽의 최신 내용 위에서 다시 고른다.
 * 둘이 고른 버전이 다르면 최신 내용을 담은 두 후보를 돌려준다. 짝이나 장면 고정이 달라 선택을 재현할 수 없으면 추측하지 않는다.
 */
function replaySelection(base: SegmentJson[], chosen: SegmentJson[], other: SegmentJson[], code: TakeCode) {
	const ids = (rows: SegmentJson[]) => rows.map(({ id }) => id);
	if (canonical(ids(base)) !== canonical(ids(chosen)) || canonical(ids(base)) !== canonical(ids(other))) return null;
	if (canonical(pairs(base)) !== canonical(pairs(other))) return null;
	// 여러 번 골랐으면 중간 버전의 장면 고정도 바뀔 수 있다. 후보 순서를 되풀이해 원문 전체가 같을 때만 인정한다.
	const wanted = chosen.flatMap((row, index) => {
		const before = base[index];
		const visited = row.takes?.flatMap((take) => {
			const old = before.takes?.find(({ id }) => id === take.id);
			return old && !old.use && !take.use && canonical(old) !== canonical(take) ? [take.id] : [];
		}) ?? [];
		if (!visited.length && usedId(row) === usedId(before)) return [];
		return [...visited, usedId(row)].map((take) => ({ id: row.id, take }));
	});
	if (!wanted.length) return null;
	for (const [index, row] of base.entries()) {
		if (row.part !== undefined || other[index].part !== undefined) return null;
		if (usedId(other[index]) !== usedId(row) && !other[index].takes?.some(({ id }) => id === usedId(row))) return null;
	}
	/** 짝을 따로 조립하지 않고 편집기가 쓰는 연산으로 바꾼다. */
	function apply(rows: SegmentJson[]) {
		for (const { id, take } of wanted) {
			const next = useTakes(rows, id, take, code);
			if ('refused' in next) return null;
			rows = next;
		}
		return rows;
	}
	if (canonical(apply(base)) !== canonical(chosen)) return null;
	const result = apply(other);
	if (!result) return null;
	const different = other.some((row, index) => usedId(row) !== usedId(base[index]) && usedId(row) !== usedId(result[index]));
	return { result, different };
}

/**
 * 상대가 고른 버전만 고쳤다면 그 버전을 내 목록에도 남긴다. 양방향 모두 성공할 때만 쓴다.
 * 고르기만 한 버전은 다시 보관하면 원래 장면 커밋이 바뀔 수 있어 받은 목록을 그대로 둔다.
 */
function withOtherEdit(base: SegmentJson, mine: SegmentJson, other: SegmentJson, code: TakeCode) {
	const active = other.takes?.find((take) => take.use);
	if (!active || !mine.takes || active.id === usedId(base) || active.id === usedId(mine)) return null;
	const next = useTakes([base], base.id, active.id, code);
	if ('refused' in next) return null;
	const [selected] = next;
	if (canonical(selected) === canonical(other)) return mine;
	const label = selected.takes?.find((take) => take.use);
	if (label?.pair !== active.pair || selected.scene !== other.scene) return null;
	const takes = selected.takes?.map((take) => take.use ? active : take);
	if (canonical({ id: selected.id, section: selected.section, skip: selected.skip, ...lookOf(other), takes }) !== canonical(other)) return null;
	const changed = kept(labelOf(active), lookOf(other), code.commit);
	return { ...mine, takes: mine.takes.map((take) => take.id === active.id ? changed : take) };
}

/** 한 값이 빠졌을 때도 무엇이 남는지 설정 단위로 보여 준다. */
function settingValue(deck: DeckJson, key: string) {
	if (key === 'canvas') return deck.canvas.w + ' × ' + deck.canvas.h;
	if (key === 'pageFrame') return deck.pageFrame ? '표시' : '숨김';
	if (key === 'language') return deck.language ? { ko: '한국어', en: '영어', mixed: '혼합' }[deck.language] : '없음';
	if (key === 'runs') {
		const names = new Map(deck.segments.map((row, at) => [row.id, (at + 1) + '번 ' + segmentTitle(row, undefined)]));
		return deck.runs?.map(({ name, segments }) =>
			name + ' (' + segments.map(id => names.get(id) ?? '삭제된 슬라이드').join(', ') + ')').join(' · ') ?? '없음';
	}
	if (key === 'sections') return deck[key]?.map(({ name }) => name).join(', ') ?? '없음';
	if (key === 'footer') return [deck.footer?.text, deck.footer?.date].filter(Boolean).join(' · ') || '없음';
	if (key === 'type') {
		const { scale, title, body } = deck.type ?? {};
		const lines = [scale !== undefined && '크기 ' + Number((scale * 100).toFixed(10)) + '%'];
		if (title) lines.push(['제목', title.font, title.weight].filter(Boolean).join(' '));
		if (body) lines.push(['본문', body.font, body.weight].filter(Boolean).join(' '));
		return lines.filter(Boolean).join(' · ') || '기본값';
	}
	return String(Reflect.get(deck, key) ?? '없음');
}

/**
 * 합치기를 열었을 때만 세 판에서 고를 항목을 찾는다. 입력과 고른 결과는 바꾸지 않는다.
 * 모든 항목을 고른 뒤에도 호출자가 지금 세대의 장면과 덱 규칙으로 결과를 검사해야 한다.
 */
export function planConflict(base: DeckJson, mine: DeckJson, theirs: DeckJson, code: TakeCode): MergePlan {
	const runs = mergeRuns(base, mine, theirs);
	mine = { ...mine, runs: runs.mine };
	theirs = { ...theirs, runs: runs.theirs };
	const decks = [base, mine, theirs];
	const names = sectionNames(base, mine, theirs);
	mine = { ...mine, sections: names.mine };
	theirs = { ...theirs, sections: names.theirs };
	if (decks.some((deck) => deck.id !== base.id || deck.v !== base.v)) return blocked('서로 다른 덱은 합칠 수 없습니다.');
	const { was, here, there, groups, overlaps, canvas, fonts, moved, gone, order, arrange } = compareForMerge(base, mine, theirs);
	if (canvas) return blocked('화면 비율과 슬라이드가 서로 다른 곳에서 바뀌어 합칠 수 없습니다.');
	if (fonts) return blocked('테마와 덱 전체 글자가 서로 다른 곳에서 바뀌어 합칠 수 없습니다.');
	if (gone) return blocked('한쪽에서 옮긴 슬라이드를 다른 쪽에서 삭제해 자리를 정할 수 없습니다.');
	if (!order) return blocked('양쪽에서 슬라이드 순서를 다르게 바꿔 합칠 수 없습니다.');

	const choices: MergeChoice[] = [];
	const combined: string[] = [];
	const settings = new Map<string, unknown>();
	for (const key of new Set(decks.flatMap((deck) => Object.keys(deck)))) {
		if (key === 'segments') continue;
		const found = pick<unknown>(Reflect.get(base, key), Reflect.get(mine, key), Reflect.get(theirs, key));
		if (found) settings.set(key, found.value);
		else choices.push({
			key: 'setting:' + key, setting: key, label: settingName(key), ids: [], mine: [], theirs: [],
			mineValue: settingValue(mine, key), theirsValue: settingValue(theirs, key)
		});
	}

	const linked = connected(groups);
	const remaining = new Set([...was.keys(), ...here.keys(), ...there.keys()]);
	const rows = new Map<string, SegmentJson>();
	for (const id of remaining) {
		if (!here.has(id) && !there.has(id)) continue;
		const group = linked.get(id);
		const single = pick(was.get(id), here.get(id), there.get(id));
		if (single && (!group || !overlaps(group))) {
			if (single.value) rows.set(id, single.value);
			continue;
		}
		const ids = group ? [...group].filter((key) => here.has(key) || there.has(key)) : [id];
		if (group && ids.some((key) => moved.has(key))) return blocked('함께 바뀌는 슬라이드의 순서와 내용이 서로 다른 곳에서 바뀌어 합칠 수 없습니다.');
		for (const key of ids) remaining.delete(key);
		const [old, left, right] = [was, here, there].map((side) => ids.flatMap((key) => side.get(key) ?? []));
		const key = 'slide:' + id;
		if (!group && old[0] && left[0] && right[0]) {
			const localEdit = withOtherEdit(old[0], left[0], right[0], code);
			const outsideEdit = withOtherEdit(old[0], right[0], left[0], code);
			if (localEdit && outsideEdit) {
				choices.push({ key, ids, mine: [localEdit], theirs: [outsideEdit], selectionOnly: true });
				continue;
			}
		}
		const local = replaySelection(old, left, right, code);
		const outside = local ? null : replaySelection(old, right, left, code);
		const replayed = local ?? outside;
		if (replayed && !replayed.different) {
			for (const row of replayed.result) {
				rows.set(row.id, row);
				if (!pick(was.get(row.id), here.get(row.id), there.get(row.id))) combined.push(row.id);
			}
		} else if (replayed) {
			choices.push({ key, ids, mine: local?.result ?? left, theirs: outside?.result ?? right, selectionOnly: true });
		} else choices.push({ key, ids, mine: left, theirs: right });
	}

	const keep = new Set([...rows.keys(), ...choices.flatMap((choice) => choice.ids)]);
	const positions = arrange(keep);
	if (!positions) return blocked('새 슬라이드를 넣을 자리가 겹치거나 앞뒤 순서가 바뀌어 합칠 수 없습니다.');
	return {
		choices, combined,
		resolve(picks, detached = []) {
			if (picks.size !== choices.length) return null;
			const values = new Map(settings);
			const selected = new Map(rows);
			for (const choice of choices) {
				const side = picks.get(choice.key);
				if (side !== 'mine' && side !== 'theirs') return null;
				if (choice.setting) values.set(choice.setting, Reflect.get(side === 'mine' ? mine : theirs, choice.setting));
				else for (const row of choice[side]) selected.set(row.id, row);
			}
			const segments = positions.flatMap((id) => selected.get(id) ?? []);
			return joinedSections(decks, JSON.parse(JSON.stringify({ ...Object.fromEntries(values), segments })), detached);
		}
	};
}
