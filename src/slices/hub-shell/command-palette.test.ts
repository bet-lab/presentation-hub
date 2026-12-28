/** 팔레트가 목록을 받는 동안, 받지 못했을 때, 다 받은 뒤에 보이는 줄을 본다. 고른 뒤의 이동은 tests/e2e/hub-shell.spec.ts 가 본다 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { showPalette } from './palette-harness.svelte.ts';
import type { PaletteAction } from './palette-actions.svelte.ts';
import type { PaletteSceneJson } from './shell-generation.wire.ts';

const page = vi.hoisted((): { route: { id: string }; params: { id?: string }; url: URL; state: App.PageState } =>
	({ route: { id: '' }, params: {}, url: new URL('http://hub.test/slides'), state: {} }));
vi.mock('$app/state', () => ({ page }));
const goto = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', () => ({ goto }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

const DECKS = { decks: [{ id: 'demo', title: '작은 규칙이 만드는 무늬' }] };
const LIBRARY = { items: [{ id: 'site-one', title: '차분한 표', tags: [] }], writable: true };
const EMPTY = '찾는 것이 없습니다.';
const DRAFT = { name: 'draft' };
const SCENE: PaletteSceneJson = { id: 'two-column', name: '두 단' };

let close: (() => Promise<void>) | undefined;
let turn: (open: boolean) => void;
/** 주소마다 다음 답을 손으로 준다 */
let asked: { url: string; answer: (response: Response) => void }[];

beforeEach(() => {
	asked = [];
	page.route.id = '/(hub)/(live)/slides';
	page.params = {};
	page.url = new URL('http://hub.test/slides');
	page.state = {};
	goto.mockClear();
	vi.stubGlobal('fetch', vi.fn((url: string) => new Promise<Response>((answer) => asked.push({ url, answer }))));
	// 시험의 문서에는 배치가 없다
	vi.stubGlobal('ResizeObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
	vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: false }));
	Element.prototype.scrollIntoView = () => {};
});

afterEach(async () => {
	await close?.();
	close = undefined;
	vi.unstubAllGlobals();
});

const show = (o: Partial<Parameters<typeof showPalette>[0]> = {}) => {
	({ close, turn } = showPalette({ actions: [], scenes: [], sceneList: 'ready', onscenes: () => {}, workspace: null, ...o }));
};
/** 이 주소로 보낸 아직 답하지 않은 요청 가운데 가장 앞의 것에 답한다 */
const answer = async (url: string, response: Response) => {
	const index = await vi.waitFor(() => {
		const at = asked.findIndex((request) => request.url === url);
		if (at < 0) throw new Error(url + ' 를 받지 않았다');
		return at;
	});
	asked.splice(index, 1)[0].answer(response);
};
const options = () => [...document.querySelectorAll('[role=option]')].map((row) => row.textContent.trim());
const chosen = () => document.querySelector('[role=option][aria-selected=true]')?.textContent.trim();
const row = (name: string) => vi.waitFor(() => {
	const found = [...document.querySelectorAll<HTMLElement>('[role=option]')].find((one) => one.textContent.includes(name));
	if (!found) throw new Error(name + ' 줄이 없다: ' + options().join(' | '));
	return found;
});
const search = async (words: string) => {
	const input = await vi.waitFor(() => {
		const found = document.querySelector<HTMLInputElement>('input[role=combobox]');
		if (!found) throw new Error('찾는 칸이 없다');
		return found;
	});
	input.value = words;
	input.dispatchEvent(new Event('input', { bubbles: true }));
	return input;
};

it('목록을 받는 동안에는 받는 중이라고 하고, 다 받은 뒤에만 찾는 것이 없다고 한다', async () => {
	show();
	await search('없는 말');
	await vi.waitFor(() => expect(options()).toEqual(['덱 목록을 불러오는 중입니다.', '참고와 테마 목록을 불러오는 중입니다.']));
	expect((await row('덱 목록을 불러오는 중입니다.')).getAttribute('aria-disabled')).toBe('true');
	expect(document.body.textContent).not.toContain(EMPTY);

	await answer('/decks.json', Response.json(DECKS));
	await vi.waitFor(() => expect(options()).toEqual(['참고와 테마 목록을 불러오는 중입니다.']));
	expect(document.body.textContent).not.toContain(EMPTY);

	await answer('/api/library', Response.json(LIBRARY));
	await vi.waitFor(() => expect(document.body.textContent).toContain(EMPTY));
	expect(options()).toEqual([]);
});

