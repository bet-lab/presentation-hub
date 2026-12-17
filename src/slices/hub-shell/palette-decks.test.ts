import { describe, expect, it } from 'vitest';
import { loadPaletteDecks } from './palette-decks.client.ts';
import { paletteDeckName, readPaletteDecks } from './palette-decks.wire.ts';

describe('팔레트의 덱 이름', () => {
	it('제목에 공백 아닌 글자가 있으면 제목이다', () => {
		expect(paletteDeckName({ id: 'demo', title: '작은 규칙이 만드는 무늬' })).toBe('작은 규칙이 만드는 무늬');
	});

	it('제목이 빈 글이면 덱 id 다', () => {
		expect(paletteDeckName({ id: 'blank-title', title: '' })).toBe('blank-title');
	});

	it('제목이 공백뿐이면 덱 id 다', () => {
		expect(paletteDeckName({ id: 'space-title', title: '  \t ' })).toBe('space-title');
	});
});

describe('팔레트가 읽는 덱 목록', () => {
	it('덱의 id 와 제목만 읽는다', () => {
		const list = {
			decks: [{ id: 'demo', title: '작은 규칙이 만드는 무늬', canvas: { w: 1280, h: 720 }, theme: 'default', segmentCount: 4, warnings: [] }],
			unreadable: [{ id: 'broken', errors: [] }]
		};
		expect(readPaletteDecks(list)).toEqual([{ id: 'demo', title: '작은 규칙이 만드는 무늬' }]);
		expect(readPaletteDecks({ decks: [] })).toEqual([]);
	});

	it('꼴이 틀린 답은 거절한다', () => {
		for (const raw of [
			null,
			'decks',
			[],
			{},
			{ decks: null },
			{ decks: {} },
			{ decks: [{ id: 'demo' }] },
			{ decks: [{ title: '제목' }] },
			{ decks: [{ id: 1, title: '제목' }] },
			{ decks: [{ id: 'demo', title: null }] },
			{ decks: ['demo'] }
		]) {
			expect(readPaletteDecks(raw), JSON.stringify(raw)).toBeNull();
		}
	});
});

describe('덱 목록 받기', () => {
	const respond =
		(body: unknown, init: ResponseInit = {}) =>
		async (): Promise<Response> =>
			new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, ...init });

	it('받은 주소의 덱 목록을 받아 읽는다', async () => {
		const asked: string[] = [];
		const fetch = async (input: string): Promise<Response> => {
			asked.push(input);
			return respond({ decks: [{ id: 'demo', title: '무늬' }], unreadable: [] })();
		};
		expect(await loadPaletteDecks({ url: '/decks.json', fetch })).toEqual([{ id: 'demo', title: '무늬' }]);
		expect(asked).toEqual(['/decks.json']);
	});

	it('실패한 답, 꼴이 틀린 답, JSON 이 아닌 답, 닿지 못한 요청은 받지 못한 것이다', async () => {
		const url = '/decks.json';
		expect(await loadPaletteDecks({ url, fetch: respond({ decks: [] }, { status: 500 }) })).toBeNull();
		expect(await loadPaletteDecks({ url, fetch: respond({ decks: 'none' }) })).toBeNull();
		expect(await loadPaletteDecks({ url, fetch: async () => new Response('<html>') })).toBeNull();
		expect(
			await loadPaletteDecks({
				url,
				fetch: async () => {
					throw new TypeError('Failed to fetch');
				}
			})
		).toBeNull();
	});
});
