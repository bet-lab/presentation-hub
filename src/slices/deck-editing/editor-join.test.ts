/** 다른 곳의 편집을 얹은 편집 탭. 얹은 뒤에 되돌리기가 그 편집을 지우거나, 보던 구간과 하던 일을 놓치는지 확인한다. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorPosition, Peek } from './editor.client.ts';
import { createEditorSession, type EditorSnapshot } from './editor-session.client.ts';
import { formatDeck, type DeckJson, type SegmentJson } from './format.wire.ts';
import type { PreviewGenerationJson, PreviewMessageJson } from './preview.client.ts';

const generation: PreviewGenerationJson = {
	id: '0123456789abcdef', player: '/g/0123456789abcdef/player.html', themes: {}, scenes: {},
	sceneMetas: { scenes: [{
		id: 'title', version: 1, name: '제목', kind: 'continuous', fields: { title: { kind: 'text', label: '제목', description: null } },
		anchors: [], beats: null, beatDur: 500, continuable: true, variantOf: null
	}] }
};
/** 대문자는 바깥이 고친 구간이다. id는 소문자다 */
const segment = (letter: string): SegmentJson => ({
	id: letter.toLowerCase(), scene: 'title', sceneVersion: 1, seed: 1, props: { title: letter }, beats: [{ at: 1 }]
});
const deck = (names: string, title = '책'): DeckJson =>
	({ v: 1, id: 'demo', title, canvas: { w: 1280, h: 720 }, theme: 'default', segments: [...names].map(segment) });
/** 구간은 a, b, c, d 그대로이고 제목만 차례로 적은 덱 */
const titled = (titles: string): DeckJson => ({
	...deck('abcd'), segments: ['a', 'b', 'c', 'd'].map((id, at) => ({ ...segment(id), props: { title: titles[at] } }))
});
/** 이력에서 연 지난 판 */
const peek = (past: DeckJson): Peek =>
	({ deck: past, commit: '1'.repeat(40), at: 0, difference: null, dropped: 0, blocked: null, unregistered: [] });
const tag = (digit: string) => '"' + digit.repeat(64) + '"';
const read = (value: DeckJson, digit: string) => new Response(formatDeck(value), { headers: { etag: tag(digit), 'x-deck-writable': '1' } });
const saved = (digit: string) => new Response(null, { status: 204, headers: { etag: tag(digit) } });
const stops: (() => void)[] = [];

