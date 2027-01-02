import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditJson } from './edit.client.ts';
import { bindEditorKeys } from './editor-keys.client.ts';
import { clipChosen, copyText, pastedEdit } from './editor-clipboard.client.ts';
import type { EditorPosition } from './editor.client.ts';
import { createEditorSession, type EditorSnapshot } from './editor-session.client.ts';
import { formatDeck, type DeckJson } from './format.wire.ts';
import type { PreviewGenerationJson, PreviewMessageJson, PreviewTargetJson } from './preview.client.ts';
import { sameLayout, sameSelection } from './timeline-controls.client.ts';

const generation: PreviewGenerationJson = {
	id: '0123456789abcdef', player: '/g/0123456789abcdef/player.html', themes: {}, scenes: {},
	sceneMetas: { scenes: [{
		id: 'map', version: 1, name: '지도', kind: 'continuous', fields: { label: { kind: 'text', label: '지명', description: null } },
		anchors: [], beats: [0.2, 0.4], beatDur: 500, continuable: true, variantOf: null
	}] }
};
const original: DeckJson = {
	id: 'demo', v: 1, title: '도시', theme: 'default', canvas: { w: 1280, h: 720 },
	segments: [
		{ id: 'a', scene: 'map', sceneVersion: 1, seed: 21, props: { label: '서울' }, part: 'one', beats: [{ at: 0.2 }, { at: 0.4 }] },
		{ id: 'b', scene: 'missing', sceneVersion: 1, seed: 73, props: { value: ['유지'] }, beats: [], enter: { kind: 'cut' } }
	]
};
const tag = (digit: string) => '"' + digit.repeat(64) + '"';
const read = (deck = original, digit = 'a', writable = true) => new Response(formatDeck(deck), {
	headers: { etag: tag(digit), 'x-deck-writable': writable ? '1' : '0' }
});
const saved = (digit: string) => new Response(null, { status: 204, headers: { etag: tag(digit) } });
const stops: (() => void)[] = [];

