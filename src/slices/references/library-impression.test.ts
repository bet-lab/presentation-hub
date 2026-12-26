/** 잰 값은 인상을 말하는 몇 줄부터 접지 않고 보이고, 나머지 표는 접어 둔다. */
import { expect, it, vi } from 'vitest';
import type { LibraryItemJson } from './item.wire.ts';
import { impression } from './readings.client.ts';
import { fields, media, part, showLibrary } from './library-screen-harness.svelte.ts';

vi.mock('$app/navigation', () => ({ beforeNavigate: () => {}, goto: async () => {} }));
vi.mock('$app/state', () => ({ page: { params: {} } }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

const read = <T>(value: T) => ({ value, spread: 0, source: 'pdf' as const });
const ink = (role: 'background' | 'text' | 'fill' | 'accent', color: string, share: number) => ({ role, color: read(color), share: read(share) });
const measurements = {
	palette: [
		ink('background', '#ffffff', 0.7), ink('background', '#101010', 0.3), ink('text', '#666666', 0.02), ink('text', '#111111', 0.04),
		ink('text', '#aaaaaa', 0.01), ink('fill', '#ffffff', 0.2), ink('fill', '#eeeeee', 0.1), ink('fill', '#dddddd', 0.004), ink('accent', '#0072b2', 0.001)
	],
	type: [
		{ role: 'caption', size: read(11.2) }, { role: 'body', size: read(12) }, { role: 'body', size: read(23.6) },
		{ role: 'title', size: read(48) }, { role: 'big-number', size: read(112) }
	],
	layout: { margins: { top: read(54), right: read(124.1), bottom: read(84), left: read(0) } }
};

it('넓게 쓴 색을 역할마다 둘까지, 큰 역할부터 글자 크기의 범위와 네 여백을 고른다', () => {
	expect(impression(measurements)).toEqual({
		// 바탕에 나온 흰색은 채움에서 되풀이하지 않는다. 거의 쓰지 않은 색은 그 역할의 첫 색일 때만 남는다.
		colors: [
			['바탕', '#ffffff'], ['바탕', '#101010'], ['글자', '#111111'], ['글자', '#666666'], ['채움', '#eeeeee'], ['강조', '#0072b2']
		].map(([role, color]) => ({ role, color })),
		lines: [
			['글자 크기', '큰 숫자 112 · 제목 48 · 본문 12–24 · 캡션 11'], ['여백', '위 54 · 오른쪽 124 · 아래 84 · 왼쪽 0']
		]
	});
	expect(impression({ chart: { bars: [read('#000000')] } })).toEqual({ colors: [], lines: [] });
});

it('덱의 색 견본과 요약은 바로 보이고 표는 접혀 있으며, 재지 않은 덱에는 둘 다 없다', async () => {
	const deck = (id: string, detail: object): LibraryItemJson => ({
		...fields, id, kind: 'deck', title: id, media: [media(1)], detail: { pages: [{ image: media(1) }], ...detail }
	});
	const { target, click } = await showLibrary([deck('deck-day', { measurements }), deck('deck-night', {})], 'item=deck-day');
	const content = part(target, '.library-detail-content');
	const open = () => [...content.querySelectorAll('[data-swatch]')].filter((one) => !one.closest('details'));
	expect(open().map((one) => one.textContent.replaceAll(/\s+/g, ' ').trim())).toEqual([
		'바탕 #ffffff', '바탕 #101010', '글자 #111111', '글자 #666666', '채움 #eeeeee', '강조 #0072b2'
	]);
	const size = [...content.querySelectorAll('dd')].find((one) => one.textContent.includes('본문 12–24'));
	expect(size?.closest('details')).toBeNull();
	const table = [...content.querySelectorAll('details')].find((one) => one.querySelector('summary')?.textContent === '측정값');
	expect(table?.open).toBe(false);
	expect(table?.textContent).toContain('큰 숫자');
	await click('다음 항목');
	expect(open()).toEqual([]);
	expect(content.textContent).not.toContain('글자 크기');
});

it('사이트에서 모은 색도 견본으로 보인다', async () => {
	const site: LibraryItemJson = { ...fields, id: 'site-day', kind: 'site', title: '첫 화면', detail: { colors: ['#123456', '#fff'] } };
	const { target } = await showLibrary([site], 'item=site-day');
	const found = [...target.querySelectorAll<HTMLElement>('.library-detail-content [data-swatch]')];
	expect(found.map((one) => one.textContent.trim())).toEqual(['#123456', '#fff']);
	expect(found.map((one) => part(one, '[style]').style.backgroundColor)).toEqual(['rgb(18, 52, 86)', 'rgb(255, 255, 255)']);
});
