import { expect, it } from 'vitest';
import type { LibraryItemJson } from './item.wire.ts';
import { planRemoval } from './removal.server.ts';
import { removedItems, uploadedSource, uploadedSources, usersOf, type RemovalCatalog } from './removal.wire.ts';

/** 올릴 때 허브가 짓는 원본의 id다. */
const RIVER = 'site-0123456789abcdef01234567';
const collected = { at: '2026-12-26T01:02:03.000Z', how: '파일 올리기' };
const media = 'media:' + 'a'.repeat(64);
const base = { v: 1 as const, collected, tags: [], media: [media], rights: { note: '직접 제작' } };
const site: LibraryItemJson = { ...base, kind: 'site', id: RIVER, title: '강 지도' };
const asset: LibraryItemJson = { ...base, kind: 'asset', id: 'asset-river', title: '강 지도', from: RIVER, detail: { kind: 'image', value: media } };
const catalog = (change: Partial<RemovalCatalog> = {}): RemovalCatalog => ({ items: [site, asset], sets: [], statements: [], themes: [], ...change });

it('쓰는 곳을 종류마다 제목 셋까지 적고 나머지는 개수로 적는다', () => {
	const themes = ['하나', '둘', '셋', '넷', '다섯'].map((name) => ({ name, sources: [{ item: RIVER }] }));
	const sets = [{ id: 'map', name: '지도', members: [{ item: RIVER }, { item: RIVER }] }];
	expect(usersOf(catalog({ themes, sets }), { item: RIVER })).toBe('테마 「하나」, 「둘」, 「셋」 외 2개 · 묶음 「지도」 · 애셋 「강 지도」');
	expect(usersOf(catalog(), { item: 'asset-river' })).toBeNull();
	expect(usersOf(catalog({ themes: [{ name: '먹', set: 'map', sources: [] }] }), { set: 'map' })).toBe('테마 「먹」');
});

it('같은 그림을 가진 애셋이 하나뿐일 때만 덱이 쓰는 애셋을 막는다', () => {
	const decks = [{ title: '책', hashes: ['a'.repeat(64)] }];
	expect(usersOf(catalog({ decks }), { item: 'asset-river' })).toBe('덱 「책」');
	const twin: LibraryItemJson = { ...asset, id: 'asset-twin' };
	expect(usersOf(catalog({ decks, items: [site, asset, twin] }), { item: 'asset-river' })).toBeNull();
});

it('요청의 긴 글은 첫 줄만 줄여 부르고, 대상이 다른 요청은 세지 않는다', () => {
	const text = '\n이 그림의 색과 글꼴을 우리 테마에 맞게 옮겨 주세요.\n급합니다.';
	const requests = [{ text, target: { item: RIVER, piece: 'page-1' } }, { text: '다른 것', target: { set: RIVER } }, { text: '덱', target: { segment: 'a' } }];
	expect(usersOf(catalog({ requests }), { item: RIVER })).toBe('애셋 「강 지도」 · 끝나지 않은 요청 「이 그림의 색과 글꼴을 우리 테마에 맞게 옮…」');
});

it('파일을 올려 함께 생긴 원본만 애셋과 같이 지우고, 이미 있던 참고에서 뽑았거나 다른 곳에서 쓰는 원본은 남긴다', () => {
	expect(uploadedSource([site, asset], asset)).toBe(site);
	expect(removedItems(catalog(), 'asset-river')).toEqual(['asset-river', RIVER]);
	const cut: LibraryItemJson = { ...asset, collected: { at: '2026-12-27T00:00:00.000Z', how: '참고 캡처에서 잘라냄' } };
	expect(removedItems(catalog({ items: [site, cut] }), 'asset-river')).toEqual(['asset-river']);
	const sets = [{ id: 'map', name: '지도', members: [{ item: RIVER }] }];
	expect(removedItems(catalog({ sets }), 'asset-river')).toEqual(['asset-river']);
	const second: LibraryItemJson = { ...asset, id: 'asset-crop', collected: cut.collected };
	expect(removedItems(catalog({ items: [site, asset, second] }), 'asset-river')).toEqual(['asset-river']);
	expect(removedItems(catalog(), RIVER)).toEqual([RIVER]);
});

it('사람이 따로 모은 원본은 제목, 매체, 시각이 애셋과 모두 같아도 함께 지우지 않는다', () => {
	const named = { ...site, id: 'site-river' };
	expect(removedItems(catalog({ items: [named, { ...asset, from: named.id }] }), 'asset-river')).toEqual(['asset-river']);
	const manual = { ...collected, how: 'manual' };
	expect(removedItems(catalog({ items: [{ ...site, collected: manual }, { ...asset, collected: manual }] }), 'asset-river')).toEqual(['asset-river']);
	const saved = { ...collected, how: '파일 올리기 · 연구실 사진' };
	expect(removedItems(catalog({ items: [{ ...site, collected: saved }, { ...asset, collected: saved }] }), 'asset-river')).toEqual(['asset-river', RIVER]);
});

