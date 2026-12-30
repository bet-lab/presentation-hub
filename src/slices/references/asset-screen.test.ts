/** 화면이 내보낼 번호, 사본별로 받은 읽기 권한과 매체 사용처를 검사한다. */
import { expect, it, onTestFinished, vi } from 'vitest';
import { showAssets } from './asset-screen-harness.client.ts';
import { assetCatalog, assetUsers, choices, cropRect, type Original } from './asset-screen.client.ts';
import { assetMedia } from './asset.wire.ts';
import { exampleResults } from './example-results.values.ts';

vi.mock('$app/navigation', () => ({ beforeNavigate: () => {}, goto: async () => {} }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));
/** 머리줄의 「최근 삭제」가 읽는 목록을 그대로 본다. */
const recent = vi.hoisted((): { list: Map<string, { name: string; restore(): void }> } => ({ list: new Map() }));
vi.mock('$hub-ui/parts/recent-removals.svelte.ts', async (original) => {
	const real = await original<{ recentRemovals: typeof recent.list }>();
	recent.list = real.recentRemovals;
	return real;
});

const picture = 'media:' + '1'.repeat(64);
const fields = {
	v: 1 as const, title: '무늬', tags: [], media: [picture], collected: { at: '2026-12-22T00:00:00Z', how: '직접 제작' },
	rights: { note: '직접 제작' }
};
const source: Original = { ...fields, id: 'site-one', kind: 'site', detail: { captures: [picture] } };

it('제목과 매체가 같아도 애셋과 원본의 id를 보존하고, 덱이 쓰는 매체를 확인하지 못하면 쓰는 덱이 없는 목록으로 오인하지 않는다', () => {
	const asset = { ...fields, id: 'asset-one', kind: 'asset', from: source.id, detail: { kind: 'image', value: picture } };
	const deckMedia = [{ deck: 'a', hashes: ['1'.repeat(64)] }];
	const body = { items: [asset, source], reasons: {}, sets: [], statements: [], statementTags: [], deckMedia, writable: false };
	const result = assetCatalog(body);
	expect(result?.assets).toEqual([asset]);
	expect(result?.deckMedia).toEqual(deckMedia);
	expect(result?.sources).toEqual([source]);
	expect(result?.writable).toBe(false);
	expect(assetCatalog({ ...body, deckMedia: undefined })).toBeNull();
	const [{ hashes }] = deckMedia;
	for (const row of [{ deck: 'a' }, { deck: '', hashes }, { deck: 'a/b', hashes }, { deck: 'a', hashes: ['1'] }, { deck: 'a', hashes: [] }]) {
		expect(assetCatalog({ ...body, deckMedia: [row] }), JSON.stringify(row)).toBeNull();
	}
	expect(assetCatalog({ ...body, items: [asset] })).toBeNull();
	expect(assetCatalog({ ...body, items: [asset, asset, source] })).toBeNull();
	expect(assetCatalog({ ...body, writable: 1 })).toBeNull();
});

it('쓰는 곳은 덱의 제목으로 적고, 제목을 아직 모르면 id로 적는다. 쓰는 곳이 없거나 같은 그림의 애셋이 또 있으면 고를 수 있다', () => {
	const asset = { ...fields, id: 'asset-one', kind: 'asset', from: source.id, detail: { kind: 'image', value: picture } };
	const hash = picture.slice('media:'.length);
	const other = '2'.repeat(64);
	const users = (items: object[], used: Record<string, string[]>, titles = new Map<string, string>()) => {
		const deckMedia = Object.entries(used).map(([deck, hashes]) => ({ deck, hashes }));
		const catalog = assetCatalog({ items: [...items, source], reasons: {}, sets: [], statements: [], statementTags: [], writable: true, deckMedia });
		if (!catalog) throw new Error('목록을 읽지 못했다');
		return assetUsers(catalog, catalog.assets[0], titles);
	};
	expect(users([asset], { a: [hash], b: [hash] }, new Map([['a', '책']]))).toBe('덱 「책」, 「b」');
	expect(users([asset], {})).toBeNull();
	const two = { ...asset, id: 'asset-two' };
	expect(users([asset, two], { a: [hash] })).toBeNull();
	// 매체가 여럿이면 덱이 쓰는 것만 본다. 다른 애셋에도 있는 매체만 쓰면 고를 수 있고, 이 애셋에만 있는 매체를 하나라도 쓰면 고를 수 없다.
	const wide = { ...asset, media: [picture, 'media:' + other] };
	expect(users([wide, two], { a: [hash] })).toBeNull();
	expect(users([wide, two], { a: [hash, other] })).toBe('덱 「a」');
	expect(users([wide, two], { a: [hash], b: [other] })).toBe('덱 「b」');
	expect(users([wide], { a: [hash] })).toBe('덱 「a」');
});

