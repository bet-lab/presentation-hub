/** 편집 탭에서 버전을 바꾸고 남긴다. 저장·되돌리기·보던 단계와, 그림을 어느 덱에서 받을지를 함께 본다. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditorSession, type EditorSnapshot } from './editor-session.client.ts';
import type { EditorPart, EditorPosition } from './editor.client.ts';
import { formatDeck, type DeckJson, type KeptTakeJson, type SegmentJson, type TakeJson } from './format.wire.ts';
import { planPaste } from './paste.client.ts';
import { copiedPicture, duplicateSelection } from './segment-list.client.ts';
import { readPictureWant } from './picture-look.client.ts';
import type { PreviewGenerationJson } from './preview.client.ts';
import { dayOf, keepLook, lookOwner, nearShots, partnerText, shotOf, stepTake, switchTake, today, undrawable, usedTake } from './take-view.client.ts';

const [built, broken] = ['a', 'b'].map((letter) => letter.repeat(40));
const files = { js: '', css: [] };
const board = {
	id: 'board', version: 1, name: '보드', kind: 'slide' as const, fields: { title: { kind: 'text' as const, label: '제목', description: null } },
	anchors: [], beats: null, beatDur: 500, continuable: false, variantOf: null
};
const generation: PreviewGenerationJson = {
	id: '0123456789abcdef', player: '/g/0123456789abcdef/player.html', themes: {}, commit: 'c'.repeat(40),
	scenes: { board: files, [`board@${built}`]: files }, failedPins: [{ name: `board@${broken}`, message: '그 커밋의 장면을 짓지 못했습니다.' }],
	sceneMetas: { scenes: [board, { ...board, id: `board@${built}` }] }
};
const look = (title: string, steps = 1) => ({
	scene: 'board', sceneVersion: 1, seed: 1, props: { title }, beats: Array.from({ length: steps }, (_, at) => ({ at: (at + 1) / steps }))
});
const kept = (id: string, over: Partial<KeptTakeJson> = {}): KeptTakeJson => ({ id, name: id, ...look(id), ...over });
/** a 는 버전이 넷이고 그 가운데 둘째는 지금 그릴 수 없다. a 의 옛 버전은 c 의 옛 버전과 짝이다 */
const deck: DeckJson = {
	v: 1, id: 'demo', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [
		{ id: 'a', ...look('지금', 3), takes: [
			{ id: 'now', name: '지금 것', use: true }, kept('lost', { at: broken }), kept('old', { at: built, pair: 'p' }), kept('last')
		] },
		{ id: 'b', ...look('둘째') },
		{ id: 'c', ...look('셋째'), takes: [kept('c-old', { pair: 'p' }), { id: 'c-now', name: '지금 것', use: true }] }
	]
};

const tag = (digit: string) => '"' + digit.repeat(64) + '"';
const read = (value: DeckJson, digit: string) => new Response(formatDeck(value), { headers: { etag: tag(digit), 'x-deck-writable': '1' } });
const saved = (digit: string) => new Response(null, { status: 204, headers: { etag: tag(digit) } });
const stops: (() => void)[] = [];
afterEach(() => { for (const stop of stops.splice(0)) stop(); });

/** 저장과 장면의 응답을 제어하고 편집기가 그리는 버전과 보내는 덱을 함께 읽는다. */
async function tab(position: EditorPosition | null = { segment: 'a', beat: 3 }, first = deck, sources: { generation?: PreviewGenerationJson; reread?(): Promise<void> } = {}) {
	const responses: (Response | Promise<Response>)[] = [read(first, 'a')];
	const written: DeckJson[] = [];
	const snapshots: EditorSnapshot[] = [];
	const notify = vi.fn();
	const session = createEditorSession({
		id: 'demo', generation, previews: {}, library: 0, position, onposition: vi.fn(), focus: vi.fn(), notify, ...sources,
		publish(value) { snapshots.push(value); },
		request: async (_, init = {}) => {
			if (init.method === 'PUT') written.push(JSON.parse(String(init.body)));
			const response = responses.shift();
			if (!response) throw new Error('계획에 없는 요청');
			return response;
		}
	});
	stops.push(session.dispose);
	await session.saving.refresh();
	const { actions } = session;
	return {
		...session, responses, written, notify, get view() { return actions.current(); }, get part(): EditorPart { return { view: actions.current(), actions }; },
		get conflict() { return snapshots.at(-1)?.save.conflict; },
		segment: (id: string): SegmentJson => actions.current().deck.segments.find((row) => row.id === id) ?? deck.segments[0]
	};
}