afterEach(() => {
	for (const stop of stops.splice(0)) stop();
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

async function tab(names = 'abcd', position: EditorPosition | null = { segment: 'c', beat: 0 }) {
	const responses: Response[] = [read(deck(names), 'a')];
	const requests: RequestInit[] = [];
	const snapshots: EditorSnapshot[] = [];
	const merged = vi.fn();
	const kept = vi.fn();
	const messages: PreviewMessageJson[] = [];
	const session = createEditorSession({
		id: 'demo', generation, previews: {}, library: 0, position, onposition: vi.fn(), focus: vi.fn(), notify: vi.fn(), merged, kept,
		publish(value) { snapshots.push(value); },
		request: async (_, init = {}) => {
			requests.push(init);
			const response = responses.shift();
			if (!response) throw new Error('계획에 없는 요청');
			return response;
		}
	});
	stops.push(session.dispose);
	await session.saving.refresh();
	return {
		...session, responses, merged, kept, messages,
		get state() { return snapshots[snapshots.length - 1]; },
		get view() { return session.actions.current(); },
		/** 구간마다 제목 한 글자 */
		get titles() { return session.actions.current().deck.segments.map(({ props }) => props.title).join(''); },
		write(id: string, title: string) { return session.actions.commit({ kind: 'setProps', id, props: { title } }); },
		/** 밖에서 덱이 바뀌었다는 알림 */
		outside(value: DeckJson, digit: string) { responses.push(read(value, digit)); return session.saving.refresh(); },
		async save(digit: string) { responses.push(saved(digit)); await session.saving.flush(); },
		/** 마지막으로 보낸 덱 */
		get sent(): DeckJson { return JSON.parse(String(requests.findLast(({ method }) => method === 'PUT')?.body)); },
		/** 무대에 연결해 그리라고 보낸 것을 센다 */
		connect() {
			const frame = document.createElement('iframe');
			frame.src = generation.player;
			document.body.append(frame);
			const source = frame.contentWindow;
			if (!source) throw new Error('플레이어 창이 없다');
			vi.spyOn(source, 'postMessage').mockImplementation((data: PreviewMessageJson) => { messages.push(data); });
			session.connect(frame);
			window.dispatchEvent(new MessageEvent('message', {
				source, origin: location.origin,
				data: { type: 'preview-ready', generation: generation.id, seq: messages.at(-1)?.seq, document: 'f'.repeat(32) }
			}));
		}
	};
}

describe('다른 곳의 편집을 얹은 탭', () => {
	it('보던 구간에 닿지 않은 편집이면 무대와 걸어 본 값, 고른 구간을 건드리지 않고 담았다고 알린다', async () => {
		const t = await tab();
		t.connect();
		t.write('c', '내');
		t.actions.choose(['c', 'd']);
		const { revision, target } = t.view;
		expect(t.actions.preview({ kind: 'setProps', id: 'c', props: { title: '걸어 본 글' } })).toBe(true);
		const drawn = t.messages.length;
		await t.outside(deck('Abcd'), 'b');
		expect(t.titles).toBe('Ab내d');
		expect(t.view).toMatchObject({ revision, target, chosen: ['c', 'd'] });
		expect(t.messages).toHaveLength(drawn);
		expect(t.merged.mock.calls).toEqual([['다른 곳에서 고친 1번 슬라이드를 함께 담았습니다.']]);
		expect(t.state).toMatchObject({ canUndo: true, save: { label: '저장 중', pending: 1, conflict: null } });
		await t.save('c');
		expect(t.sent.segments.map(({ props }) => props.title).join('')).toBe('Ab내d');
		expect(t.state.save.label).toBe('저장됨');
	});

	it('보던 구간이나 차례가 바뀌었으면 그 자리에서 다시 그린다', async () => {
		const t = await tab();
		t.connect();
		t.write('a', '내');
		const { revision } = t.view;
		await t.outside(deck('abCd'), 'b');
		expect(t.view.revision).toBeGreaterThan(revision);
		expect(t.messages.at(-1)).toMatchObject({ input: { deck: { segments: [{}, {}, { props: { title: 'C' } }, {}] } }, target: { segment: 'c' } });
		await t.outside(deck('exabCd'), 'c');
		expect(t.titles).toBe('ex내bCd');
		expect(t.view.segment?.id).toBe('c');
		expect(t.merged.mock.calls.at(-1)).toEqual(['다른 곳에서 더한 1번, 2번 슬라이드를 함께 담았습니다.']);
	});

	it('보던 구간을 바깥이 지웠으면 가까운 구간으로 가고 이름으로 알린다', async () => {
		const t = await tab();
		t.write('a', '내');
		await t.outside(deck('abd'), 'b');
		expect(t.titles).toBe('내bd');
		expect(t.view.segment?.id).toBe('d');
		expect(t.merged.mock.calls).toEqual([['다른 곳에서 바뀐 것을 함께 담았습니다. 「c」 뺌']]);
	});

	it('되돌리고 다시 실행해도 바깥의 편집은 남는다. 이미 저장한 편집을 되돌려도 같다', async () => {
		const t = await tab();
		t.write('a', '가');
		await t.save('b');
		t.write('b', '나');
		t.write('c', '다');
		t.step('undo');
		await t.outside(titled('가bcD'), 'c');
		expect(t.titles).toBe('가나cD');
		expect(t.state).toMatchObject({ canUndo: true, canRedo: true });
		t.step('redo');
		expect(t.titles).toBe('가나다D');
		t.step('undo');
		t.step('undo');
		t.step('undo');
		expect(t.titles).toBe('abcD');
		expect(t.state.canUndo).toBe(false);
		await t.save('d');
		expect(t.sent.segments.map(({ props }) => props.title).join('')).toBe('abcD');
	});

	it('바깥이 저장된 내 편집 위를 고쳤으면 그 편집부터 앞은 되돌릴 수 없고, 이력의 판에서 되돌린 알림도 걷는다', async () => {
		const t = await tab();
		t.peek(peek(deck('Zbcd')));
		expect(t.restore({ kind: 'restoreDeck', deck: deck('Zbcd') })).toBe(true);
		await t.save('b');
		t.write('b', '나');
		await t.outside(deck('Abcd'), 'c');
		expect(t.titles).toBe('A나cd');
		expect(t.kept).toHaveBeenCalledOnce();
		expect(t.step('undo')).toBe(true);
		expect(t.titles).toBe('Abcd');
		expect(t.step('undo')).toBe(false);
	});

	it('바깥도 똑같이 고쳤으면 아무것도 바꾸지 않게 된 칸을 빼 되돌리기가 막히지 않는다', async () => {
		const t = await tab();
		t.write('a', '가');
		t.write('b', '나');
		await t.outside(titled('a나cD'), 'b');
		expect(t.titles).toBe('가나cD');
		expect(t.step('undo')).toBe(true);
		expect(t.titles).toBe('a나cD');
		expect(t.step('undo')).toBe(false);
	});

	it('지난 판을 보는 동안에는 보던 것을 그대로 두고 돌아올 때 얹은 덱을 보인다', async () => {
		const t = await tab();
		t.write('a', '내');
		const past = deck('Xbcd');
		t.peek(peek(past));
		await t.outside(deck('abcD'), 'b');
		expect(t.view.deck).toBe(past);
		expect(t.view.peek?.now.segments.map(({ props }) => props.title).join('')).toBe('내bcD');
		t.peek(null);
		expect(t.titles).toBe('내bcD');
	});

	it('겹치거나 합친 덱을 저장할 수 없으면 내 편집과 이력을 그대로 두고 묻는다', async () => {
		const t = await tab();
		t.write('a', '내');
		await t.outside(deck('Abcd'), 'b');
		expect(t.titles).toBe('내bcd');
		expect(t.state.save.conflict).not.toBeNull();
		expect(t.merged).not.toHaveBeenCalled();
		expect(t.step('undo')).toBe(true);
	});
});
