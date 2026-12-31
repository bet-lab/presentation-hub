/** 고른 슬라이드를 버전으로 합치고 버전을 슬라이드로 꺼내는 화면의 명령을 본다. 규칙은 take-merge.test.ts가 본다. */
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { applyEdit, type EditJson } from './edit.client.ts';
import type { EditorPart, EditorView } from './editor.client.ts';
import { createEditorSession } from './editor-session.client.ts';
import { formatDeck, type DeckJson, type SegmentJson } from './format.wire.ts';
import type { PreviewGenerationJson } from './preview.client.ts';
import { mergeSelection, mergeText, takeOut } from './segment-merge.svelte.ts';
import { shotOf } from './take-view.client.ts';

const { showResult, hideResult, stand } = vi.hoisted(() => ({ showResult: vi.fn(), hideResult: vi.fn(), stand: vi.fn() }));
vi.mock('$hub-ui/parts/result-toast.ts', () => ({ showResult, hideResult }));
vi.mock('./picture-shelf.svelte.ts', () => ({ shelf: { stand } }));
beforeEach(() => { vi.clearAllMocks(); });

const COMMIT = 'b'.repeat(40);
const slide = (id: string, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'text', sceneVersion: 1, seed: 1, props: { title: id }, beats: [], ...more });
const generation = (commit: string | null): PreviewGenerationJson => ({
	id: 'g', player: '', scenes: { text: { js: '', css: [] } }, themes: {}, ...(commit && { commit }), sceneMetas: { scenes: [{
		id: 'text', name: '제목', kind: 'slide', version: 1, fields: { title: { kind: 'text', label: '제목', description: null } },
		anchors: [], beats: null, beatDur: 500, continuable: false, variantOf: null
	}] }
});

function setup(chosen: string[], { segments = ['a', 'b', 'c', 'd'].map((id) => slide(id)), commit = COMMIT, now = chosen.at(-1) ?? 'a' }: {
	segments?: SegmentJson[]; commit?: string | null; now?: string;
} = {}) {
	const deck: DeckJson = { v: 1, id: 'demo', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments };
	const view: EditorView = {
		deck, chosen, segment: segments.find(({ id }) => id === now) ?? null, target: { segment: now, beat: 0 },
		warnings: [], preview: null, writable: true, peek: null, readOnly: false, savedTag: null, revision: 1, acts: 1, library: 0, previews: {},
		generation: generation(commit)
	};
	const save = vi.fn((op: EditJson) => {
		const result = applyEdit(view.deck, op, view.generation.sceneMetas);
		if (!result.ok) return false;
		view.deck = result.deck;
		return true;
	});
	const notify = vi.fn();
	const takeBack = vi.fn(() => true);
	const withCommit = vi.fn<(run: () => void) => void>();
	const part: EditorPart = { view, actions: {
		commit: save, select: vi.fn(), choose: vi.fn(), current: () => view, cancel: vi.fn(), notify, preview: () => false,
		freshId: () => 'new', media: async () => ({ ok: false, message: '매체 없음' }), draft: () => () => undefined, lost: vi.fn(),
		saved: async () => true, presentCopy: vi.fn(), withCommit, transfer: vi.fn(), stands: vi.fn(), takeBack, forget: vi.fn(), unsent: () => false
	} };
	/** 장면의 커밋을 안 때다 */
	const answer = () => withCommit.mock.calls.at(-1)?.[0]();
	return { part, view, save, notify, takeBack, withCommit, answer };
}
const ids = ({ deck }: EditorView) => deck.segments.map(({ id }) => id);