afterEach(() => {
	for (const stop of stops.splice(0)) stop();
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

function tab(position: EditorPosition | null = null, workspace?: string) {
	const responses: (Response | Promise<Response>)[] = [];
	const requests: { url: string; init: RequestInit }[] = [];
	const snapshots: EditorSnapshot[] = [];
	const onposition = vi.fn();
	const focus = vi.fn();
	const notify = vi.fn();
	const session = createEditorSession({
		id: 'demo', workspace, generation, previews: {}, library: 0, position, onposition, focus, notify,
		publish(value) { snapshots.push(value); },
		request: async (url, init = {}) => {
			requests.push({ url: String(url), init });
			const response = responses.shift();
			if (!response) throw new Error('계획에 없는 요청');
			return response;
		}
	});
	stops.push(session.dispose);
	return {
		...session, requests, responses, onposition, focus, notify, snapshots,
		get state() { return snapshots[snapshots.length - 1]; },
		get view() { return session.actions.current(); },
		open(response = read()) { responses.push(response); return session.saving.refresh(); }
	};
}

describe('덱 편집 탭', () => {
	it('주소를 되비춰도 진행도와 전환을 유지하고 삭제로 사라진 선택은 이웃을 거쳐 되살린다', async () => {
		const t = tab({ segment: 'a', beat: 9 });
		await t.open();
		expect(t.onposition).toHaveBeenCalledWith({ segment: 'a', beat: 2 });
		t.actions.select({ segment: 'a', progress: 0.3 });
		t.navigate({ segment: 'a', beat: 2 });
		expect(t.view.target).toEqual({ segment: 'a', progress: 0.3 });
		t.actions.select({ segment: 'b', t: 0.5 });
		t.navigate({ segment: 'b', beat: 0 });
		expect(t.view.target).toEqual({ segment: 'b', t: 0.5 });
		expect(t.actions.commit({ kind: 'remove', ids: ['b'] }, undefined, true)).toBe(true);
		expect(t.focus).toHaveBeenCalledWith('a');
		expect(t.step('undo')).toBe(true);
		expect(t.view.target).toEqual({ segment: 'b', t: 0.5 });
		expect(t.view.warnings[0].rule).toBe('unknown-scene');
		t.step('redo');
		t.actions.commit({ kind: 'remove', ids: ['a'] });
		expect(t.view.target).toBeNull();
		expect(t.onposition).toHaveBeenLastCalledWith(null);
		t.step('undo');
		t.step('undo');
		await t.saving.flush();
		expect(t.requests).toHaveLength(1);
		expect(t.view.deck).toEqual(original);
	});

	it('임시 그림과 취소, 잘못된 입력과 같은 값은 0회이고 확정 뒤 실행 이력은 정확히 1회다', async () => {
		const t = tab();
		await t.open();
		const frame = document.createElement('iframe');
		frame.src = generation.player;
		document.body.append(frame);
		const source = frame.contentWindow;
		if (!source) throw new Error('플레이어 창이 없다');
		const messages: PreviewMessageJson[] = [];
		vi.spyOn(source, 'postMessage').mockImplementation((data: PreviewMessageJson) => { messages.push(data); });
		t.connect(frame);
		window.dispatchEvent(new MessageEvent('message', {
			source, origin: location.origin,
			data: { type: 'preview-ready', generation: generation.id, seq: messages.at(-1)?.seq, document: 'f'.repeat(32) }
		}));
		const op = { kind: 'setProps', id: 'a', props: { label: '강릉' } } as const;
		expect(t.actions.preview(op, { segment: 'a', progress: 0.3 })).toBe(true);
		expect(messages.at(-1)).toMatchObject({ input: { deck: { segments: [{ props: { label: '강릉' } }, {}] } } });
		t.actions.cancel();
		expect(messages.at(-1)).toMatchObject({ input: { deck: original }, target: { segment: 'a', beat: 0 } });
		expect(t.actions.commit({ ...op, props: { label: 1 } })).toBe(false);
		expect(t.notify).toHaveBeenCalledOnce();
		expect(t.actions.commit({ kind: 'move', ids: ['a'], index: 0 })).toBe(false);
		expect(t.state.canUndo).toBe(false);
		expect(t.state.save.pending).toBe(0);
		expect(t.actions.commit(op)).toBe(true);
		expect(t.state.save.pending).toBe(1);
		t.responses.push(saved('b'));
		await t.saving.flush();
		const put = t.requests[1].init;
		expect(new Headers(put.headers).get('x-deck-operations')).toBe('setProps');
		expect(JSON.parse(String(put.body)).segments[1]).toEqual(original.segments[1]);
		await t.open(read(t.view.deck, 'b'));
		expect(t.step('undo')).toBe(true);
		expect(t.step('undo')).toBe(false);
		expect(t.view.deck).toEqual(original);
		expect(t.step('redo')).toBe(true);
		expect(t.state.save.pending).toBe(0);
	});

	it('늦게 적용되는 비율과 맞춤은 열어 둔 설정 창과 확인 중인 파일을 두고, 끌던 손만 놓는다', async () => {
		const t = tab();
		await t.open();
		for (const op of [
			{ kind: 'setCanvas', canvas: { w: 1280, h: 800 }, redraw: [] },
			{ kind: 'setFit', keep: [], redraw: ['a'] }
		] satisfies EditJson[]) {
			const before = t.view;
			const reading = Promise.withResolvers<ArrayBuffer>();
			const file = new File(['그림'], 'a.png');
			vi.spyOn(file, 'arrayBuffer').mockReturnValue(reading.promise);
			const chosen = t.actions.media(file);
			expect(t.actions.commit(op), op.kind).toBe(true);
			reading.resolve(new TextEncoder().encode('그림').buffer);
			expect(await chosen, op.kind).toMatchObject({ ok: true });
			expect(sameSelection(before, t.view), op.kind).toBe(true);
			// 장면의 자리가 달라져 끌던 좌표는 더 쓸 수 없다
			expect(sameLayout(before, t.view), op.kind).toBe(false);
		}
	});

	it('열네 가지 확정 동작은 저장에 한 번씩 들어가고 같은 횟수만큼 되돌리면 처음 덱이다', async () => {
		const t = tab();
		const [scene] = generation.sceneMetas.scenes;
		const night = { ...scene, id: 'map--night', variantOf: scene.id };
		const sceneMetas = { scenes: [scene, night] };
		t.responses.push(read());
		await t.update({ generation: { ...generation, id: 'b'.repeat(16), sceneMetas }, previews: {}, library: 0 });
		const operations: EditJson[] = [
			{ kind: 'insert', index: 1, id: 'c', scene: 'map', seed: 7, props: { label: '순천' } },
			{ kind: 'move', ids: ['c'], index: 0 },
			{ kind: 'duplicate', clip: { deckId: 'demo', segments: [original.segments[0]] }, index: 1, ids: ['copy'], parts: [] },
			{ kind: 'remove', ids: ['copy'] },
			{ kind: 'split', id: 'a', at: 0.2, newId: 'tail' },
			{ kind: 'unlinkPart', id: 'tail' },
			{ kind: 'setProps', id: 'a', props: { label: '평창' } },
			{ kind: 'swapScene', id: 'c', scene: night.id },
			{ kind: 'setBeats', id: 'c', beats: [{ at: 0.5 }] },
			{ kind: 'setRange', id: 'c', range: [0.1, 0.8] },
			{ kind: 'setEnter', id: 'a', enter: { kind: 'cut' } },
			{ kind: 'setNotes', id: 'tail', notes: '설명' },
			{ kind: 'setFrame', id: 'tail', source: '발표 자료', pageFrame: false },
			{ kind: 'setDeck', title: '우리 도시' }, { kind: 'setCanvas', canvas: { w: 1280, h: 800 }, redraw: [] }
		];
		for (const [index, op] of operations.entries()) {
			expect(t.actions.commit(op), op.kind).toBe(true);
			expect(t.state.save.pending).toBe(index + 1);
		}
		expect(t.view.deck.segments.at(-1)).toEqual({ ...original.segments[1], canvas: original.canvas });
		t.responses.push(saved('b'));
		await t.saving.flush();
		expect(t.requests).toHaveLength(2);
		expect(new Headers(t.requests[1].init.headers).get('x-deck-operations')).toBe(operations.map((op) => op.kind).join(','));
		for (const op of operations.toReversed()) expect(t.step('undo'), op.kind).toBe(true);
		expect(t.view.deck).toStrictEqual(original);
		expect(t.state.canUndo).toBe(false);
	});

	it('늦은 바깥 판과 충돌하면 본 선택으로만 덮어쓰고 다음 판은 다시 고른다', async () => {
		const t = tab();
		await t.open();
		t.actions.commit({ kind: 'setDeck', title: '내 제목' });
		await t.open(read({ ...original, title: '다른 제목' }, 'b'));
		const first = t.state.save.conflict;
		if (first === null) throw new Error('충돌 선택이 없다');
		t.actions.commit({ kind: 'setNotes', id: 'a', notes: '발표자' });
		await t.saving.overwrite(first);
		expect(t.requests).toHaveLength(2);
		t.responses.push(new Response(null, { status: 412 }), read(original, 'c'));
		await t.saving.overwrite(Number(t.state.save.conflict));
		expect(new Headers(t.requests[2].init.headers).get('if-match')).toBe(tag('b'));
		expect(t.view.deck.title).toBe('내 제목');
		const second = t.state.save.conflict;
		expect(second).toBeGreaterThan(first);
		t.responses.push(read(original, 'c'));
		await t.saving.reload(Number(second));
		expect(t.state.canUndo).toBe(false);
		expect(t.view.deck.title).toBe(original.title);
	});

	it('이 탭의 편집이 아닌 것으로 덱이 바뀔 때마다 알린다. 편집과 그 되돌리기로는 알리지 않는다', async () => {
		const t = tab();
		await t.open();
		let was = t.view.outside;
		const changed = () => {
			const now = t.view.outside, moved = now !== was;
			was = now;
			return moved;
		};
		t.actions.commit({ kind: 'setNotes', id: 'a', notes: '하나' });
		t.step('undo');
		t.actions.select({ segment: 'b', beat: 0 });
		expect(changed()).toBe(false);
		await t.open(read({ ...original, title: '바깥 제목' }, 'b'));
		expect(t.view.deck.title).toBe('바깥 제목');
		expect(changed()).toBe(true);
		// 지난 판으로 되돌리고, 그것을 되돌리고, 다시 실행한다
		t.actions.commit({ kind: 'restoreDeck', deck: original });
		expect(changed()).toBe(true);
		t.step('undo');
		expect(changed()).toBe(true);
		t.step('redo');
		expect(changed()).toBe(true);
		// 충돌한 뒤 「다시 읽기」
		await t.open(read({ ...original, title: '또 다른 제목' }, 'c'));
		expect(changed()).toBe(false);
		t.responses.push(read({ ...original, title: '또 다른 제목' }, 'c'));
		await t.saving.reload(Number(t.state.save.conflict));
		expect(t.view.deck.title).toBe('또 다른 제목');
		expect(changed()).toBe(true);
	});

	it('권한을 넘기거나 세대가 바뀌어도 미확인 입력을 보존하고 다른 탭과 섞지 않는다', async () => {
		const live = tab();
		const other = tab(null, 'branch');
		await live.open();
		await other.open(read(original, 'a', false));
		expect(other.requests[0].url).toBe('/api/w/branch/decks/demo');
		const change = { kind: 'setDeck', title: '새 제목' } as const;
		expect(other.actions.commit(change)).toBe(false);
		expect(live.actions.commit(change)).toBe(true);
		await live.open(read(original, 'a', false));
		expect(live.view.writable).toBe(false);
		expect(live.state.save.pending).toBe(1);
		expect(live.step('undo')).toBe(false);
		live.responses.push(read());
		await live.update({ generation: { ...generation, id: 'a'.repeat(16), sceneMetas: { scenes: [] } }, previews: {}, library: 1 });
		expect(live.view.warnings).toHaveLength(2);
		expect(live.state.save.conflict).not.toBeNull();
		expect(live.view.deck.title).toBe('새 제목');
		expect(other.view.deck.title).toBe(original.title);
	});

	it('저장을 보내는 동안 장면 세대가 바뀌면 답을 기다리지 않고 새 무대와 판 번호를 알린다', async () => {
		const t = tab();
		await t.open();
		const title = '보내는 중인 제목';
		expect(t.actions.commit({ kind: 'setDeck', title })).toBe(true);
		const answer = Promise.withResolvers<Response>();
		t.responses.push(answer.promise);
		const sending = t.saving.flush();
		const next = { ...generation, id: 'c'.repeat(16) };
		await t.update({ generation: next, previews: {}, library: 0 });
		expect(t.state.view?.generation.id).toBe(next.id);
		expect(t.state.view?.revision).toBe(t.view.revision);
		expect(t.state.view?.deck.title).toBe(title);
		expect(t.requests).toHaveLength(2);
		t.responses.push(read({ ...original, title }, 'b'));
		answer.resolve(saved('b'));
		await sending;
		expect(t.requests).toHaveLength(3);
		expect(t.state.save).toMatchObject({ label: '저장됨', pending: 0, conflict: null, error: null });
		expect(t.view.deck.title).toBe(title);
	});

	it('떠난 탭은 전송을 취소하고 늦은 답도 새 선택이나 이력으로 반영하지 않는다', async () => {
		const t = tab();
		await t.open();
		const response = Promise.withResolvers<Response>();
		t.responses.push(response.promise);
		const request = t.saving.refresh();
		t.dispose();
		const count = t.snapshots.length;
		expect(t.requests[1].init.signal?.aborted).toBe(true);
		response.resolve(read({ ...original, title: '늦은 제목' }, 'b'));
		await request;
		expect(t.snapshots).toHaveLength(count);
		expect(t.view.deck.title).toBe(original.title);
		expect(t.actions.commit({ kind: 'remove', ids: ['b'] })).toBe(false);
	});

	it('문구 바꾸기 직전에 알림이 없었어도 서버를 다시 읽고 다른 판이면 멈춘다', async () => {
		const t = tab();
		const { signal } = new AbortController();
		await t.open();
		t.responses.push(read());
		expect(await t.actions.saved(signal, 'reread')).toBe(true);
		const other = { ...original, title: '다른 탭에서 고친 제목' };
		t.responses.push(read(other, 'b'));
		expect(await t.actions.saved(signal, 'reread')).toBe(false);
		expect(t.view.deck).toEqual(other);
		expect(t.requests.map(({ init }) => init.method ?? 'GET')).toEqual(['GET', 'GET', 'GET']);
		expect(t.state.canUndo).toBe(false);
	});

	it('저장이 끝나기를 기다리면 미룬 저장을 바로 보내고, 저장하지 못했거나 거두면 기다리지 않는다', async () => {
		const t = tab();
		const { signal } = new AbortController();
		await t.open();
		expect(await t.actions.saved(signal)).toBe(true);
		expect(t.requests).toHaveLength(1);
		const slow = Promise.withResolvers<Response>();
		t.responses.push(slow.promise);
		t.actions.commit({ kind: 'setDeck', title: '새 제목' });
		const done = vi.fn();
		const waiting = t.actions.saved(signal).then(done);
		await vi.waitFor(() => { expect(t.requests).toHaveLength(2); });
		expect(done).not.toHaveBeenCalled();
		slow.resolve(saved('b'));
		await waiting;
		expect(done).toHaveBeenCalledWith(true);
		// 응답을 잃고 다시 읽지도 못하면 저장하지 못한 것이다
		t.responses.push(Promise.reject(new Error('연결 끊김')), Promise.reject(new Error('연결 끊김')));
		t.actions.commit({ kind: 'setDeck', title: '또 다른 제목' });
		expect(await t.actions.saved(signal)).toBe(false);
		const late = Promise.withResolvers<Response>();
		t.responses.push(late.promise);
		void t.saving.retry();
		const controller = new AbortController();
		const stopped = t.actions.saved(controller.signal);
		controller.abort();
		expect(await stopped).toBe(false);
		const left = t.actions.saved(signal);
		t.dispose();
		expect(await left).toBe(false);
	});

	it('저장이 도는 동안에도 지금 화면의 덱을 발표할 사본으로 보내고, 저장은 그대로 둔다', async () => {
		const t = tab(null, 'draft');
		const { signal } = new AbortController();
		const copy = 'c'.repeat(64);
		const kept = () => Response.json({ copy }, { status: 201 });
		await t.open();
		t.actions.commit({ kind: 'setDeck', title: '저장 전 제목' });
		// 아직 보내지 않은 편집을 앞당겨 저장하지 않는다
		t.responses.push(kept());
		expect(await t.actions.presentCopy(signal)).toEqual({ ok: true, copy });
		expect(t.requests).toHaveLength(2);
		expect(t.requests[1]).toMatchObject({ url: '/api/w/draft/decks/demo/present', init: { method: 'POST', body: formatDeck(t.view.deck) } });
		expect(new Headers(t.requests[1].init.headers).get('if-match')).toBe(tag('a'));

		const slow = Promise.withResolvers<Response>();
		t.responses.push(slow.promise);
		const sending = t.saving.flush();
		await vi.waitFor(() => { expect(t.requests).toHaveLength(3); });
		t.actions.commit({ kind: 'setDeck', title: '보낸 뒤의 제목' });
		t.responses.push(kept());
		await t.actions.presentCopy(signal);
		expect(t.requests.at(-1)?.init.body).toContain('보낸 뒤의 제목');

		t.responses.push(Response.json({ message: '여기에서는 덱을 저장할 수 없습니다.' }, { status: 403 }));
		expect(await t.actions.presentCopy(signal)).toEqual({ ok: false, message: '여기에서는 덱을 저장할 수 없습니다.' });
		const lost = '서버에 연결하지 못해 발표를 열지 않았습니다. 다시 시도해 주세요.';
		// 답을 계획하지 않은 요청은 끊긴 연결처럼 던진다
		for (const answers of [[], [Response.json({ copy: '../library' }, { status: 201 })], [new Response('', { status: 502 })]]) {
			t.responses.push(...answers);
			expect(await t.actions.presentCopy(signal)).toEqual({ ok: false, message: lost });
		}
		expect(t.view.savedTag).toBeNull();
		t.responses.push(saved('c'));
		slow.resolve(saved('b'));
		await sending;
	});

	it('읽기 전용 덱을 다시 읽는 동안에는 저장이 끝나기를 기다리면 다 읽은 뒤에 참이다', async () => {
		const t = tab();
		await t.open(read(original, 'a', false));
		const slow = Promise.withResolvers<Response>();
		t.responses.push(slow.promise);
		void t.saving.refresh();
		expect(t.view).toMatchObject({ readOnly: true, savedTag: null });
		const waiting = t.actions.saved(new AbortController().signal);
		slow.resolve(read(original, 'b', false));
		expect(await waiting).toBe(true);
	});

	it('구역의 마지막 슬라이드를 잘라 같은 덱에 붙이면 이름도 되살린다', async () => {
		const t = tab();
		const sections = [{ id: 'start', name: '도입' }];
		await t.open(read({ ...original, sections, segments: [{ ...original.segments[0], section: 'start' }, original.segments[1]] }));
		const clip = clipChosen(t.view, true);
		if (!clip || typeof clip === 'string') throw new Error('선택한 슬라이드가 없다');
		const { text } = clip;
		t.actions.commit({ kind: 'remove', ids: ['a'] });
		expect(t.view.deck.sections).toBeUndefined();
		const op = pastedEdit(text, t.view, () => 'copy');
		if (!op || typeof op === 'string') throw new Error('붙일 슬라이드를 읽지 못했다');
		expect(t.actions.commit(op)).toBe(true);
		expect(t.view.deck.segments.at(-1)?.section).toBe('start');
		expect(t.view.deck.sections).toEqual(sections);
		expect(t.step('undo')).toBe(true);
		expect(t.view.deck.sections).toBeUndefined();
	});

	it('다른 덱의 단독 구간은 새 묶음, 같은 덱의 단독 구간은 독립 복사로 붙인다', async () => {
		const t = tab();
		await t.open();
		const text = copyText(t.view);
		if (!text) throw new Error('선택한 구간이 없다');
		const local = pastedEdit(text, t.view, () => 'copy');
		expect(local).toMatchObject({ parts: [], ids: ['copy'], index: 1 });
		const remote = pastedEdit(text.replace('"deckId":"demo"', '"deckId":"other"'), t.view, t.actions.freshId);
		if (!remote || typeof remote === 'string') throw new Error('다른 덱을 읽지 못했다');
		expect(remote.parts).toHaveLength(1);
		expect(remote.parts[0]).not.toBe('one');
		expect(t.actions.commit(remote, { segment: remote.ids[0], beat: 0 }, true)).toBe(true);
		expect(t.focus).toHaveBeenCalledWith(remote.ids[0]);
		expect(t.view.segment?.part).toBe(remote.parts[0]);
		expect(t.step('undo')).toBe(true);
		expect(t.view.deck).toEqual(original);
		expect(pastedEdit('다른 글', t.view, t.actions.freshId)).toBeNull();
		expect(typeof pastedEdit(text.replace('"sceneVersion":1', '"sceneVersion":-1'), t.view, t.actions.freshId)).toBe('string');
	});
});

const letters = (names: string): DeckJson => ({
	...original, segments: [...names].map((id, seed) => ({ ...original.segments[1], id, seed, enter: undefined }))
});

describe('함께 고른 구간', () => {
	it('덱 차례로 알리고, 고른 것 안에서 옮기면 그대로이며 밖으로 가면 그 하나로 준다', async () => {
		const t = tab();
		await t.open(read(letters('abcde')));
		expect(t.view.chosen).toEqual(['a']);
		t.actions.choose(['d', 'b', 'gone', 'b'], { segment: 'd', beat: 0 }, true);
		expect(t.view.chosen).toEqual(['b', 'd']);
		expect(t.state.view?.chosen).toEqual(['b', 'd']);
		expect(t.view.segment?.id).toBe('d');
		expect(t.focus).toHaveBeenCalledExactlyOnceWith('d');
		expect(t.onposition).toHaveBeenLastCalledWith({ segment: 'd', beat: 0 });
		t.actions.select({ segment: 'd', progress: 0.5 });
		t.actions.select({ segment: 'b', beat: 0 });
		expect(t.view.chosen).toEqual(['b', 'd']);
		t.actions.choose(['c']);
		expect(t.view.chosen).toEqual(['b', 'c']);
		t.actions.choose([]);
		expect(t.view.chosen).toEqual(['b']);
		t.actions.choose(['a', 'b']);
		t.navigate({ segment: 'e', beat: 0 });
		expect(t.view.chosen).toEqual(['e']);
		expect(t.state.canUndo).toBe(false);
	});

	it('셋을 고르고 되돌리기로 하나가 없어지면 둘이 남고, 되돌린 자리가 고른 것 밖이면 그 하나다', async () => {
		const t = tab();
		await t.open(read(letters('abde')));
		const clip = { deckId: 'demo', segments: [letters('b').segments[0]] };
		const add = () => t.actions.commit({ kind: 'duplicate', clip, index: 2, ids: ['c'], parts: [] }, { segment: 'c', beat: 0 });
		for (const [from, left] of [['b', ['a', 'b']], ['e', ['e']]] as const) {
			t.actions.select({ segment: from, beat: 0 });
			expect(add()).toBe(true);
			t.actions.choose(['a', 'b', 'c']);
			expect(t.view.chosen).toEqual(['a', 'b', 'c']);
			expect(t.step('undo')).toBe(true);
			expect(t.view.chosen).toEqual(left);
		}
	});

	it('바깥 판에서 지금 구간이 없어지면 고르지 않은 이웃이 아니라 고른 것 가운데 남은 구간으로 간다', async () => {
		const t = tab();
		await t.open(read(letters('abcde')));
		t.actions.choose(['a', 'b', 'e'], { segment: 'b', beat: 0 });
		await t.open(read(letters('acde'), 'b'));
		expect(t.view.chosen).toEqual(['a', 'e']);
		expect(t.view.segment?.id).toBe('e');
		await t.open(read(letters('acd'), 'c'));
		expect(t.view.chosen).toEqual(['a']);
		expect(t.view.segment?.id).toBe('a');
	});

	it('바깥 판에서 모두 없어지면 지금 구간 하나이고, 옮긴 뒤에는 새 차례로 적는다', async () => {
		const t = tab();
		await t.open(read(letters('abcde')));
		t.actions.choose(['b', 'c'], { segment: 'c', beat: 0 });
		t.actions.commit({ kind: 'move', ids: ['c'], index: 0 });
		expect(t.view.chosen).toEqual(['c', 'b']);
		t.step('undo');
		expect(t.view.chosen).toEqual(['b', 'c']);
		await t.open(read(letters('ade'), 'b'));
		expect(t.view.chosen).toEqual([t.view.segment?.id]);
		await t.open(read(letters(''), 'c'));
		expect(t.view.chosen).toEqual([]);
	});
});

it('입력 칸, 한글 조합, 팔레트와 사이드바 밖에서만 키를 쓴다. 해제한 화면은 듣지 않는다', async () => {
	const t = tab();
	await t.open();
	const run = vi.fn();
	const root = document.createElement('div');
	const input = document.createElement('textarea');
	const row = document.createElement('button');
	row.dataset.segmentId = 'a';
	const sidebar = document.createElement('button');
	root.append(input, row);
	document.body.append(root, sidebar);
	const unbind = bindEditorKeys(root, t, run);
	stops.push(unbind);
	const press = (at: Element, options: KeyboardEventInit) =>
		at.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...options }));
	const undo = { metaKey: true, code: 'KeyZ' };
	expect(press(input, undo)).toBe(true);
	expect(press(row, { ...undo, isComposing: true })).toBe(true);
	expect(press(sidebar, { code: 'KeyB' })).toBe(true);
	const palette = document.createElement('div');
	palette.setAttribute('role', 'dialog');
	document.body.append(palette);
	expect(press(row, { code: 'KeyB' })).toBe(true);
	palette.remove();
	row.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
	expect(press(row, { code: 'KeyB' })).toBe(true);
	row.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
	expect(run).not.toHaveBeenCalled();
	expect(press(row, { code: 'KeyB', key: 'ㅠ' })).toBe(false);
	expect(press(row, undo)).toBe(false);
	expect(press(row, { code: 'KeyZ', ctrlKey: true, shiftKey: true })).toBe(false);
	expect(press(row, { code: 'KeyS', ctrlKey: true })).toBe(false);
	expect(run.mock.calls.flat()).toEqual(['addBeat', 'undo', 'redo', 'save']);
	run.mockClear();
	const stage = document.createElement('div');
	stage.dataset.slot = 'covered-frame-cover';
	root.append(stage);
	expect(press(row, { code: 'KeyP', key: 'ㅔ' })).toBe(false);
	expect(press(stage, { code: 'Space', key: ' ' })).toBe(false);
	// 단추와 목록의 줄에서 누른 스페이스는 그 단추의 것이다
	expect(press(row, { code: 'Space', key: ' ' })).toBe(true);
	expect(press(input, { code: 'KeyP' })).toBe(true);
	expect(press(row, { code: 'KeyP', repeat: true })).toBe(true);
	expect(press(row, { code: 'KeyP', shiftKey: true })).toBe(true);
	expect(run.mock.calls.flat()).toEqual(['play', 'play']);
	expect(press(row, { key: 'Delete' })).toBe(false);
	expect(t.view.deck.segments).toHaveLength(1);
	unbind();
	expect(press(row, { key: 'Delete' })).toBe(true);
	expect(t.view.deck.segments).toHaveLength(1);
});

