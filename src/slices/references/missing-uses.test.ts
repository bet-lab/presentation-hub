/** 합친 판에서 사라진 자료를 누가 쓰는지 찾는다. 실제 저장소로 가져오는 흐름은 tests/integration/library-removal.test.ts 가 본다. */
import { expect, it } from 'vitest';
import { missingUses } from './removal.server.ts';
import { TOKENS } from './removal.wire.ts';

const collected = { at: '2026-12-26T01:02:03.000Z', how: '직접 제작' };
const file = (path: string, value: object) => ({ path, mode: '100644' as const, bytes: new TextEncoder().encode(JSON.stringify(value)) });
const site = (id: string, title: string) => file(`library/items/${id}.json`, { id, kind: 'site', title, media: [], collected });
const set = (id: string, name: string, ...items: string[]) => file(`library/sets/${id}.json`, { id, name, members: items.map((item) => ({ item })) });
const theme = (id: string, ...items: string[]) => file(`themes/${id}/theme.json`, { name: id, sources: items.map((item) => ({ item })) });

type Input = Parameters<typeof missingUses>;
const read = ({ bytes }: { bytes: Uint8Array }) => JSON.parse(new TextDecoder().decode(bytes));
const ports: Input[3] = {
	library(files) {
		const under = (folder: string) => files.filter(({ path }) => path.startsWith(`library/${folder}/`)).map(read);
		return { ok: true, value: { items: under('items'), sets: under('sets'), statements: under('statements') } };
	},
	origins: (files) => ({
		themes: files.filter(({ path }) => path.startsWith('themes/')).map((one) => ({ path: one.path, ...read(one) })),
		tokens: files.filter(({ path }) => path === TOKENS).flatMap((one) => read(one).sources), unread: null
	})
};
const find = (library: Input[0]['library'], themes: Input[0]['themes'], gone: Input[1], conflicts: string[] = []) =>
	missingUses({ library, themes }, gone, conflicts, ports).map(({ title, users, chosen }) => [title, users, chosen]);

it('남은 자료가 쓰는 것만 들고, 함께 사라진 자료끼리 가리키는 것은 세지 않는다', () => {
	const gone = [site('day', '낮'), site('night', '밤'), set('sky', '하늘', 'day', 'night')];
	expect(find([], [theme('ink', 'day')], gone)).toEqual([['낮', '테마 「ink」', false]]);
	expect(find([], [], gone)).toEqual([]);
	expect(find([set('map', '지도', 'night')], [], gone)).toEqual([['밤', '묶음 「지도」', false]]);
	const tokens = file(TOKENS, { sources: [{ item: 'night' }] });
	expect(find([tokens], [], gone)).toEqual([['밤', '허브 토큰 「library/hub-tokens.json」', false]]);
	expect(find([tokens], [], gone, [TOKENS])).toEqual([['밤', '허브 토큰 「library/hub-tokens.json」', true]]);
});

it('충돌에서 고른 파일만 쓰면 고른 것을 바꾸면 풀린다고 알리고, 다른 파일도 쓰면 그렇게 알리지 않는다', () => {
	const gone = [site('day', '낮')];
	const chosen = ['library/sets/map.json'];
	expect(find([set('map', '지도', 'day')], [], gone, chosen)).toEqual([['낮', '묶음 「지도」', true]]);
	expect(find([set('map', '지도', 'day')], [theme('ink', 'day')], gone, chosen)).toEqual([['낮', '테마 「ink」 · 묶음 「지도」', false]]);
});

it('사라진 것을 되살려도 목록을 읽을 수 없으면 쓰는 곳을 짐작하지 않는다', () => {
	const broken: Input[3] = { ...ports, library: () => ({ ok: false, issues: [] }) };
	expect(missingUses({ library: [set('map', '지도', 'day')], themes: [] }, [site('day', '낮')], [], broken)).toEqual([]);
});
