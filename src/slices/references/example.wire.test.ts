import { describe, expect, it } from 'vitest';
import { placeExample } from './example.wire.ts';
import type { LibraryItemJson } from './item.wire.ts';

const picture = 'media:' + '1'.repeat(64);
const common = { v: 1 as const, tags: [], collected: { at: '2026-12-22T00:00:00Z', how: '직접 제작' }, rights: { note: '직접 제작' } };
const source: LibraryItemJson = { ...common, id: 'site-one', kind: 'site', title: '무늬', media: [picture], detail: { captures: [picture], fonts: ['Pretendard'] } };
const asset: LibraryItemJson = { ...common, id: 'asset-one', kind: 'asset', title: '서체', from: 'site-one', media: [], detail: { kind: 'font', value: 'Pretendard' } };

describe('예제와 내 자료의 대조', () => {
	it('같은 원본만 있으면 새로 가져올 수 있고, 애셋까지 있으면 이미 가져온 것이다', () => {
		expect(placeExample([], asset, source)).toBe('new');
		expect(placeExample([source], asset, source)).toBe('new');
		expect(placeExample([asset, source], asset, source)).toBe('kept');
	});

	it('제목, 태그, 메모와 판정을 고쳤거나 열쇠를 다른 차례로 적었어도 같은 자료다', () => {
		const edited = { ...source, title: '내 제목', tags: ['내 태그'], notes: '메모', favorite: true, marks: { like: true } };
		const shuffled = { detail: { fonts: ['Pretendard'], captures: [picture] }, rights: source.rights, media: [picture], collected: { how: '직접 제작', at: '2026-12-22T00:00:00Z' }, tags: [], title: '무늬', kind: 'site' as const, id: 'site-one', v: 1 as const };
		for (const mine of [edited, shuffled]) expect(placeExample([mine, asset], asset, source)).toBe('kept');
	});

	it.each<[string, Partial<Extract<LibraryItemJson, { kind: 'site' }>>]>([
		['주소', { url: 'https://example.org/other' }], ['수집한 방법', { collected: { ...common.collected, how: '다른 곳' } }],
		['이용 조건', { rights: { note: '다른 조건' } }], ['허가', { rights: { note: '직접 제작', license: 'CC-BY-4.0' } }],
		['매체', { media: [] }], ['값', { detail: { captures: [picture], fonts: ['Other'] } }]
	])('원본의 %s만 달라도 그 원본을 돌려주고, 애셋이 같아도 가져온 것으로 보지 않는다', (_, change) => {
		const other = { ...source, ...change };
		expect(placeExample([other], asset, source)).toBe(other);
		expect(placeExample([other, asset], asset, source)).toBe(other);
	});

	it('id만 같은 다른 애셋을 돌려준다', () => {
		const other: LibraryItemJson = { ...asset, detail: { kind: 'font', value: 'Other' } };
		const moved: LibraryItemJson = { ...asset, from: 'site-two' };
		for (const mine of [other, moved]) expect(placeExample([mine, source], asset, source)).toBe(mine);
	});
});
