/** 그림이 없는 항목도 목록에서 구별되고, 상세에서 이유와 원본을 알 수 있다. */
import { expect, it, vi } from 'vitest';
import { tiles } from './browser.client.ts';
import type { LibraryItemJson } from './item.wire.ts';
import { fields, media, part, showLibrary } from './library-screen-harness.svelte.ts';

vi.mock('$app/navigation', () => ({ beforeNavigate: () => {}, goto: async () => {} }));
vi.mock('$app/state', () => ({ page: { params: {} } }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

const first: LibraryItemJson = { ...fields, id: 'deck-a', kind: 'deck', title: '가을 발표', url: 'https://www.example.com/a.pdf' };
const second: LibraryItemJson = { ...fields, id: 'deck-b', kind: 'deck', title: '겨울 발표', url: 'https://files.example.org/b.pdf' };
const local: LibraryItemJson = { ...fields, id: 'deck-c', kind: 'deck', title: '봄 발표' };
const drawn: LibraryItemJson = {
	...fields, id: 'site-z', kind: 'site', title: '화면', media: [media(1)], detail: { captures: [media(1)] }
};
const palette: LibraryItemJson = {
	...fields, id: 'asset-z', kind: 'asset', title: '색', from: 'site-z', detail: { kind: 'palette', value: ['#112233', '#ddeeff'] }
};

it('그림이 없는 타일은 제목과 출처로 구별하고 제목을 두 번 적지 않는다', async () => {
	const { target } = await showLibrary([first, second, local, drawn, palette]);
	const text = (id: string) => part(target, `[data-entry="${id}"]`).textContent.replace(/\s+/g, ' ').trim();
	expect(text('deck-a')).toBe('가을 발표 example.com 발표 자료');
	expect(text('deck-b')).toBe('겨울 발표 files.example.org 발표 자료');
	expect(text('deck-c')).toBe('봄 발표 직접 제작 발표 자료');
	expect(target.querySelector('[data-entry="asset-z"] [title="#112233"]')).not.toBeNull();
});

it('전체 목록은 그림이 있는 것부터 놓고 나머지 순서와 묶음의 순서는 그대로 둔다', () => {
	const items = [first, second, drawn, palette];
	expect(tiles(items).map(({ item }) => item.id)).toEqual(['site-z', 'asset-z', 'deck-a', 'deck-b']);
	const group = { id: 'g', name: '묶음', about: [], members: [{ item: 'deck-b' }, { item: 'site-z' }, { item: 'deck-a' }] };
	expect(tiles(items, group).map(({ item }) => item.id)).toEqual(['deck-b', 'site-z', 'deck-a']);
});

it('상세는 그림이 없는 이유와 원본으로 가는 길을 준다', async () => {
	const { click, target } = await showLibrary([first, local], 'item=deck-a');
	const detail = () => part(target, '[aria-label="크게 보기"]');
	expect(detail().textContent).toContain('아직 쪽 그림을 뽑지 않은 발표 자료입니다.');
	const original = [...detail().querySelectorAll('a')].find((link) => link.textContent.includes('원본 열기'));
	expect(original?.getAttribute('href')).toBe('https://www.example.com/a.pdf');
	expect(original?.relList.contains('noopener')).toBe(true);
	await click('다음 항목');
	expect(detail().textContent).toContain('아직 쪽 그림을 뽑지 않은 발표 자료입니다.');
	expect(detail().textContent).not.toContain('원본 열기');
});