it('받지 못한 목록은 팔레트 안의 줄로 알리고, Enter로 그 자리에서 다시 받는다', async () => {
	show();
	await answer('/api/library', Response.json(LIBRARY));
	const input = await search('무늬');
	await vi.waitFor(() => expect(options()).toEqual(['덱 목록을 불러오는 중입니다.']));
	await answer('/decks.json', new Response('no', { status: 500 }));
	const failed = await row('덱 목록을 불러오지 못했습니다.');
	expect(failed.textContent).toContain('다시 불러오기');
	await vi.waitFor(() => expect(failed.getAttribute('aria-selected')).toBe('true'));

	input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
	await row('덱 목록을 불러오는 중입니다.');
	await answer('/decks.json', Response.json(DECKS));
	const deck = await row('작은 규칙이 만드는 무늬');
	await vi.waitFor(() => expect(deck.getAttribute('aria-selected')).toBe('true'));
	expect(document.body.textContent).not.toContain('불러오지 못했습니다.');
});

it('받지 못한 목록이 있어도 찾은 것이 먼저 골라진다', async () => {
	show();
	await answer('/decks.json', new Response('no', { status: 500 }));
	await answer('/api/library', Response.json(LIBRARY));
	await search('차분');
	await vi.waitFor(() => expect(options()).toEqual([expect.stringContaining('차분한 표'), expect.stringContaining('덱 목록을 불러오지 못했습니다.')]));
	const found = await row('차분한 표');
	await vi.waitFor(() => expect(found.getAttribute('aria-selected')).toBe('true'));
});

it('찾는 말을 친 채 다시 받은 목록에서 빠진 덱의 줄은 남지 않는다', async () => {
	show();
	await answer('/decks.json', Response.json({ decks: [...DECKS.decks, { id: 'gone', title: '없어질 무늬' }] }));
	await answer('/api/library', new Response('no', { status: 500 }));
	await search('무늬');
	await vi.waitFor(() => expect(options()).toHaveLength(3));
	(await row('참고와 테마 목록을 불러오지 못했습니다.')).click();
	await answer('/decks.json', Response.json(DECKS));
	await answer('/api/library', Response.json(LIBRARY));
	await vi.waitFor(() => expect(options()).toEqual([expect.stringContaining('작은 규칙이 만드는 무늬')]));
});

it('장면은 화면의 이름과 id를 함께 보이고, 낱말의 차례를 바꿔 이름으로 찾아도 나온다', async () => {
	show({ workspace: DRAFT, scenes: [
		{ id: 'comparison', name: '두 안 비교' }, { id: 'two-column', name: '두 단' }
	] });
	await answer('/w/[name]/decks.json', Response.json(DECKS));
	await answer('/api/w/[name]/library', Response.json(LIBRARY));
	await search('비교 두');
	await vi.waitFor(() => expect(options()).toEqual(['두 안 비교 comparison']));
	await search('column');
	await vi.waitFor(() => expect(options()).toEqual(['두 단 two-column']));
});

it('라이브에서는 장면을 찾지 않는다', async () => {
	show({ scenes: [SCENE], sceneList: 'failed' });
	await answer('/decks.json', Response.json(DECKS));
	await answer('/api/library', Response.json(LIBRARY));
	await search('두 단');
	await vi.waitFor(() => expect(options()).toEqual([]));
	expect(document.body.textContent).toContain(EMPTY);
});

it('장면 목록을 틀이 받는 중이거나 받지 못했으면 찾을 때 그렇다고 한다', async () => {
	show({ workspace: DRAFT, sceneList: 'loading' });
	await search('두 단');
	await row('슬라이드 코드 목록을 불러오는 중입니다.');
	await close?.();

	const retry = vi.fn();
	show({ workspace: DRAFT, sceneList: 'failed', onscenes: retry });
	await search('두 단');
	(await row('슬라이드 코드 목록을 불러오지 못했습니다.')).click();
	expect(retry).toHaveBeenCalledOnce();
});

const action = (name: string, label: string, o: Partial<PaletteAction> = {}): PaletteAction =>
	({ name, label, words: [], Icon: Blank, writes: false, run: () => {}, ...o });
