import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatDeck, type DeckJson, type SegmentJson } from './format.wire.ts';
import { slidesOf } from './slide-find.client.ts';
import { slideList } from './slide-list.client.ts';
import { announceAdded, attachSlides, deleteSlides, isGone } from './slide-work.svelte.ts';

type Action = { label: string; run(): void };
const { showFailure, showResult, hideResult } = vi.hoisted(() => ({
	hideResult: vi.fn<(id: string) => void>(),
	showFailure: vi.fn<(message: string, retry: () => void, action?: string, id?: string) => void>(),
	showResult: vi.fn<(message: string, options?: { action?: Action; second?: Action }) => void>()
}));
vi.mock('$hub-ui/parts/failure-toast.ts', () => ({ showFailure }));
vi.mock('$hub-ui/parts/result-toast.ts', () => ({ showResult, showWorking: vi.fn(), hideResult }));

const segment = (id: string, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'board', sceneVersion: 1, seed: 1, props: { title: id }, beats: [], ...more });
const deckOf = (id: string, segments: SegmentJson[]): DeckJson =>
	({ v: 1, id, title: id + ' 덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments });
const kept = segment('a', { takes: [{ id: 'a', name: '버전 1', use: true }, { ...segment('old'), name: '버전 2' }] });
const decks = [deckOf('one', [kept, segment('b')]), deckOf('two', [segment('c')])];
const slides = slidesOf(slideList({
	generation: 'g', scenes: { scenes: [] }, times: new Map(), since: new Map(decks.map(({ id }) => [id, 'a'.repeat(40)])),
	decks: decks.map((deck) => ({ id: deck.id, opened: { ok: true, deck, warnings: [] } }))
}));
const [a, , c] = slides;

let files: Map<string, string>;
let locked: string[];
const reload = vi.fn(async () => {});
const openDeck = vi.fn();
const tags = new Map<string, string>();
/** 같은 글은 같은 태그다 */
const tagOf = (text: string) => {
	if (!tags.has(text)) tags.set(text, '"' + String(tags.size).padStart(64, '0') + '"');
	return tags.get(text) ?? '';
};
let detach: () => void;

beforeEach(() => {
	vi.clearAllMocks();
	files = new Map(decks.map((deck) => [deck.id, formatDeck(deck)]));
	locked = [];
	vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
		const id = /^\/api\/w\/lab\/decks\/([^/]+)$/.exec(input)?.[1] ?? '';
		const text = files.get(id) ?? '';
		if ((init.method ?? 'GET') === 'GET') return new Response(text, { headers: { etag: tagOf(text), 'x-deck-writable': locked.includes(id) ? '0' : '1' } });
		if (new Headers(init.headers).get('if-match') !== tagOf(text)) return new Response('{}', { status: 412 });
		files.set(id, String(init.body));
		return new Response(null, { status: 204, headers: { etag: tagOf(String(init.body)) } });
	});
	detach = attachSlides('lab', reload);
});
afterEach(() => {
	detach();
	vi.unstubAllGlobals();
});
const count = (id: string) => {
	const deck: DeckJson = JSON.parse(files.get(id) ?? '{}');
	return deck.segments.length;
};
const space = { workspace: 'lab', openDeck };

it('여러 덱에서 지우는 동안 목록에서 먼저 빼고, 알림 하나로 한 번에 되돌린다', async () => {
	const work = deleteSlides([a, c], space);
	expect([isGone(a, 'lab'), isGone(c, 'lab'), isGone(a)]).toEqual([true, true, false]);
	await work;
	expect([isGone(a, 'lab'), count('one'), count('two'), reload.mock.calls.length]).toEqual([false, 1, 0, 1]);
	const [message, options] = showResult.mock.calls[0] ?? [];
	expect(message).toBe('덱 2개에서 슬라이드 2장을 삭제했습니다. 쓰지 않는 버전 1개도 함께 삭제했습니다.');
	expect(options?.action?.label).toBe('되돌리기');
	options?.action?.run();
	await vi.waitFor(() => expect(showResult).toHaveBeenLastCalledWith('되돌렸습니다.', expect.anything()));
	expect(files).toEqual(new Map(decks.map((deck) => [deck.id, formatDeck(deck)])));
	expect(showFailure).not.toHaveBeenCalled();
});

it('지우지 못한 덱은 이름과 까닭을 따로 알리고, 그 덱의 슬라이드는 다시 보인다', async () => {
	locked = ['two'];
	await deleteSlides([a, c], space);
	expect(showResult.mock.calls[0]?.[0]).toBe('「one 덱」 덱에서 슬라이드 1장을 삭제했습니다. 쓰지 않는 버전 1개도 함께 삭제했습니다.');
	expect([count('two'), isGone(c, 'lab')]).toEqual([1, false]);
	const [message, open, label] = showFailure.mock.calls[0] ?? [];
	expect(message).toMatch(/^「two 덱」: ./);
	expect(label).toBe('덱 열기');
	open?.();
	expect(openDeck).toHaveBeenCalledWith('two');
});

it('하나도 지우지 못했으면 지웠다고 알리지 않는다', async () => {
	locked = ['two'];
	await deleteSlides([c], space);
	expect(showResult).not.toHaveBeenCalled();
	expect(hideResult).toHaveBeenCalledOnce();
	expect(showFailure).toHaveBeenCalledOnce();
});

it('되돌리기 전에 그 덱을 고쳤으면 고친 내용을 두고 까닭을 알린다', async () => {
	await deleteSlides([a], space);
	const edited = formatDeck(deckOf('one', [segment('z')]));
	files.set('one', edited);
	showResult.mock.calls[0]?.[1]?.action?.run();
	await vi.waitFor(() => expect(showFailure).toHaveBeenCalledOnce());
	expect(files.get('one')).toBe(edited);
	expect(showResult).toHaveBeenCalledOnce();
});

it('넣은 뒤에는 그 덱의 첫 슬라이드를 여는 단추와 되돌리는 단추를 준다', () => {
	const before = decks[1];
	announceAdded({ id: 'two', title: '두 덱', before, tag: tagOf(''), ids: ['n1', 'n2'] }, space);
	const [message, options] = showResult.mock.calls[0] ?? [];
	expect(message).toBe('슬라이드 2장을 「두 덱」 덱에 넣었습니다.');
	expect([options?.action?.label, options?.second?.label]).toEqual(['덱 열기', '되돌리기']);
	options?.action?.run();
	expect(openDeck).toHaveBeenCalledWith('two', 'n1');
	expect(reload).toHaveBeenCalledOnce();
});
