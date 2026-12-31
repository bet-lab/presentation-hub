import { describe, expect, it } from 'vitest';
import { formatDeck, type DeckJson, type SegmentJson } from './format.wire.ts';
import { addSlides, deckOfSlides, openTarget, removeSlides, restoreDecks, sharedLanguage } from './slide-change.client.ts';
import { slidesOf, type Slide } from './slide-find.client.ts';
import { slideList } from './slide-list.client.ts';

const row = (id: string, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'map', sceneVersion: 1, seed: 1, props: { title: id }, beats: [], ...more });
const deckOf = (id: string, segments: SegmentJson[], more: Partial<DeckJson> = {}): DeckJson =>
	({ v: 1, id, title: id + ' 덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments, ...more });
const names = (deck: DeckJson | undefined) => deck?.segments.map(({ props }) => String(props.title)).join('');
const never = new AbortController().signal;
const tagOf = (text: string) => '"' + [...text].reduce((sum, letter) => (sum * 31n + BigInt(letter.codePointAt(0) ?? 0)) % 2n ** 256n, 7n).toString(16).padStart(64, '0') + '"';

const BORN = 'a'.repeat(40);
/** 서버가 주는 목록. since는 모든 덱이 그 이름을 쓰기 시작한 커밋이다 */
const listOf = (decks: DeckJson[], since = BORN) => slideList({
	generation: 'g', scenes: { scenes: [] }, times: new Map(), since: new Map(decks.map(({ id }) => [id, since])),
	decks: decks.map((deck) => ({ id: deck.id, opened: { ok: true, deck, warnings: [] } }))
});

/** 덱 파일과 저장 주소. fault가 답을 주면 그 요청에는 그 답을 쓴다 */
function hub(...decks: DeckJson[]) {
	const files = new Map(decks.map((deck) => [deck.id, formatDeck(deck)]));
	const sent: string[] = [];
	const state: { since: string; locked: string[]; fault: ((method: string, id: string) => Response | null) | null } = { since: BORN, locked: [], fault: null };
	const request: typeof fetch = async (input, init = {}) => {
		const id = /^\/api\/w\/lab\/decks\/([^/]+)$/.exec(String(input))?.[1] ?? '';
		const method = init.method ?? 'GET';
		if (method !== 'GET') sent.push(`${method} ${id} ${new Headers(init.headers).get('x-deck-operations')}`);
		const fault = state.fault?.(method, id);
		if (fault) return fault;
		const text = files.get(id);
		if (text === undefined) return new Response('{}', { status: 404, headers: { 'x-deck-missing': '1' } });
		if (method === 'GET') return new Response(text, { headers: { etag: tagOf(text), 'x-deck-writable': state.locked.includes(id) ? '0' : '1' } });
		const headers = new Headers(init.headers);
		if (headers.get('if-match') !== tagOf(text) || (headers.get('x-deck-since') ?? state.since) !== state.since) return new Response('{}', { status: 412 });
		files.set(id, String(init.body));
		return new Response(null, { status: 204, headers: { etag: tagOf(String(init.body)) } });
	};
	const read = (id: string): DeckJson => JSON.parse(files.get(id) ?? '{}');
	return { files, sent, state, space: { workspace: 'lab', request }, read };
}

/** 화면이 가진 목록에서 key의 차례대로 고른다 */
function pick(decks: DeckJson[], ...keys: string[]): Slide[] {
	const slides = slidesOf(listOf(decks));
	return keys.map((key) => {
		const found = slides.find((slide) => slide.key === key);
		if (!found) throw new Error(key);
		return found;
	});
}

const kept = { takes: [{ id: 'b', name: '버전 1', use: true as const }, { id: 'old', name: '버전 2', scene: 'map', sceneVersion: 1, seed: 1, props: { title: '옛것' }, beats: [] }] };
const one = deckOf('one', [row('a', { notes: '말할 것', adjust: [{ at: '/title', size: 40 }] }), row('b', kept), row('c', { part: 'p' }), row('d', { part: 'p' })]);
const two = deckOf('two', [row('x', { scene: 'map@' + 'a'.repeat(40), beats: [{ at: 0.5, notes: '멈춤' }] }), row('y')], { canvas: { w: 1280, h: 800 }, theme: 'night', pageFrame: true });
const to = deckOf('to', [row('1'), row('2')]);
const all = [one, two, to];

async function targetOf(server: ReturnType<typeof hub>, id = 'to') {
	const opened = await openTarget(id, never, server.space);
	if (!opened.ok) throw new Error(opened.message);
	return opened.receiver;
}

describe('덱에 넣기', () => {
	it('여러 덱에서 고른 차례대로 한 번에 넣고, 노트·멈춤 지점·맞춤과 고정한 장면을 함께 옮긴다. 쓰지 않는 버전은 옮기지 않는다', async () => {
		const server = hub(...all);
		const slides = pick(all, 'two/x', 'one/c', 'one/d', 'one/b', 'one/a');
		const result = await addSlides({ slides, receiver: await targetOf(server), place: { after: '1' }, redraw: false }, never, server.space);
		if (result.state !== 'added') throw new Error(JSON.stringify(result));
		const deck = server.read('to');
		expect(names(deck)).toBe('1xcdba2');
		expect(server.sent).toEqual(['PUT to duplicate']);
		const [x, c, d, b, a] = deck.segments.slice(1, 6);
		expect(result.added.ids).toEqual([x, c, d, b, a].map((segment) => segment?.id));
		expect(x).toMatchObject({ scene: two.segments[0]?.scene, beats: [{ at: 0.5, notes: '멈춤' }], canvas: { w: 1280, h: 800 } });
		expect(c?.part).toBe(d?.part);
		expect(c?.part).not.toBe('p');
		expect(b).not.toHaveProperty('takes');
		expect(a).toMatchObject({ notes: '말할 것', adjust: [{ at: '/title', size: 40 }] });
		expect(await restoreDecks([result.added], server.space)).toEqual([]);
		expect(server.read('to')).toEqual(to);
	});

	it('고른 뒤에 그 덱의 차례가 바뀌어도 고른 차례로 넣는다', async () => {
		const server = hub(...all);
		const slides = pick(all, 'one/a', 'one/b', 'one/c');
		const [a, b, c, d] = one.segments;
		server.files.set('one', formatDeck({ ...one, segments: [c, b, a, d].flatMap((segment) => segment ?? []) }));
		const receiver = await targetOf(server);
		expect((await addSlides({ slides, receiver, place: 'last', redraw: false }, never, server.space)).state).toBe('added');
		expect(names(server.read('to'))).toBe('12abc');
		const made = await deckOfSlides(slides, never, server.space);
		expect(made.ok && names(made.deck)).toBe('abc');
	});

	it('받는 덱의 이름을 같은 내용의 다른 덱이 이어 썼으면 넣지 않고, 넣은 것을 되돌릴 때도 그 덱에만 쓴다', async () => {
		const server = hub(...all);
		const receiver = { ...await targetOf(server), since: BORN };
		const add = () => addSlides({ slides: pick(all, 'one/a'), receiver, place: 'last', redraw: false }, never, server.space);
		server.state.since = '2';
		expect(await add()).toMatchObject({ state: 'stale', receiver: { since: BORN } });
		server.state.since = BORN;
		const result = await add();
		if (result.state !== 'added') throw new Error(JSON.stringify(result));
		server.state.since = '2';
		expect(await restoreDecks([result.added], server.space)).toHaveLength(1);
		expect(names(server.read('to'))).toBe('12a');
	});

	it('비율이 다른 것만 다시 그리고, 받는 덱의 슬라이드도 다시 넣을 수 있다', async () => {
		const server = hub(...all);
		const slides = pick(all, 'two/y', 'to/2');
		const result = await addSlides({ slides, receiver: await targetOf(server), place: 'first', redraw: true }, never, server.space);
		expect(result.state).toBe('added');
		expect(names(server.read('to'))).toBe('y212');
		expect(server.read('to').segments.map(({ canvas }) => canvas)).toEqual([{ w: 1280, h: 800, fit: 'redraw' }, undefined, undefined, undefined]);
	});

	it('받는 덱이 그 사이 바뀌었으면 넣지 않고 새 판을 준다', async () => {
		const server = hub(...all);
		const receiver = await targetOf(server);
		server.files.set('to', formatDeck(deckOf('to', [row('1')])));
		expect(await addSlides({ slides: pick(all, 'one/a'), receiver, place: 'last', redraw: false }, never, server.space))
			.toMatchObject({ state: 'stale', receiver: { deck: { segments: [{ id: '1' }] } } });
		expect(names(server.read('to'))).toBe('1');
	});

	it('고른 슬라이드가 없어졌거나 그 덱을 읽지 못하면 저장하지 않고 까닭을 준다', async () => {
		const server = hub(one, to);
		const receiver = await targetOf(server);
		const add = (key: string) => addSlides({ slides: pick(all, key), receiver, place: 'last', redraw: false }, never, server.space);
		expect(await add('two/x')).toEqual({ state: 'failed', message: '「two 덱」 덱을 읽지 못했습니다. 다시 시도하세요.' });
		server.files.set('one', formatDeck(deckOf('one', [row('b')])));
		expect(await add('one/a')).toEqual({ state: 'failed', message: '고른 슬라이드가 바뀌었습니다. 다시 고르세요.' });
		expect(server.sent).toEqual([]);
	});

	it('고른 뒤에 다른 덱이 그 id를 이어 써도, 그 덱의 같은 id 슬라이드를 넣지 않는다', async () => {
		const [a, b] = ['a', 'b'].map((id) => deckOf(id, [row('intro', { props: { title: id } })]));
		if (!a || !b) throw new Error('덱이 없다');
		const server = hub({ ...a, id: 'archive' }, { ...b, id: 'a' }, to);
		const slides = pick([a, b, to], 'a/intro');
		const changed = '고른 슬라이드가 바뀌었습니다. 다시 고르세요.';
		expect(await addSlides({ slides, receiver: await targetOf(server), place: 'last', redraw: false }, never, server.space))
			.toEqual({ state: 'failed', message: changed });
		expect(await deckOfSlides(slides, never, server.space)).toEqual({ ok: false, message: changed });
		expect(server.sent).toEqual([]);
	});
});

describe('새 덱의 내용', () => {
	it('고른 차례로 담고, 테마와 비율은 고른 슬라이드가 많은 덱을 따른다', async () => {
		const server = hub(...all);
		const made = await deckOfSlides(pick(all, 'one/a', 'two/y', 'two/x'), never, server.space);
		expect(made).toMatchObject({ ok: true, deck: { theme: 'night', canvas: { w: 1280, h: 800 }, pageFrame: true } });
		expect(made.ok && names(made.deck)).toBe('ayx');
		expect(made.ok && made.deck.segments[0]?.canvas).toEqual({ w: 1280, h: 720 });
		const tie = await deckOfSlides(pick(all, 'one/a', 'two/y'), never, server.space);
		expect(tie).toMatchObject({ ok: true, deck: { theme: 'default' } });
		expect(server.sent).toEqual([]);
	});

	it('원본 덱이 모두 언어를 적었을 때만 언어를 채우고, 서로 다르면 혼합이다', () => {
		const decks = [
			deckOf('ko', [row('a'), row('b')], { language: 'ko' }), deckOf('en', [row('a')], { language: 'en' }),
			deckOf('both', [row('a')], { language: 'mixed' }), deckOf('none', [row('a')])
		];
		const shared = (...keys: string[]) => sharedLanguage(pick(decks, ...keys));
		expect([shared('ko/a', 'ko/b'), shared('en/a'), shared('ko/a', 'en/a'), shared('ko/a', 'both/a')]).toEqual(['ko', 'en', 'mixed', 'mixed']);
		expect([shared('none/a'), shared('ko/a', 'none/a'), shared('none/a', 'en/a')]).toEqual([undefined, undefined, undefined]);
	});
});

describe('삭제', () => {
	it('덱마다 한 번씩 저장하고 쓰지 않는 버전의 수를 알리며, 되돌리면 버전까지 돌아온다', async () => {
		const server = hub(...all);
		const { removed, failed } = await removeSlides(pick(all, 'one/b', 'two/x', 'one/a'), server.space);
		expect(failed).toEqual([]);
		expect(removed.map(({ id, count, kept: versions }) => [id, count, versions])).toEqual([['one', 2, 1], ['two', 1, 0]]);
		expect(server.sent).toEqual(['PUT one remove', 'PUT two remove']);
		expect([names(server.read('one')), names(server.read('two'))]).toEqual(['cd', 'y']);
		expect(await restoreDecks(removed, server.space)).toEqual([]);
		expect([server.read('one'), server.read('two')]).toEqual([one, two]);
	});

	it('본 뒤에 내용이 바뀐 슬라이드와 쓸 수 없는 덱은 두고, 나머지 덱에서는 지운다', async () => {
		const server = hub(...all);
		server.files.set('one', formatDeck({ ...one, segments: one.segments.map((segment) => segment.id === 'a' ? { ...segment, props: { title: '고침' } } : segment) }));
		server.state.locked = ['to'];
		const { removed, failed } = await removeSlides(pick(all, 'one/a', 'to/1', 'two/y'), server.space);
		expect(removed.map(({ id }) => id)).toEqual(['two']);
		expect(failed).toEqual([
			{ id: 'one', title: 'one 덱', message: '그 사이 슬라이드가 바뀌어 삭제하지 않았습니다.' },
			{ id: 'to', title: 'to 덱', message: '읽기 전용 덱입니다.' }
		]);
	});

	it.each<[string, Partial<SegmentJson>]>([
		['노트', { notes: '새로 적은 노트' }], ['멈춤 지점의 노트', { beats: [{ at: 0.5, notes: '새로' }] }], ['버전', { takes: kept.takes }], ['전환', { enter: { kind: 'wipe' } }]
	])('본 뒤에 %s만 바뀐 슬라이드도 지우지 않는다', async (_, more) => {
		const seen = deckOf('seen', [row('a'), row('b')]);
		const server = hub({ ...seen, segments: [row('a', more), row('b')] });
		const { removed, failed } = await removeSlides(pick([seen], 'seen/a'), server.space);
		expect([removed, failed.map(({ message }) => message), server.sent]).toEqual([[], ['그 사이 슬라이드가 바뀌어 삭제하지 않았습니다.'], []]);
	});

	it('원본이 이름을 바꾸고 복제한 덱이 그 id를 이어 쓰면, 내용이 같아도 사본에서 지우거나 가져오지 않는다', async () => {
		const seen = deckOf('seen', [row('a'), row('b')]);
		const server = hub({ ...seen, id: 'archive' }, { ...seen, title: 'seen 덱 사본' }, to);
		const slides = pick([seen, to], 'seen/a');
		const { removed, failed } = await removeSlides(slides, server.space);
		expect([removed, failed.map(({ message }) => message)]).toEqual([[], ['그 사이 슬라이드가 바뀌어 삭제하지 않았습니다.']]);
		expect((await addSlides({ slides, receiver: await targetOf(server), place: 'last', redraw: false }, never, server.space)).state).toBe('failed');
		expect(server.sent).toEqual([]);
	});

	it('목록에서 본 덱이 생긴 커밋을 저장에 실어, 바이트까지 같은 사본이 id를 이어 썼으면 지우지 않는다', async () => {
		const server = hub(one);
		const slides = slidesOf(listOf([one], '1')).filter(({ id }) => id === 'a');
		server.state.since = '2';
		expect((await removeSlides(slides, server.space)).failed.map(({ message }) => message)).toEqual(['그 사이 덱이 바뀌어 삭제하지 않았습니다.']);
		expect(server.read('one')).toEqual(one);
		server.state.since = '1';
		const { removed, failed } = await removeSlides(slides, server.space);
		expect([failed, names(server.read('one'))]).toEqual([[], 'bcd']);
		// 되돌리기도 그 덱에만 쓴다
		server.state.since = '2';
		expect(await restoreDecks(removed, server.space)).toHaveLength(1);
		expect(names(server.read('one'))).toBe('bcd');
		server.state.since = '1';
		expect(await restoreDecks(removed, server.space)).toEqual([]);
		expect(server.read('one')).toEqual(one);
	});

	it('목록에서 어느 덱인지 알지 못했으면 지우지 않는다', async () => {
		const server = hub(one);
		const slides = slidesOf(listOf([one])).map((slide) => ({ ...slide, deck: { ...slide.deck, since: undefined } }));
		expect((await removeSlides(slides.slice(0, 1), server.space)).failed.map(({ message }) => message))
			.toEqual(['어느 덱인지 확인하지 못해 삭제하지 않았습니다. 다시 골라 삭제하세요.']);
		expect(server.sent).toEqual([]);
	});

	it('되돌려 저장할 수 없을 만큼 큰 덱에서는 지우지 않는다', async () => {
		const big = deckOf('big', [row('a', { notes: 'x'.repeat(300 * 1024) }), row('b', { notes: 'x'.repeat(300 * 1024) })]);
		const server = hub(big);
		const { removed, failed } = await removeSlides(pick([big], 'big/a'), server.space);
		expect([removed, failed, server.sent]).toEqual([[], [{
			id: 'big', title: 'big 덱', message: '덱의 내용이 512 KiB를 넘어 되돌릴 수 없으므로 삭제하지 않았습니다. 덱을 열어 삭제하세요.'
		}], []]);
	});

	it('그 뒤에 고친 덱은 되돌리지 않고 다른 덱은 되돌린다', async () => {
		const server = hub(...all);
		const { removed } = await removeSlides(pick(all, 'one/a', 'two/x'), server.space);
		server.files.set('one', formatDeck(deckOf('one', [row('새것')])));
		expect(await restoreDecks(removed, server.space)).toEqual([{ id: 'one', title: 'one 덱', message: '그 뒤에 고친 내용이 있어 되돌리지 않았습니다.' }]);
		expect(names(server.read('one'))).toBe('새것');
		expect(server.read('two')).toEqual(two);
	});
});

it('목록에서 두 덱을 섞어 역순으로 골라도 링크는 같은 덱에서 함께 고른 대상을 따른다', async () => {
	const source = deckOf('new-deck', [
		row('a', { section: 'old', links: [{ at: '/title', to: { segment: 'b' } }] }),
		row('b', { links: [{ at: '/title', to: { segment: 'a' } }, { at: '/body', to: { segment: 'x' } }] })
	]);
	const from = [source, two, to];
	const slides = pick(from, 'new-deck/b', 'two/x', 'new-deck/a');
	const server = hub(...from);
	const made = await deckOfSlides(slides, never, server.space);
	if (!made.ok) throw new Error(made.message);
	const result = await addSlides({ slides, receiver: await targetOf(server), place: 'first', redraw: false }, never, server.space);
	expect(result.state).toBe('added');
	for (const value of [made.deck, server.read('to')]) {
		const [b, , a] = value.segments;
		expect(b.links).toEqual([{ at: '/title', to: { segment: a.id } }, { at: '/body' }]);
		expect(a.links).toEqual([{ at: '/title', to: { segment: b.id } }]);
		expect(a).not.toHaveProperty('section');
	}
});
