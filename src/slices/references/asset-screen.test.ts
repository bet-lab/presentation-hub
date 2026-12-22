/** 화면이 내보낼 번호, 사본별로 받은 읽기 권한과 매체 사용처를 검사한다. */
import { expect, it } from 'vitest';
import { assetCatalog, choices, cropRect, type Original } from './asset-screen.client.ts';

const picture = 'media:' + '1'.repeat(64);
const fields = {
	v: 1 as const, title: '무늬', tags: [], media: [picture], collected: { at: '2026-12-22T00:00:00Z', how: '직접 제작' },
	rights: { note: '직접 제작' }
};
const source: Original = { ...fields, id: 'site-one', kind: 'site', detail: { captures: [picture] } };

it('제목과 매체가 같아도 애셋과 원본의 id를 보존하고 사용처를 확인하지 못하면 빈 목록으로 오인하지 않는다', () => {
	const asset = { ...fields, id: 'asset-one', kind: 'asset', from: source.id, detail: { kind: 'image', value: picture } };
	const body = { items: [asset, source], reasons: {}, sets: [], statements: [], statementTags: [], writable: false };
	const result = assetCatalog(body);
	expect(result?.assets).toEqual([asset]);
	expect(result?.usage).toBeNull();
	expect(result?.sources).toEqual([source]);
	expect(result?.writable).toBe(false);
	const assetUsage = [{ item: asset.id, decks: ['a', 'b'] }];
	expect(assetCatalog({ ...body, assetUsage })?.usage).toEqual(assetUsage);
	expect(assetCatalog({ ...body, items: [asset] })).toBeNull();
	expect(assetCatalog({ ...body, items: [asset, asset, source] })).toBeNull();
	expect(assetCatalog({ ...body, writable: 1 })).toBeNull();
});

it('서체가 없는 첫 측정값을 건너뛰어도 폼이 보내는 두 번째 측정값의 번호는 1로 남는다', () => {
	const size = { value: 12, source: 'pdf' as const, spread: 0 };
	const item: Original = {
		...fields, kind: 'deck', id: 'deck-one', detail: { pages: [{ image: picture }], measurements: {
			type: [{ role: '제목', size }, { role: '본문', size, font: { ...size, value: 'Pretendard' } }]
		} }
	};
	expect(choices(item).fonts).toEqual([{ index: 1, value: 'Pretendard' }]);
	expect(choices(item).available).toEqual(['page', 'font']);
	expect(choices(source).available).toEqual(['crop']);
	expect(choices({ ...fields, kind: 'effect', id: 'effect-one', detail: { recording: picture, colors: ['#999999'] } }).available)
		.toEqual(['clip', 'palette']);
});

it('정수 화소 두 점을 어느 순서로 짚어도 두 모서리를 정확히 포함하는 같은 직사각형을 얻는다', () => {
	let seed = 20261222;
	const coordinate = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) % 2049;
	for (let i = 0; i < 100; i++) {
		const a = { x: coordinate(), y: coordinate() };
		const b = { x: coordinate(), y: coordinate() };
		const box = cropRect(a, b);
		expect(cropRect(b, a)).toEqual(box);
		expect(box.width).toBeGreaterThanOrEqual(0);
		expect(box.height).toBeGreaterThanOrEqual(0);
		expect([box.x, box.x + box.width].sort()).toEqual([a.x, b.x].sort());
		expect([box.y, box.y + box.height].sort()).toEqual([a.y, b.y].sort());
	}
});
