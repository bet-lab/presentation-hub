import { describe, expect, it, vi } from 'vitest';
import { failureOf, leavingEditor, positionSearch, readPosition, watchEditor } from './editor-entry.client.ts';
import { EDIT_SHORTCUTS, ModifierKeyLabel } from './shortcuts.values.ts';
import { readPaletteCatalog } from './palette-items.wire.ts';

describe('편집기 주소', () => {
	it('선택은 두 칸을 함께 쓰고 애셋과 다른 물음을 보존하며 해시를 걷는다', () => {
		const position = { segment: 'intro', beat: 1 };
		const url = { search: '?asset=picture&x=a&segment=intro&beat=1&x=b', hash: '' };
		expect(positionSearch(url, position)).toBeNull();
		expect(positionSearch({ ...url, hash: '#old' }, position)).toBe(url.search);
		expect(positionSearch(url, null)).toBe('?asset=picture&x=a&x=b');
		// 넣으라고 보낸 장면과 애셋은 받은 뒤에만 뺀다
		const sent = { search: '?scene=title&asset=picture&x=a', hash: '' };
		expect(positionSearch(sent, { segment: 'next', beat: 0 })).toBe('?scene=title&asset=picture&x=a&segment=next&beat=0');
		expect(positionSearch(sent, { segment: 'next', beat: 0 }, true)).toBe('?x=a&segment=next&beat=0');
		expect(positionSearch(url, { segment: 'next', beat: 0 })).toBe('?asset=picture&x=a&segment=next&beat=0&x=b');
		expect(readPosition(url.search)).toEqual(position);
		expect(readPosition('?beat=2')).toBeNull();
		for (const beat of ['', '0', 'NaN', '-1', '1.5', '1e2', '01', '9007199254740992']) {
			expect(readPosition('?segment=one&beat=' + beat)).toEqual({ segment: 'one', beat: 0 });
		}
	});

	it('덱·작업 공간을 바꾸는 내부 이동에서만 미저장 확인을 요청한다', () => {
		const target = (pathname: string) => ({ url: { pathname } });
		const from = target('/w/a/decks/demo/edit');
		const move = { from, to: target('/w/b/decks/demo/edit'), willUnload: false };
		expect(leavingEditor(true, move)).toBe(true);
		expect(leavingEditor(true, { ...move, to: target('/w/a/decks/other/edit') })).toBe(true);
		expect(leavingEditor(true, { ...move, to: from })).toBe(false);
		expect(leavingEditor(true, { ...move, to: null, willUnload: true })).toBe(false);
		expect(leavingEditor(false, move)).toBe(false);
	});
});

function connection(first: string | null = 'a') {
	const source = Object.assign(new EventTarget(), { readyState: 1, close: vi.fn() });
	const browser = new EventTarget();
	const loads: PromiseWithResolvers<void>[] = [];
	const changed = vi.fn();
	const saved = vi.fn();
	const unbuilt = vi.fn();
	const connected = vi.fn();
	const failed = vi.fn();
	let id = first ?? undefined;
	const stop = watchEditor({
		id: 'demo', source, browser, changed, saved, unbuilt, connected, failed, known: () => id,
		refresh: () => {
			const load = Promise.withResolvers<void>();
			loads.push(load);
			return load.promise;
		}
	});
	const send = (kind: string, data?: unknown) => source.dispatchEvent(new MessageEvent(kind, { data: JSON.stringify(data) }));
	return {
		source, browser, changed, saved, unbuilt, connected, failed, stop, loads, send,
		build: (generation: string) => send('build', { ok: true, generation }),
		async finish(n: number, generation: string) {
			id = generation;
			loads[n].resolve();
			await Promise.resolve();
		}
	};
}