it.each<[string, Partial<LibraryItemJson> & { detail?: object }]>([
	['별표', { favorite: true }], ['평가', { marks: { like: false } }], ['까닭', { marks: { reasons: ['여백'] } }], ['평가의 메모', { marks: { note: '표지에 쓴다' } }],
	['메모', { notes: '표지에 쓴다' }], ['태그', { tags: ['지도'] }], ['고친 제목', { title: '강과 다리' }], ['고친 이용 조건', { rights: { note: '출처를 적는다' } }],
	['이용 허가', { rights: { note: base.rights.note, license: 'CC BY 4.0' } }], ['주소', { url: 'https://example.com/' }], ['색', { detail: { captures: [media], colors: ['#112233'] } }]
])('함께 올린 원본에 %s이 더 있으면 원본은 남긴다', (_, more) => {
	const source = { ...site, ...more };
	expect(removedItems(catalog({ items: [source, asset] }), 'asset-river')).toEqual(['asset-river']);
	expect(removedItems(catalog({ items: [{ ...site, favorite: false, marks: { like: null, reasons: [] }, detail: { captures: [media] } }, asset] }), 'asset-river'))
		.toEqual(['asset-river', RIVER]);
});

it('목록에서 거를 원본은 함께 올린 애셋이 있을 때만이고, 가져온 방법의 글만으로 정하지 않는다', () => {
	const cut: LibraryItemJson = { ...asset, id: 'asset-cut', collected: { at: '2026-12-27T00:00:00.000Z', how: '파일 올리기' } };
	expect([...uploadedSources([site, asset, cut])]).toEqual([RIVER]);
	expect([...uploadedSources([site, cut])]).toEqual([]);
	expect([...uploadedSources([site])]).toEqual([]);
});

type Origins = ReturnType<Parameters<typeof planRemoval>[3]['origins']>;
/** 목록 전체를 한 판으로 놓고 고른 애셋의 계획을 받는다. 덱은 hashes의 그림을 쓴다. */
function planned(items: LibraryItemJson[], chosen: string[], hashes: string[] = [], origins: Partial<Origins> = {}) {
	const plan = planRemoval(
		{ library: [], themes: [], decks: [{ path: 'decks/book/deck.json', bytes: new Uint8Array() }] }, chosen.map((id) => `library/items/${id}.json`), [], {
			library: () => ({ ok: true, value: { items, sets: [], statements: [] } }), origins: () => ({ themes: [], tokens: [], unread: null, ...origins }),
			deck: () => ({ ok: true, deck: { title: '책' } }), hashes: () => hashes
		}
	);
	return plan.ok ? plan.value : plan;
}
const paths = (...ids: string[]) => ids.map((id) => `library/items/${id}.json`);

it('덱이 쓰는 그림을 가진 애셋을 모두 고르면 막고, 하나라도 남기면 지운다', () => {
	const twin: LibraryItemJson = { ...asset, id: 'asset-twin', title: '강 지도 사본', collected: { ...collected, how: '참고 캡처에서 잘라냄' } };
	const items = [site, asset, twin];
	expect(planned(items, ['asset-river', 'asset-twin'], ['a'.repeat(64)])).toMatchObject({
		used: [{ title: '강 지도', users: '덱 「책」' }, { title: '강 지도 사본', users: '덱 「책」' }]
	});
	expect(planned(items, ['asset-twin'], ['a'.repeat(64)])).toEqual({ paths: paths('asset-twin'), used: [] });
});

it('함께 고른 애셋이 붙들던 원본까지 지우고, 고르지 않은 애셋이 쓰는 원본은 남긴다', () => {
	const crop: LibraryItemJson = { ...asset, id: 'asset-crop', collected: { at: '2026-12-27T00:00:00.000Z', how: '참고 캡처에서 잘라냄' } };
	const items = [site, asset, crop];
	expect(planned(items, ['asset-river', 'asset-crop'])).toEqual({ paths: paths('asset-crop', 'asset-river', RIVER), used: [] });
	expect(planned(items, ['asset-river'])).toEqual({ paths: paths('asset-river'), used: [] });
});

it('허브 토큰의 근거로 적은 참고도 쓰는 곳이고, 출처를 읽지 못한 테마나 토큰 파일이 있으면 정하지 않는다', () => {
	const sky: LibraryItemJson = { ...asset, id: 'asset-sky', title: '하늘', collected: { ...collected, how: '참고 캡처에서 잘라냄' } };
	expect(planned([site, asset, sky], ['asset-sky', 'asset-river'], [], { tokens: [{ item: 'asset-sky' }] })).toEqual({
		paths: paths('asset-river', 'asset-sky', RIVER), used: [{ path: paths('asset-sky')[0], title: '하늘', users: '허브 토큰 「library/hub-tokens.json」' }]
	});
	expect(planned([site, asset], ['asset-river'], [], { unread: 'themes/ink/theme.json' })).toMatchObject({ ok: false, issues: [{ file: 'themes/ink/theme.json' }] });
});
