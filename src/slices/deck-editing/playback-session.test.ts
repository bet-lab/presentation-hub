// 재생하는 동안의 편집기. 멈춘 자리가 그대로 고칠 자리가 되고, 다른 일을 하면 재생이 그친다.
import { afterEach, expect, it, vi } from 'vitest';
import { bindEditorKeys } from './editor-keys.client.ts';
import { createEditorSession, type EditorSnapshot } from './editor-session.client.ts';
import { formatDeck, type DeckJson } from './format.wire.ts';
import type { PreviewGenerationJson, PreviewMessageJson, PreviewTargetJson } from './preview.client.ts';

const generation: PreviewGenerationJson = {
	id: '0123456789abcdef', player: '/g/0123456789abcdef/player.html', themes: {}, scenes: {}, sceneMetas: { scenes: [] }
};
const deck: DeckJson = {
	id: 'demo', v: 1, title: '도시', theme: 'default', canvas: { w: 1280, h: 720 },
	segments: [
		{ id: 'a', scene: 'map', sceneVersion: 1, seed: 21, props: {}, beats: [] },
		{ id: 'b', scene: 'map', sceneVersion: 1, seed: 73, props: {}, beats: [{ at: 0.4 }, { at: 1 }] }
	]
};
const stops: (() => void)[] = [];
afterEach(() => {
	for (const stop of stops.splice(0)) stop();
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

/** target을 그려 놓은 편집기. 무대의 답은 시험이 보낸다. */
async function opened(target: PreviewTargetJson, initial = deck) {
	const snapshots: EditorSnapshot[] = [];
	const places: (PreviewTargetJson | null)[] = [];
	const session = createEditorSession({
		id: 'demo', generation, previews: {}, library: 0, position: null, onposition: vi.fn(), focus: vi.fn(), notify: vi.fn(),
		publish(value) { snapshots.push(value); },
		playing(place) { places.push(place); },
		request: async () => new Response(formatDeck(initial), { headers: { etag: '"' + 'a'.repeat(64) + '"', 'x-deck-writable': '1' } })
	});
	stops.push(session.dispose);
	await session.saving.refresh();
	const frame = document.createElement('iframe');
	frame.src = generation.player;
	document.body.append(frame);
	const source = frame.contentWindow;
	if (!source) throw new Error('플레이어 창이 없다');
	const sent: PreviewMessageJson[] = [];
	vi.spyOn(source, 'postMessage').mockImplementation((data: PreviewMessageJson) => { sent.push(data); });
	session.connect(frame);
	const reply = (data: unknown) => window.dispatchEvent(new MessageEvent('message', { source, origin: location.origin, data }));
	reply({ type: 'preview-ready', generation: generation.id, seq: sent.at(-1)?.seq, document: 'f'.repeat(32) });
	const last = () => {
		const message = sent.at(-1);
		if (message?.type !== 'preview' && message?.type !== 'preview-play') throw new Error('그림 요청이 없다');
		return message;
	};
	/** 지금 청한 그림을 그렸다고 답한다. */
	const draw = () => {
		const message = last();
		if (message.type !== 'preview') throw new Error('그림 요청이 없다');
		const { seq, document: page, load, target: at } = message;
		reply({
			type: 'preview-drawn', generation: generation.id, document: page, seq, load, segment: at.segment, at: 0, time: 0, transition: null, warnings: [],
			progress: 'progress' in at ? at.progress : 0, layout: { batch: 1, s: 1, ox: 0, oy: 0, width: 1280, height: 720, dpr: 1 }
		});
	};
	session.actions.select(target);
	draw();
	return {
		...session, sent, places, last, draw,
		get target() { return session.actions.current().target; },
		get canUndo() { return snapshots.at(-1)?.canUndo; },
		answer(type: 'preview-playing' | 'preview-played', place: PreviewTargetJson) {
			const { seq, load, document: page } = last();
			reply({ type, generation: generation.id, document: page, seq, load, place });
		}
	};
}

it('재생해도 덱과 고른 자리는 그대로고, 멈추면 그 자리를 고친다', async () => {
	const t = await opened({ segment: 'b', beat: 0 });
	expect(t.play()).toBe(true);
	expect(t.last()).toMatchObject({ type: 'preview-play', segment: 'b', from: null, until: 'end' });
	expect(t.places).toEqual([{ segment: 'b', t: 0 }]);
	t.answer('preview-playing', { segment: 'b', progress: 0.20004 });
	expect(t.target).toEqual({ segment: 'b', beat: 0 });
	expect(t.pause()).toBe(true);
	expect(t.places.at(-1)).toBeNull();
	expect(t.target).toEqual({ segment: 'b', progress: 0.2 });
	expect(t.last()).toMatchObject({ type: 'preview', target: { segment: 'b', progress: 0.2 } });
	expect(t.pause()).toBe(false);
	expect(t.canUndo).toBe(false);
	t.draw();
	t.play();
	expect(t.last()).toMatchObject({ type: 'preview-play', from: 0.2 });
});

it('들어오는 동안 멈추면 도착에 서고, 거기서 다시 누르면 처음으로 돌아가지 않는다', async () => {
	const t = await opened({ segment: 'b', beat: 0 });
	t.play();
	t.answer('preview-playing', { segment: 'b', t: 0.4 });
	t.pause();
	expect(t.target).toEqual({ segment: 'b', beat: 0 });
	t.draw();
	t.play();
	expect(t.last()).toMatchObject({ from: 0 });
	t.pause();
	t.draw();
	// 다른 자리에 다녀오면 멈춰 선 것이 아니다
	t.actions.select({ segment: 'b', beat: 1 });
	t.actions.select({ segment: 'b', beat: 0 });
	t.draw();
	t.play();
	expect(t.last()).toMatchObject({ from: null });
});

it('끝까지 가면 마지막 멈춤 지점에 서고, 다시 누르면 처음부터다', async () => {
	const t = await opened({ segment: 'b', progress: 0.7 });
	t.play();
	expect(t.last()).toMatchObject({ from: 0.7 });
	t.answer('preview-played', { segment: 'b', beat: 2 });
	expect(t.places.at(-1)).toBeNull();
	expect(t.target).toEqual({ segment: 'b', beat: 2 });
	t.draw();
	t.play();
	expect(t.last()).toMatchObject({ from: null });
});

it('재생하는 동안 같은 자리를 골라도, 다른 자리나 편집이 와도 그친다', async () => {
	const t = await opened({ segment: 'b', beat: 0 });
	const acts: (() => void)[] = [
		() => t.actions.select({ segment: 'b', beat: 0 }),
		() => t.actions.choose(['b'], { segment: 'b', beat: 0 }),
		() => t.actions.select({ segment: 'b', beat: 1 }),
		() => t.actions.commit({ kind: 'setBeats', id: 'b', beats: [{ at: 0.4 }] })
	];
	for (const act of acts) {
		t.play();
		t.answer('preview-playing', { segment: 'b', progress: 0.2 });
		act();
		expect(t.places.at(-1), String(act)).toBeNull();
		expect(t.last().type, String(act)).toBe('preview');
		t.draw();
	}
});

it('움직임이 없는 첫 슬라이드는 재생하지 않는다', async () => {
	const t = await opened({ segment: 'a', beat: 0 });
	const count = t.sent.length;
	expect(t.play()).toBe(false);
	expect(t.sent).toHaveLength(count);
	expect(t.places).toEqual([]);
});

it('재생하는 동안 무대에서 누른 지우기와 복제, 잘라내기는 버리고, 목록의 줄에서 누른 것은 그 슬라이드의 일이다', async () => {
	const t = await opened({ segment: 'b', beat: 0 });
	const root = document.createElement('div');
	const [cover, row] = [document.createElement('button'), document.createElement('button')];
	cover.dataset.slot = 'covered-frame-cover';
	row.dataset.segmentId = 'b';
	const item = document.createElement('div');
	item.dataset.segmentIndex = '1';
	item.append(row);
	root.append(cover, item);
	document.body.append(root);
	stops.push(bindEditorKeys(root, t, vi.fn()));
	const ids = () => t.actions.current().deck.segments.map(({ id }) => id);
	const keydown = (options: KeyboardEventInit) => new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...options });
	// jsdom에는 클립보드 이벤트가 없다
	const cut = () => Object.assign(new Event('cut', { bubbles: true, cancelable: true }), {
		clipboardData: { setData: vi.fn(), getData: () => '' }
	});
	t.play();
	cover.focus();
	for (const event of [keydown({ key: 'Delete' }), keydown({ key: 'Backspace' }), keydown({ code: 'KeyD', metaKey: true }), cut()]) {
		expect(cover.dispatchEvent(event)).toBe(false);
		expect(ids()).toEqual(['a', 'b']);
	}
	expect(t.running()).toBe(true);
	row.focus();
	row.dispatchEvent(keydown({ key: 'Delete' }));
	expect(ids()).toEqual(['a']);
	expect(t.running()).toBe(false);
});

it('소수 범위 끝까지 재생한 뒤에는 남은 조각을 반복하지 않고 처음부터 재생한다', async () => {
	const t = await opened({ segment: 'b', beat: 0 }, {
		...deck, segments: [{ ...deck.segments[1], range: [0, 0.6004], beats: [{ at: 0.4 }] }]
	});
	t.play();
	t.answer('preview-played', { segment: 'b', progress: 0.6004 });
	expect(t.target).toEqual({ segment: 'b', progress: 0.6004 });
	t.draw();
	t.play();
	expect(t.last()).toMatchObject({ type: 'preview-play', from: null });
});
