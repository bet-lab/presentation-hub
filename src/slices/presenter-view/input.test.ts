/** 인사와 목록 응답의 순서를 따로 움직여 발표자 보기의 기준 판과 구독 수명을 본다. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FrameAddress } from './boot.values.ts';
import { watchDeckInput } from './input.client.ts';
import { isDeckNotice, readDeckInput } from './input.wire.ts';
import type { NoteStore } from './notes-store.client.ts';

const home = window.location.href;
let stop: (() => void) | undefined;
afterEach(() => {
	stop?.();
	window.history.replaceState(null, '', home);
	vi.unstubAllGlobals();
});

/** 연결을 닫거나 읽기를 취소한 뒤에도 옛 응답이 도착할 수 있게 한다. */
function observe(card = '/decks/demo/card?input=opened', path = '/decks/demo/presenter', notes?: NoteStore) {
	window.history.replaceState(null, '', path);
	const frame = FrameAddress.parse(card, window.location.href);
	if (!(frame instanceof FrameAddress)) throw new Error('같은 출처의 카드 주소여야 한다');
	const changes: boolean[] = [];
	const streams: { readonly closed: boolean; greet(revision: string): void }[] = [];
	const responses: PromiseWithResolvers<Response>[] = [];
	/** 닫힌 연결도 늦은 인사를 보낼 수 있는 시험 운반. */
	function Events() {
		const target = new EventTarget();
		let closed = false;
		streams.push({
			get closed() { return closed; },
			greet(revision) {
				target.dispatchEvent(new MessageEvent('decks', { data: JSON.stringify({ revision }) }));
			}
		});
		return Object.assign(target, { close() { closed = true; } });
	}
	vi.stubGlobal('EventSource', Events);
	vi.stubGlobal('fetch', () => {
		const response = Promise.withResolvers<Response>();
		responses.push(response);
		return response.promise;
	});
	stop = watchDeckInput(window, frame, (changed) => changes.push(changed), notes);
	return {
		streams, changes, responses,
		/** 지정한 요청의 읽기와 그 뒤 예약한 작업까지 끝낸다. */
		async reply(at: number, input?: string, tag?: string) {
			const response = responses[at];
			if (!response) throw new Error(`${at}번째 요청이 없다`);
			const deck = { id: 'demo', bake: { input }, tag, notes: { tag, screen: '1'.repeat(64), comparison: '2'.repeat(64) } };
			response.resolve(Response.json({ revision: String(at), decks: [deck] }));
			await new Promise<void>((done) => setImmediate(done));
		}
	};
}