describe('고친 글이 다른 버전에 따라가기', () => {
	const later = { ...deck, segments: deck.segments.map((row) => row.id === 'a' ? {
		...row, takes: [
			{ id: 'now', name: '지금 것', use: true as const }, kept('other', { at: built, ...look('지금') }), kept('own', { at: built }),
			kept('wording', { ...look('지금') }), kept('lost', { at: broken, ...look('지금') })
		]
	} : row) };
	const titles = (row: SegmentJson) => Object.fromEntries((row.takes ?? []).flatMap((take) => take.use ? [] : [[take.id, take.props.title]]));

	it('그림이 다른 버전의 같은 글만 함께 바뀌고, 한 번 되돌리면 모두 돌아온다', async () => {
		const t = await tab({ segment: 'a', beat: 3 }, later);
		expect(t.part.actions.commit({ kind: 'setProps', id: 'a', props: { title: '고친 글' } })).toBe(true);
		// 그 버전만의 글, 글을 달리해 보려고 남긴 같은 그림, 지금 그릴 수 없는 버전은 그대로다
		expect(titles(t.segment('a'))).toEqual({ other: '고친 글', own: 'own', wording: '지금', lost: '지금' });
		switchTake(t.part, 'other');
		expect(t.segment('a')).toMatchObject({ scene: `board@${built}`, props: { title: '고친 글' } });
		expect(t.step('undo') && t.step('undo')).toBe(true);
		expect(t.view.deck).toEqual(later);
	});
});

it('목록을 나눠 붙이거나 한 칸으로 바꿔도 다른 디자인의 고유한 값이 남고 한 번에 되돌린다', async () => {
	const text = board.fields.title;
	const fields = { words: { kind: 'list' as const, item: text, description: null } };
	const scenes = [{ ...board, fields }, { ...board, id: `board@${built}`, fields: { ...fields, extra: text } }];
	const first: DeckJson = { ...deck, segments: [{
		id: 'a', ...look(''), props: { words: ['앞', '뒤'] }, takes: [
			{ id: 'now', name: '지금 것', use: true },
			kept('other', { at: built, props: { words: ['앞', '고유'], extra: '숨은 글' } })
		]
	}] };
	const t = await tab(null, first, { generation: { ...generation, sceneMetas: { scenes } } });
	const plan = planPaste(first.segments[0].props, ['words', 0], text, { rows: [['봄', '여름']], table: true }, { before: '', after: '' });
	if (typeof plan === 'string') throw new Error(plan);
	const split = { kind: 'setProps' as const, id: 'a', props: plan.props };
	const single = { ...split, props: { words: ['봄\n여름', '뒤'] } };
	const paste = t.actions.paste;
	if (!paste) throw new Error('편집기에 붙여넣기가 없다');
	expect(paste(split)).toBe('');
	expect(t.segment('a').takes?.[1]).toMatchObject({ props: { words: ['봄', '고유'], extra: '숨은 글' } });
	expect(t.step('undo')).toBe(true);
	expect(t.view.deck).toEqual(first);
	expect(paste(split)).toBe('');
	expect(paste(single, split)).toBe('');
	expect(t.segment('a').takes?.[1]).toMatchObject({ props: { words: ['봄\n여름', '고유'], extra: '숨은 글' } });
	expect(paste(single, split)).toBeTruthy();
	expect(t.step('undo')).toBe(true);
	expect(t.view.deck).toEqual(first);
	expect(t.step('undo')).toBe(false);
	expect(paste({ ...split, props: { words: ['가'.repeat(100_000), '뒤'] } })).toMatch(/512 KiB/);
	expect(t.view.deck).toEqual(first);
});

