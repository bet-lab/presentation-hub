/** 커밋의 목록을 판으로 묶고 나눠 읽는 규칙을 가짜 원문으로 확인한다. Git에서 읽는 일은 통합 시험이 본다. */
import { expect, it } from 'vitest';
import {
	DECK_ACTIONS, FILES_TITLE, KEPT_TITLE, MEDIA_TITLE, saveKind, versionPage, type DeckDifference, type DeckSave
} from './deck-history.wire.ts';

const MINUTE = 60_000;
const none = { added: [], removed: [], changed: [], moved: [], settings: [] };

/** 원문은 이름이 곧 내용이다. 「?」가 든 원문은 읽을 수 없고, 「=」 뒤가 다른 원문은 견줌이 다른 것을 보지 못한다. */
const difference = (before: string | null, after: string): DeckDifference | null => {
	if (before?.includes('?') || after.includes('?')) return null;
	if (before === null) return { ...none, added: ['a'] };
	return before.split('=')[0] === after.split('=')[0] ? none : { ...none, changed: [before + '>' + after] };
};

type Row = { minute: number; text: string | null; title?: string; merge?: boolean; by?: string };

/** 오래된 것부터 적은 한 줄기의 저장을 Git이 주는 차례(새것부터)로 바꾼다. */
function line(rows: Row[]): DeckSave[] {
	return rows.map(({ minute, text, title = '덱 book 저장', merge = false, by = null }, i) => ({
		commit: 'c' + i, parent: 'c' + (i - 1), at: minute * MINUTE, by, title, merge, before: rows[i - 1]?.text ?? null, after: text
	})).reverse();
}

function page(saves: DeckSave[], before?: string) {
	const read: string[][] = [];
	const result = versionPage(saves, before, async (names) => {
		read.push([...names]);
		return new Map(names.map((name) => [name, { tag: '"' + name + '"', text: name }]));
	}, difference);
	return { result, read };
}

const versions = async (rows: Row[]) => (await page(line(rows)).result)?.versions;

it.each([
	['덱 book 저장', 'save'], ['덱 book 저장 (setProps ×3, moveSegment)', 'save'],
	['덱 book 저장 (restoreDeck)', 'restore'], ['덱 book 저장 (restoreSegment ×2)', 'restore'],
	['덱 book 저장 (setProps ×3, restoreSegment ×2, undo)', 'restore'], ['덱 book 저장 (restoreDeckLater)', 'save'],
	['덱 book 생성', 'create'], ['덱 book-2 복제 (원본 book)', 'copy'], ['덱 book-2 복제 (restoreDeck)', 'copy'],
	['덱 book 구간 3개 이동 (받은 덱 article)', 'move'], ['덱 book 구간 3개 이동 되돌리기 (받은 덱 article)', 'unmove'],
	['덱 book 삭제', 'delete'], ['덱 book 삭제 되돌리기', 'undelete'], ['실험 작업 사본 저장', 'files'],
	['허브 밖에서 변경한 내용 반영', 'other'], ['덱 book 저장소 정리', 'other'], ['덱 제목을 고침', 'other'], ['덱 삭제', 'other'],
	['Merge content changes', 'other'], ['', 'other']
])('부모가 하나인 커밋의 제목 「%s」은 %s이다', (title, kind) => {
	expect(saveKind({ title, merge: false })).toBe(kind);
	expect(saveKind({ title, merge: true })).toBe('merge');
});

it('쓰는 쪽이 쓰는 말은 저마다 다른 종류로 읽힌다', () => {
	for (const [kind, word] of Object.entries(DECK_ACTIONS)) expect(saveKind({ title: '덱 book ' + word, merge: false })).toBe(kind);
	for (const title of [FILES_TITLE, MEDIA_TITLE, KEPT_TITLE]) expect(saveKind({ title, merge: false }), title).toBe('files');
});

it('같은 종류의 저장은 10분까지 이어 묶고, 넘거나 종류가 바뀌면 나눈다', async () => {
	expect(await versions([
		{ minute: 0, text: 'a', title: '덱 book 생성' },
		{ minute: 1, text: 'b' }, { minute: 11, text: 'c' }, { minute: 21, text: 'd' },
		{ minute: 31 + 1 / MINUTE, text: 'e' },
		{ minute: 32, text: 'f', title: FILES_TITLE }, { minute: 33, text: 'g', title: FILES_TITLE }
	])).toEqual([
		{ commit: 'c6', tag: '"g"', at: 33 * MINUTE, from: 32 * MINUTE, count: 2, by: null, kind: 'files', difference: { ...none, changed: ['e>g'] } },
		{ commit: 'c4', tag: '"e"', at: 31 * MINUTE + 1, from: 31 * MINUTE + 1, count: 1, by: null, kind: 'save', difference: { ...none, changed: ['d>e'] } },
		{ commit: 'c3', tag: '"d"', at: 21 * MINUTE, from: MINUTE, count: 3, by: null, kind: 'save', difference: { ...none, changed: ['a>d'] } },
		{ commit: 'c0', tag: '"a"', at: 0, from: 0, count: 1, by: null, kind: 'create', difference: { ...none, added: ['a'] } }
	]);
});

