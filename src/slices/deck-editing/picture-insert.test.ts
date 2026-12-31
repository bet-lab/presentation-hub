/** 붙이거나 놓은 그림 파일이 들어갈 칸을 정하고, 넣은 것이 되돌리기 한 번으로 돌아오는지 본다. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindEditorKeys } from './editor-keys.client.ts';
import { createEditorSession } from './editor-session.client.ts';
import { formatDeck, type DeckJson, type JsonObject } from './format.wire.ts';
import { closedToPictures, createPictureInsert, cropAt, fileProblem, pastedFiles, pictureSpot } from './picture-insert.client.ts';
import type { FieldJson, MediaFormats } from './ports.ts';
import { switchTake } from './take-view.client.ts';

const media = (label: string) => ({ kind: 'media' as const, label, description: null, pixels: false });
const words = { kind: 'text' as const, label: '제목', description: null };
const pictures: FieldJson = {
	kind: 'list', description: null,
	item: { kind: 'variant', label: '그림', description: null, tag: 'kind', cases: { image: { src: media('원본') }, video: { src: media('원본') } } }
};
const amount = (label: string) => ({ kind: 'number' as const, label, description: null, unit: null, min: null, max: null, step: null });
const frame = Object.fromEntries(['x', 'y', 'width', 'height', 'rotation', 'appear'].map((name) => [name, amount(name)]));
const number = (min: number, max: number): FieldJson => ({ kind: 'number', label: '수', description: null, min, max, step: null, unit: null });
const view: Record<string, FieldJson> = {
	fit: { kind: 'select', label: '맞춤', description: null, options: ['whole', 'fill'] }, zoom: number(1, 8), centerX: number(0, 1), centerY: number(0, 1)
};
const boxes: FieldJson = {
	kind: 'list', description: null,
	item: { kind: 'variant', label: '상자', description: null, tag: 'kind', cases: { image: { ...frame, src: media('그림'), alt: words, ...view } } }
};
const scene = (id: string, fields: Record<string, FieldJson>) => ({
	id, version: 1, name: id, kind: 'slide' as const, fields, anchors: [], beats: [], beatDur: 500, continuable: false, variantOf: null
});
const sceneMetas = { scenes: [
	scene('poster', { title: words, image: media('그림') }), scene('words', { title: words }), scene('film', { clip: media('영상') }),
	scene('pair', { image: media('그림'), clip: media('영상') }), scene('grid', { pictures }), scene('free-layout', { boxes })
] };
const old = 'media:' + 'a'.repeat(64);
/** 새로 넣은 그림의 참조 */
const ref = expect.stringMatching(/^media:(?!a{64})[0-9a-f]{64}$/);
const props: Record<string, JsonObject> = {
	poster: { title: '포스터', image: old }, words: { title: '글' }, film: { clip: old }, pair: { image: old, clip: old },
	grid: { pictures: [{ kind: 'image', src: old }, { kind: 'image', src: old }, { kind: 'video', src: old }] }, 'free-layout': { boxes: [] }
};
const deck: DeckJson = {
	id: 'one', v: 1, title: '하나', theme: 'default', canvas: { w: 1280, h: 720 },
	segments: Object.entries(props).map(([scene, value], seed) => ({ id: scene, scene, sceneVersion: 1, seed, props: value, beats: [] }))
};
const generation = { id: '1'.repeat(16), player: '', scenes: { 'free-layout': { js: '', css: [] } }, themes: {}, sceneMetas };

/** 앞의 세 글자로 형식을 읽는 허브 */
const formats: MediaFormats = {
	types: ['image/png', 'image/svg+xml', 'video/mp4'],
	typeOf: (bytes) => new TextDecoder().decode(bytes.subarray(0, 3)) === 'PNG' ? 'image/png' : null
};

const stops: (() => void)[] = [];
afterEach(() => {
	for (const stop of stops.splice(0)) stop();
	document.body.replaceChildren();
});