describe('고른 슬라이드를 버전으로 합치기', () => {
	it('맨 앞 슬라이드에 합쳐 그 슬라이드로 가고, 되돌리는 단추가 그 연산을 취소한다', () => {
		const t = setup(['b', 'c', 'd']);
		mergeSelection(t.part);
		t.answer();
		expect(ids(t.view)).toEqual(['a', 'b']);
		expect(t.view.deck.segments[1].takes).toMatchObject([{ id: 'b', use: true }, { id: 'c', at: COMMIT }, { id: 'd', at: COMMIT }]);
		expect(t.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: 'mergeTakes' }), { segment: 'b', beat: 0 }, true);
		expect(showResult).toHaveBeenCalledExactlyOnceWith('슬라이드 3장을 버전 3개로 합쳤습니다.', expect.objectContaining({
			action: expect.objectContaining({ label: '되돌리기' })
		}));
		showResult.mock.calls[0]?.[1].action.run();
		expect(t.takeBack).toHaveBeenCalledExactlyOnceWith(t.save.mock.calls[0]?.[0]);
		expect(t.notify).not.toHaveBeenCalled();
	});

	it('쪽 번호 때문에 그림의 이름이 달라져도, 새 그림이 올 때까지 보일 앞 그림을 버전마다 잇는다', () => {
		const t = setup(['b', 'c', 'd']);
		t.view.deck = { ...t.view.deck, pageFrame: true };
		const keyOf = (id: string, take?: string) => {
			const home = t.view.deck.segments.find((row) => row.id === id);
			return home && shotOf(t.view, home, home.takes?.find((row) => row.id === take))?.key;
		};
		const old = ['b', 'c', 'd'].map((id) => keyOf(id));
		mergeSelection(t.part);
		t.answer();
		const now = ['b', 'c', 'd'].map((take) => keyOf('b', take));
		expect(stand.mock.calls).toEqual(now.map((key, at) => [key, old[at]]));
		expect([now[0] === old[0], now[1] === old[1]]).toEqual([true, false]);
		stand.mockClear();
		takeOut(t.part, 'b', 'd');
		expect(stand.mock.calls).toEqual([[keyOf('d'), now[2]]]);
	});

	it('맨 앞 슬라이드를 보고 있었으면 보던 화면에 머문다', () => {
		const t = setup(['a', 'b'], { now: 'a' });
		mergeSelection(t.part);
		t.answer();
		expect(t.save).toHaveBeenCalledExactlyOnceWith(expect.anything(), undefined, true);
	});

	it.each<[string, (view: EditorView) => void, number]>([
		['다른 것을 골랐으면', (view) => { view.chosen = ['a', 'b']; }, 1],
		['고른 슬라이드가 밖에서 바뀌었으면', (view) => {
			view.deck = { ...view.deck, segments: view.deck.segments.map((row) => row.id === 'c' ? { ...row, notes: '다른 탭' } : row) };
		}, 1],
		['쓸 수 없게 됐으면', (view) => { view.writable = false; }, 0]
	])('커밋을 묻는 동안 %s 합치지 않는다', (_, change, told) => {
		const t = setup(['b', 'c']);
		mergeSelection(t.part);
		change(t.view);
		t.answer();
		expect(t.save).not.toHaveBeenCalled();
		expect(t.notify).toHaveBeenCalledTimes(told);
	});

	it('묻는 동안 고르지 않은 슬라이드만 바뀌었으면 그대로 합친다', () => {
		const t = setup(['b', 'c']);
		mergeSelection(t.part);
		t.view.deck = { ...t.view.deck, segments: t.view.deck.segments.map((row) => row.id === 'd' ? { ...row, notes: '다른 탭' } : row) };
		t.answer();
		expect(ids(t.view)).toEqual(['a', 'b', 'd']);
	});

	it('한 장이거나 읽기 전용이면 커밋도 묻지 않는다', () => {
		const one = setup(['b']);
		mergeSelection(one.part);
		const locked = setup(['b', 'c']);
		locked.view.writable = false;
		mergeSelection(locked.part);
		expect([one.withCommit.mock.calls, locked.withCommit.mock.calls]).toEqual([[], []]);
	});

	it('장면을 커밋하지 않았으면 합친 버전도 함께 바뀐다고 알린다', () => {
		const t = setup(['b', 'c'], { commit: null });
		mergeSelection(t.part);
		t.answer();
		expect(t.view.deck.segments[1].takes?.[1]).not.toHaveProperty('at');
		expect(t.notify).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('아직 커밋되지 않아'));
	});

	it('남을 슬라이드의 번호를 미리 적고, 이어진 슬라이드가 섞이면 까닭을 적는다', () => {
		expect(mergeText(setup(['c', 'd']).view)).toEqual({ ready: true, stuck: false, text: expect.stringContaining('맨 앞 3번의 모습을 쓰고') });
		const linked = setup(['a', 'b'], { segments: [slide('a'), slide('b', { part: 'p' })] });
		expect(mergeText(linked.view)).toEqual({ ready: false, stuck: true, text: expect.stringContaining('2번은 이어진 슬라이드라') });
	});
});