describe('버전 바꾸기', () => {
	it('다른 곳에서 고친 내용을 남겨 두고 고른 버전을 쓴다. 한 번 되돌리면 다른 곳이 저장한 판이다', async () => {
		const t = await tab();
		switchTake(t.part, 'last');
		const outside = { ...deck, segments: deck.segments.map((row) => row.id === 'a' ? { ...row, props: { title: '다른 곳에서 고친 글' } } : row) };
		t.responses.push(read(outside, 'b'));
		await t.saving.refresh();
		const number = t.conflict;
		if (number == null) throw new Error('고른 버전과 바깥 편집이 겹치지 않았다');
		expect(t.planConflict(number)).toMatchObject({ choices: [], combined: ['a'] });
		t.responses.push(saved('c'));
		expect(t.resolveConflict(number, new Map())).toBeNull();
		expect(await t.actions.saved(new AbortController().signal)).toBe(true);
		expect(t.written).toEqual([t.view.deck]);
		expect(usedTake(t.segment('a'))?.id).toBe('last');
		expect(t.segment('a').takes?.[0]).toMatchObject({ id: 'now', at: generation.commit, props: { title: '다른 곳에서 고친 글' } });
		expect(t.step('undo')).toBe(true);
		expect(t.view.deck).toEqual(outside);
	});

	it('짝까지 함께 바꾸고 보던 단계에 머물며, 단계가 적은 버전이면 마지막 단계로 간다. 한 번 되돌리면 모두 돌아온다', async () => {
		const t = await tab();
		switchTake(t.part, 'old');
		expect(t.segment('a')).toMatchObject({ scene: `board@${built}`, props: { title: 'old' }, takes: [{ id: 'now', at: generation.commit }, {}, { id: 'old', use: true }, {}] });
		expect(usedTake(t.segment('c'))?.id).toBe('c-old');
		expect(t.view.target).toEqual({ segment: 'a', beat: 1 });
		expect(t.step('undo')).toBe(true);
		expect(t.view.deck).toEqual(deck);
		expect(t.view.target).toEqual({ segment: 'a', beat: 3 });
		t.responses.push(saved('b'));
		expect(t.step('redo')).toBe(true);
		await t.saving.flush();
		expect(t.written).toEqual([t.view.deck]);
	});

	it('이미 쓰는 버전이면 덱을 고치지 않고, 그릴 수 없는 버전이면 까닭을 알리고 그대로 둔다', async () => {
		const t = await tab();
		switchTake(t.part, 'now');
		switchTake(t.part, 'none');
		switchTake(t.part, 'old', '없는 구간');
		expect(t.notify).not.toHaveBeenCalled();
		switchTake(t.part, 'lost');
		expect(t.notify).toHaveBeenCalledWith('그 버전을 지금 그릴 수 없어 바꾸지 않았습니다.');
		expect(t.view.deck).toEqual(deck);
	});

	it('다음과 앞으로 넘길 때 그릴 수 없는 버전은 건너뛰고 끝에서 처음으로 돌아간다', async () => {
		const t = await tab();
		const names = (step: 1 | -1, times: number) => Array.from({ length: times }, () => {
			stepTake(t.part, step);
			return usedTake(t.segment('a'))?.id;
		});
		expect(names(1, 3)).toEqual(['old', 'last', 'now']);
		expect(names(-1, 3)).toEqual(['last', 'old', 'now']);
		const { deck: before } = t.view;
		t.actions.select({ segment: 'b', beat: 0 });
		stepTake(t.part, 1);
		expect(t.view.deck).toEqual(before);
	});

	it('바꿀 수 없는 까닭은 짝까지 보고 말한다', async () => {
		const t = await tab();
		const [a, , c] = t.view.deck.segments;
		const why = (segment: SegmentJson, id: string, view = t.view) => {
			const take = segment.takes?.find((row) => row.id === id);
			return take ? undrawable(view, segment, take) : '없는 버전';
		};
		expect(why(a, 'old')).toBeNull();
		expect(why(a, 'now')).toBeNull();
		expect(why(a, 'lost')).toBe('지금 그릴 수 없습니다. 그 커밋의 장면을 짓지 못했습니다.');
		const gone = { ...t.view, generation: { ...generation, scenes: { [`board@${built}`]: files } } };
		const ahead = { ...a, takes: a.takes?.map((take) => take.use ? take : { ...take, sceneVersion: 9 }) };
		expect(why(ahead, 'last')).toBe('지금 그릴 수 없습니다. 이 버전을 만든 컴포넌트(버전 9)가 현재 컴포넌트(버전 1)보다 새것입니다.');
		expect(why(a, 'last', gone)).toBe('지금 그릴 수 없습니다. 지금 목록에 없는 컴포넌트입니다: board');
		expect(why(a, 'old', gone)).toBe('함께 바뀌는 3번을 그릴 수 없습니다. 지금 목록에 없는 컴포넌트입니다: board');
		expect(why(c, 'c-old', { ...t.view, generation: { ...generation, scenes: { board: files }, failedPins: [{ name: `board@${built}`, message: '까닭' }] } }))
			.toBe('함께 바뀌는 1번을 그릴 수 없습니다. 까닭');
	});

	it('지금 모습을 남기면 이름과 날짜를 붙이고 이어서 고치는 새 버전을 쓴다', async () => {
		const t = await tab({ segment: 'b', beat: 1 });
		keepLook(t.part);
		expect(t.segment('b')).toMatchObject({ props: { title: '둘째' }, takes: [
			{ name: '버전 1', made: today(), at: generation.commit, props: { title: '둘째' } }, { name: '버전 2', made: today(), use: true }
		] });
		expect(t.view.target).toEqual({ segment: 'b', beat: 1 });
		expect(t.notify).not.toHaveBeenCalled();
	});
});

