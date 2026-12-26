/** 팔레트가 목록을 받는 동안, 받지 못했을 때, 다 받은 뒤에 보이는 줄을 본다. 고른 뒤의 이동은 tests/e2e/hub-shell.spec.ts 가 본다 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { showPalette } from './palette-harness.svelte.ts';
import type { PaletteAction } from './palette-actions.svelte.ts';

vi.mock('$app/state', () => ({ page: { route: { id: '/(hub)/(live)/scenes' }, url: new URL('http://hub.test/scenes') } }));
const goto = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', () => ({ goto }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

const DECKS = { decks: [{ id: 'demo', title: '작은 규칙이 만드는 무늬' }] };
const LIBRARY = { items: [{ id: 'site-one', title: '차분한 표', tags: [] }], writable: true };
const EMPTY = '찾는 것이 없습니다.';

let close: (() => Promise<void>) | undefined;
/** 주소마다 다음 답을 손으로 준다 */
let asked: { url: string; answer: (response: Response) => void }[];

beforeEach(() => {
	asked = [];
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
	({ close } = showPalette({ actions: [], scenes: [], sceneList: 'ready', onscenes: () => {}, workspace: null, ...o }));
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
	show({ scenes: [
		{ id: 'comparison', name: '두 안 비교', search: '?scene=comparison' }, { id: 'two-column', name: '두 단', search: '?scene=two-column' }
	] });
	await answer('/decks.json', Response.json(DECKS));
	await answer('/api/library', Response.json(LIBRARY));
	await search('비교 두');
	await vi.waitFor(() => expect(options()).toEqual(['두 안 비교 comparison']));
	await search('column');
	await vi.waitFor(() => expect(options()).toEqual(['두 단 two-column']));
});

it('장면 목록을 틀이 받는 중이거나 받지 못했으면 장면 묶음에 그렇다고 한다', async () => {
	show({ sceneList: 'loading' });
	await row('장면 목록을 불러오는 중입니다.');
	await close?.();

	const retry = vi.fn();
	show({ sceneList: 'failed', onscenes: retry });
	(await row('장면 목록을 불러오지 못했습니다.')).click();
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
	expect(goto).toHaveBeenCalledWith('/(hub)/(live)/themes?theme=night-field', { replace: false, shallow: false, reset: true });
});
