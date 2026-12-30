import { expect, it } from 'vitest';
import { readCatalog, type Readers } from './browser.client.ts';
import { usageFor } from './usage.client.ts';

const readers: Readers = { group: () => null, statement: () => null, format: () => null };
const issue = { file: 'themes/missing/theme.json', path: '/sources', rule: 'theme-source', message: '출처를 확인해 주세요.' };
const item = 'site-tree';
const child = 'asset-leaf';
const id = 'ink--light';
const set = 'book';
const deck = { id: 'spring', theme: id };
const listing = {
	items: [], reasons: { v: 1, like: [], dislike: [] }, sets: [], statements: [], statementTags: [], writable: true,
	themes: [
		{ id, name: '먹', set, status: 'retired', marks: { note: '비공개' }, sources: [{ item, took: '여백' }, { item: child, took: '색' }, { item, piece: 'page-1', took: '제목' }] },
		{ id: 'blue', name: '파랑', status: 'candidate' }
	],
	usage: [{ item, decks: ['spring', 'spring'], themes: [
		{ id, direct: false, via: [child, child] }, { id, direct: true, via: [] },
		{ id: 'blue', direct: false, via: [child] }
	] }],
	decks: [deck, deck], themeIssues: [issue], origins: { themes: [], tokens: [] }
};

it('거쳐서만 쓴 테마에 경유를, 바로 쓴 테마에 가져온 것을 적고, 경로가 겹쳐도 사용처를 한 번만 센다', () => {
	const data = readCatalog(listing, readers);
	if (!data) throw new Error('목록이 없다');
	expect(data.links?.themes[0]).not.toHaveProperty('marks');
	expect(usageFor(data, { item })).toEqual({
		rows: [
			{ id, name: '먹', status: '사용 안 함', routes: [], took: ['여백', '제목'], decks: ['spring'] },
			{ id: 'blue', name: '파랑', status: '후보', routes: [child + ' 경유'], took: [], decks: [] }
		], deckCount: 1, issues: [issue]
	});
	expect(usageFor(data, { set })).toEqual({
		rows: [{ id, name: '먹', status: '사용 안 함', routes: [], took: [], decks: ['spring'] }], deckCount: 1, issues: [issue]
	});
	expect(usageFor(data, { set: 'other' })?.rows).toEqual([]);
});

it('사용처 형식 오류를 빈 목록과 구별하고 항목을 편집할 수 있는 정상 목록을 보존한다', () => {
	for (const usage of [undefined, [{ item, themes: [{ id, via: [], direct: 'false' }], decks: [] }]]) {
		expect(readCatalog({ ...listing, usage }, readers)).toMatchObject({ writable: true, links: null });
	}
	const empty = readCatalog({ ...listing, usage: [], themeIssues: [] }, readers);
	if (!empty) throw new Error('목록이 없다');
	expect(usageFor(empty, { item })).toEqual({ rows: [], deckCount: 0, issues: [] });
});
