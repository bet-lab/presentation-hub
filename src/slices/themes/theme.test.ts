import { expect, it } from 'vitest';
import { editMeta, legacyTheme, readMeta, themePath, themeUsage, type ThemeMeta } from './theme.wire.ts';
import type { ThemeReasons } from './theme.values.ts';

const file = 'themes/paper--blue/theme.json';
const reasons: ThemeReasons = { v: 1, like: ['여백'], dislike: ['복잡함'] };
const base = legacyTheme('paper--blue');
const source = { item: 'site-a', took: '표지' };
const line = { from: '격자', how: 'change', ours: '세 단', why: '두 단에는 표가 좁다' } as const;
const candidate: ThemeMeta = { ...base, status: 'candidate', set: 'paper', sources: [source], reinterpret: [line] };

it.each(['a', '0-2', 'default', 'constructor', 'paper--blue', 'a-1--2-x'])('테마 id를 그대로 경로로 쓴다 (%s)', (id) => {
	expect(themePath(id)).toBe('themes/' + id + '/theme.json');
});

it.each(['', '../paper', '/a', 'a/b', 'a\\b', 'a.', 'a\n', 'a--', 'a---b', 'a--b--c', 'A', 'a ', 'a%2fb', '-paper', '한글'])(
	'파일로 열 수 없는 테마 id를 보정하지 않는다 (%j)', (id) => expect(themePath(id)).toBeNull()
);

it('묶음이 없으면 빈 출처와 표를 받는다. 묶음이 있으면 두 칸 모두 진단한다', () => {
	expect(readMeta(file, base, reasons)).toEqual({ ok: true, value: base });
	expect(readMeta(file, { ...base, set: 'paper' }, reasons)).toMatchObject({
		ok: false, issues: [{ file, path: '/sources' }, { file, path: '/reinterpret' }]
	});
	expect(readMeta(file, candidate, reasons)).toEqual({ ok: true, value: candidate });
});

it.each([
	[{ v: 0 }, '/v'], [{ v: '1' }, '/v'], [{ id: 'another' }, '/id'], [{ id: '../bad' }, '/id'],
	[{ name: '\t ' }, '/name'], [{ name: '\ud800' }, '/name'], [{ set: 'a--b' }, '/set'],
	[{ derivedFrom: 'a/b' }, '/derivedFrom'], [{ status: 'selected' }, '/status'],
	[{ 'a~/b': 1 }, '/a~0~1b'], [{ sources: [{ item: 'plain', took: '표' }] }, '/sources/0/item'],
	[{ sources: [{ ...source, took: ' ' }] }, '/sources/0/took'],
	[{ sources: [{ ...source, piece: 'a/b' }] }, '/sources/0/piece'],
	[{ reinterpret: [{ ...line, from: ' ' }] }, '/reinterpret/0/from'],
	[{ reinterpret: [{ ...line, why: '' }] }, '/reinterpret/0/why'],
	[{ reinterpret: [{ ...line, how: 'keep' }] }, '/reinterpret/0/how'],
	[{ reinterpret: [{ ...line, how: 'drop' }] }, '/reinterpret/0/ours'],
	[{ reinterpret: [{ ...line, how: 'drop', ours: ' ' }] }, '/reinterpret/0/ours'],
	[{ reinterpret: [{ ...line, how: 'take', ours: '' }] }, '/reinterpret/0/ours'],
	[{ reinterpret: [{ ...line, ours: '\t' }] }, '/reinterpret/0/ours'],
	[{ marks: [] }, '/marks'], [{ marks: { like: 'yes' } }, '/marks/like'],
	[{ marks: { reasons: ['여백'] } }, '/marks/reasons/0'],
	[{ marks: { like: true, reasons: ['여백', '여백'] } }, '/marks/reasons'],
	[{ marks: { like: false, reasons: ['여백'] } }, '/marks/reasons/0']
] as const)('테마의 잘못된 칸을 짚는다 (%j)', (change, path) => {
	expect(readMeta(file, { ...candidate, ...change }, reasons)).toMatchObject({ ok: false, issues: [{ file, path }] });
});

const liked = { like: true, reasons: ['여백'], note: '그대로' };
const previous = { ...candidate, marks: liked };

it('첫 선택·같은 방향·반전·지우기에서 까닭과 메모를 구별한다', () => {
	expect(editMeta(file, candidate, { marks: liked }, reasons)).toEqual({ ok: true, value: { marks: liked } });
	expect(editMeta(file, previous, { marks: { note: '' } }, reasons)).toEqual({
		ok: true, value: { marks: { ...liked, note: '' } }
	});
	for (const like of [false, null]) {
		expect(editMeta(file, previous, { marks: { like, reasons: ['여백'] } }, reasons)).toEqual({
			ok: true, value: { marks: { like, reasons: [], note: '그대로' } }
		});
	}
	expect(editMeta(file, previous, { marks: { like: false, reasons: ['복잡함'] } }, reasons)).toEqual({
		ok: true, value: { marks: { like: false, reasons: [], note: '그대로' } }
	});
	expect(editMeta(file, previous, { status: 'retired' }, reasons)).toEqual({ ok: true, value: { status: 'retired' } });
	expect(previous.marks).toEqual({ like: true, reasons: ['여백'], note: '그대로' });
});

it.each([
	{}, [], null, { marks: {} }, { marks: [] }, { marks: { note: null } }, { marks: { favorite: true } },
	{ marks: { like: false, reasons: ['모름'] } }, { marks: { reasons: ['복잡함'] } }, { favorite: false },
	{ status: 'hidden' }, { status: 'retired', sources: [] }, { id: 'other' }, { reinterpret: [] }, { derivedFrom: 'default' }
])('허용하지 않은 편집은 거절한다 (%j)', (patch) => {
	expect(editMeta(file, previous, patch, reasons).ok).toBe(false);
});

it('은퇴한 테마, 직접 쓴 조각, 취향과 애셋을 거친 경로가 겹쳐도 테마와 덱은 하나씩 센다', () => {
	const taste = { item: 'taste-b', took: '색', piece: 'palette' };
	const asset = { item: 'asset-c', took: '문양' };
	const first: ThemeMeta = { ...candidate, sources: [taste, source, asset, taste, source] };
	const next: ThemeMeta = { ...candidate, id: 'old', status: 'retired', sources: [asset],
		reinterpret: [{ ...line, how: 'take' }, { ...line, how: 'drop', ours: '' }] };
	const items = [
		{ id: source.item }, { id: taste.item, from: source.item }, { id: asset.item, from: source.item }, { id: 'site-unused' }
	];
	const decks = [{ id: 'a', theme: first.id }, { id: 'a', theme: first.id }, { id: 'b', theme: next.id }, { id: 'c', theme: 'default' }];
	const direct = { id: first.id, direct: true, via: [] };
	expect(themeUsage([first, next], items, decks)).toEqual([
		{ item: source.item, themes: [
			{ ...direct, via: [taste.item, asset.item] }, { id: next.id, direct: false, via: [asset.item] }
		], decks: ['a', 'b'] },
		{ item: taste.item, themes: [direct], decks: ['a'] },
		{ item: asset.item, themes: [direct, { ...direct, id: next.id }], decks: ['a', 'b'] }
	]);
});
