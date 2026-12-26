/** 그림이 없는 항목은 격자를 채우지 않고 아래에 접히며, 상세에서 이유와 원본을 알 수 있다. */
import { expect, it, vi } from 'vitest';
import { tiles } from './browser.client.ts';
import type { LibraryItemJson } from './item.wire.ts';
import { fields, media, part, settle, showLibrary } from './library-screen-harness.svelte.ts';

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
const canvas: LibraryItemJson = {
	...fields, id: 'taste-z', kind: 'taste', title: '캔버스', from: 'site-z', detail: { folder: 'library/taste/z', pieces: ['intro'] }
};
const film: LibraryItemJson = { ...fields, id: 'effect-z', kind: 'effect', title: '움직임', media: [media(2)], detail: { recording: media(2) } };
const gridIds = (target: ParentNode) => [...target.querySelectorAll('.library-grid [data-entry]')].map((one) => one.getAttribute('data-entry'));

it('그림이 하나도 없는 참고는 격자 대신 아래 한 줄에 접히고, 펼친 제목으로 열고 닫은 자리로 돌아온다', async () => {
	const { button, click, query, target } = await showLibrary([first, second, local, drawn]);
	const fold = part<HTMLDetailsElement>(target, '[data-blank]');
	const titles = () => [...fold.querySelectorAll('button')].map((one) => one.textContent.trim());
	expect(gridIds(target)).toEqual(['site-z']);
	expect(fold.open).toBe(false);
	expect(part(fold, 'summary').textContent.trim()).toBe('그림 없는 참고 3개');
	expect(titles()).toEqual(['가을 발표', '겨울 발표', '봄 발표']);

	await click(button('겨울 발표', fold));
	expect(query().item).toBe('deck-b');
	// 넘기는 단추는 연 항목이 있던 줄을 따른다.
	expect(target.textContent).toContain('항목 2 / 3');
	await click('닫기');
	expect(fold.open).toBe(true);
	expect(document.activeElement).toBe(button('겨울 발표', fold));
});

it('그림이 있는 결과가 없으면 접지 않고, 모두 그림이 있으면 줄이 없다', async () => {
	const { click, target } = await showLibrary([first, second, drawn], 'q=발표');
	expect(gridIds(target)).toEqual([]);
	expect(part<HTMLDetailsElement>(target, '[data-blank]').open).toBe(true);
	expect(target.textContent).not.toContain('조건에 맞는 참고가 없습니다.');
	await click('사이트');
	const search = part<HTMLInputElement>(target, '#library-search');
	search.value = '';
	search.dispatchEvent(new InputEvent('input', { bubbles: true }));
	await settle();
	expect(gridIds(target)).toEqual(['site-z']);
	expect(target.querySelector('[data-blank]')).toBeNull();
});

it('색, 캔버스와 영상처럼 그림 파일이 없는 종류는 격자에 남는다', async () => {
	const { target } = await showLibrary([first, canvas, film, palette, drawn]);
	expect(gridIds(target)).toEqual(['taste-z', 'effect-z', 'asset-z', 'site-z']);
	expect(target.querySelector('[data-entry="asset-z"] [title="#112233"]')).not.toBeNull();
	expect(part(target, '[data-entry="taste-z"]').textContent.replace(/\s+/g, ' ').trim()).toBe('캔버스 직접 제작 취향');
	expect(part(target, '[data-blank] summary').textContent.trim()).toBe('그림 없는 참고 1개');
});

it('묶음은 넣은 순서와 중복을 그대로 둔다', () => {
	const group = { id: 'g', name: '묶음', about: [], members: [{ item: 'deck-b' }, { item: 'site-z' }, { item: 'deck-a' }] };
	expect(tiles([first, second, drawn, palette], group).map(({ item }) => item.id)).toEqual(['deck-b', 'site-z', 'deck-a']);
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