it('편집기를 감싼 요소에 초점이 있어도 키를 쓴다. WebKit은 누른 단추 대신 그 요소에 초점을 둔다', async () => {
	const t = tab();
	await t.open();
	const run = vi.fn();
	const main = document.createElement('main');
	const root = document.createElement('div');
	main.tabIndex = -1;
	main.append(root);
	document.body.append(main);
	stops.push(bindEditorKeys(root, t, run));
	main.focus();
	for (const code of ['KeyZ', 'KeyS']) {
		document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, metaKey: true, code }));
	}
	expect(run.mock.calls.flat()).toEqual(['undo', 'save']);
	main.remove();
});

it('선택한 목록 단추는 같은 탭에서 한 번만 초점을 되찾고 먼저 맞춘 초점을 빼앗지 않는다', async () => {
	const t = tab();
	await t.open();
	const root = document.createElement('div');
	const row = document.createElement('button');
	row.dataset.segmentId = 'a';
	row.setAttribute('aria-current', 'true');
	const other = document.createElement('input');
	root.append(row, other);
	document.body.append(root);
	const bind = () => bindEditorKeys(root, t, vi.fn());
	const off = bind();
	row.focus();
	window.dispatchEvent(new PageTransitionEvent('pagehide'));
	off();
	row.blur();
	const next = bind();
	expect(document.activeElement).toBe(row);
	window.dispatchEvent(new PageTransitionEvent('pagehide'));
	next();
	other.focus();
	bind()();
	expect(document.activeElement).toBe(other);
	other.blur();
	bind()();
	expect(document.activeElement).toBe(document.body);
});