describe('현재 사본의 구독', () => {
	it('첫 저장부터 알리고, 빌드 사이에 겹친 여러 알림은 마지막 세대를 다시 읽는다', async () => {
		const o = connection();
		o.send('open');
		o.build('a');
		o.send('build', { ok: false, generation: 'x' });
		o.send('decks', { revision: 5 });
		expect(o.loads).toHaveLength(0);
		o.send('decks', { revision: 'one' });
		expect(o.changed).toHaveBeenCalledExactlyOnceWith('decks');
		o.build('b');
		o.build('c');
		o.build('a');
		expect(o.loads).toHaveLength(1);
		await o.finish(0, 'b');
		expect(o.loads).toHaveLength(2);
		await o.finish(1, 'a');
		expect(o.loads).toHaveLength(2);
		o.stop();
	});

	it('만들지 못한 세대는 까닭만 넘기고 다시 읽지 않는다. 다음에 만들면 그 세대를 읽는다', async () => {
		const o = connection();
		o.send('build', { ok: false, errors: [], interrupted: 'timeout' });
		o.send('build', { ok: false, errors: [], interrupted: 'process' });
		o.send('build', { ok: false, errors: [{ rule: 'bundle', scene: 'plot', message: '없는 모듈' }, { rule: 'x', scene: null, message: '테마' }, null, { scene: 'a' }] });
		o.send('build', { ok: false });
		expect(o.unbuilt.mock.calls).toEqual([
			[{ retrying: '슬라이드를 준비하는 데 시간이 오래 걸립니다.' }],
			[{ retrying: '기기가 바빠 슬라이드를 준비하지 못했습니다.' }],
			[{ errors: [{ scene: 'plot', message: '없는 모듈' }, { scene: null, message: '테마' }] }],
			[{ errors: [] }]
		]);
		expect(o.loads).toHaveLength(0);
		expect(o.changed).not.toHaveBeenCalled();
		expect(o.failed).not.toHaveBeenCalled();
		o.build('b');
		expect(o.loads).toHaveLength(1);
		await o.finish(0, 'b');
		expect(o.unbuilt).toHaveBeenCalledTimes(4);
		o.stop();
	});

	it('번들러의 오류 글은 코드 조각을 걷고 파일과 줄만 남긴다', () => {
		const said = (message: string) => failureOf({ ok: false, errors: [{ scene: null, message }] });
		const frame = '\n    ╭─[ scenes/card/scene.ts:13:15 ]\n    │\n 13 │ const key: = "비밀";\n    │            ┬\n    │            ╰──';
		const shown = { errors: [{ scene: null, message: '[builtin:vite-transform] Unexpected token (scenes/card/scene.ts:13:15)' }] };
		expect(said(`Build failed with 1 error:\n\n[builtin:vite-transform] Unexpected token${frame}\n────╯\n`)).toEqual(shown);
		expect(said(`Build failed with 1 error:\n\n[builtin:vite-transform] Unexpected token${frame}`)).toEqual(shown);
		expect(said(`Build failed with 2 errors:\n\n하나${frame}\n────╯\n\n둘${frame}\n────╯\n`)).toEqual({
			errors: [{ scene: null, message: '하나 (scenes/card/scene.ts:13:15)\n둘 (scenes/card/scene.ts:13:15)' }]
		});
		expect(said('Svelte 파일을 읽지 못했다: Scene.svelte: `<div>` was left open\nhttps://svelte.dev/e/element_unclosed'))
			.toEqual({ errors: [{ scene: null, message: 'Svelte 파일을 읽지 못했다: Scene.svelte: `<div>` was left open\nhttps://svelte.dev/e/element_unclosed' }] });
	});

	it('아직 열지 못한 화면은 연결될 때마다 자료를 다시 읽고, 끊긴 동안을 알린다. 연 화면은 연결만으로 다시 읽지 않는다', async () => {
		const waiting = connection(null);
		waiting.send('open');
		expect(waiting.loads).toHaveLength(1);
		waiting.loads[0].resolve();
		await vi.waitFor(() => expect(waiting.failed).toHaveBeenCalledWith(null));
		waiting.send('error');
		waiting.send('open');
		expect(waiting.connected.mock.calls).toEqual([[true], [false], [true]]);
		expect(waiting.loads).toHaveLength(2);
		await waiting.finish(1, 'b');
		waiting.send('error');
		waiting.send('open');
		expect(waiting.loads).toHaveLength(2);
		waiting.stop();
	});

	it('이 덱만 바뀌면 그 태그를 넘기고, 굽기만 나아간 알림은 넘기지 않는다. 다른 덱이 섞이거나 꼴이 다르면 다시 읽게 한다', () => {
		const o = connection();
		const send = (tags: unknown) => o.send('decks', { revision: 'one', tags });
		send(undefined);
		o.changed.mockClear();
		send({ demo: '"b"' });
		send({ demo: null });
		send({});
		expect(o.saved.mock.calls).toEqual([['"b"'], [null]]);
		expect(o.changed).not.toHaveBeenCalled();
		const unsure = [undefined, null, [], 'demo', { other: '"b"' }, { demo: '"b"', other: '"c"' }, { demo: 5 }];
		for (const tags of unsure) send(tags);
		expect(o.changed.mock.calls).toEqual(unsure.map(() => ['decks']));
		expect(o.saved).toHaveBeenCalledTimes(2);
		o.stop();
	});

	it.each([{}, { demo: '"b"' }])('인사보다 먼저 온 알림은 인사를 대신하므로, 구독 전에 바뀐 것이 있는지 다시 읽게 한다. %j', (tags) => {
		const o = connection();
		o.send('decks', { revision: 'one', tags });
		expect(o.changed.mock.calls).toEqual([['decks']]);
		expect(o.saved).not.toHaveBeenCalled();
		o.stop();
	});

	it('재연결과 기기 복귀는 모두 확인한다. 이전 덱을 닫고 도착한 알림·실패는 버린다', async () => {
		const o = connection();
		o.send('error');
		o.send('open');
		o.send('library');
		o.browser.dispatchEvent(new Event('online'));
		expect(o.changed.mock.calls.flat()).toEqual(['reconnected', 'library', 'library', 'reconnected', 'library']);
		o.build('b');
		o.build('c');
		o.stop();
		o.loads[0].reject(new Error('이전 화면'));
		await Promise.resolve();
		o.changed.mockClear();
		o.send('decks', { revision: 'two' });
		o.browser.dispatchEvent(new Event('online'));
		o.send('open');
		o.build('d');
		expect(o.changed).not.toHaveBeenCalled();
		expect(o.failed).not.toHaveBeenCalled();
		expect(o.loads).toHaveLength(1);
		expect(o.source.close).toHaveBeenCalledOnce();
	});

	it('도중에 이동이 버린 응답과 다음 알림이 있는 실패 뒤에는 다시 읽는다', async () => {
		const o = connection();
		o.build('b');
		await o.finish(0, 'a');
		o.build('c');
		o.loads[1].reject(new Error('중단'));
		await Promise.resolve();
		await o.finish(2, 'c');
		expect(o.loads).toHaveLength(3);
		o.source.readyState = 2;
		o.send('error');
		expect(o.failed).toHaveBeenLastCalledWith('파일 변경 알림이 끊겼습니다.');
		o.stop();
	});
});

it('플랫폼과 편집 여부에 맞는 키를 표시하고 권한이 없으면 팔레트의 편집 명령을 켜지 않는다', () => {
	const keys = (platform: string) => EDIT_SHORTCUTS.map((row) => row.keys(ModifierKeyLabel.forPlatform(platform)).join('+'));
	expect(keys('MacIntel')).toContain('Shift+⌘+Z');
	expect(keys('Linux')).toContain('Ctrl+S');
	expect(readPaletteCatalog({ items: [] })?.writable).toBe(false);
	expect(readPaletteCatalog({ items: [], writable: true })?.writable).toBe(true);
	expect(readPaletteCatalog({ items: [], writable: 'true' })).toBeNull();
});

it('빌드를 다시 읽는 사이 닫힌 작업 공간의 재연결 안내를 늦은 성공이 지우지 않는다', async () => {
	const o = connection();
	o.build('b');
	o.source.readyState = 2;
	o.send('error');
	await o.finish(0, 'b');
	expect(o.failed).toHaveBeenCalledExactlyOnceWith('파일 변경 알림이 끊겼습니다.');
	o.stop();
});