it('두 사람이 이어서 저장하면 나누어 저마다의 이름을 보인다', async () => {
	expect((await versions([
		{ minute: 0, text: 'a', title: '덱 book 생성', by: '가람' },
		{ minute: 1, text: 'b', by: '가람' }, { minute: 2, text: 'c', by: '가람' }, { minute: 3, text: 'd', by: '나래' },
		{ minute: 4, text: 'e' }, { minute: 5, text: 'f' }, { minute: 6, text: 'g', by: '가람' }
	]))?.map(({ commit, by, count, difference }) => [commit, by, count, difference?.changed])).toEqual([
		['c6', '가람', 1, ['f>g']], ['c5', null, 2, ['d>f']], ['c3', '나래', 1, ['c>d']], ['c2', '가람', 2, ['a>c']], ['c0', '가람', 1, []]
	]);
});

it('지난 판으로 되돌린 저장은 앞뒤의 저장과 묶지 않아, 고친 것과 되돌린 것이 모두 목록에 남는다', async () => {
	const rows: Row[] = [{ minute: 0, text: '처음', title: '덱 book 생성' }];
	for (let n = 1; n <= 12; n++) rows.push({ minute: 20 + n, text: 'v' + n, title: '덱 book 저장 (setProps)' });
	rows.push({ minute: 35, text: '처음', title: '덱 book 저장 (restoreDeck)' }, { minute: 38, text: '더 고침', title: '덱 book 저장 (setProps ×2)' });
	expect((await versions(rows))?.map(({ commit, kind, count, difference }) => [commit, kind, count, difference?.changed])).toEqual([
		['c14', 'save', 1, ['처음>더 고침']], ['c13', 'restore', 1, ['v12>처음']], ['c12', 'save', 12, ['처음>v12']], ['c0', 'create', 1, []]
	]);
	expect(await versions([{ minute: 0, text: 'a' }, ...['b', 'c'].map((text, i) =>
		({ minute: i + 1, text, title: '덱 book 저장 (restoreSegment)' }))])).toHaveLength(3);
});

it('시계를 되돌린 뒤의 저장도 10분 안에서만 묶고, 처음 때가 마지막 때보다 늦지 않다', async () => {
	expect((await versions([
		{ minute: 100, text: 'a', title: '덱 book 생성' },
		{ minute: 120, text: 'b' }, { minute: 118, text: 'c' }, { minute: 2, text: 'd' }
	]))?.map(({ commit, at, from, count }) => [commit, at / MINUTE, from / MINUTE, count])).toEqual([
		['c3', 2, 2, 1], ['c2', 118, 118, 2], ['c0', 100, 100, 1]
	]);
});

it('이동과 삭제, 합치기는 이어져도 묶지 않고, 지운 판에는 태그와 차이가 없다', async () => {
	const twice = (title: string, merge?: boolean) => versions([
		{ minute: 0, text: 'a', title: '덱 book 생성' }, { minute: 1, text: 'b', title, merge }, { minute: 2, text: 'c', title, merge }
	]);
	for (const title of ['덱 book 구간 1개 이동 (받은 덱 article)', '덱 book 구간 1개 이동 되돌리기 (받은 덱 article)', '덱 book 삭제 되돌리기']) {
		expect(await twice(title), title).toHaveLength(3);
	}
	expect(await twice('Merge content changes', true)).toHaveLength(3);
	expect(await twice('덱 book 저장')).toHaveLength(2);
	expect(await versions([
		{ minute: 0, text: 'a' }, { minute: 1, text: null, title: '덱 book 삭제' }, { minute: 2, text: 'a', title: '덱 book 삭제 되돌리기' }
	])).toMatchObject([
		{ kind: 'undelete', tag: '"a"', difference: { added: ['a'] } }, { commit: 'c1', kind: 'delete', tag: '', difference: null }, { kind: 'save', tag: '"a"' }
	]);
});

it('허브 밖에서 지운 저장은 앞뒤의 저장과 묶지 않아 지우기 전의 판을 열 수 있다', async () => {
	const rows = ['a', 'b', null, 'c'].map((text, minute) => ({ minute, text, title: FILES_TITLE }));
	expect((await versions(rows))?.map(({ commit, tag }) => [commit, tag])).toEqual([['c3', '"c"'], ['c2', ''], ['c1', '"b"']]);
});