const photo = (digit: string) => 'media:' + digit.repeat(64);

/** 다른 작업 공간의 실험에서 복사한, 그림을 가진 구간 하나다. 그림은 담을 때 저장돼 있었다. */
function foreign(id: string, ref: string, workspace: unknown = 'paper', origin: unknown = location.origin) {
	return 'presentation-hub/segments@1\n' + JSON.stringify({
		deckId: 'other', source: { origin, workspace, unsaved: [] },
		segments: [{ id, scene: 'missing', sceneVersion: 1, seed: 1, props: { image: ref }, beats: [] }]
	});
}

function paste(text: string) {
	const event = new Event('paste', { bubbles: true, cancelable: true });
	Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } });
	document.body.dispatchEvent(event);
}

async function pasting(workspace?: string, locked = () => false) {
	const t = tab(null, workspace);
	await t.open();
	const root = document.createElement('div');
	document.body.append(root);
	const busy = vi.fn();
	const unbind = bindEditorKeys(root, t, vi.fn(), locked, () => {
		busy('start');
		return () => busy('stop');
	});
	stops.push(unbind);
	const images = () => t.view.deck.segments.map((row) => row.props.image ?? row.id);
	const asked = () => t.requests.map(({ url }) => url).filter((url) => url.includes('/media?'));
	const answer = (missing: string[]) => new Response(JSON.stringify({ missing }));
	return { ...t, unbind, busy, images, asked, answer, get view() { return t.view; } };
}

it('비율이 다른 덱에서 복사한 구간은 만든 비율을 적어 붙이고, 비율이 없는 옛 글도 받는다', async () => {
	const t = tab();
	await t.open(read({ ...original, canvas: { w: 1280, h: 800 } }));
	const text = copyText(t.view)?.replace('"deckId":"demo"', '"deckId":"other"');
	if (!text) throw new Error('선택한 구간이 없다');
	const wide = tab();
	await wide.open();
	const place = (source: string) => {
		const op = pastedEdit(source, wide.view, wide.actions.freshId);
		if (!op || typeof op === 'string') throw new Error('붙이지 못했다');
		expect(wide.actions.commit(op, { segment: op.ids[0], beat: 0 })).toBe(true);
		return wide.view.segment?.canvas;
	};
	expect(place(text)).toEqual({ w: 1280, h: 800 });
	expect(place(text.replace(/"canvas":\{[^}]*\},/, ''))).toBeUndefined();
	expect(typeof pastedEdit(text.replace('"h":800', '"h":801'), wide.view, wide.actions.freshId)).toBe('string');
});

