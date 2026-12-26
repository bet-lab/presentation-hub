import { describe, expect, it, vi } from 'vitest';
import type { DeckJson, SegmentJson } from './format.wire.ts';
import { openPresent, stopAt } from './present-link.client.ts';
import type { PreviewTargetJson } from './preview.client.ts';

vi.mock('$app/paths', () => ({
	resolve: (route: string, names: Record<string, string>) => route.replace(/\[(\w+)\]/g, (_, name: string) => names[name] ?? '')
}));

const segment = (id: string, ...stops: number[]): SegmentJson =>
	({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: id }, beats: stops.map((at) => ({ at })) });
const talk: DeckJson = {
	v: 1, id: 'talk', title: '이야기', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [segment('a'), segment('b', 0.4, 0.8), segment('c')]
};
const generation = { id: 'a'.repeat(16), player: '', scenes: {}, themes: {}, sceneMetas: { scenes: [] } };
const here = (at: number, base = '/decks/talk') => expect.stringMatching(new RegExp(base + '/present#s=[0-9a-f]{32}&at=' + at + '$'));

/** 저장하지 않은 편집이 있는 덱에서 시작한다. end는 저장이 끝난 결과를 준다. */
function setup(target: PreviewTargetJson | null = { segment: 'b', beat: 2 }) {
	const saving = Promise.withResolvers<boolean>();
	const view: ReturnType<Parameters<typeof openPresent>[0]['current']> = { deck: talk, generation, target, peek: null, savedTag: null };
	const actions = { current: () => view, saved: vi.fn(() => saving.promise), notify: vi.fn() };
	const replace = vi.fn();
	const tab = { opener: {}, closed: false, document: document.implementation.createHTMLDocument(), location: { replace }, close: vi.fn() };
	const open = vi.fn<(url: string, target: string, features?: string) => typeof tab | null>(() => tab);
	return { view, actions, tab, replace, open, end: saving.resolve };
}

describe('보던 자리의 정지 자리 번호', () => {
	it.each<[string, PreviewTargetJson | null, number]>([
		['첫 구간의 도착', { segment: 'a', beat: 0 }, 0],
		['둘째 구간의 도착', { segment: 'b', beat: 0 }, 1],
		['둘째 구간의 둘째 멈춤점', { segment: 'b', beat: 2 }, 3],
		['그사이 지운 멈춤점', { segment: 'c', beat: 2 }, 4],
		['첫 멈춤점에 닿기 전', { segment: 'b', progress: 0.39 }, 1],
		['첫 멈춤점', { segment: 'b', progress: 0.4 }, 2],
		['두 멈춤점 사이', { segment: 'b', progress: 0.7 }, 2],
		['구간의 끝', { segment: 'b', progress: 1 }, 3],
		['들어오는 전환', { segment: 'c', t: 0.5 }, 4],
		['삭제한 슬라이드', { segment: 'gone', beat: 1 }, 0],
		['빈 덱', null, 0]
	])('%s', (_name, target, at) => {
		expect(stopAt({ deck: talk, generation, target })).toBe(at);
	});
});

describe('편집하던 덱의 발표', () => {
	it('저장한 덱이면 편집기와 이어지지 않은 새 탭에서 보던 자리나 처음부터 연다. 열 때마다 다른 발표다', async () => {
		const { view, actions, open } = setup();
		view.savedTag = '"tag"';
		await openPresent(actions, 'here', open);
		await openPresent(actions, 'here', open);
		await openPresent(actions, 'start', open);
		expect(open.mock.calls).toEqual([[here(3), '_blank', 'noopener'], [here(3), '_blank', 'noopener'], [here(0), '_blank', 'noopener']]);
		expect(new Set(open.mock.calls.map(([url]) => url.split('&')[0])).size).toBe(3);
		view.workspace = 'paper';
		await openPresent(actions, 'here', open);
		expect(open).toHaveBeenLastCalledWith(here(3, '/w/paper/decks/talk'), '_blank', 'noopener');
		expect(actions.saved).not.toHaveBeenCalled();
	});

	it('저장하지 않은 편집이 있으면 누른 그때 탭을 열어 기다리고, 저장한 덱에서 보던 구간을 찾아간다', async () => {
		const { view, actions, tab, open, replace, end } = setup();
		const done = openPresent(actions, 'here', open);
		// 저장을 기다린 뒤에 여는 창은 브라우저가 막는다
		expect(open.mock.calls).toEqual([['', '_blank']]);
		expect(tab.opener).toBeNull();
		expect(tab.document.body.textContent).toBe('저장하는 중입니다. 저장이 끝나면 발표가 열립니다.');
		expect(replace).not.toHaveBeenCalled();
		view.deck = { ...talk, segments: [segment('new'), ...talk.segments] };
		view.target = { segment: 'a', beat: 0 };
		end(true);
		await done;
		expect(replace.mock.calls).toEqual([[here(4)]]);
		expect(tab.close).not.toHaveBeenCalled();
		expect(actions.notify).not.toHaveBeenCalled();
	});

	it('기다리는 동안 지난 판을 열어도 저장한 덱에서 보던 자리를 찾는다', async () => {
		const { view, actions, open, replace, end } = setup();
		const done = openPresent(actions, 'here', open);
		view.deck = { ...talk, segments: [segment('b', 0.4, 0.8)] };
		view.peek = { deck: view.deck, now: talk, commit: 'c', at: 0, difference: null, dropped: 0, blocked: null, unregistered: null };
		end(true);
		await done;
		expect(replace.mock.calls).toEqual([[here(3)]]);
	});

	it('저장하지 못하면 기다리던 탭을 닫고 알린다', async () => {
		const { actions, tab, open, replace, end } = setup();
		end(false);
		await openPresent(actions, 'here', open);
		expect(tab.close).toHaveBeenCalledOnce();
		expect(replace).not.toHaveBeenCalled();
		expect(actions.notify.mock.calls).toEqual([['덱을 저장하지 못해 발표를 열지 않았습니다.']]);
	});

	it.each([true, false])('기다리던 탭을 사람이 닫았으면 저장한 결과(%s)에 따라 더 하는 일이 없다', async (result) => {
		const { actions, tab, open, replace, end } = setup();
		const done = openPresent(actions, 'here', open);
		tab.closed = true;
		end(result);
		await done;
		expect(replace).not.toHaveBeenCalled();
		expect(actions.notify).not.toHaveBeenCalled();
	});

	it('브라우저가 탭을 막으면 저장을 기다리지 않고 알린다', async () => {
		const { actions, open } = setup();
		open.mockReturnValue(null);
		await openPresent(actions, 'here', open);
		expect(actions.saved).not.toHaveBeenCalled();
		expect(actions.notify.mock.calls).toEqual([['브라우저가 새 탭을 막아 발표를 열지 못했습니다. 이 주소의 팝업을 허용해 주세요.']]);
	});

	it('지난 판을 보고 있거나 구간이 없으면 열지 않고 까닭을 알린다', async () => {
		const { view, actions, open } = setup();
		view.peek = { deck: talk, now: talk, commit: 'c', at: 0, difference: null, dropped: 0, blocked: null, unregistered: null };
		await openPresent(actions, 'here', open);
		view.peek = null;
		view.deck = { ...talk, segments: [] };
		await openPresent(actions, 'start', open);
		expect(open).not.toHaveBeenCalled();
		expect(actions.notify.mock.calls).toEqual([
			['이력을 보고 있어 발표를 열지 않았습니다. 지금 덱으로 돌아온 뒤 다시 여세요.'], ['슬라이드가 없어 발표를 열지 않았습니다.']
		]);
	});
});