async function open(first: string) {
	const notify = vi.fn();
	const choose = vi.fn();
	const swap = vi.fn<Parameters<typeof createPictureInsert>[1]['swap']>(async () => null);
	const turn = vi.fn<Parameters<typeof createPictureInsert>[1]['turn']>(() => () => true);
	const state: { closed: string; picked: { at: string; tag?: string } | null } = { closed: '', picked: null };
	const session = createEditorSession({
		id: deck.id, workspace: undefined, position: null, previews: {}, library: 0, notify, tell() {}, generation, formats,
		publish() {}, focus() {}, onposition() {},
		request: async (_, init = {}) => init.method === 'POST' ? new Response(null, { status: 204, headers: { 'x-deck-media': '3'.repeat(32) } }) :
			new Response(formatDeck(deck), { headers: { etag: '"' + 'b'.repeat(64) + '"', 'x-deck-writable': '1' } })
	});
	const { actions } = session;
	await session.saving.refresh();
	actions.select({ segment: first, beat: 0 });
	const insert = createPictureInsert(actions, { closed: () => state.closed, picked: () => state.picked, box: () => null, choose, swap, turn, settle() {} });
	stops.push(session.dispose, insert.dispose);
	return {
		session, actions, notify, choose, swap, turn, state, insert,
		now: (id = first) => session.now().segments.find((row) => row.id === id)?.props
	};
}
const png = (name = '강') => new File(['PNG', name], name + '.png', { type: 'image/png' });

describe('그림이 들어갈 곳', () => {
	const spot = (id: string, picked: { at: string; tag?: string } | null = null) =>
		pictureSpot({ segment: deck.segments.find((row) => row.id === id) ?? null, generation }, picked);

	it('그림 칸이 하나면 고르지 않아도 그 칸이고, 자유 배치면 새 상자다', () => {
		expect(spot('poster')).toEqual({ kind: 'cell', path: ['image'] });
		expect(spot('poster', { at: '/title' })).toEqual({ kind: 'cell', path: ['image'] });
		expect(spot('pair')).toEqual({ kind: 'cell', path: ['image'] });
		expect(spot('free-layout')).toEqual({ kind: 'box' });
	});
	it('여럿이면 고른 그림의 칸이다. 장면이 그 항목의 자리만 적었어도 찾는다', () => {
		expect(spot('grid', { at: '/pictures/1/src' })).toEqual({ kind: 'cell', path: ['pictures', 1, 'src'] });
		expect(spot('grid', { at: '/pictures/0' })).toEqual({ kind: 'cell', path: ['pictures', 0, 'src'] });
	});
	it('정할 수 없으면 까닭을 답한다', () => {
		expect(spot('grid')).toBe('이 슬라이드에는 그림 칸이 여러 개입니다. 바꿀 그림을 먼저 고르세요.');
		expect(spot('grid', { at: '1/2', tag: 'img' })).toContain('어느 칸의 것인지 알 수 없습니다');
		expect(spot('words')).toBe('이 슬라이드에는 그림을 넣을 칸이 없습니다.');
		expect(spot('film')).toBe('이 슬라이드에는 그림을 넣을 칸이 없습니다.');
		expect(spot('pair', { at: '/clip' })).toBe('고른 칸은 영상 칸이라 그림을 넣을 수 없습니다.');
		expect(spot('없음')).toBe('그림을 넣을 슬라이드를 먼저 추가하세요.');
	});
	it('받을 수 없는 파일과 화면은 까닭을 답한다', () => {
		const problem = (files: { type: string }[], dragging = false) => fileProblem(files, formats, dragging);
		const refused = '넣을 수 없는 파일 형식입니다. 그림은 PNG, SVG 형식으로 넣으세요.';
		expect(problem([png()])).toBe('');
		expect(problem([png(), png()])).toBe('그림 파일을 하나씩 넣으세요.');
		expect(problem([{ type: 'video/mp4' }])).toContain('속성의 영상 칸');
		for (const type of ['application/pdf', 'image/bmp', 'image/heic', '']) expect(problem([{ type }])).toBe(refused);
		expect(problem([{ type: 'image/bmp' }], true)).toBe(refused);
		expect(problem([{ type: '' }], true)).toBe('');
		const view = { peek: null, writable: true, readOnly: false };
		const idle = { pinning: false, interactive: false, playing: false, previewing: false };
		expect(closedToPictures(view, idle)).toBe('');
		expect(closedToPictures({ ...view, writable: false, readOnly: true }, idle)).toContain('읽기 전용');
		for (const key of ['pinning', 'interactive', 'playing', 'previewing'] as const) {
			expect(closedToPictures(view, { ...idle, [key]: true })).not.toBe('');
		}
	});
});