it('복사한 글은 허브 주소와 작업 공간을 싣고, 둘 다 같은 것과 이 덱·이 탭의 그림은 묻지 않고 바로 붙인다', async () => {
	const t = await pasting('paper');
	expect(copyText(t.view)).toContain('"origin":"' + location.origin + '"');
	expect(copyText(t.view)).toContain('"workspace":"paper"');
	paste(foreign('x', photo('1')));
	expect(t.view.deck.segments).toHaveLength(3);
	t.unbind();
	const known = await pasting();
	expect(copyText(known.view)).toContain('"workspace":null');
	paste(foreign('x', photo('1'), null));
	expect(known.view.deck.segments).toHaveLength(3);
	paste(foreign('y', photo('1')));
	expect(known.view.deck.segments).toHaveLength(4);
	const chosen = await known.actions.media(new File(['그림'], 'a.png'));
	if (!chosen.ok) throw new Error(chosen.message);
	paste(foreign('z', chosen.ref));
	expect(known.view.deck.segments).toHaveLength(5);
	expect([...t.asked(), ...known.asked()]).toEqual([]);
});

it('비율이 달라 만든 비율을 새로 적은 구간을 붙였을 때만 그 구간을 알린다', async () => {
	const t = await pasting('paper');
	const pasted = vi.fn();
	t.unbind();
	stops.push(bindEditorKeys(document.body, t, vi.fn(), () => false, undefined, undefined, pasted));
	const tall = (id: string, canvas?: object) => foreign(id, photo('1'), 'paper').replace('"segments"', '"canvas":{"w":1280,"h":800},"segments"')
		.replace('"beats"', (canvas ? '"canvas":' + JSON.stringify(canvas) + ',' : '') + '"beats"');
	paste(tall('x'));
	expect(pasted).toHaveBeenCalledExactlyOnceWith([t.view.segment?.id], { w: 1280, h: 800 });
	expect(t.view.segment?.canvas).toEqual({ w: 1280, h: 800 });
	paste(tall('y', { w: 1280, h: 720 }));
	paste(foreign('z', photo('1')));
	expect(pasted).toHaveBeenCalledOnce();
	paste(tall('w').replace('"workspace":"paper"', '"workspace":"other"').replace(photo('1'), photo('8')));
	t.responses.push(t.answer([]));
	await vi.waitFor(() => expect(pasted).toHaveBeenCalledTimes(2));
});

it('다른 덱에서 온 구간을 붙이면 그 덱의 언어를 알리고, 이 덱에서 복사했거나 언어를 모르면 알리지 않는다', async () => {
	const t = await pasting('paper');
	const brought = vi.fn();
	t.unbind();
	stops.push(bindEditorKeys(document.body, t, vi.fn(), () => false, undefined, undefined, undefined, undefined, undefined, undefined, undefined, brought));
	const written = (id: string, language: string, ref = photo('1')) => foreign(id, ref).replace('"segments"', `"language":"${language}","segments"`);
	paste(foreign('x', photo('1')));
	paste(written('y', 'fr'));
	paste(written('z', 'en').replace('"deckId":"other"', '"deckId":"demo"'));
	expect(brought).not.toHaveBeenCalled();
	paste(written('w', 'en'));
	expect(brought).toHaveBeenCalledExactlyOnceWith('en');
	// 그림이 있는지 묻고 넣은 것도 알린다
	paste(written('v', 'mixed', photo('8')).replace('"workspace":"paper"', '"workspace":"other"'));
	t.responses.push(t.answer([]));
	await vi.waitFor(() => expect(brought).toHaveBeenLastCalledWith('mixed'));
	// 이름이 같아도 다른 작업 공간의 덱은 다른 덱이다
	paste(written('u', 'en', photo('9')).replace('"deckId":"other"', '"deckId":"demo"').replaceAll('"workspace":"paper"', '"workspace":"other"'));
	t.responses.push(t.answer([]));
	await vi.waitFor(() => expect(brought).toHaveBeenLastCalledWith('en'));

	const english = tab();
	await english.open(read({ ...original, language: 'en' }));
	expect(copyText(english.view)).toContain('"language":"en"');
	expect(copyText(t.view)).not.toContain('"language"');
});

it.each([
	['다른 허브 주소에서', 'http://127.0.0.1:9'],
	['허브 주소 없이', undefined]
])('%s 복사한 구간은 작업 공간이 같아도 그림이 있는지 묻는다', async (_, origin) => {
	const t = await pasting();
	const value = JSON.parse(foreign('x', photo('7'), null).split('\n')[1]);
	t.responses.push(t.answer([]));
	paste('presentation-hub/segments@1\n' + JSON.stringify({ ...value, source: { ...value.source, origin } }));
	await vi.waitFor(() => expect(t.images()).toEqual(['a', photo('7'), 'b']));
	expect(t.asked()).toEqual(['/api/decks/demo/media?ref=' + photo('7').slice(6)]);
});

/** 확인을 기다리는 동안 사용자가 옮겨 가는 자리다. */
function focused<T extends HTMLElement>(element: T) {
	element.tabIndex = 0;
	document.body.append(element);
	element.focus();
	return element;
}

/** 열린 대화창·메뉴·목록 상자다. 초점은 옮기지 않는다. */
function opened(role: string) {
	const element = document.createElement('div');
	element.setAttribute('role', role);
	document.body.append(element);
}

it.each([
	['입력 칸에 쓰는 중', () => { focused(document.createElement('textarea')); }],
	['한글 조합 중', () => { window.dispatchEvent(new CompositionEvent('compositionstart')); }],
	['대화창이 열려 있', () => opened('dialog')],
	['메뉴가 열려 있', () => opened('menu')],
	['목록 상자가 열려 있', () => opened('listbox')],
	['구간을 집고 있', () => { document.body.append(document.createElement('ol')); document.body.lastElementChild?.setAttribute('data-lifted', ''); }],
	['편집이 잠겨 있', null]
])('매체 확인이 끝난 때에 %s으면 구간만 넣고 고른 구간과 초점을 둔다', async (_, act) => {
	let locked = false;
	const t = await pasting(undefined, () => locked);
	const reply = Promise.withResolvers<Response>();
	t.responses.push(reply.promise);
	paste(foreign('x', photo('8')));
	await vi.waitFor(() => expect(t.asked()).toHaveLength(1));
	if (act) act();
	else locked = true;
	const at = document.activeElement;
	const before = t.view;
	reply.resolve(t.answer([]));
	await vi.waitFor(() => expect(t.images()).toEqual(['a', photo('8'), 'b']));
	expect(t.view.segment?.id).toBe('a');
	// 열어 둔 설정 창과 애셋 선택창은 이것으로 제가 편집하던 자리가 그대로인지 본다.
	expect(sameSelection(before, t.view)).toBe(true);
	expect(t.focus).not.toHaveBeenCalled();
	expect(document.activeElement).toBe(at);
});

it('고른 구간을 두고 넣은 붙여넣기는 확인 중인 파일을 끊지 않는다', async () => {
	const t = await pasting();
	const reply = Promise.withResolvers<Response>();
	t.responses.push(reply.promise);
	paste(foreign('x', photo('8')));
	await vi.waitFor(() => expect(t.asked()).toHaveLength(1));
	focused(document.createElement('textarea'));
	const reading = Promise.withResolvers<ArrayBuffer>();
	const file = new File(['그림'], 'a.png');
	vi.spyOn(file, 'arrayBuffer').mockReturnValue(reading.promise);
	const chosen = t.actions.media(file);
	reply.resolve(t.answer([]));
	await vi.waitFor(() => expect(t.images()).toEqual(['a', photo('8'), 'b']));
	reading.resolve(new TextEncoder().encode('그림').buffer);
	expect(await chosen).toMatchObject({ ok: true });
});

it.each<[string, (t: Awaited<ReturnType<typeof pasting>>) => void, string]>([
	['다른 구간을 골랐', (t) => t.actions.select({ segment: 'b', beat: 0 }), 'b'],
	['같은 구간의 다른 자리로 갔', (t) => t.actions.select({ segment: 'a', beat: 2 }), 'a'],
	['함께 고를 구간을 더했', (t) => t.actions.choose(['a', 'b']), 'a'],
	['덱을 고쳤', (t) => { t.actions.commit({ kind: 'setNotes', id: 'a', notes: '새 노트' }); }, 'a']
])('확인을 기다리는 동안 %s으면 구간만 넣고 그 자리를 둔다', async (_, act, kept) => {
	const t = await pasting();
	const replies = [Promise.withResolvers<Response>(), Promise.withResolvers<Response>()];
	t.responses.push(...replies.map(({ promise }) => promise));
	paste(foreign('x', photo('3')));
	paste(foreign('y', photo('4')));
	act(t);
	const before = t.view;
	for (const { resolve } of replies) resolve(t.answer([]));
	await vi.waitFor(() => expect(t.images()).toEqual(['a', photo('3'), photo('4'), 'b']));
	expect(t.view.segment?.id).toBe(kept);
	expect(t.view).toMatchObject({ target: before.target, chosen: before.chosen });
	expect(t.focus).not.toHaveBeenCalled();
});