const Blank: PaletteAction['Icon'] = () => ({});

it('받은 동작을 이름이나 다른 말로 찾아 하고, 읽기 전용이면 내용을 고치는 동작만 막는다', async () => {
	const run = vi.fn();
	show({ actions: [action('new-deck', '새 덱', { writes: true }), action('mode', '어둡게 보기', { words: ['화면 밝기 바꾸기'], run })] });
	const create = await row('새 덱');
	expect(create.getAttribute('aria-disabled')).toBe('false');
	await answer('/decks.json', Response.json(DECKS));
	await answer('/api/library', Response.json({ ...LIBRARY, writable: false }));
	await vi.waitFor(() => expect(create.getAttribute('aria-disabled')).toBe('true'));

	const input = await search('밝기');
	await vi.waitFor(() => expect(options()).toEqual(['어둡게 보기']));
	input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
	await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
	await vi.waitFor(() => expect(options()).toEqual([]));
});

it('테마를 이름으로 찾아 고르면 그 테마를 고른 테마 화면으로 간다', async () => {
	show();
	await answer('/decks.json', Response.json(DECKS));
	await answer('/api/library', Response.json({ ...LIBRARY, themes: [{ id: 'night-field', name: '밤의 시야', status: 'candidate' }] }));
	await search('시야');
	await vi.waitFor(() => expect(options()).toEqual(['밤의 시야 night-field']));
	(await row('밤의 시야')).click();
	expect(goto).toHaveBeenCalledExactlyOnceWith('/(hub)/(live)/themes?theme=night-field', undefined);
});

it('이미 그 화면이면 보던 덱과 화면비, 거르개를 지키고 고른 것만 바꾼다', async () => {
	const stay = { reset: false, shallow: true, persistState: true };
	const choose = async (words: string) => {
		show({ workspace: DRAFT, scenes: [SCENE] });
		await answer('/w/[name]/decks.json', Response.json(DECKS));
		await answer('/api/w/[name]/library', Response.json({ ...LIBRARY, themes: [{ id: 'night-field', name: '밤의 시야', status: 'candidate' }] }));
		await search(words);
		(await row(words)).click();
		await vi.waitFor(() => expect(goto).toHaveBeenCalledOnce());
		await close?.();
		const call: unknown = goto.mock.lastCall;
		goto.mockClear();
		return call;
	};
	page.route.id = '/(hub)/w/[name]/scenes';
	page.url = new URL('http://hub.test/w/draft/scenes?scene=pan-board&deck=demo&ratio=16:10');
	expect(await choose('두 단')).toEqual(['/(hub)/w/[name]/scenes?scene=two-column&deck=demo&ratio=16%3A10', { ...stay, replace: true, state: {} }]);

	page.route.id = '/(hub)/w/[name]/themes';
	page.url = new URL('http://hub.test/w/draft/themes?deck=demo&stop=3&large=1&theme=paper&request=one');
	page.state = { opened: true };
	expect(await choose('밤의 시야')).toEqual(['/(hub)/w/[name]/themes?deck=demo&stop=3&large=1&theme=night-field', { ...stay, replace: true, state: { opened: true } }]);

	// 참고의 상세는 닫힌 화면에서 열 때만 방문 기록을 쌓는다. 보던 묶음에 없는 참고일 수 있어 묶음은 비운다.
	page.route.id = '/(hub)/w/[name]/library';
	page.url = new URL('http://hub.test/w/draft/library?set=reading&mark=like');
	page.state = {};
	expect(await choose('차분한 표')).toEqual(['/(hub)/w/[name]/library?mark=like&item=site-one', { ...stay, replace: false, state: { opened: true } }]);
	page.url = new URL('http://hub.test/w/draft/library?item=site-two&piece=page-2');
	page.state = { opened: true };
	expect(await choose('차분한 표')).toEqual(['/(hub)/w/[name]/library?item=site-one', { ...stay, replace: true, state: { opened: true } }]);
});