/** 클립보드에 함께 실린 형식들 */
function board(files: File[], texts: Record<string, string> = {}) {
	return { files, getData: (type: string) => texts[type] ?? '', setData: vi.fn(), types: [] };
}
const sheet = { 'text/plain': '봄\t12', 'text/html': '<table><tr><td>봄</td></tr></table>' };

describe('붙여넣은 그림', () => {
	const read = (...args: Parameters<typeof board>) => pastedFiles(board(...args));
	it('캡처와 파일, 브라우저에서 복사한 그림만 그림으로 본다', () => {
		const file = png('한강');
		expect(read([file])).toEqual([file]);
		expect(read([file], { 'text/html': '<meta charset="utf-8"><img src="https://example.com/a.png">' })).toEqual([file]);
		expect(read([file], { 'text/plain': '한강.png'.normalize('NFD') })).toEqual([file]);
		expect(read([file], { 'text/plain': '/Users/me/한강.png' })).toEqual([file]);
	});
	it('엑셀의 표나 글에 딸려 온 그림은 지금처럼 표와 글로 다룬다', () => {
		expect(read([png('image')], sheet)).toBeNull();
		expect(read([png('image')], { 'text/plain': '본문' })).toBeNull();
		expect(read([], { 'text/plain': '본문' })).toBeNull();
	});
	it('무대나 목록에서 붙이면 그림을 넘기고, 글 칸과 표는 건드리지 않는다', async () => {
		const { session } = await open('poster');
		const root = document.body.appendChild(document.createElement('div'));
		const row = root.appendChild(document.createElement('button'));
		const field = root.appendChild(document.createElement('textarea'));
		const put = vi.fn();
		stops.push(bindEditorKeys(root, session, vi.fn(), undefined, undefined, undefined, undefined, undefined, undefined, { pictures: put }));
		const paste = (at: HTMLElement, ...args: Parameters<typeof board>) => {
			const event = new Event('paste', { bubbles: true, cancelable: true });
			Object.defineProperty(event, 'clipboardData', { value: board(...args) });
			at.dispatchEvent(event);
			return event.defaultPrevented;
		};
		const file = png();
		expect(paste(field, [file])).toBe(false);
		expect(paste(row, [file], sheet)).toBe(false);
		expect(paste(row, [], { 'text/plain': '글' })).toBe(false);
		expect(put).not.toHaveBeenCalled();
		expect(paste(row, [file])).toBe(true);
		expect(put).toHaveBeenCalledExactlyOnceWith([file]);
	});
});

describe('구도가 있는 칸', () => {
	const fields: Record<string, FieldJson> = { photo: media('그림'), caption: words, ...view };
	const item = { photo: old, caption: '설명', fit: 'fill', zoom: 2, centerX: 0.5, centerY: 0.5 };
	const at = (props: JsonObject, own: Record<string, FieldJson>, pointer: string) => cropAt({
		segment: { id: 'a', scene: 'own', sceneVersion: 1, seed: 0, props, beats: [] },
		generation: { ...generation, sceneMetas: { scenes: [scene('own', own)] } }
	}, pointer);
	it('장면의 칸이나 목록 항목에서 그림과 함께 묶인 구도를 찾는다', () => {
		expect(at(item, fields, '/photo')).toMatchObject({ item, path: [], wordsLabel: '제목', fields: { media: 'photo', words: 'caption' } });
		const list: FieldJson = { kind: 'list', description: null, item: { kind: 'variant', label: '', description: null, tag: 'kind', cases: { image: fields } } };
		const rows = [{ kind: 'image', ...item, zoom: 3 }, { kind: 'image', ...item }];
		expect(at({ rows }, { rows: list }, '/rows/1/photo')).toMatchObject({ item: rows[1], path: ['rows', 1] });
		expect(at({ photo: old }, { photo: media('그림') }, '/photo')).toBeNull();
		expect(at(item, fields, '/없음')).toBeNull();
	});
});