it('가만히 기다렸으면 확인한 뒤 넣은 구간을 고르고 목록으로 초점을 옮긴다', async () => {
	const t = await pasting();
	t.responses.push(t.answer([]));
	paste(foreign('x', photo('9')));
	await vi.waitFor(() => expect(t.images()).toEqual(['a', photo('9'), 'b']));
	const id = t.view.deck.segments[1].id;
	expect(t.view.segment?.id).toBe(id);
	expect(t.focus).toHaveBeenCalledWith(id);
});

it('앞의 것이 들어가 골라진 뒤에 누른 붙여넣기는 아직 기다리는 것의 뒤에 넣는다', async () => {
	const t = await pasting();
	const first = Promise.withResolvers<Response>();
	const second = Promise.withResolvers<Response>();
	t.responses.push(first.promise, second.promise);
	paste(foreign('x', photo('3')));
	paste(foreign('y', photo('4')));
	first.resolve(t.answer([]));
	await vi.waitFor(() => expect(t.asked()).toHaveLength(2));
	expect(t.view.segment?.id).toBe(t.view.deck.segments[1].id);
	paste(foreign('z', 'media-none'));
	second.resolve(t.answer([]));
	await vi.waitFor(() => expect(t.images()).toEqual(['a', photo('3'), photo('4'), 'media-none', 'b']));
});

it.each([
	['없는', [photo('2').slice(6)], '여기에 없는 그림이나 영상이 1개 있어 붙여넣지 않았습니다. 원래 실험을 라이브에 먼저 합치거나 그 파일을 여기에 다시 넣으세요.'],
	['확인하지 못한', null, '그림이 여기에 있는지 확인하지 못해 붙여넣지 않았습니다. 다시 붙여넣으세요.']
])('%s 그림이 있으면 붙이지 않고 알리며, 알림은 뒤따른 붙여넣기에 지워지지 않는다', async (_, missing, message) => {
	const t = await pasting();
	const reply = Promise.withResolvers<Response>();
	t.responses.push(reply.promise);
	paste(foreign('x', photo('2')));
	paste(foreign('y', 'media-none'));
	expect(t.view.deck.segments).toHaveLength(2);
	await vi.waitFor(() => expect(t.asked()).toEqual(['/api/decks/demo/media?ref=' + photo('2').slice(6)]));
	reply.resolve(missing ? t.answer(missing) : new Response(null, { status: 503 }));
	await vi.waitFor(() => expect(t.notify).toHaveBeenCalledWith(message));
	expect(t.images()).toEqual(['a', 'media-none', 'b']);
	expect(t.notify.mock.invocationCallOrder[0]).toBeGreaterThan(t.focus.mock.invocationCallOrder.at(-1) ?? 0);
	expect(t.busy.mock.calls.flat()).toEqual(['start', 'stop']);
});

it('기다리는 동안의 붙여넣기는 누른 때의 선택 뒤에 차례대로 넣고, 선택이 사라졌으면 지금 선택 뒤에 넣는다', async () => {
	const t = await pasting();
	const first = Promise.withResolvers<Response>();
	t.responses.push(first.promise, t.answer([]));
	paste(foreign('x', photo('3')));
	paste(foreign('y', photo('4')));
	t.actions.select({ segment: 'b', beat: 0 });
	first.resolve(t.answer([]));
	await vi.waitFor(() => expect(t.images()).toEqual(['a', photo('3'), photo('4'), 'b']));
	const late = Promise.withResolvers<Response>();
	t.responses.push(late.promise);
	t.actions.select({ segment: 'b', beat: 0 });
	paste(foreign('z', photo('5')));
	t.actions.commit({ kind: 'remove', ids: ['b'] });
	t.actions.select({ segment: 'a', beat: 0 });
	late.resolve(t.answer([]));
	await vi.waitFor(() => expect(t.images()).toEqual(['a', photo('5'), photo('3'), photo('4')]));
});

it('확인을 기다리던 붙여넣기는 탭을 떠나면 버린다', async () => {
	const t = await pasting();
	const reply = Promise.withResolvers<Response>();
	t.responses.push(reply.promise);
	paste(foreign('x', photo('6')));
	await vi.waitFor(() => expect(t.asked()).toHaveLength(1));
	t.unbind();
	expect(t.requests.at(-1)?.init.signal?.aborted).toBe(true);
	reply.resolve(t.answer([]));
	await new Promise((resolve) => setTimeout(resolve));
	expect(t.view.deck.segments).toHaveLength(2);
	expect(t.notify).not.toHaveBeenCalled();
});

/** 편집기 키를 듣는 탭과 목록의 줄 하나. 클립보드는 이벤트가 든 것만 쓴다. */
async function keyed(names: string, writable = true) {
	const t = tab();
	await t.open(read(letters(names), 'a', writable));
	const root = document.createElement('div');
	const row = document.createElement('button');
	row.dataset.segmentId = 'a';
	const field = document.createElement('input');
	root.innerHTML = [...names].map((id) => `<li data-segment-index><button data-segment-id="${id}"></button><button data-stop="${id}"></button></li>`).join('')
		+ '<section data-scrub><button id="slider"></button></section><div data-slot="free-layout-tools"><button id="snap"></button></div><div data-slot="covered-frame-cover" tabindex="0"></div>';
	root.append(row, field);
	document.body.append(root);
	const focus = (selector: string) => root.querySelector<HTMLElement>(selector)?.focus();
	const clipped = vi.fn();
	stops.push(bindEditorKeys(root, t, vi.fn(), () => false, undefined, clipped));
	const press = (init: KeyboardEventInit, at: Element = row) =>
		!at.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
	let held = '';
	const clip = (type: 'copy' | 'cut', keep = true, at: Element = row) => {
		const event = new Event(type, { bubbles: true, cancelable: true });
		Object.defineProperty(event, 'clipboardData', { value: { setData: (_: string, text: string) => { if (keep) held = text; }, getData: () => held } });
		at.dispatchEvent(event);
		return event.defaultPrevented;
	};
	return {
		...t, root, field, clipped, press, clip, focus, held: () => held, order: () => t.view.deck.segments.map(({ id }) => id).join(''),
		get view() { return t.view; }, get state() { return t.state; }
	};
}
const duplicate = { code: 'KeyD', metaKey: true };

it('여러 구간의 복제와 붙여넣기는 고른 것의 마지막 뒤에 놓고 새 구간을 고르며 한 번에 되돌린다', async () => {
	const t = await keyed('abcde');
	t.actions.choose(['b', 'd'], { segment: 'b', beat: 0 });
	expect(t.press(duplicate)).toBe(true);
	const ids = t.view.deck.segments.map(({ id }) => id);
	expect(ids.toSpliced(4, 2)).toEqual([...'abcde']);
	expect(t.view.chosen).toEqual(ids.slice(4, 6));
	expect(t.view.segment?.id).toBe(ids[4]);
	t.step('undo');
	expect(t.order()).toBe('abcde');
	expect(t.view.chosen).toEqual(['b']);
	t.actions.choose(['a', 'c'], { segment: 'c', beat: 0 });
	expect(t.clip('copy')).toBe(true);
	expect(t.clipped).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: expect.stringContaining('슬라이드 2장을 복사했습니다.') }));
	t.actions.choose(['b', 'd'], { segment: 'b', beat: 0 });
	paste(t.held());
	expect(t.view.chosen).toEqual(t.view.deck.segments.slice(4, 6).map(({ id }) => id));
	t.step('undo');
	expect(t.order()).toBe('abcde');
});

it('잘라내기는 담은 구간을 모두 지우고, 담지 못했으면 지우지 않는다', async () => {
	const t = await keyed('abcde');
	t.actions.choose(['b', 'c'], { segment: 'c', beat: 0 });
	expect(t.clip('cut', false)).toBe(true);
	expect(t.order()).toBe('abcde');
	expect(t.notify).toHaveBeenCalledExactlyOnceWith('클립보드에 담지 못해 슬라이드를 삭제하지 않았습니다.');
	expect(t.clipped).not.toHaveBeenCalled();
	expect(t.clip('cut')).toBe(true);
	expect(t.order()).toBe('ade');
	expect(t.view.chosen).toEqual(['d']);
	expect(JSON.parse(t.held().split('\n')[1]).segments.map(({ id }: { id: string }) => id)).toEqual(['b', 'c']);
	t.step('undo');
	expect(t.order()).toBe('abcde');
});