describe('실제 편집 탭에서', () => {
	const tag = (digit: string) => '"' + digit.repeat(64) + '"';
	const deck: DeckJson = { v: 1, id: 'demo', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments: ['a', 'b', 'c'].map((id) => slide(id)) };
	async function open() {
		const written: { body: unknown; operations: string | null }[] = [];
		const session = createEditorSession({
			id: 'demo', generation: generation(COMMIT), previews: {}, library: 0, position: null,
			onposition: vi.fn(), focus: vi.fn(), notify: vi.fn(), publish: vi.fn(),
			request: async (_, init = {}) => {
				if (init.method !== 'PUT') return new Response(formatDeck(deck), { headers: { etag: tag('a'), 'x-deck-writable': '1' } });
				written.push({ body: init.body, operations: new Headers(init.headers).get('x-deck-operations') });
				return new Response(null, { status: 204, headers: { etag: tag('b') } });
			}
		});
		onTestFinished(() => session.dispose());
		await session.saving.refresh();
		const merge = () => {
			session.actions.choose(['a', 'b', 'c']);
			mergeSelection({ view: session.actions.current(), actions: session.actions });
			const run: () => void = showResult.mock.calls.at(-1)?.[1].action.run;
			return run;
		};
		return { session, written, merge, text: () => formatDeck(session.actions.current().deck), rows: () => ids(session.actions.current()) };
	}

	it('합친 덱을 한 번에 저장하고, 알림의 단추는 처음 글자로 되돌리며, 다시 할 수 있다', async () => {
		const t = await open();
		const undo = t.merge();
		expect(t.rows()).toEqual(['a']);
		const merged = t.text();
		await t.session.saving.flush();
		expect(t.written).toEqual([{ body: merged, operations: 'mergeTakes' }]);
		undo();
		expect(t.text()).toBe(formatDeck(deck));
		expect(t.session.step('redo')).toBe(true);
		expect(t.text()).toBe(merged);
	});

	it('합친 뒤에 다른 것을 고쳤으면 단추는 되돌리지 않고 까닭을 알린다', async () => {
		const t = await open();
		const undo = t.merge();
		t.session.actions.commit({ kind: 'setNotes', id: 'a', notes: '뒤에 고침' });
		const after = t.text();
		undo();
		expect(t.text()).toBe(after);
		expect(showResult).toHaveBeenLastCalledWith(expect.stringContaining('되돌리지 않았습니다'), expect.anything());
	});
});

describe('버전을 슬라이드로 꺼내기', () => {
	const versioned = (id: string, scene = 'text', sceneVersion = 1) => [slide('a', { takes: [
		{ id: 'a', name: '버전 1', use: true }, { id, name: '버전 2', scene, sceneVersion, seed: 1, props: { title: '옛 글' }, beats: [] }
	] }), slide('b')];

	it('합치기 앞의 id로 돌아가고, 그 id의 슬라이드가 있으면 새 id를 쓴다', () => {
		const t = setup(['a'], { segments: versioned('was') });
		expect(takeOut(t.part, 'a', 'was')).toBe(true);
		expect(t.view.deck.segments).toEqual([slide('a'), slide('was', { props: { title: '옛 글' } }), slide('b')]);
		expect(t.save).toHaveBeenCalledExactlyOnceWith(expect.anything(), { segment: 'was', beat: 0 }, true);
		const other = setup(['a'], { segments: versioned('b') });
		expect(takeOut(other.part, 'a', 'b')).toBe(true);
		expect(ids(other.view)).toEqual(['a', 'new', 'b']);
	});

	it.each([['장면이 없는', versioned('was', 'gone')], ['지금 장면보다 새 판으로 만든', versioned('was', 'text', 2)]])('쓰는 버전과 %s 버전은 꺼내지 않는다', (_, segments) => {
		const t = setup(['a'], { segments });
		expect(takeOut(t.part, 'a', 'a')).toBe(false);
		expect(takeOut(t.part, 'a', 'was')).toBe(false);
		expect(t.save).not.toHaveBeenCalled();
		expect(t.view.deck.segments).toEqual(segments);
	});
});

it('제외한 장부터 합쳐도 포함한 장을 발표하고 모두 제외했으면 제외를 유지한다', () => {
	for (const skipped of [false, true]) {
		const t = setup(['a', 'b'], { segments: [slide('a', { skip: true }), slide('b', skipped ? { skip: true } : {})] });
		mergeSelection(t.part);
		t.answer();
		expect(ids(t.view)).toEqual([skipped ? 'a' : 'b']);
		expect(!!t.view.deck.segments[0].skip).toBe(skipped);
	}
});