it('다시 열어 목록을 새로 받는 동안에도 앞에서 안 쓰기 권한으로 동작을 고른다', async () => {
	const run = vi.fn();
	show({ actions: [action('new-deck', '새 덱', { writes: true, run })] });
	await answer('/decks.json', Response.json(DECKS));
	await answer('/api/library', Response.json(LIBRARY));
	turn(false);
	await vi.waitFor(() => expect(options()).toEqual([]));
	turn(true);
	const input = await search('새 덱');
	const create = await row('새 덱');
	expect(asked.map(({ url }) => url)).toContain('/api/library');
	await vi.waitFor(() => expect([create.getAttribute('aria-disabled'), create.getAttribute('aria-selected')]).toEqual(['false', 'true']));
	input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
	await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
});

const MANY = { decks: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: 'deck-' + n, title: `덱 ${n}`, edited: n })) };

it('치기 전에는 최근에 고친 덱 다섯, 동작, 페이지 차례로 두고, 치면 모든 덱과 장면, 참고에서 찾고, 지우면 처음으로 돌아온다', async () => {
	show({ workspace: DRAFT, scenes: [SCENE], actions: [action('new-deck', '새 덱')] });
	await row('덱 목록을 불러오는 중입니다.');
	expect(document.body.textContent).not.toContain('참고와 테마 목록을');
	await answer('/w/[name]/decks.json', Response.json(MANY));
	await answer('/api/w/[name]/library', Response.json(LIBRARY));
	const first = [...[7, 6, 5, 4, 3].map((n) => `덱 편집 덱 ${n} deck-${n}`), '새 덱', '덱', '슬라이드', '슬라이드 코드', '참고', '애셋', '테마', '요청'];
	await vi.waitFor(() => expect(options()).toEqual(first));
	await vi.waitFor(() => expect(chosen()).toBe('덱 편집 덱 7 deck-7'));

	await search('덱 1');
	await vi.waitFor(() => expect(options()).toEqual(['덱 편집 덱 1 deck-1']));
	await vi.waitFor(() => expect(chosen()).toBe('덱 편집 덱 1 deck-1'));
	await search('두 단');
	await vi.waitFor(() => expect(options()).toEqual(['두 단 two-column']));
	await search('차분');
	await vi.waitFor(() => expect(options()).toEqual([expect.stringContaining('차분한 표')]));

	await search('');
	await vi.waitFor(() => expect(options()).toEqual(first));
	await vi.waitFor(() => expect(chosen()).toBe('덱 편집 덱 7 deck-7'));
});

it('덱을 받기 전에 고르기를 옮겼으면 그 줄을 지킨다', async () => {
	show();
	await vi.waitFor(() => expect(chosen()).toBe('덱'));
	const input = await search('');
	input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
	await vi.waitFor(() => expect(chosen()).toBe('슬라이드'));
	await answer('/decks.json', Response.json(MANY));
	await row('deck-7');
	await new Promise((resolve) => setTimeout(resolve, 20));
	expect(chosen()).toBe('슬라이드');
});

it('페이지의 이름을 치면 같은 말이 든 덱보다 그 페이지가 먼저 골라진다', async () => {
	show();
	await answer('/decks.json', Response.json({ decks: [{ id: 'about-themes', title: '테마 고르는 법', edited: 1 }] }));
	await answer('/api/library', Response.json(LIBRARY));
	await search('테마');
	await vi.waitFor(() => expect(options()).toEqual(['테마', expect.stringContaining('테마 고르는 법')]));
	await vi.waitFor(() => expect(chosen()).toBe('테마'));
});

it('편집하는 덱은 최근 덱에 다시 넣지 않는다', async () => {
	page.route.id = '/(hub)/(live)/decks/[id]/edit';
	page.params.id = 'deck-7';
	show();
	await answer('/decks.json', Response.json(MANY));
	await vi.waitFor(() => expect(options().filter((text) => text.startsWith('덱 편집'))).toEqual([6, 5, 4, 3, 2].map((n) => `덱 편집 덱 ${n} deck-${n}`)));
});

it('참고는 id 대신 종류를 보이고, id 로도 찾는다', async () => {
	show();
	await answer('/decks.json', Response.json(DECKS));
	await answer('/api/library', Response.json({ ...LIBRARY, items: [...LIBRARY.items, { id: 'deck-annual-report', title: '연간 보고', tags: [] }] }));
	await search('연간');
	await vi.waitFor(() => expect(options()).toEqual(['연간 보고 발표 자료']));
	await search('annual-report');
	await vi.waitFor(() => expect(options()).toEqual(['연간 보고 발표 자료']));
});