it('되돌리기나 바깥 판으로 없어진 구간을 고르고 있었어도 ⌘D·⌘X·⌫는 화면에 고른 것만 다룬다', async () => {
	const t = await keyed('abcde');
	t.actions.choose(['b', 'c'], { segment: 'b', beat: 0 });
	t.press(duplicate);
	t.step('undo');
	expect(t.view.chosen).toEqual(['b']);
	expect(t.press({ key: 'Backspace' })).toBe(true);
	expect(t.order()).toBe('acde');
	t.step('undo');
	await t.saving.flush();
	t.actions.choose(['a', 'b', 'c'], { segment: 'b', beat: 0 });
	t.responses.push(read(letters('cde'), 'b'));
	await t.saving.refresh();
	expect(t.view.chosen).toEqual(['c']);
	t.clip('cut');
	expect(t.order()).toBe('de');
	expect(t.view.chosen).toEqual(['d']);
	t.press(duplicate);
	expect(t.view.deck.segments).toHaveLength(3);
});

it('Esc는 지금 구간 하나로 줄인다. 입력 칸, 글 고르기, Shift를 더한 키는 브라우저에 맡긴다', async () => {
	const t = await keyed('abc');
	t.actions.choose(['a', 'b', 'c'], { segment: 'b', beat: 0 });
	expect(t.press(duplicate, t.field)).toBe(false);
	expect(t.press({ ...duplicate, shiftKey: true })).toBe(false);
	expect([t.clip('cut', true, t.field), t.clip('copy', true, t.field)]).toEqual([false, false]);
	const words = document.createElement('p');
	words.textContent = '골라 둔 글';
	document.body.append(words);
	window.getSelection()?.selectAllChildren(words);
	expect([t.press(duplicate), t.clip('cut'), t.clip('copy')]).toEqual([false, false, false]);
	window.getSelection()?.removeAllRanges();
	expect(t.order()).toBe('abc');
	t.press({ key: 'Escape' });
	expect(t.view.chosen).toEqual(['b']);
});

it('읽기 전용이면 복사만 하고 복제·잘라내기·지우기는 아무 일도 하지 않는다', async () => {
	const t = await keyed('abc', false);
	t.actions.choose(['a', 'b']);
	// 초점이 고르지 않은 줄에 있어도 보던 자리를 옮기지 않는다
	t.focus('[data-segment-id="c"]');
	expect(t.press(duplicate)).toBe(true);
	expect(t.clip('cut')).toBe(false);
	t.press({ key: 'Delete' }, document.activeElement ?? undefined);
	expect(t.order()).toBe('abc');
	expect(t.view.chosen).toEqual(['a', 'b']);
	t.focus('input');
	expect(t.clip('copy')).toBe(true);
	expect(t.clipped).toHaveBeenCalledOnce();
});