describe('발표자 보기에서 읽는 덱별 입력', () => {
	it('목록의 노트 대조 값이 덱과 다르거나 불완전하면 입력 판만 읽는다', () => {
		const tag = '"' + 'a'.repeat(64) + '"';
		const notes = { tag, screen: 'b'.repeat(64), comparison: 'c'.repeat(64) };
		const read = (value: unknown) => readDeckInput({
			revision: '1', decks: [{ id: 'demo', bake: { input: 'opened' }, tag, notes: value }]
		}, 'demo');
		expect(read({ ...notes, text: '본문' })).toEqual({ input: 'opened', ...notes });
		for (const wrong of [{ tag: '"' + 'd'.repeat(64) + '"' }, { screen: '본문' }, { screen: undefined }, { comparison: 1 }]) {
			expect(read({ ...notes, ...wrong })).toEqual({ input: 'opened' });
		}
	});

	it('처음 붙기 전의 저장은 문서의 판과 대조하고, 늦은 응답이 그 뒤의 복원을 덮지 않는다', async () => {
		const v = observe();
		v.streams[0]?.greet('0');
		await v.reply(0, 'edited');
		v.streams[0]?.greet('1');
		v.streams[0]?.greet('2');
		await v.reply(2, 'opened');
		await v.reply(1, 'edited');
		expect(v.changes).toEqual([true, false]);
	});

	it('직접 저장한 판을 확인하면 앞선 목록의 늦은 답은 버리고, 실제로 앞 판으로 되돌린 것은 알린다', async () => {
		let saving = true;
		let checked: (input?: string) => void = () => {};
		const v = observe(undefined, undefined, {
			start: () => () => {}, save: async () => null, reviewTag: () => undefined, reviewInput: () => false,
			onSave(listener) { checked = listener; },
			saving: () => saving, saved: () => false, comparison: async () => undefined,
			matches: (input) => ['opened', 'saved'].includes(input)
		});
		v.streams[0]?.greet('0');
		await v.reply(0, 'saved');
		expect(v.changes).toEqual([]);
		v.streams[0]?.greet('1');
		saving = false;
		checked('saved');
		await v.reply(1, 'opened', '"' + 'a'.repeat(64) + '"');
		await v.reply(2, 'opened');
		expect(v.changes).toEqual([false]);
		v.streams[0]?.greet('2');
		await v.reply(3, 'opened', '"' + 'a'.repeat(64) + '"');
		expect(v.changes).toEqual([false, true]);
	});

	it('저장하기 전의 덱으로 연 문서는 그 덱이 저장된 뒤에 바뀐 것만 알린다', async () => {
		const v = observe('/decks/demo/card?copy=' + 'c'.repeat(64) + '&input=opened', '/decks/demo/presenter?copy=' + 'c'.repeat(64));
		for (const [at, input] of ['older', 'sent', 'opened', 'edited'].entries()) {
			v.streams[0]?.greet(String(at));
			await v.reply(at, input);
		}
		expect(v.changes).toEqual([false, true]);
	});

	it('기준 판이 없으면 첫 정상 목록을 기다린 뒤 그 사이의 알림도 확인한다', async () => {
		const v = observe('/decks/demo/card');
		v.streams[0]?.greet('0');
		await v.reply(0);
		expect(v.changes).toEqual([]);
		v.streams[0]?.greet('1');
		v.streams[0]?.greet('2');
		await v.reply(1, 'opened');
		await v.reply(2, 'edited');
		expect(v.changes).toEqual([false, true]);
	});

	it('뒤로 가기로 돌아오면 처음 기준을 지키고 떠난 연결과 거둔 구독의 응답은 버린다', async () => {
		const v = observe('/decks/demo/card');
		v.streams[0]?.greet('0');
		await v.reply(0, 'opened');
		v.streams[0]?.greet('1');
		window.dispatchEvent(new Event('pagehide'));
		expect(v.streams[0]?.closed).toBe(true);
		window.dispatchEvent(new Event('pageshow'));
		v.streams[0]?.greet('2');
		v.streams[1]?.greet('3');
		await v.reply(2, 'changed');
		await v.reply(1, 'opened');
		v.streams[1]?.greet('4');
		stop?.();
		await v.reply(3, 'opened');
		window.dispatchEvent(new Event('pageshow'));
		expect(v.streams.map((stream) => stream.closed)).toEqual([true, true]);
		expect(v.changes).toEqual([false, true]);
	});

	it.each([
		['/w/draft/decks/demo/card', '/w/draft/decks/demo/presenter'],
		['/decks/demo/card', '/w/draft/decks/demo/presenter'],
		['/decks/pages/card', '/decks/demo/presenter'],
		['/decks/demo/card', '/decks/demo/card']
	])('카드 %s 가 라이브 발표자 문서 %s 와 짝이 아니면 구독하지 않는다', (card, path) => {
		expect(observe(card, path).streams).toEqual([]);
	});

	it('인사와 목록에서 판이 빠졌거나 덱을 열지 못했으면 변경으로 읽지 않는다', () => {
		for (const text of ['{', 'null', '{}', '{"revision":3}']) expect(isDeckNotice(text)).toBe(false);
		const deck = { id: 'demo', bake: { input: 'v1' } };
		for (const raw of [
			null, { decks: [deck] }, { revision: '1', decks: null },
			{ revision: '1', decks: [{ id: 'pages', bake: deck.bake }], unreadable: [{ id: 'demo' }] },
			{ revision: '1', decks: [{ id: 'demo', bake: { input: 9 } }] }
		]) expect(readDeckInput(raw, 'demo')).toBeNull();
	});
});