describe('장면을 커밋하기 전에 연 화면', () => {
	const uncommitted = { ...generation, commit: null };
	/** 서버에 다시 물은 답. 커밋이 있으면 같은 세대의 그 커밋이 들어온다 */
	async function asking(position: EditorPosition | null = null) {
		const answers: PromiseWithResolvers<string | null>[] = [];
		const t = await tab(position ?? { segment: 'a', beat: 3 }, deck, {
			generation: uncommitted,
			async reread() {
				const answer = Promise.withResolvers<string | null>();
				answers.push(answer);
				const commit = await answer.promise;
				t.update({ generation: { ...generation, commit }, previews: {}, library: 0 });
			}
		});
		return { ...t, answers, get view() { return t.actions.current(); }, get part(): EditorPart { return t.part; } };
	}

	it('그 뒤의 커밋을 서버에 묻고, 묻는 동안 이어 누른 것도 차례대로 바꾸며 옛 모습에 그 커밋을 적는다', async () => {
		const t = await asking();
		stepTake(t.part, 1);
		stepTake(t.part, 1);
		expect([t.view.deck, t.answers.length]).toEqual([deck, 1]);
		t.answers[0].resolve('e'.repeat(40));
		await vi.waitFor(() => { expect(usedTake(t.segment('a'))?.id).toBe('last'); });
		expect(t.segment('a').takes).toMatchObject([{ id: 'now', at: 'e'.repeat(40) }, {}, { id: 'old', scene: `board@${built}` }, { id: 'last', use: true }]);
		stepTake(t.part, 1);
		expect([usedTake(t.segment('a'))?.id, t.answers.length]).toEqual(['now', 1]);
	});

	it('아직 커밋하지 않았으면 남기고 나서 그 버전도 함께 바뀐다고 알린다', async () => {
		const t = await asking({ segment: 'b', beat: 1 });
		keepLook(t.part);
		t.answers[0].resolve(null);
		await vi.waitFor(() => { expect(t.segment('b').takes).toHaveLength(2); });
		expect(t.segment('b').takes?.[0]).not.toHaveProperty('at');
		expect(t.notify.mock.calls).toEqual([['컴포넌트가 아직 커밋되지 않아, 수정하면 지금 남긴 버전도 함께 바뀝니다.']]);
	});

	it('묻지 못하면 덱을 그대로 두고 알리며, 다시 누르면 다시 묻는다', async () => {
		const t = await asking();
		switchTake(t.part, 'old');
		t.answers[0].reject(new Error('끊김'));
		await vi.waitFor(() => { expect(t.notify).toHaveBeenCalledWith('컴포넌트가 커밋됐는지 확인하지 못해 그대로 두었습니다. 다시 시도하세요.'); });
		expect(t.view.deck).toEqual(deck);
		switchTake(t.part, 'old');
		t.answers[1].resolve('e'.repeat(40));
		await vi.waitFor(() => { expect(usedTake(t.segment('a'))?.id).toBe('old'); });
	});
});

it('쓰는 버전이 바뀌면 구간에 적는 글의 주인이 바뀐다', () => {
	const [a, b] = deck.segments;
	const other = { ...a, takes: a.takes?.map((take): TakeJson => take.id === 'now' ? kept('now') : take.id === 'old' ? { id: 'old', name: 'old', use: true } : take) };
	expect(new Set([a, other, b, null].map(lookOwner)).size).toBe(4);
	expect(lookOwner({ ...a, props: { title: '고친 글' } })).toBe(lookOwner(a));
});