it('나란히 간 두 줄기의 저장은 시각과 원문이 이어져도 묶지 않고 저마다 앞 판과 견준다', async () => {
	const save = (commit: string, parent: string, minute: number, before: string, after: string): DeckSave =>
		({ commit, parent, at: minute * MINUTE, by: null, title: '덱 book 저장', merge: false, before, after });
	const shown = async (saves: DeckSave[]) =>
		(await page(saves).result)?.versions.map(({ commit, count, difference }) => [commit, count, difference?.changed]);
	expect(await shown([
		save('l2', 'l1', 4, 'l1', 'l2'), save('e1', 'made', 3, 'base', 'e1'), save('l1', 'made', 2, 'base', 'l1')
	])).toEqual([['l2', 1, ['l1>l2']], ['e1', 1, ['base>e1']], ['l1', 1, ['base>l1']]]);
	// e2는 바탕으로 되돌린 저장이고, l1은 그와 같은 원문에서 시작했을 뿐이다.
	expect(await shown([
		save('l1', 'made', 4, 'base', 'l1'), save('e2', 'e1', 3, 'e1', 'base'), save('e1', 'made', 2, 'base', 'e1')
	])).toEqual([['l1', 1, ['base>l1']]]);
});

it('고쳤다가 되돌린 묶음만 뺀다. 읽을 수 없거나 견줌이 보지 못하는 칸만 달라진 판은 남긴다', async () => {
	expect((await versions([
		{ minute: 0, text: 'a', title: '덱 book 생성' },
		{ minute: 20, text: 'b' }, { minute: 21, text: 'a' },
		{ minute: 40, text: '?' }, { minute: 60, text: 'c' }, { minute: 80, text: 'c=2' }
	]))?.map(({ commit, tag, difference }) => [commit, tag, difference])).toEqual([
		['c5', '"c=2"', none], ['c4', '"c"', null], ['c3', '"?"', null], ['c0', '"a"', { ...none, added: ['a'] }]
	]);
});

it('30묶음씩 이어 읽으면 빠지거나 겹치는 판이 없고, 뺀 묶음은 수에 들지 않는다', async () => {
	// 고쳤다가 곧 되돌린 묶음이 셋마다 하나씩 낀다.
	const undone = new Set<string>();
	const rows = Array.from({ length: 105 }, (_, i) => i % 3 === 2
		? [{ minute: i * 20, text: 'x' + i }, { minute: i * 20 + 1, text: 't' + (i - 1) }]
		: [{ minute: i * 20, text: 't' + i }]);
	rows.flat().forEach((_, i) => {
		if (i % 4 > 1) undone.add('c' + i);
	});
	const saves = line(rows.flat());
	const { result, read } = page(saves);
	const first = await result;
	expect(first?.versions).toHaveLength(30);
	expect(read.length).toBeLessThanOrEqual(2);
	const second = await page(saves, first?.more ?? '').result;
	const third = await page(saves, second?.more ?? '').result;
	expect([second?.versions.length, third?.versions.length, third?.more]).toEqual([30, 10, null]);
	const seen = [first, second, third].flatMap((one) => one?.versions.map(({ commit }) => commit));
	expect(seen).toEqual(saves.map(({ commit }) => commit).filter((commit) => !undone.has(commit)));
	// 그 사이 새 저장이 와도 이어 읽는 자리는 같다.
	const later = [{ ...saves[0], commit: 'new', parent: saves[0].commit, at: saves[0].at + 1, before: saves[0].after, after: 'new' }, ...saves];
	expect(await page(later, first?.more ?? '').result).toEqual(second);
});

it('남은 묶음에 달라진 것이 없으면 이어 읽을 곳을 주지 않고, 목록에 없는 커밋에서는 잇지 않는다', async () => {
	const rows = [{ minute: 0, text: 'x' }, ...Array.from({ length: 30 }, (_, i) => ({ minute: (i + 1) * 20, text: 'y' + i }))];
	const saves = line(rows);
	expect((await page(saves).result)?.more).toBe('c1');
	expect(await page(saves, 'c1').result).toMatchObject({ versions: [{ commit: 'c0' }], more: null });
	expect((await page(saves.slice(0, -1)).result)?.more).toBeNull();
	expect(await page(saves, 'c0').result).toEqual({ versions: [], more: null });
	expect(await page(saves, 'none').result).toBeNull();
	expect(await page([]).result).toEqual({ versions: [], more: null });
});