it('덱마다 애셋이 가진 매체 가운데 그 덱이 쓰는 것을 한 번씩만 알려 준다', () => {
	const items = [{ id: 'asset-one', media: ['media:a', 'media:b'] }, { id: 'site-one', media: ['media:c'] }, { id: 'asset-two' }];
	expect(assetMedia(items, [{ id: 'x', hashes: ['b', 'c', 'a', 'b'] }, { id: 'y', hashes: ['c'] }])).toEqual([{ deck: 'x', hashes: ['b', 'a'] }]);
});

it('테마로 열 수 없는 파일이나 허브 토큰이 출처로 적은 애셋도 고를 수 없다', () => {
	const asset = { ...fields, id: 'asset-one', kind: 'asset', from: source.id, detail: { kind: 'image', value: picture } };
	const catalog = assetCatalog({
		items: [asset, source], reasons: {}, sets: [], statements: [], statementTags: [], deckMedia: [], writable: true, usage: [], themes: [], decks: [], themeIssues: [],
		origins: { themes: [{ name: '먹', sources: [{ item: asset.id }] }], tokens: [{ item: asset.id }] }
	});
	expect(catalog && assetUsers(catalog, catalog.assets[0], new Map())).toBe('테마 「먹」 · 허브 토큰 「library/hub-tokens.json」');
});