describe('그림 넣기', () => {
	it('하나뿐인 칸의 그림을 바꾸고 되돌리기 한 번으로 돌아온다. 같은 그림이면 알린다', async () => {
		const { insert, now, session, notify } = await open('poster');
		insert.put([png()]);
		await vi.waitFor(() => expect(now()).toEqual({ title: '포스터', image: ref }));
		insert.put([png()]);
		await vi.waitFor(() => expect(notify).toHaveBeenLastCalledWith('이미 들어 있는 그림입니다.'));
		expect(session.step('undo')).toBe(true);
		expect(now()).toEqual(props.poster);
	});
	it('여럿이면 고른 칸만 바꾸고, 고르지 않았으면 덱을 두고 까닭을 알린다', async () => {
		const { insert, now, notify, state } = await open('grid');
		insert.put([png()]);
		expect(notify).toHaveBeenLastCalledWith(expect.stringContaining('여러 개'));
		state.picked = { at: '/pictures/1/src' };
		insert.put([png()]);
		await vi.waitFor(() => expect(now()).toEqual({ pictures: [{ kind: 'image', src: old }, { kind: 'image', src: ref }, { kind: 'video', src: old }] }));
	});
	it('자유 배치에서는 새 상자를 맨 위에 만들어 고른다. 놓은 자리가 가운데이고 화면을 넘지 않는다', async () => {
		const { insert, now, choose, session } = await open('free-layout');
		insert.put([png('a')]);
		insert.put([png('b')], { x: 640, y: 300 });
		insert.put([png('c')], { x: 1270, y: 10 });
		await vi.waitFor(() => expect(now()?.boxes).toHaveLength(3));
		expect(now()?.boxes).toMatchObject([
			{ kind: 'image', src: ref, x: 400, y: 225, width: 480, height: 270 }, { x: 400, y: 165 }, { x: 800, y: 0 }
		]);
		expect(choose.mock.calls).toEqual([[0], [1], [2]]);
		expect(session.step('undo')).toBe(true);
		expect(now()?.boxes).toHaveLength(2);
	});
	it('앞의 그림을 읽는 사이 칸의 순서가 바뀌면 기다리던 그림이 다른 칸을 덮지 않는다', async () => {
		const { insert, now, notify, state, actions } = await open('grid');
		state.picked = { at: '/pictures/1/src' };
		insert.put([png('a')]);
		insert.put([png('b')]);
		await Promise.resolve();
		const pictures = [{ kind: 'video', src: old }, { kind: 'image', src: old }, { kind: 'image', src: old }];
		expect(actions.commit({ kind: 'setProps', id: 'grid', props: { pictures } })).toBe(true);
		await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(2));
		expect(notify).toHaveBeenLastCalledWith(expect.stringContaining('그사이'));
		expect(now()).toEqual({ pictures });
	});
	it('같은 칸에 이어 넣은 그림은 앞의 그림이 들어간 뒤에 차례로 들어간다', async () => {
		const { insert, now, notify, session, actions } = await open('poster');
		const commit = vi.spyOn(actions, 'commit');
		insert.put([png('a')]);
		insert.put([png('b')]);
		insert.put([png('c')]);
		await vi.waitFor(() => expect(commit).toHaveBeenCalledTimes(3));
		for (let i = 0; i < 3; i++) expect(session.step('undo')).toBe(true);
		expect(now()).toEqual(props.poster);
		expect(notify).not.toHaveBeenCalled();
	});
	it('자르기 창이 맡은 그림은 덱에 넣지 않고, 기다리던 그림은 창이 연 뒤에도 이어서 넣는다', async () => {
		const { insert, now, notify, swap } = await open('poster');
		swap.mockResolvedValueOnce('');
		insert.put([png('a')]);
		await vi.waitFor(() => expect(swap).toHaveBeenCalledExactlyOnceWith(['image'], ref, expect.any(Function)));
		expect(now()).toEqual(props.poster);
		swap.mockResolvedValueOnce('까닭');
		insert.put([png('b')]);
		insert.put([png('c')]);
		await vi.waitFor(() => expect(now()).toEqual({ title: '포스터', image: ref }));
		expect(notify.mock.calls).toEqual([['까닭']]);
	});
	it('읽는 사이에 같은 칸의 그림을 다시 골랐으면 앞의 그림은 넣지 않고 알리지도 않는다', async () => {
		const { insert, notify, turn, actions } = await open('poster');
		const commit = vi.spyOn(actions, 'commit');
		turn.mockReturnValueOnce(() => false);
		insert.put([png('a')]);
		insert.put([png('b')]);
		await vi.waitFor(() => expect(commit).toHaveBeenCalled());
		expect(commit).toHaveBeenCalledOnce();
		expect(notify).not.toHaveBeenCalled();
	});
	it('이름과 형식을 그림이라고 적었어도 허브가 받지 않는 바이트면 덱을 바꾸지 않고 받는 형식을 알린다', async () => {
		const { insert, now, notify } = await open('poster');
		insert.put([new File(['BM6'], '무늬.png', { type: 'image/png' })]);
		await vi.waitFor(() => expect(notify).toHaveBeenLastCalledWith('넣을 수 없는 파일 형식입니다. 그림은 PNG, SVG 형식으로 넣으세요.'));
		expect(now()).toEqual(props.poster);
	});
	it('파일을 읽는 사이 버전 미리보기를 열거나 버전을 바꾸면 넣지 않고 알린다', async () => {
		const { insert, now, notify, state, actions, session } = await open('free-layout');
		const read = actions.media;
		const media = vi.spyOn(actions, 'media').mockImplementation(async (...args) => {
			const ready = await read(...args);
			state.closed = '버전 미리보기를 끝낸 뒤 그림을 넣으세요.';
			return ready;
		});
		insert.put([png()]);
		await vi.waitFor(() => expect(notify).toHaveBeenLastCalledWith('버전 미리보기를 끝낸 뒤 그림을 넣으세요.'));
		state.closed = '';
		media.mockRestore();
		expect(actions.commit({ kind: 'keepTake', id: 'free-layout', kept: 'before', made: '2026-12-31', commit: null })).toBe(true);
		insert.put([png()]);
		switchTake({ view: actions.current(), actions }, 'before');
		await vi.waitFor(() => expect(session.now().segments.find(({ id }) => id === 'free-layout')?.takes?.[0]).toMatchObject({ id: 'before', use: true }));
		await vi.waitFor(() => expect(notify).toHaveBeenLastCalledWith(expect.stringContaining('그사이')));
		expect(now()?.boxes).toEqual([]);
	});
	it('받을 수 없는 화면이거나, 읽는 사이 다른 슬라이드를 고르면 넣지 않고 알린다', async () => {
		const { insert, now, notify, state, actions } = await open('poster');
		state.closed = '재생을 멈춘 뒤 그림을 넣으세요.';
		insert.put([png()]);
		expect(notify).toHaveBeenLastCalledWith(state.closed);
		state.closed = '';
		insert.put([png()]);
		actions.select({ segment: 'pair', beat: 0 });
		await vi.waitFor(() => expect(notify).toHaveBeenLastCalledWith(expect.stringContaining('그사이')));
		expect(now()).toEqual(props.poster);
		expect(now('pair')).toEqual(props.pair);
	});
});