describe('그림을 받을 곳', () => {
	const asked = (url: string | null | undefined) => {
		const want = url ? readPictureWant(new URL(url, 'http://hub').searchParams) : null;
		if (typeof want === 'string') throw new Error(want);
		return want;
	};

	it('저장하는 동안에도 저장된 덱에 있는 모습은 받을 수 있고, 새로 고친 모습은 저장을 마쳐야 받는다', async () => {
		const t = await tab();
		const before = shotOf(t.view, t.segment('a'));
		const other = shotOf(t.view, t.segment('a'), t.segment('a').takes?.[2]);
		expect(asked(before?.url)).toMatchObject({ segment: 'a', take: 'now', beat: 3 });
		expect(asked(other?.url)).toMatchObject({ segment: 'a', take: 'old', beat: 1 });
		const answer = Promise.withResolvers<Response>();
		t.responses.push(answer.promise);
		switchTake(t.part, 'old');
		const writing = t.saving.flush();
		// 바꾸자마자 보일 그림은 앞에 버전 줄이 받아 둔 바로 그 그림이다
		expect(shotOf(t.view, t.segment('a'))).toEqual(other);
		expect(shotOf(t.view, t.segment('a'), t.segment('a').takes?.[0])).toEqual(before);
		expect(t.view.savedTag).toBeNull();
		t.actions.commit({ kind: 'setProps', id: 'a', props: { title: '고친 글' } });
		const edited = shotOf(t.view, t.segment('a'));
		expect(edited?.url).toBeNull();
		t.responses.push(saved('c'));
		answer.resolve(saved('b'));
		await writing;
		await t.saving.flush();
		expect(shotOf(t.view, t.segment('a'))).toEqual({ key: edited?.key, url: expect.stringContaining('take=old') });
	});

	it('지난 판을 보면 그 판의 커밋에서 받고, 돌아오면 지금 저장된 덱에서 받는다', async () => {
		const t = await tab();
		const past = { ...deck, segments: deck.segments.slice(0, 1) };
		t.peek({ deck: past, commit: 'd'.repeat(40), at: 0, difference: null, dropped: 0, blocked: null, unregistered: [] });
		expect(t.view.stored).toEqual({ deck: past, at: 'd'.repeat(40) });
		expect(asked(shotOf(t.view, t.segment('a'))?.url)).toMatchObject({ at: 'd'.repeat(40) });
		t.peek(null);
		expect(t.view.stored).toEqual({ deck });
	});

	it('버전을 바꾸면 보일 그림을 미리 청한다. 지금 단계와 마지막 단계, 함께 바뀌는 구간의 것이다', async () => {
		const t = await tab();
		const wants = nearShots(t.view, t.segment('a'), 0).map(({ url }) => asked(url)).map((want) => want && [want.segment, want.take, want.beat]);
		expect(wants).toEqual([['a', 'old', 0], ['a', 'old', 1], ['c', 'c-old', 1], ['a', 'last', 0], ['a', 'last', 1]]);
		expect(nearShots(t.view, t.segment('b'), 0)).toEqual([]);
	});
});

it('날짜와 함께 바뀌는 번호를 읽는 말로 적는다', () => {
	expect(today(new Date(2026, 0, 5))).toBe('2026-01-05');
	expect([dayOf('2026-12-25'), dayOf('2026-01-05'), dayOf(undefined)]).toEqual(['12월 25일', '1월 5일', '']);
	expect([partnerText(deck, deck.segments[0]), partnerText(deck, deck.segments[1])]).toEqual(['3번과 함께 바뀝니다', '']);
});

it('쪽 번호 때문에 그림이 달라지는 복제본은 저장 전까지 원본 그림을 빌린다', async () => {
	const t = await tab({ segment: 'b', beat: 0 }, { ...deck, pageFrame: true });
	const source = shotOf(t.view, t.segment('b'));
	expect(duplicateSelection(t.part)).toBe(true);
	const copy = t.view.deck.segments[2];
	expect(shotOf(t.view, copy)?.key).not.toBe(source?.key);
	expect(copiedPicture.get(copy)).toEqual(source);
	expect(shotOf(t.view, copy)?.url).toBeNull();
});