it('취향 메모가 나온 애셋은 쓰는 곳이 있는 것이라 고를 수 없다', () => {
	const asset = { ...fields, id: 'asset-one', kind: 'asset', from: source.id, detail: { kind: 'image', value: picture } };
	const memo = { v: 1, id: 'calm', text: '선을 얇게 긋는다', from: asset.id };
	const catalog = assetCatalog({
		items: [asset, source], reasons: {}, sets: [], statements: [memo], statementTags: [{ id: memo.id, tag: `"${'a'.repeat(64)}"` }], deckMedia: [], writable: true
	});
	expect(catalog && assetUsers(catalog, catalog.assets[0], new Map())).toBe('취향 메모 「선을 얇게 긋는다」');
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

it.each<[string, () => Response, number]>([
	['같은 판이면 받은 첫 답을 그대로 쓰고', () => reply('첫 무늬', 'now'), 1],
	['판이 다르면 그 사이의 변경을 다시 읽고', () => reply('첫 무늬', 'before'), 2],
	['판을 싣지 않은 답이면 다시 읽고', () => reply('첫 무늬'), 2],
	['첫 조회가 실패했으면 다시 읽고', () => Response.json({}, { status: 503, headers: { 'X-Hub-Event-Revision': 'now' } }), 2]
])('구독한 때와 첫 조회가 %s, 연결과 답 가운데 무엇이 먼저 와도 같다', async (_, answer, reads) => {
	for (const early of [true, false]) {
		const first = Promise.withResolvers<Response>();
		const request = vi.fn<typeof fetch>().mockReturnValueOnce(first.promise);
		if (reads === 2) request.mockResolvedValueOnce(reply('새 무늬', 'now'));
		vi.stubGlobal('fetch', request);
		const source = Object.assign(new EventTarget(), { readyState: 1, close: vi.fn() });
		vi.stubGlobal('EventSource', Object.assign(function open() { return source; }, { OPEN: 1, CLOSED: 2 }));
		// 도구 줄이 제 높이를 잰다. 시험의 문서에는 배치가 없다
		vi.stubGlobal('ResizeObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
		onTestFinished(() => { vi.unstubAllGlobals(); });
		const { target, close } = showAssets('/events-' + early);
		const connect = () => {
			for (const type of ['open', 'subscribed', 'build', 'decks']) {
				source.dispatchEvent(new MessageEvent(type, { data: '{}', lastEventId: 'greeting:now' }));
			}
		};
		if (early) connect();
		first.resolve(answer());
		await settle();
		if (!early) connect();
		await settle();
		expect(request).toHaveBeenCalledTimes(reads);
		expect(target.textContent).toContain(reads === 1 ? '첫 무늬' : '새 무늬');
		// 구독한 뒤의 실제 알림은 판을 비교하지 않고 읽는다.
		request.mockResolvedValueOnce(reply('바뀐 무늬', 'later'));
		source.dispatchEvent(new MessageEvent('library', { data: '{}', lastEventId: 'later' }));
		await settle();
		expect(request).toHaveBeenCalledTimes(reads + 1);
		expect(target.textContent).toContain('바뀐 무늬');
		await close();
	}
});

/** 목록과 항목 파일을 돌려주는 허브를 대신하고 주소마다 화면을 하나씩 띄운다. */
function shelf(items: { id: string }[]) {
	vi.stubGlobal('fetch', async (url: string) => {
		const item = items.find(({ id }) => url.endsWith('/items/' + id));
		return Response.json(item ?? { items, reasons: {}, sets: [], statements: [], statementTags: [], deckMedia: [], writable: true }, { headers: { etag: `"${'a'.repeat(64)}"` } });
	});
	vi.stubGlobal('EventSource', Object.assign(function open() { return Object.assign(new EventTarget(), { readyState: 1, close() {} }); }, { OPEN: 1, CLOSED: 2 }));
	vi.stubGlobal('ResizeObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
	onTestFinished(() => { vi.unstubAllGlobals(); });
	return async (search = '') => {
		const { target, close } = showAssets('/events-shelf', search);
		onTestFinished(close);
		await settle();
		await settle();
		return target;
	};
}
const twin = { ...fields, id: 'site-0123456789abcdef01234567', kind: 'site', title: '강 지도', collected: { at: '2026-12-26T01:02:03.000Z', how: '파일 올리기' }, detail: { captures: [picture] } };
const river = { ...twin, id: 'asset-river', kind: 'asset', from: twin.id, detail: { kind: 'image', value: picture } };

it('파일로 올린 애셋의 원본은 가져올 참고에서 거르고 상세에서 잇지 않지만, 주소로 고르면 그대로 연다', async () => {
	const open = shelf([source, twin, river]);
	expect([...(await open('?new=1')).querySelectorAll('li button')].map((button) => button.textContent)).toEqual([expect.stringContaining('무늬')]);
	const detail = await open('?item=asset-river');
	expect(detail.textContent).toContain('직접 제작');
	expect([...detail.querySelectorAll('a')].map((link) => link.getAttribute('href'))).not.toContain('/library?item=site-0123456789abcdef01234567');
	expect((await open('?from=site-0123456789abcdef01234567')).querySelector('[role=alert]')).toBeNull();
});

it('애셋이 없으면 도구 줄 한 곳에서 파일을 올리고, 가져올 참고는 작은 그림과 함께 고른다', async () => {
	const open = shelf([source, { ...source, id: 'site-two', title: '색만 모은 화면', detail: { colors: ['#0072b2'] } }]);
	const empty = await open();
	const buttons = [...empty.querySelectorAll('button')].map((button) => button.textContent.trim());
	expect(buttons.filter((label) => label === '파일 올리기' || label === '참고에서 가져오기')).toEqual(['파일 올리기', '참고에서 가져오기']);
	const rows = [...(await open('?new=1')).querySelectorAll('li button')];
	expect(rows.map((row) => row.querySelector('img')?.getAttribute('src'))).toEqual(['/media/' + '1'.repeat(64), undefined]);
	expect(rows[1].textContent).toContain('그림 없음');
});

/** 태그가 든 목록을 주고 삭제를 받는 허브. 목록을 바꾸고 알릴 수 있다. */
async function pickable(items: { id: string }[], search = '', move?: (search: string) => Promise<void>) {
	const tag = (letter: string) => `"${letter.repeat(64)}"`;
	const sent: unknown[] = [];
	const deckMedia: { deck: string; hashes: string[] }[] = [];
	const hub = { items, letter: 'a', sent, writable: true, deckMedia, answer: (): Response | Promise<Response> => Response.json({ commit: 'c'.repeat(40) }) };
	const events = Object.assign(new EventTarget(), { readyState: 1, close() {} });
	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		if (url.endsWith('/removals')) { hub.sent.push(JSON.parse(String(init?.body))); return hub.answer(); }
		return Response.json({
			items: hub.items, reasons: {}, sets: [], statements: [], statementTags: [], deckMedia: hub.deckMedia, writable: hub.writable,
			fileTags: hub.items.map(({ id }) => ({ path: 'items/' + id, tag: tag(hub.letter) }))
		});
	});
	vi.stubGlobal('EventSource', Object.assign(function open() { return events; }, { OPEN: 1, CLOSED: 2 }));
	vi.stubGlobal('ResizeObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
	onTestFinished(() => { vi.unstubAllGlobals(); });
	const { target, close } = showAssets('/events-pick', search, move);
	onTestFinished(close);
	await settle();
	const focus = (name: string) => {
		const button = [...target.querySelectorAll('button')].find((entry) => (entry.getAttribute('aria-label') ?? entry.textContent.trim()) === name);
		if (!button) throw new Error(`「${name}」 단추가 없다`);
		button.focus();
		return button;
	};
	return {
		hub, target, tag,
		focus,
		async press(name: string) {
			focus(name).click();
			await settle();
		},
		async refresh(change: Partial<typeof hub>) {
			Object.assign(hub, change);
			events.dispatchEvent(new MessageEvent('library', { data: '{}', lastEventId: 'later' }));
			await settle();
		}
	};
}
const sky = { ...river, id: 'asset-sky', title: '하늘', from: source.id };
const sea = { ...river, id: 'asset-sea', title: '바다', from: source.id };

it('고른 뒤에 애셋이 바뀌거나 쓰는 곳이 생겨도, 고를 때 본 판을 모두 보내 서버가 남기게 한다', async () => {
	const { hub, target, tag, press, refresh } = await pickable([source, sky, sea]);
	await press('「하늘」 고르기');
	await press('「바다」 고르기');
	await refresh({ letter: 'b' });
	hub.answer = () => Response.json({ message: '그 사이 내용이 바뀌어 삭제하지 않았습니다.' }, { status: 412 });
	await press('삭제');
	const both = { remove: ['asset-sky', 'asset-sea'].map((id) => ({ id, tag: tag('a') })) };
	expect(hub.sent).toEqual([both]);
	await settle();

	// 끝나지 않은 요청처럼 화면이 모르는 곳에서 쓰면 서버가 모두 남긴다. 화면은 쓰는 것만 빼고 다시 골라 둔다.
	const count = () => target.querySelector('[data-pick-bar] [role=status]')?.textContent;
	expect(count()).toBeUndefined();
	await press('「하늘」 고르기');
	await press('「바다」 고르기');
	hub.answer = () => Response.json({ message: '쓰는 곳이 있어 삭제하지 않았습니다.', used: [{ id: 'asset-sky', title: '하늘', users: '끝나지 않은 요청 「색」' }] }, { status: 409 });
	await press('삭제');
	await vi.waitFor(() => { expect(count()).toBe('1개 고름'); });
	expect([...target.querySelectorAll('[data-asset]')].map((entry) => entry.getAttribute('data-asset'))).toEqual(expect.arrayContaining(['asset-sky', 'asset-sea']));
	// 고른 것과 상관없는 까닭으로 거절하면 고른 것을 그대로 둔다.
	hub.answer = () => Response.json({ message: '읽지 못한 파일이 있어 삭제하지 않았습니다: decks/a/deck.json' }, { status: 422 });
	await press('삭제');
	await settle();
	expect(count()).toBe('1개 고름');
	hub.answer = () => Response.json({ commit: 'c'.repeat(40) });
	await press('삭제');
	expect(hub.sent.slice(1)).toEqual([['asset-sky', 'asset-sea'], ['asset-sea'], ['asset-sea']].map((ids) => ({ remove: ids.map((id) => ({ id, tag: tag('b') })) })));

	// 목록에서 빠진 것도 조용히 빼지 않고 고른 대로 보낸다.
	await refresh({ items: [source, sky, sea] });
	await press('「하늘」 고르기');
	await press('「바다」 고르기');
	await refresh({ items: [source, sky] });
	expect(count()).toBe('2개 고름');
	await press('삭제');
	expect(hub.sent.at(-1)).toEqual({ remove: ['asset-sky', 'asset-sea'].map((id) => ({ id, tag: tag('b') })) });
});

it('알림을 놓쳐도 「최근 삭제」에서 그 커밋을 지목해 한 번만 되돌린다', async () => {
	recent.list.clear();
	const { hub, target, press } = await pickable([source, sky, sea, { ...sky, id: 'asset-rain', title: '비' }]);
	const commits = [...'abcdef'].map((letter) => letter.repeat(40));
	const left = [...commits];
	hub.answer = () => Response.json({ commit: left.shift() });
	await press('「하늘」 고르기');
	await press('「바다」 고르기');
	await press('삭제');
	await press('「비」 고르기');
	await press('삭제');
	const names = () => [...recent.list.values()].map(({ name }) => name);
	await vi.waitFor(() => { expect(names()).toEqual(['라이브 · 애셋 2개 · 「하늘」, 「바다」', '라이브 · 애셋 · 비']); });
	const [both] = recent.list.values();
	both.restore();
	both.restore();
	await settle();
	expect(hub.sent.slice(2)).toEqual([{ undelete: commits[0] }]);
	expect(names()).toEqual(['라이브 · 애셋 · 비']);

	// 다른 창에서 되돌린 것을 다른 차례로 골라 다시 삭제하면, 지난 커밋을 지목하는 줄은 남지 않는다.
	for (const [first, second] of [['바다', '하늘'], ['하늘', '바다']]) {
		await vi.waitFor(() => { expect(target.querySelectorAll('[data-asset]')).toHaveLength(3); });
		await press(`「${first}」 고르기`);
		await press(`「${second}」 고르기`);
		await press('삭제');
		await vi.waitFor(() => { expect(names()).toEqual(['라이브 · 애셋 · 비', `라이브 · 애셋 2개 · 「${first}」, 「${second}」`]); });
	}
});

it('답을 기다리는 동안 다른 애셋을 고르기 시작했으면, 거절한 답이 와도 앞에 고른 것을 섞지 않는다', async () => {
	const { hub, target, press } = await pickable([source, sky, sea, { ...sky, id: 'asset-rain', title: '비' }]);
	const late = Promise.withResolvers<Response>();
	const answer = hub.answer;
	hub.answer = () => late.promise;
	await press('「하늘」 고르기');
	await press('「바다」 고르기');
	await press('삭제');
	await press('「비」 고르기');
	late.resolve(Response.json({ message: '쓰는 곳이 있습니다.', used: [{ id: 'asset-sky' }] }, { status: 409 }));
	await vi.waitFor(() => { expect(target.querySelectorAll('[data-asset]')).toHaveLength(3); });
	await settle();
	expect(target.querySelector('[data-pick-bar] [role=status]')?.textContent).toBe('1개 고름');
	hub.answer = answer;
	await press('삭제');
	expect(hub.sent.map((body) => JSON.stringify(body).match(/asset-[a-z]+/g))).toEqual([['asset-sky', 'asset-sea'], ['asset-rain']]);
});

it('쓰기가 잠기면 골라 둔 것은 남기되 삭제하거나 더 고르지 못하게 한다', async () => {
	const { target, press, refresh } = await pickable([source, sky, sea]);
	await press('「하늘」 고르기');
	const bar = () => [...target.querySelectorAll<HTMLButtonElement>('[data-pick-bar] button')].map((button) => [button.textContent.trim(), button.disabled]);
	expect(bar()).toEqual([['모두 고르기', false], ['모두 해제', false], ['삭제', false]]);
	await refresh({ writable: false });
	expect(bar()).toEqual([['모두 해제', false], ['삭제', true]]);
});

it('덱이 대표가 아닌 매체만 써도 카드와 상세에 그 덱을 적고 고를 수 없다. 종류를 적지 않은 애셋도 같고, 쓰는 덱을 읽지 못하면 앞의 목록을 두고 고르지 못하게 한다', async () => {
	const other = '2'.repeat(64);
	const wide = { ...sky, media: [picture, 'media:' + other] };
	const bare = { ...wide, detail: undefined };
	const { target, refresh } = await pickable([source, wide, sea], '?item=asset-sky');
	const picks = () => [...target.querySelectorAll('article button[aria-label]')].map((button) => button.getAttribute('aria-label'));
	const detail = () => target.querySelector('.asset-detail')?.textContent.trim();
	expect(picks()).toEqual(['「하늘」 고르기', '「바다」 고르기']);
	expect(detail()).toContain('같은 파일을 쓰는 덱 · 없음');
	await refresh({ deckMedia: [{ deck: 'book', hashes: [other] }] });
	expect(picks()).toEqual(['「바다」 고르기']);
	expect([...target.querySelectorAll('[data-asset-users]')].map((line) => line.textContent)).toEqual(['덱 「book」에서 사용']);
	expect(detail()).toContain('같은 파일을 쓰는 덱 · book');
	expect(detail()).toMatch(/^그림/);
	await refresh({ items: [source, bare, sea] });
	expect(detail()).toMatch(/^애셋/);
	expect(picks()).toEqual(['「바다」 고르기']);
	expect(detail()).toContain('같은 파일을 쓰는 덱 · book');
	await refresh({ items: [source, sky, sea], deckMedia: [{ deck: '', hashes: [other] }] });
	expect(target.textContent).toContain('애셋 목록을 불러오지 못했습니다.');
	expect(detail()).toMatch(/^애셋/);
	expect(picks()).toEqual([]);
});

it('상세를 열어 둔 애셋까지 고른 것을 한 번에 삭제하면 상세를 닫고, 다른 애셋만 삭제하면 그대로 둔다', async () => {
	const move = vi.fn(async () => {});
	const { press, target } = await pickable([source, sky, sea, { ...sky, id: 'asset-rain', title: '비' }], '?item=asset-sky', move);
	expect(target.querySelector('.asset-detail')).not.toBeNull();
	await press('「비」 고르기');
	await press('삭제');
	expect(move).not.toHaveBeenCalled();
	await press('「하늘」 고르기');
	await press('「바다」 고르기');
	await press('삭제');
	expect(move).toHaveBeenCalledExactlyOnceWith('');
});

it('모두 고르면 「모두 해제」로, 해제하거나 삭제하면 목록으로 초점을 옮긴다', async () => {
	const { hub, target, press } = await pickable([source, sky, sea]);
	const list = () => target.querySelector('article')?.parentElement;
	await press('「하늘」 고르기');
	await press('모두 고르기');
	expect(document.activeElement?.textContent.trim()).toBe('모두 해제');
	await press('모두 해제');
	expect(document.activeElement).toBe(list());
	await press('「하늘」 고르기');
	await press('삭제');
	expect(document.activeElement).toBe(list());
	expect(hub.sent).toHaveLength(1);
});

it('초점이 있던 고르기 단추가 없어지면 그 카드에, 카드까지 없어지면 목록에, 목록까지 없어지면 본문에 초점을 둔다', async () => {
	const own = '3'.repeat(64);
	const used = { ...sky, media: [picture, 'media:' + own] };
	const { target, focus, press, refresh } = await pickable([source, used, sea]);
	focus('「하늘」 고르기');
	await refresh({ deckMedia: [{ deck: 'book', hashes: [own] }] });
	expect(document.activeElement?.textContent).toBe('하늘');
	await refresh({ items: [source, sea], deckMedia: [] });
	expect(document.activeElement).toBe(target.querySelector('article')?.parentElement);
	// 남은 단추에 있던 초점은 그대로 둔다.
	const kept = focus('「바다」 고르기');
	await refresh({ items: [source, used, sea] });
	expect(document.activeElement).toBe(kept);
	// 골라 둔 동안 쓰이기 시작한 애셋은 고르기를 풀 때 단추가 없어진다.
	await press('「하늘」 고르기');
	await refresh({ deckMedia: [{ deck: 'book', hashes: [own] }] });
	await press('「하늘」 고르기');
	expect(document.activeElement?.textContent).toBe('하늘');
	await refresh({ items: [source, sea] });
	focus('「바다」 고르기');
	await refresh({ items: [source] });
	expect(document.activeElement).toBe(target);
});

it('고르지 않은 것이 남지 않아 「모두 고르기」가 없어지면 「모두 해제」로 초점을 옮긴다', async () => {
	const { focus, press, refresh } = await pickable([source, sky, sea]);
	await press('「하늘」 고르기');
	focus('모두 고르기');
	await refresh({ items: [source, sky] });
	expect(document.activeElement?.textContent.trim()).toBe('모두 해제');
	// 다시 생겨도 초점을 빼앗지 않는다.
	await refresh({ items: [source, sky, sea] });
	expect(document.activeElement?.textContent.trim()).toBe('모두 해제');
});

it('카드의 출처는 제목과 다를 때만 적고, 상세의 머리에는 파일 이름을 적지 않는다', async () => {
	const open = shelf([source, twin, river, { ...river, id: 'asset-cut', title: '강의 하류', from: source.id }]);
	const cards = [...(await open()).querySelectorAll('article')].map((card) => card.textContent.replace(/\s+/g, ' ').trim());
	expect(cards).toEqual(['불러오는 중 그림 · 2026-12-26 강 지도', '불러오는 중 그림 · 2026-12-26 강의 하류 무늬']);
	expect((await open('?item=asset-river')).querySelector('section')?.textContent).not.toContain('asset-river');
});

/** 파일을 올려 저장하고, 새 목록을 기다리는 데까지 간다. 목록의 답은 붙들어 둔다. */
async function uploaded() {
	const lists: PromiseWithResolvers<Response>[] = [];
	const events = Object.assign(new EventTarget(), { readyState: 1, close() {} });
	const list = () => Response.json({ items: [source], reasons: {}, sets: [], statements: [], statementTags: [], deckMedia: [], writable: true });
	vi.stubGlobal('fetch', async (url: string) => {
		if (url.endsWith('/media')) return new Response(null, { status: 204, headers: { 'x-deck-media': 'ticket' } });
		if (url.includes('/assets/')) {
			return Response.json({ ...river, id: url.slice(url.lastIndexOf('/') + 1), from: 'site-saved' }, { status: 201, headers: { etag: `"${'a'.repeat(64)}"` } });
		}
		if (url !== '/api/library') return Response.json({}, { status: 404 });
		const answer = Promise.withResolvers<Response>();
		lists.push(answer);
		return answer.promise;
	});
	vi.stubGlobal('EventSource', Object.assign(function open() { return events; }, { OPEN: 1, CLOSED: 2 }));
	vi.stubGlobal('ResizeObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
	Object.assign(URL, { createObjectURL: () => 'blob:one', revokeObjectURL: () => {} });
	onTestFinished(() => { vi.unstubAllGlobals(); });
	const move = vi.fn(async () => {});
	const { target, close } = showAssets('/events-saved', '?upload=1', move);
	lists[0]?.resolve(list());
	await settle();
	const input = target.querySelector<HTMLInputElement>('input[type=file]');
	Object.defineProperty(input, 'files', { value: [new File([new Uint8Array(8)], '격자.png', { type: 'image/png' })] });
	input?.dispatchEvent(new Event('change', { bubbles: true }));
	for (const field of target.querySelectorAll<HTMLInputElement>('fieldset :is(input, textarea)[required]')) {
		field.value = '격자';
		field.dispatchEvent(new Event('input', { bubbles: true }));
	}
	target.querySelector('form')?.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
	await vi.waitFor(() => { expect(lists).toHaveLength(2); });
	return { lists, list, events, move, target, close };
}

it('저장한 뒤 목록을 읽는 사이에 다른 알림이 와도 새 목록이 온 다음에 상세로 가고, 그동안 양식은 잠겨 있다', async () => {
	const { lists, list, events, move, target, close } = await uploaded();
	onTestFinished(close);
	events.dispatchEvent(new MessageEvent('decks', { data: '{}', lastEventId: 'later' }));
	await settle();
	expect(lists).toHaveLength(3);
	lists[1]?.resolve(list());
	await settle();
	expect(move).not.toHaveBeenCalled();
	expect(target.querySelector('fieldset')?.disabled).toBe(true);
	lists[2]?.resolve(list());
	await vi.waitFor(() => { expect(move).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^\?item=asset-/)); });
});

it('저장한 뒤 목록을 읽는 사이에 다른 화면으로 가면 그 화면의 주소를 애셋으로 바꾸지 않는다', async () => {
	const { lists, list, move, close } = await uploaded();
	await close();
	lists[1]?.resolve(list());
	await settle();
	await settle();
	expect(move).not.toHaveBeenCalled();
});

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function reply(title: string, revision?: string) {
	const asset = { ...fields, title, id: 'asset-one', kind: 'asset', from: source.id, detail: { kind: 'image', value: picture } };
	return Response.json({
		items: [asset, source], reasons: {}, sets: [], statements: [], statementTags: [], deckMedia: [], writable: true
	}, { headers: revision ? { 'X-Hub-Event-Revision': revision } : {} });
}

/** 내 목록과 예제 목록을 따로 답하고, 주소를 바꾸는 부름은 적기만 한다. */
async function learner(mine: { id: string; title?: string }[], search: string, writable = true, shown?: { id: string }[]) {
	const sent: string[] = [];
	const moves: string[] = [];
	const board = { ...river, id: 'asset-two-rules-colors', title: '두 색', from: source.id, media: [], detail: { kind: 'palette', value: ['#0072b2', '#ae4b12'] } };
	const body = (items: object[], extra = {}) => ({ items, reasons: {}, sets: [], statements: [], statementTags: [], deckMedia: [], writable, ...extra });
	const theme = { id: 'paper', name: '종이', status: 'candidate', sources: [{ item: board.id, took: '차트의 첫째 색' }] };
	const links = { themes: [theme], usage: [{ item: board.id, decks: [], themes: [{ id: 'paper', direct: true, via: [] }] }], decks: [], themeIssues: [], origins: { themes: [], tokens: [] } };
	const state = { mine, examples: shown ?? [board, source], answer: (): Response | Promise<Response> => Response.json({}, { status: 201 }) };
	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		if (init?.method === 'POST') { sent.push(url + ' ' + new Headers(init.headers).get('if-none-match')); return state.answer(); }
		return Response.json(url === '/api/examples' ? body(state.examples, links) : body(state.mine));
	});
	vi.stubGlobal('EventSource', Object.assign(function open() { return Object.assign(new EventTarget(), { readyState: 1, close() {} }); }, { OPEN: 1, CLOSED: 2 }));
	vi.stubGlobal('ResizeObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
	onTestFinished(() => { vi.unstubAllGlobals(); });
	const { target, close } = showAssets('/events-learn', search, async (value) => { moves.push(value); });
	onTestFinished(close);
	const find = (name: string) => [...target.querySelectorAll('button')].find((button) => button.textContent.trim() === name);
	await vi.waitFor(() => { expect(target.textContent).not.toMatch(/불러오는 중입니다/); });
	return { target, sent, moves, state, board, find, press: async (name: string) => { find(name)?.click(); await settle(); await settle(); } };
}

it('애셋이 없으면 세 자리의 쓰임과 예제가 바로 보이고, 있으면 「쓰는 법」을 눌러야 보인다', async () => {
	const empty = await learner([], '');
	expect([...empty.target.querySelectorAll('dt')].map((name) => name.textContent)).toEqual(['참고', '애셋', '덱에 바로 넣기']);
	expect(empty.target.textContent).toContain('애셋 0개');
	expect(empty.find('쓰는 법')).toBeUndefined();
	await empty.press('두 색');
	expect(empty.moves).toEqual(['?example=asset-two-rules-colors']);
	const full = await learner([source, sky], '');
	expect(full.target.querySelector('dl')).toBeNull();
	await full.press('쓰는 법');
	expect(full.moves).toEqual(['?guide=1']);
	const guide = await learner([source, sky], '?guide=1');
	await guide.press('두 색');
	await guide.press('닫기');
	expect(guide.moves).toEqual(['?guide=1&example=asset-two-rules-colors', '']);
});

it('예제는 쓰인 결과와 역할, 원본과 이용 조건을 보이고, 가져오기를 눌러야 한 번 저장한다', async () => {
	const { target, sent, moves, state, board, press, find } = await learner([], '?example=asset-two-rules-colors');
	for (const text of ['쓰인 결과', '테마 「종이」 · 차트의 첫째 색', '원본 · 무늬', '직접 제작', '#0072b2 · #ae4b12']) expect(target.textContent).toContain(text);
	expect(target.querySelector('figure img')?.getAttribute('alt')).toBeTruthy();
	expect(sent).toEqual([]);
	state.answer = () => Response.json({ message: '저장할 수 없습니다.' }, { status: 409 });
	await press('내 애셋으로 가져오기');
	expect(target.querySelector('section [role=alert]')?.textContent).toBe('저장할 수 없습니다.');
	expect(moves).toEqual([]);
	state.answer = () => { state.mine = [source, board]; return Response.json({}, { status: 201 }); };
	await press('내 애셋으로 가져오기');
	expect(sent).toEqual(Array(2).fill('/api/assets/asset-two-rules-colors/example *'));
	await vi.waitFor(() => { expect(moves).toEqual(['?item=asset-two-rules-colors']); });
	expect(find('내 애셋에서 보기')).toBeDefined();
	expect((await learner([], '?example=asset-two-rules-colors', false)).find('내 애셋으로 가져오기')?.disabled).toBe(true);
	expect((await learner([], '?example=asset-absent')).target.textContent).toContain('이 예제를 찾을 수 없습니다.');
});

it('id만 같은 다른 애셋이나 참고가 내 자료에 있으면 가져온 것으로 보지 않고 가져오지도 못하게 한다', async () => {
	const { board } = await learner([], '');
	const search = '?example=' + board.id;
	const own = { ...board, title: '내 색', detail: { kind: 'palette', value: ['#111111'] } };
	const page = { ...source, title: '다른 화면', rights: { note: '다른 조건' } };
	for (const [mine, text] of [[[own, source], '다른 애셋이 내 자료에'], [[page], '다른 참고가 내 자료에'], [[board, page], '다른 참고가 내 자료에']] as const) {
		const { target, find } = await learner([...mine], search);
		expect(target.textContent).toContain(text);
		expect(target.textContent).toContain('「' + mine.at(text.includes('참고') ? -1 : 0)?.title + '」');
		expect([find('내 애셋으로 가져오기'), find('내 애셋에서 보기')]).toEqual([undefined, undefined]);
	}
	expect((await learner([{ ...board, title: '고친 제목' }, source], search)).find('내 애셋에서 보기')).toBeDefined();
});

it('라이브러리가 빈 예제 폴더는 없다고 알리고, 읽지 못했을 때만 다시 시도하게 한다', async () => {
	const none = await learner([], '', true, []);
	expect(none.target.textContent).toContain('이 허브에는 예제가 없습니다.');
	expect(none.target.textContent).not.toContain('열어 보세요');
	expect(none.find('다시 불러오기')).toBeUndefined();
	const broken = await learner([], '', true, [{ id: '../bad' }]);
	expect(broken.target.textContent).toContain('예제를 불러오지 못했습니다.');
	expect(broken.find('다시 불러오기')).toBeDefined();
});

it('예제 애셋마다 쓰인 결과의 그림이 있다', () => {
	const files = Object.keys(import.meta.glob('../../../examples/content/library/items/asset-*.json'));
	const ids = files.map((file) => file.split('/').at(-1)?.slice(0, -'.json'.length)).sort();
	expect(Object.keys(exampleResults).sort()).toEqual(ids);
	const pictures = Object.keys(import.meta.glob('../../../static/example-results/*.webp')).map((file) => file.slice('../../../static'.length));
	expect(Object.values(exampleResults).map(({ src }) => src).sort()).toEqual(pictures.sort());
});