describe('다른 덱과 함께 바꾸는 요청', () => {
	/** 덱 abcde에서 c와 d를 골라 둔 탭이다. */
	async function moving() {
		const t = tab();
		await t.open(read(letters('abcde')));
		t.actions.choose(['c', 'd'], { segment: 'd', beat: 0 });
		const begin = (change: Parameters<typeof t.actions.transfer>[0] = { kind: 'remove', ids: ['c', 'd'] }, target?: PreviewTargetJson) => {
			const gate = Promise.withResolvers<string | null>();
			const send = vi.fn<Parameters<typeof t.actions.transfer>[1]>(() => gate.promise);
			return { gate, send, result: t.actions.transfer(change, send, target) };
		};
		return { t, begin, ids: () => t.view.deck.segments.map(({ id }) => id).join('') };
	}

	const back = { kind: 'undo', to: letters('abcde') } as const;

	it('답보다 먼저 온 알림이 있어도 이력 한 칸이 되고, 되돌리기 한 번에 구간이 돌아오며 다시 하기로 빠진다', async () => {
		const { t, begin, ids } = await moving();
		const move = begin();
		const before = letters('abcde');
		const after = { ...before, segments: before.segments.filter(({ id }) => id !== 'c' && id !== 'd') };
		expect(move.send).toHaveBeenCalledExactlyOnceWith({ tag: tag('a'), before, after });
		expect(t.state).toMatchObject({ canUndo: false, canRedo: false, save: { label: '저장 중', pending: 1, writable: false, error: null } });
		expect(t.view).toMatchObject({ writable: false, readOnly: false, savedTag: null });
		expect(t.actions.commit({ kind: 'setDeck', title: '끼어듦' })).toBe(false);
		await t.saving.refresh();
		expect(t.requests).toHaveLength(1);
		expect(ids()).toBe('abcde');
		t.responses.push(read(after, 'b'));
		move.gate.resolve(tag('b'));
		expect(await move.result).toBe('done');
		await vi.waitFor(() => expect(t.view.savedTag).toBe(tag('b')));
		expect(t.requests).toHaveLength(2);
		expect(ids()).toBe('abe');
		expect(t.view.chosen).toEqual(['e']);
		expect(t.state).toMatchObject({ canUndo: true, canRedo: false, save: { label: '저장됨', pending: 0, writable: true } });

		expect(t.step('undo')).toBe(true);
		expect(t.view.deck).toEqual(before);
		expect(t.view.segment?.id).toBe('d');
		t.responses.push(saved('c'));
		await t.saving.flush();
		const put = t.requests[2].init;
		expect([put.method, new Headers(put.headers).get('if-match'), put.body]).toEqual(['PUT', tag('b'), formatDeck(before)]);
		expect(t.step('redo')).toBe(true);
		expect(ids()).toBe('abe');
		expect(t.step('redo')).toBe(false);
	});

	it('옮기는 동안 저장이 끝나기를 기다리면 옮긴 뒤에 참이다', async () => {
		const { t, begin } = await moving();
		const move = begin();
		const waiting = t.actions.saved(new AbortController().signal);
		move.gate.resolve(tag('b'));
		expect(await waiting).toBe(true);
		expect(t.view.savedTag).toBe(tag('b'));
	});

	it('답을 받은 뒤의 화면은 새 덱과 새 태그를 함께 보이고, 이력까지 맞은 뒤에 편집을 연다', async () => {
		const { t, begin } = await moving();
		const move = begin();
		const start = t.snapshots.length;
		move.gate.resolve(tag('b'));
		await move.result;
		const after = t.snapshots.slice(start);
		expect(after.at(-1)).toMatchObject({ canUndo: true, save: { label: '저장됨' } });
		for (const { view, canUndo } of after) {
			expect([view?.deck.segments.length, view?.savedTag, view?.writable]).toEqual([3, tag('b'), canUndo]);
		}
	});

	it('실패하면 덱과 이력, 고른 구간이 그대로이고 서버의 판을 확인한다', async () => {
		const { t, begin } = await moving();
		t.actions.commit({ kind: 'setNotes', id: 'a', notes: '앞의 편집' });
		t.responses.push(saved('b'));
		await t.saving.flush();
		const { deck, chosen, target } = t.view;
		const move = begin();
		t.responses.push(read(deck, 'b'));
		move.gate.resolve(null);
		expect(await move.result).toBe('failed');
		expect(t.requests).toHaveLength(3);
		expect(t.view).toMatchObject({ savedTag: tag('b'), chosen, target, writable: true });
		expect(t.view.deck).toBe(deck);
		expect(t.state).toMatchObject({ canUndo: true, canRedo: false });
		expect(t.step('undo')).toBe(true);
		expect(t.view.deck).toEqual(letters('abcde'));
	});

	it('함께 되돌리는 요청은 이력의 마지막 칸을 되돌리고 다시 실행할 칸을 비우며, 실패하면 그 칸을 남긴다', async () => {
		const { t, begin, ids } = await moving();
		const move = begin(undefined, { segment: 'b', beat: 0 });
		move.gate.resolve(tag('b'));
		await move.result;
		expect(t.view.segment?.id).toBe('b');
		const moved = t.view.deck;
		const failed = begin(back);
		t.responses.push(read(moved, 'b'));
		failed.gate.resolve(null);
		expect(await failed.result).toBe('failed');
		expect(t.state).toMatchObject({ canUndo: true, canRedo: false });
		expect(ids()).toBe('abe');

		const undone = begin(back);
		expect(undone.send).toHaveBeenCalledExactlyOnceWith({ tag: tag('b'), before: moved, after: letters('abcde') });
		undone.gate.resolve(tag('a'));
		expect(await undone.result).toBe('done');
		expect(t.view.deck).toEqual(letters('abcde'));
		expect(t.view.segment?.id).toBe('d');
		expect(t.state).toMatchObject({ canUndo: false, canRedo: false, save: { label: '저장됨', pending: 0 } });
		expect(t.requests).toHaveLength(2);
		expect(t.step('redo')).toBe(false);
		expect(ids()).toBe('abcde');
	});

	it('이력의 칸을 그 칸을 만든 연산으로 가리고, 구간을 잊으면 그것을 뺀 이동과 그 뒤의 편집은 다시 실행하지 않는다', async () => {
		const { t, begin, ids } = await moving();
		const first: EditJson = { kind: 'setDeck', title: '앞' };
		const moved: EditJson = { kind: 'remove', ids: ['c', 'd'] };
		const later: EditJson = { kind: 'setNotes', id: 'a', notes: '뒤' };
		const stand = () => [first, moved, later].map((op) => t.actions.stands(op));
		t.actions.commit(first);
		t.responses.push(saved('b'));
		await t.saving.flush();
		const move = begin(moved);
		move.gate.resolve(tag('c'));
		await move.result;
		t.actions.commit(later);
		expect(stand()).toEqual([true, true, true]);
		// 내용이 같은 다른 연산은 그 칸이 아니다.
		expect(t.actions.stands({ ...moved })).toBe(false);
		t.step('undo');
		t.step('undo');
		expect(stand()).toEqual([true, false, false]);
		t.step('redo');
		expect(stand()).toEqual([true, true, false]);
		t.step('undo');
		t.step('undo');
		t.actions.forget(['c', 'd']);
		expect(t.state.canRedo).toBe(true);
		expect(t.step('redo')).toBe(true);
		expect(t.step('redo')).toBe(false);
		expect(t.view.deck.title).toBe('앞');
		expect(ids()).toBe('abcde');
		expect(stand()).toEqual([true, false, false]);
		// 그 구간이 있는 칸은 잊지 않는다.
		t.actions.forget(['c', 'd']);
		expect(t.actions.stands(first)).toBe(true);
		// 바깥 판을 받아 이력이 새로 시작하면 어느 칸도 남지 않는다.
		t.responses.push(saved('d'));
		await t.saving.flush();
		t.responses.push(read(letters('xyz'), 'e'));
		await t.saving.refresh();
		expect(t.actions.stands(first)).toBe(false);
	});

	it('보낼 수 없는 편집, 저장하지 않은 편집, 되돌릴 것 없는 이력에서는 보내지 않는다', async () => {
		const { t, begin, ids } = await moving();
		const refused = async (change?: Parameters<typeof begin>[0], reason = 'failed') => {
			const { send, result } = begin(change);
			expect(await result).toBe(reason);
			expect(send).not.toHaveBeenCalled();
		};
		await refused(back, 'reset');
		await refused({ kind: 'remove', ids: ['gone'] });
		expect(t.notify).toHaveBeenCalledOnce();
		await refused({ kind: 'move', ids: ['a'], index: 0 });
		t.actions.commit({ kind: 'setDeck', title: '저장 전' });
		await refused();
		await refused({ kind: 'undo', to: letters('abcde') });
		expect(t.step('undo')).toBe(true);
		await t.open(read(letters('abcde'), 'a', false));
		expect(t.view).toMatchObject({ writable: false, readOnly: true });
		await refused();
		expect(ids()).toBe('abcde');
	});

	it('함께 되돌리려던 이동 뒤에 다른 칸이 쌓였으면 덱과 태그가 같아도 보내지 않고, 다시 이동까지 되돌리면 보낸다', async () => {
		const { t, begin, ids } = await moving();
		const move = begin();
		move.gate.resolve(tag('b'));
		await move.result;
		const moved = t.view.deck;
		t.actions.commit({ kind: 'setDeck', pageFrame: true });
		t.actions.commit({ kind: 'setDeck', pageFrame: null });
		expect([t.view.deck, t.view.savedTag]).toEqual([moved, tag('b')]);
		const refused = begin(back);
		expect(await refused.result).toBe('changed');
		expect(refused.send).not.toHaveBeenCalled();
		expect(ids()).toBe('abe');
		expect(t.notify).not.toHaveBeenCalled();
		t.step('undo');
		t.step('undo');
		const undone = begin(back);
		expect(undone.send).toHaveBeenCalledExactlyOnceWith({ tag: tag('b'), before: moved, after: letters('abcde') });
		undone.gate.resolve(tag('a'));
		expect(await undone.result).toBe('done');
	});

	it('이동한 뒤 장면이 다시 지어져 이력이 새로 시작했으면 뒤에 고친 것과 구별해 답한다', async () => {
		const { t, begin } = await moving();
		const move = begin();
		move.gate.resolve(tag('b'));
		await move.result;
		t.responses.push(read(t.view.deck, 'b'));
		await t.update({ generation: { ...generation, id: 'fedcba9876543210' }, previews: {}, library: 0 });
		expect(t.view.savedTag).toBe(tag('b'));
		const refused = begin(back);
		expect(await refused.result).toBe('reset');
		expect(refused.send).not.toHaveBeenCalled();
	});

	it('답을 기다리다 떠난 탭은 늦은 성공을 이력이나 주소에 반영하지 않는다', async () => {
		const { t, begin, ids } = await moving();
		const move = begin();
		const [count, position] = [t.snapshots.length, t.onposition.mock.calls.length];
		t.dispose();
		move.gate.resolve(tag('b'));
		expect(await move.result).toBe('failed');
		expect(t.snapshots).toHaveLength(count);
		expect(t.onposition).toHaveBeenCalledTimes(position);
		expect(ids()).toBe('abcde');
	});
});

it('초점이 줄 안의 그림이나 단추에 있어도 그 줄의 구간을 담고 자르고 복제한다', async () => {
	const t = await keyed('abcde');
	t.actions.choose(['b'], { segment: 'b', beat: 0 });
	t.focus('[data-stop="d"]');
	t.clip('cut');
	expect(t.order()).toBe('abce');
	t.actions.choose(['b'], { segment: 'b', beat: 0 });
	t.focus('[data-stop="e"]');
	t.clip('copy');
	expect(t.view.chosen).toEqual(['e']);
	t.focus('[data-stop="a"]');
	t.press(duplicate);
	expect(t.view.deck.segments.map(({ id }) => id).toSpliced(1, 1)).toEqual([...'abce']);
});

it('시간축이나 자유 배치 도구에 초점이 있거나 상자나 요소를 고른 채면 ⌘X와 ⌘D, 무대의 ⌫는 구간에 닿지 않는다. 목록의 줄에서는 구간의 일이다', async () => {
	const t = await keyed('abc');
	const untouched = () => {
		expect([t.clip('cut'), t.press(duplicate)]).toEqual([true, true]);
		expect(t.order()).toBe('abc');
	};
	for (const id of ['#slider', '#snap']) {
		t.focus(id);
		untouched();
	}
	const tools = t.root.querySelector('[data-slot="free-layout-tools"]');
	tools?.setAttribute('data-picked', '0');
	t.focus('input');
	t.field.blur();
	untouched();
	const stage = '[data-slot="covered-frame-cover"]';
	t.focus(stage);
	const cover = document.activeElement ?? undefined;
	untouched();
	expect([t.press({ key: 'Backspace' }, cover), t.press({ key: 'Delete' }, cover)]).toEqual([true, true]);
	expect(t.order()).toBe('abc');
	t.focus('[data-segment-id="a"]');
	t.clip('cut');
	expect(t.order()).toBe('bc');
	tools?.removeAttribute('data-picked');
	t.focus(stage);
	t.press({ key: 'Backspace' }, cover);
	expect(t.order()).toBe('c');
});

it('⌘X를 누르고 있으면 처음 한 번만 자르고, 구간을 집고 있는 동안에는 담지도 않는다', async () => {
	const t = await keyed('abc');
	const x = { code: 'KeyX', metaKey: true };
	expect(t.press(x)).toBe(false);
	expect(t.press({ ...x, repeat: true })).toBe(true);
	expect(t.press({ ...x, repeat: true }, t.field)).toBe(false);
	t.root.setAttribute('data-lifted', '');
	t.focus('[data-segment-id="b"]');
	expect(t.clip('copy')).toBe(true);
	expect(t.clipped).not.toHaveBeenCalled();
	expect(t.view.chosen).toEqual(['a']);
});
